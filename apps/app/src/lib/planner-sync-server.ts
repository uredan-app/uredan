import { createHash } from "node:crypto";

import {
  allocateOwnerTaskRevision,
  getDb,
  profiles,
  reconcileOwnerTaskChanges,
  recordOwnerTaskChanges,
  syncMutationReceipts,
  taskChanges,
  tasks,
  type Database,
  type Task
} from "@uredan/db";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";

import {
  PLANNER_SYNC_CHANGE_LIMIT,
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncResponseSchema,
  syncMutationResultSchema,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncChange,
  type SyncContinuation,
  type SyncMutation,
  type SyncMutationResult
} from "./planner-sync-protocol";
import { serializeSyncTask, type SyncEntitlementView } from "./planner-server";

const TRANSACTION_RETRY_LIMIT = 3;
const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);
const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000;
const PATCH_FIELDS = ["title", "notes", "plannedMinutes", "priority"] as const;

type PatchMutation = Extract<SyncMutation, { kind: "patch" }>;
type StoredReceipt = typeof syncMutationReceipts.$inferSelect;
type StoredTaskChange = typeof taskChanges.$inferSelect;
type AppliedMutationResult = {
  mutationId: string;
  status: "applied";
  revision: string | null;
};
type ConflictMutationResult = Extract<SyncMutationResult, { status: "conflict" }>;
type RejectedMutationResult = Extract<SyncMutationResult, { status: "rejected" }>;
type PersistedMutationResult =
  AppliedMutationResult | ConflictMutationResult | RejectedMutationResult;

export interface PlannerSyncPersistence {
  applyMutation(input: {
    ownerId: string;
    mutation: SyncMutation;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult>;
  pullChanges(input: {
    ownerId: string;
    cursor: string | null;
    continuation: SyncContinuation | null;
  }): Promise<{
    changes: SyncChange[];
    cursor: string;
    continuation: SyncContinuation | null;
    hasMore: boolean;
  }>;
}

export interface PlannerSyncContext {
  ownerId: string;
  entitlement: SyncEntitlementView;
  now: Date;
}

export class PlannerSyncCursorError extends Error {
  constructor() {
    super("The synchronization cursor is not valid for this planner.");
    this.name = "PlannerSyncCursorError";
  }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return errorCode(error.cause);
  return undefined;
}

function requestHash(mutation: SyncMutation): string {
  return createHash("sha256").update(JSON.stringify(mutation)).digest("hex");
}

function legacySortKey(positionKey: string): number {
  return Number(BigInt(positionKey)) / LEGACY_SORT_KEY_SCALE;
}

function conflictingPatchFields(task: Task, mutation: PatchMutation): string[] {
  return PATCH_FIELDS.filter((field) => {
    if (!Object.prototype.hasOwnProperty.call(mutation.values, field)) return false;
    const current = task[field];
    const expected = mutation.expected[field];
    const desired = mutation.values[field];
    return current !== expected && current !== desired;
  });
}

function mutationBaseIsValid(mutation: SyncMutation, task: Task): boolean {
  if (mutation.kind === "create" || mutation.baseRevision === null) return false;
  return BigInt(mutation.baseRevision) <= requireTaskRevision(task);
}

function requireTaskRevision(task: Task): bigint {
  if (task.revision === null) {
    throw new Error("Task sync metadata was not reconciled before synchronization.");
  }
  return task.revision;
}

function appliedResult(mutationId: string, revision: bigint): AppliedMutationResult {
  return {
    mutationId,
    status: "applied",
    revision: revision.toString()
  };
}

function rejectedResult(
  mutationId: string,
  reason: RejectedMutationResult["reason"]
): RejectedMutationResult {
  return {
    mutationId,
    status: "rejected",
    reason
  };
}

function conflictResult(
  mutationId: string,
  reason: ConflictMutationResult["reason"],
  fields: string[],
  serverTask: Task | null
): ConflictMutationResult {
  return {
    mutationId,
    status: "conflict",
    reason,
    fields,
    serverTask: serverTask ? serializeSyncTask(serverTask) : null
  };
}

function receiptValues(
  ownerId: string,
  mutation: SyncMutation,
  hash: string,
  result: PersistedMutationResult,
  now: Date
): typeof syncMutationReceipts.$inferInsert {
  return {
    ownerId,
    mutationId: mutation.mutationId,
    clientId: mutation.clientId,
    clientSequence: BigInt(mutation.clientSequence),
    taskId: mutation.taskId,
    mutationKind: mutation.kind,
    requestHash: hash,
    status: result.status,
    reason: result.status === "applied" ? null : result.reason,
    conflictFields: result.status === "conflict" ? result.fields : [],
    appliedRevision:
      result.status === "applied" && result.revision !== null ? BigInt(result.revision) : null,
    createdAt: now
  };
}

function resultFromReceipt(
  receipt: StoredReceipt,
  mutation: SyncMutation,
  serverTask: Task | null
): SyncMutationResult {
  if (receipt.status === "applied") {
    return syncMutationResultSchema.parse({
      mutationId: mutation.mutationId,
      status: "duplicate",
      revision: receipt.appliedRevision?.toString() ?? null
    });
  }

  if (receipt.status === "conflict") {
    return syncMutationResultSchema.parse({
      mutationId: mutation.mutationId,
      status: "conflict",
      reason: receipt.reason,
      fields: receipt.conflictFields,
      serverTask: serverTask ? serializeSyncTask(serverTask) : null
    });
  }

  return syncMutationResultSchema.parse({
    mutationId: mutation.mutationId,
    status: "rejected",
    reason: receipt.reason
  });
}

function createPostgresSyncPersistence(database: Database = getDb()): PlannerSyncPersistence {
  async function applyMutationOnce({
    ownerId,
    mutation,
    canWrite,
    now
  }: {
    ownerId: string;
    mutation: SyncMutation;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult> {
    const hash = requestHash(mutation);

    // The owner advisory lock is the serialization boundary. READ COMMITTED
    // lets a waiter observe the predecessor after that lock is released.
    return database.transaction(
      async (transaction) => {
        await reconcileOwnerTaskChanges(transaction, ownerId, now);
        const [profile] = await transaction
          .select({ userId: profiles.userId })
          .from(profiles)
          .where(eq(profiles.userId, ownerId))
          .limit(1);
        if (!profile) {
          throw new Error("The authenticated planner profile was not found.");
        }

        const loadTask = async (lock = false): Promise<Task | null> => {
          const query = transaction
            .select()
            .from(tasks)
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)));
          const [task] = lock ? await query.for("update").limit(1) : await query.limit(1);
          return task ?? null;
        };

        const latestTaskChange = async (): Promise<StoredTaskChange | null> => {
          const [change] = await transaction
            .select()
            .from(taskChanges)
            .where(and(eq(taskChanges.ownerId, ownerId), eq(taskChanges.taskId, mutation.taskId)))
            .orderBy(desc(taskChanges.revision))
            .limit(1);
          return change ?? null;
        };

        const [receipt] = await transaction
          .select()
          .from(syncMutationReceipts)
          .where(
            and(
              eq(syncMutationReceipts.ownerId, ownerId),
              eq(syncMutationReceipts.mutationId, mutation.mutationId)
            )
          )
          .limit(1);

        if (receipt) {
          if (receipt.requestHash !== hash) {
            return rejectedResult(mutation.mutationId, "invalid");
          }
          return resultFromReceipt(receipt, mutation, await loadTask());
        }

        const storeResult = async (
          result: PersistedMutationResult
        ): Promise<SyncMutationResult> => {
          await transaction
            .insert(syncMutationReceipts)
            .values(receiptValues(ownerId, mutation, hash, result, now));
          return result;
        };

        const commitChange = async (
          changeKind: "upsert" | "delete",
          revision: bigint,
          changedAt: Date,
          result: PersistedMutationResult
        ): Promise<SyncMutationResult> => {
          await recordOwnerTaskChanges(
            transaction,
            ownerId,
            revision,
            [{ taskId: mutation.taskId, changeKind, changedAt }],
            changedAt
          );
          return storeResult(result);
        };

        if (!canWrite) {
          return storeResult(rejectedResult(mutation.mutationId, "read-only"));
        }

        if (mutation.kind === "create") {
          if (mutation.task.id !== mutation.taskId) {
            return storeResult(rejectedResult(mutation.mutationId, "invalid"));
          }

          const current = await loadTask(true);
          if (current || (await latestTaskChange())?.changeKind === "delete") {
            return storeResult(conflictResult(mutation.mutationId, "already-exists", [], current));
          }

          const revision = await allocateOwnerTaskRevision(transaction, ownerId);
          const [created] = await transaction
            .insert(tasks)
            .values({
              id: mutation.task.id,
              ownerId,
              title: mutation.task.title,
              notes: mutation.task.notes,
              plannedMinutes: mutation.task.plannedMinutes,
              priority: mutation.task.priority,
              plannedDate: mutation.task.plannedDate,
              backlogWeekStart: mutation.task.backlogWeekStart,
              positionKey: mutation.task.positionKey,
              sortKey: legacySortKey(mutation.task.positionKey),
              completedAt: null,
              rolloverCount: 0,
              revision,
              createdAt: now,
              updatedAt: now
            })
            .onConflictDoNothing({ target: tasks.id })
            .returning();

          if (!created) {
            return storeResult(conflictResult(mutation.mutationId, "already-exists", [], null));
          }

          return commitChange(
            "upsert",
            revision,
            created.updatedAt,
            appliedResult(mutation.mutationId, revision)
          );
        }

        if (mutation.baseRevision === null) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }

        const current = await loadTask(true);
        if (!current) {
          const deletion = await latestTaskChange();
          if (mutation.kind === "delete" && deletion?.changeKind === "delete") {
            return storeResult(appliedResult(mutation.mutationId, deletion.revision));
          }
          return storeResult(
            deletion?.changeKind === "delete"
              ? conflictResult(mutation.mutationId, "deleted", [], null)
              : rejectedResult(mutation.mutationId, "not-found")
          );
        }

        if (!mutationBaseIsValid(mutation, current)) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }

        if (mutation.kind === "patch") {
          const fields = conflictingPatchFields(current, mutation);
          if (fields.length > 0) {
            return storeResult(
              conflictResult(mutation.mutationId, "changed-field", fields, current)
            );
          }

          const alreadyApplied = PATCH_FIELDS.every(
            (field) =>
              !Object.prototype.hasOwnProperty.call(mutation.values, field) ||
              current[field] === mutation.values[field]
          );
          if (alreadyApplied) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          const revision = await allocateOwnerTaskRevision(transaction, ownerId);
          const [updated] = await transaction
            .update(tasks)
            .set({
              ...mutation.values,
              revision,
              updatedAt: now
            })
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)))
            .returning();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return commitChange(
            "upsert",
            revision,
            updated.updatedAt,
            appliedResult(mutation.mutationId, revision)
          );
        }

        if (mutation.kind === "set-completion") {
          const currentCompleted = current.completedAt !== null;
          if (currentCompleted === mutation.completed) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          const revision = await allocateOwnerTaskRevision(transaction, ownerId);
          const [updated] = await transaction
            .update(tasks)
            .set({
              completedAt: mutation.completed ? now : null,
              revision,
              updatedAt: now
            })
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)))
            .returning();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return commitChange(
            "upsert",
            revision,
            updated.updatedAt,
            appliedResult(mutation.mutationId, revision)
          );
        }

        if (mutation.kind === "place") {
          if (
            current.plannedDate === mutation.plannedDate &&
            current.backlogWeekStart === mutation.backlogWeekStart &&
            current.positionKey === mutation.positionKey
          ) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          const revision = await allocateOwnerTaskRevision(transaction, ownerId);
          const [updated] = await transaction
            .update(tasks)
            .set({
              plannedDate: mutation.plannedDate,
              backlogWeekStart: mutation.backlogWeekStart,
              positionKey: mutation.positionKey,
              sortKey: legacySortKey(mutation.positionKey),
              revision,
              updatedAt: now
            })
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)))
            .returning();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return commitChange(
            "upsert",
            revision,
            updated.updatedAt,
            appliedResult(mutation.mutationId, revision)
          );
        }

        const revision = await allocateOwnerTaskRevision(transaction, ownerId);
        const [deleted] = await transaction
          .delete(tasks)
          .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)))
          .returning({ id: tasks.id });
        if (!deleted) throw new Error("The task disappeared during synchronization.");

        return commitChange("delete", revision, now, appliedResult(mutation.mutationId, revision));
      },
      {
        isolationLevel: "read committed",
        accessMode: "read write"
      }
    );
  }

  return {
    async applyMutation(input) {
      for (let attempt = 0; attempt < TRANSACTION_RETRY_LIMIT; attempt += 1) {
        try {
          return await applyMutationOnce(input);
        } catch (error) {
          if (
            !TRANSACTION_CONFLICT_CODES.has(errorCode(error) ?? "") ||
            attempt === TRANSACTION_RETRY_LIMIT - 1
          ) {
            throw error;
          }
        }
      }
      throw new Error("The synchronization transaction could not be completed.");
    },

    async pullChanges({ ownerId, cursor, continuation }) {
      return database.transaction(
        async (transaction) => {
          await reconcileOwnerTaskChanges(transaction, ownerId);
          const [profile] = await transaction
            .select({ userId: profiles.userId })
            .from(profiles)
            .where(eq(profiles.userId, ownerId))
            .limit(1);
          if (!profile) {
            throw new Error("The authenticated planner profile was not found.");
          }

          const [head] = await transaction
            .select({ revision: taskChanges.revision })
            .from(taskChanges)
            .where(eq(taskChanges.ownerId, ownerId))
            .orderBy(desc(taskChanges.revision))
            .limit(1);
          const ownerHeadRevision = head?.revision ?? 0n;
          const afterRevision = BigInt(cursor ?? "0");
          if (afterRevision > ownerHeadRevision) throw new PlannerSyncCursorError();

          let groupRevision: bigint | null = null;
          let afterTaskId: string | null = null;
          if (continuation) {
            groupRevision = BigInt(continuation.revision);
            afterTaskId = continuation.afterTaskId;
            if (groupRevision <= afterRevision || groupRevision > ownerHeadRevision) {
              throw new PlannerSyncCursorError();
            }
            const [anchor] = await transaction
              .select({ taskId: taskChanges.taskId })
              .from(taskChanges)
              .where(
                and(
                  eq(taskChanges.ownerId, ownerId),
                  eq(taskChanges.revision, groupRevision),
                  eq(taskChanges.taskId, afterTaskId)
                )
              )
              .limit(1);
            if (!anchor) throw new PlannerSyncCursorError();
          }

          const rows = continuation
            ? await transaction
                .select()
                .from(taskChanges)
                .where(
                  and(
                    eq(taskChanges.ownerId, ownerId),
                    eq(taskChanges.revision, groupRevision!),
                    gt(taskChanges.taskId, afterTaskId!)
                  )
                )
                .orderBy(asc(taskChanges.taskId))
                .limit(PLANNER_SYNC_CHANGE_LIMIT + 1)
            : await transaction
                .select()
                .from(taskChanges)
                .where(
                  and(eq(taskChanges.ownerId, ownerId), gt(taskChanges.revision, afterRevision))
                )
                .orderBy(asc(taskChanges.revision), asc(taskChanges.taskId))
                .limit(PLANNER_SYNC_CHANGE_LIMIT + 1);

          if (rows.length === 0 && continuation === null) {
            return {
              changes: [],
              cursor: ownerHeadRevision.toString(),
              continuation: null,
              hasMore: false
            };
          }
          if (rows.length === 0) throw new PlannerSyncCursorError();

          const page = rows.slice(0, PLANNER_SYNC_CHANGE_LIMIT);
          const pageRevision = page.at(-1)!.revision;
          const overflow = rows.at(PLANNER_SYNC_CHANGE_LIMIT);
          const groupHasMore = overflow?.revision === pageRevision;
          const nextContinuation = groupHasMore
            ? {
                revision: pageRevision.toString(),
                afterTaskId: page.at(-1)!.taskId
              }
            : null;
          const pageCursor = groupHasMore ? afterRevision : pageRevision;
          const latestByTask = new Map<string, StoredTaskChange>();
          for (const change of page) latestByTask.set(change.taskId, change);

          const taskIds = [...latestByTask.keys()];
          const currentTasks =
            taskIds.length === 0
              ? []
              : await transaction
                  .select()
                  .from(tasks)
                  .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, taskIds)));
          const currentById = new Map(currentTasks.map((task) => [task.id, task]));

          const changes: SyncChange[] = [];
          for (const change of latestByTask.values()) {
            if (change.changeKind === "delete") {
              changes.push({
                kind: "delete",
                revision: change.revision.toString(),
                taskId: change.taskId
              });
              continue;
            }

            const task = currentById.get(change.taskId);
            if (!task) continue;
            const revision = requireTaskRevision(task);
            if (revision !== change.revision) continue;
            changes.push({
              kind: "upsert",
              revision: revision.toString(),
              task: serializeSyncTask(task)
            });
          }
          changes.sort((left, right) => {
            const revisionOrder =
              BigInt(left.revision) < BigInt(right.revision)
                ? -1
                : BigInt(left.revision) > BigInt(right.revision)
                  ? 1
                  : 0;
            if (revisionOrder !== 0) return revisionOrder;

            const leftTaskId = left.kind === "upsert" ? left.task.id : left.taskId;
            const rightTaskId = right.kind === "upsert" ? right.task.id : right.taskId;
            return leftTaskId.localeCompare(rightTaskId);
          });

          return {
            changes,
            cursor: pageCursor.toString(),
            continuation: nextContinuation,
            hasMore: nextContinuation !== null || pageCursor < ownerHeadRevision
          };
        },
        {
          isolationLevel: "read committed",
          accessMode: "read write"
        }
      );
    }
  };
}

export async function syncPlanner(
  context: PlannerSyncContext,
  request: PlannerSyncRequest,
  persistence: PlannerSyncPersistence = createPostgresSyncPersistence()
): Promise<PlannerSyncResponse> {
  const results: SyncMutationResult[] = [];
  for (const mutation of request.mutations) {
    results.push(
      await persistence.applyMutation({
        ownerId: context.ownerId,
        mutation,
        canWrite: context.entitlement.canWrite,
        now: context.now
      })
    );
  }

  const pull = await persistence.pullChanges({
    ownerId: context.ownerId,
    cursor: request.cursor,
    continuation: request.continuation
  });

  return plannerSyncResponseSchema.parse({
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results,
    changes: pull.changes,
    cursor: pull.cursor,
    continuation: pull.continuation,
    hasMore: pull.hasMore,
    serverNow: context.now.toISOString(),
    entitlement: context.entitlement
  });
}

export { createPostgresSyncPersistence };
