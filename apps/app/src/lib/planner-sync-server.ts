import { createHash } from "node:crypto";

import {
  ApplicationError,
  createTaskInputSchema as canonicalCreateTaskInputSchema,
  setTaskDueInputSchema as canonicalSetTaskDueInputSchema
} from "@uredan/application";
import {
  createTaskAttachmentRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  createTaskStatusRepository,
  createTaskWorkSessionRepository,
  getDb,
  listOwnerChanges,
  lockTaskSyncOwner,
  ownerChangeExists,
  profiles,
  readOwnerRevisionAnchorChange,
  readOwnerTaskSyncPosition,
  reconcileOwnerTaskChanges,
  syncClientReceiptHorizons,
  syncMutationReceipts,
  taskChanges,
  taskTrash,
  tasks,
  TaskConflictError,
  type Database,
  type OwnerChange,
  type OwnerChangePosition,
  type OwnerRevisionAnchorChange,
  type Task,
  type TaskRepositoryDatabase,
  type TaskView
} from "@uredan/db";
import { and, desc, eq, sql } from "drizzle-orm";

import {
  PLANNER_SYNC_CHANGE_LIMIT,
  PLANNER_SYNC_CLIENT_REVISION,
  PLANNER_SYNC_ENTITY_CLIENT_REVISION,
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncResponseSchema,
  SYNC_CONTINUATION_ENTITY_TASK_ID,
  SYNC_MUTATION_KINDS,
  syncMutationReceiptIdentitySchema,
  syncMutationResultSchema,
  syncMutationSchema,
  type PlannerSyncRequestEnvelope,
  type PlannerSyncResponse,
  type SyncChange,
  type SyncContinuation,
  type SyncMutation,
  type SyncMutationResult,
  type SyncTask
} from "./planner-sync-protocol";
import { createAdvancedBrowserTaskApplication } from "./advanced-task-system-server";
import {
  createAdvancedRepositories,
  createAdvancedTaskPersistencePort
} from "./advanced-task-persistence";
import { createBrowserTaskApplication } from "./task-application-server";
import type { TaskSystemContext } from "./task-system-server";
import {
  serializeSyncTask,
  serializeSyncTasksWithMetadata,
  type SyncEntitlementView
} from "./planner-server";
import { createTaskReminderRepository } from "./reminder-wakeup";

const TRANSACTION_RETRY_LIMIT = 3;
const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);
const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000;
const PATCH_FIELDS = [
  "title",
  "notes",
  "plannedMinutes",
  "plannedStartMinutes",
  "priority"
] as const;

type PatchMutation = Extract<SyncMutation, { kind: "patch" }>;
type CreateMutation = Extract<SyncMutation, { kind: "create" }>;
type StoredReceipt = typeof syncMutationReceipts.$inferSelect;
type StoredTaskChange = typeof taskChanges.$inferSelect;
type StoredOwnerTaskChange = Extract<OwnerChange, { source: "task" }>;
type AppliedMutationResult = {
  mutationId: string;
  status: "applied";
  revision: string | null;
};
type ConflictMutationResult = Extract<SyncMutationResult, { status: "conflict" }>;
type RejectedMutationResult = Extract<SyncMutationResult, { status: "rejected" }>;
type PersistedMutationResult =
  AppliedMutationResult | ConflictMutationResult | RejectedMutationResult;
type LegacyReceiptMutationKind = "create" | "delete" | "patch" | "place" | "set-completion";

const LEGACY_RECEIPT_MUTATION_KIND = {
  create: "create",
  patch: "patch",
  "set-completion": "set-completion",
  "correct-completed-timeline": "patch",
  place: "place",
  "assign-list": "patch",
  "set-labels": "patch",
  delete: "delete"
} as const satisfies Record<SyncMutation["kind"], LegacyReceiptMutationKind>;

export interface PlannerSyncPersistence {
  applyMutation(input: {
    ownerId: string;
    mutation: SyncMutation;
    /** The item exactly as the client sent it, before schema defaults. */
    rawMutation: unknown;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult>;
  /**
   * Settles one uploaded mutation that this server cannot validate. A true
   * duplicate of an earlier receipt replays that receipt. Otherwise the item
   * receives a durable `rejected/invalid` receipt without touching tasks, or,
   * with `deferWithoutReceipt`, stays unsettled (`null`) and stores nothing.
   */
  settleInvalidMutation(input: {
    ownerId: string;
    rawMutation: { mutationId: string };
    now: Date;
    /** The client is newer than this server, so the item may be valid later. */
    deferWithoutReceipt?: boolean;
  }): Promise<SyncMutationResult | null>;
  pullChanges(input: {
    ownerId: string;
    cursor: string | null;
    /** The client's anchor for `cursor`; a mismatch means another history. */
    cursorAnchor?: string | null;
    continuation: SyncContinuation | null;
    recurrencePreviewToday: string;
    /**
     * Runs before any pull that does more than answer an up-to-date cursor, so
     * only costly pulls count against a limit. A rejection propagates as is.
     */
    admitCostlyPull?: () => Promise<void>;
  }): Promise<{
    changes: SyncChange[];
    cursor: string;
    /** Anchor of the returned cursor, or null at revision zero. */
    cursorAnchor?: string | null;
    continuation: SyncContinuation | null;
    hasMore: boolean;
  }>;
}

export type PlannerSyncOutcome = {
  response: PlannerSyncResponse;
  /** Sent as a header so that strict revision-1 response parsers never see it. */
  cursorAnchor: string | null;
};

export class PlannerSyncExecutionError extends Error {
  readonly phase: "mutation" | "pull" | "response";
  readonly mutationIndex: number | null;
  readonly mutationKind: SyncMutation["kind"] | null;

  constructor(input: {
    cause: unknown;
    phase: "mutation" | "pull" | "response";
    mutationIndex?: number;
    mutationKind?: SyncMutation["kind"] | null;
  }) {
    super("Planner synchronization failed.", { cause: input.cause });
    this.name = "PlannerSyncExecutionError";
    this.phase = input.phase;
    this.mutationIndex = input.mutationIndex ?? null;
    this.mutationKind = input.mutationKind ?? null;
  }
}

export interface PlannerSyncContext {
  ownerId: string;
  entitlement: SyncEntitlementView;
  now: Date;
  localToday: string;
  /** Validated anchor of the request cursor, when the client sent one. */
  cursorAnchor?: string | null;
  /** The client's `x-uredan-sync-client` protocol revision; 1 when absent. */
  clientRevision?: number;
  /** Admission check for a pull that is not an up-to-date poll, such as a rate limit. */
  admitCostlyPull?: () => Promise<void>;
}

/** Wraps an admission rejection so the route sees the original error, not a pull failure. */
class PlannerSyncAdmissionError extends Error {
  constructor(cause: unknown) {
    super("The synchronization pull was not admitted.", { cause });
    this.name = "PlannerSyncAdmissionError";
  }
}

/**
 * Snapshot continuations carry their revision offset by 2^62. A pre-amendment
 * server validates a continuation as a revision group no newer than the owner
 * head, so it answers this one with `cursor-reset` instead of completing the
 * replica's initial snapshot from one revision's rows. Real revisions stay far
 * below the offset, and offset plus revision stays within BIGINT.
 */
export const PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET = 1n << 62n;

export function snapshotContinuationRevision(revision: bigint): string {
  return (PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET + revision).toString();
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

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Deterministic JSON with sorted object keys; `undefined` members are omitted like JSON. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const entries = Object.keys(value)
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .sort()
    .map(
      (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`
    );
  return `{${entries.join(",")}}`;
}

/**
 * Receipt identity of what the client sent. It is computed before parsing, so
 * a later schema default, preprocessing step, or validation change cannot turn
 * a true duplicate into a different request.
 */
export function canonicalMutationRequestHash(rawMutation: unknown): string {
  return sha256(`uredan-sync-mutation:v1:${canonicalJson(rawMutation)}`);
}

/** The pre-canonical receipt hash: the parsed mutation under this build's schema. */
export function legacyMutationRequestHash(mutation: SyncMutation): string {
  return sha256(JSON.stringify(mutation));
}

type MutationRequestHashes = { canonical: string; legacy: string | null };

/**
 * A replay is the same request when either identity matches. The canonical
 * hash survives a later schema change; an equal legacy hash means an identical
 * parsed effect, even if a later build changed the request's wire form. Older
 * receipts carry only the legacy hash. The two hashes use different inputs,
 * so one can never equal the other by accident.
 */
export function receiptMatchesRequest(
  receipt: Pick<StoredReceipt, "requestHash" | "canonicalRequestHash">,
  hashes: MutationRequestHashes
): boolean {
  if (receipt.canonicalRequestHash && receipt.canonicalRequestHash === hashes.canonical) {
    return true;
  }
  return hashes.legacy !== null && receipt.requestHash === hashes.legacy;
}

const RECEIPT_KIND_TOKEN = /^[a-z][a-z0-9-]{0,39}$/;

function knownMutationKind(value: unknown): SyncMutation["kind"] | null {
  return typeof value === "string" && (SYNC_MUTATION_KINDS as readonly string[]).includes(value)
    ? (value as SyncMutation["kind"])
    : null;
}

/**
 * Identity of the first change recorded at a revision, in pull order: task
 * rows by task ID come before entity rows by kind and ID (ADR 0055). Change
 * rows are immutable, so the same revision in the same history always has
 * this anchor. A task row keeps the original format, so every stored anchor
 * stays valid; an entity row also contributes its kind, under a separate
 * `entity` segment that no task ID can produce.
 */
export function plannerSyncCursorAnchor(change: OwnerRevisionAnchorChange): string {
  const identity =
    "taskId" in change
      ? `${change.revision}:${change.taskId}`
      : `${change.revision}:entity:${change.entityKind}:${change.entityId}`;
  return sha256(
    `uredan-sync-cursor:v1:${identity}:${change.changeKind}:${change.changedAt.toISOString()}`
  ).slice(0, 32);
}

/**
 * Entity kinds this release serves to clients that ask for them. Release A of
 * ADR 0055 reads the union change log but serves no entity rows, so every
 * pull reads task rows only.
 */
const SERVED_ENTITY_KINDS: readonly string[] = [];

function continuationPosition(continuation: SyncContinuation): OwnerChangePosition {
  const revision = BigInt(continuation.revision);
  return continuation.afterEntity
    ? { revision, afterEntity: continuation.afterEntity }
    : { revision, afterTaskId: continuation.afterTaskId };
}

/** The continuation that resumes a revision group after `change`. */
function continuationAfter(change: OwnerChange): SyncContinuation {
  return change.source === "task"
    ? { revision: change.revision.toString(), afterTaskId: change.taskId }
    : {
        revision: change.revision.toString(),
        afterTaskId: SYNC_CONTINUATION_ENTITY_TASK_ID,
        afterEntity: { kind: change.entityKind, id: change.entityId }
      };
}

function legacySortKey(positionKey: string): number {
  return Number(BigInt(positionKey)) / LEGACY_SORT_KEY_SCALE;
}

export function canonicalSyncCreateInput(mutation: CreateMutation) {
  const result = canonicalCreateTaskInputSchema.safeParse({
    mutationId: mutation.mutationId,
    taskId: mutation.task.id,
    title: mutation.task.title,
    notes: mutation.task.notes,
    plannedMinutes: mutation.task.plannedMinutes,
    priority: mutation.task.priority,
    organization: { kind: "braindump" },
    placement:
      mutation.task.plannedDate !== null
        ? { kind: "planned_day", date: mutation.task.plannedDate }
        : mutation.task.backlogWeekStart !== null
          ? {
              kind: "weekly_backlog",
              weekStart: mutation.task.backlogWeekStart
            }
          : { kind: "none" },
    due: mutation.task.dueDate
      ? {
          date: mutation.task.dueDate,
          time: mutation.task.dueTime
        }
      : null
  });
  return result.success ? result.data : null;
}

export function canonicalSyncSetDueInput(input: {
  mutationId: string;
  taskId: string;
  expectedVersion: number;
  dueDate: string;
  dueTime: string | null;
}) {
  return canonicalSetTaskDueInputSchema.parse({
    mutationId: input.mutationId,
    taskId: input.taskId,
    expectedVersion: input.expectedVersion,
    due: { date: input.dueDate, time: input.dueTime }
  });
}

function createCanonicalSyncApplication(
  database: TaskRepositoryDatabase,
  ownerId: string,
  now: Date,
  timezone: string
) {
  const repositoriesFor = (taskDatabase: TaskRepositoryDatabase) => ({
    taskRepository: createTaskRepository(taskDatabase),
    taskAttachmentRepository: createTaskAttachmentRepository(taskDatabase),
    taskListRepository: createTaskListRepository(taskDatabase),
    taskChecklistRepository: createTaskChecklistRepository(taskDatabase),
    taskLabelRepository: createTaskLabelRepository(taskDatabase),
    taskRecurrenceRepository: createTaskRecurrenceRepository(taskDatabase),
    taskReminderRepository: createTaskReminderRepository(taskDatabase)
  });
  const repositories = repositoriesFor(database);
  const mutationReceiptRepository = {
    async get() {
      return null;
    },
    async record() {
      throw new Error("Sync uses its protocol receipt instead of a browser mutation receipt.");
    },
    async executeOnce(
      receiptOwnerId: string,
      _input: unknown,
      mutation: (transaction: TaskRepositoryDatabase) => Promise<unknown>
    ) {
      if (receiptOwnerId !== ownerId) {
        throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
      }
      return {
        replayed: false,
        result: await mutation(database)
      };
    }
  } as TaskSystemContext["mutationReceiptRepository"];
  return createBrowserTaskApplication(
    {
      ownerId,
      today: now.toISOString().slice(0, 10),
      now,
      ...repositories,
      mutationReceiptRepository,
      repositoriesFor
    },
    {
      profiles: {
        async ensure({ ownerId: requestedOwnerId }) {
          if (requestedOwnerId !== ownerId) {
            throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
          }
          return canonicalSyncTaskProfile(timezone);
        }
      }
    }
  );
}

export function canonicalSyncTaskProfile(timezone: string) {
  return {
    timezone,
    workingHoursStartMinutes: 540,
    workingHoursEndMinutes: 1020,
    planningIncrementMinutes: 5,
    dailyCapacityMinutes: 360,
    automaticDurationEnabled: true
  };
}

function createCanonicalAdvancedSyncApplication(
  database: TaskRepositoryDatabase,
  ownerId: string,
  now: Date,
  timezone: string
) {
  const repositories = createAdvancedRepositories(database);
  const port = createAdvancedTaskPersistencePort({
    getRepositories: () => repositories,
    repositoriesFor: createAdvancedRepositories
  });
  return createAdvancedBrowserTaskApplication(
    {
      ownerId,
      today: now.toISOString().slice(0, 10),
      timezone,
      now: now.toISOString()
    },
    {
      port,
      executeIdempotently: async (input, mutation) => {
        if (input.ownerId !== ownerId) {
          throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
        }
        return mutation();
      }
    }
  );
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

function metadataConflictResult(
  mutationId: string,
  reason: ConflictMutationResult["reason"],
  fields: string[],
  serverTask: SyncTask | null
): ConflictMutationResult {
  return {
    mutationId,
    status: "conflict",
    reason,
    fields,
    serverTask
  };
}

function receiptValues(
  ownerId: string,
  mutation: SyncMutation,
  hashes: MutationRequestHashes,
  result: PersistedMutationResult,
  now: Date
): typeof syncMutationReceipts.$inferInsert {
  return {
    ownerId,
    mutationId: mutation.mutationId,
    clientId: mutation.clientId,
    clientSequence: BigInt(mutation.clientSequence),
    taskId: mutation.taskId,
    mutationKind: LEGACY_RECEIPT_MUTATION_KIND[mutation.kind],
    protocolMutationKind: mutation.kind,
    // A rollback-compatible server compares the legacy hash.
    requestHash: hashes.legacy ?? hashes.canonical,
    canonicalRequestHash: hashes.canonical,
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
  mutationId: string,
  serverTask: Task | null
): SyncMutationResult {
  if (receipt.status === "applied") {
    return syncMutationResultSchema.parse({
      mutationId,
      status: "duplicate",
      revision: receipt.appliedRevision?.toString() ?? null
    });
  }

  if (receipt.status === "conflict") {
    return syncMutationResultSchema.parse({
      mutationId,
      status: "conflict",
      reason: receipt.reason,
      fields: receipt.conflictFields,
      serverTask: serverTask ? serializeSyncTask(serverTask) : null
    });
  }

  return syncMutationResultSchema.parse({
    mutationId,
    status: "rejected",
    reason: receipt.reason
  });
}

async function loadActiveTask(
  transaction: TaskRepositoryDatabase,
  ownerId: string,
  taskId: string,
  lock = false
): Promise<Task | null> {
  const query = transaction
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        eq(tasks.id, taskId),
        sql`not exists (
          select 1
          from ${taskTrash}
          where ${taskTrash.taskId} = ${tasks.id}
            and ${taskTrash.ownerId} = ${ownerId}
        )`
      )
    );
  const [task] = lock ? await query.for("update").limit(1) : await query.limit(1);
  return task ?? null;
}

/**
 * Where the mutation's sequence sits against its client's receipt horizon:
 * `pruned` means a receipt for it existed and expired, so the mutation was
 * settled once already; `unreceived` means the sequence is below the horizon
 * but never had a receipt (for example a change set aside before upload and
 * restored now), so it applies normally; `open` means it is above the horizon.
 */
async function receiptHorizonState(
  transaction: TaskRepositoryDatabase,
  ownerId: string,
  mutation: Pick<SyncMutation, "clientId" | "clientSequence">
): Promise<"open" | "pruned" | "unreceived"> {
  const sequence = BigInt(mutation.clientSequence);
  const [horizon] = await transaction
    .select({
      prunedThroughSequence: syncClientReceiptHorizons.prunedThroughSequence,
      unreceived: sql<boolean>`coalesce(${sequence.toString()}::bigint = any(${syncClientReceiptHorizons.unreceivedSequences}), false)`
    })
    .from(syncClientReceiptHorizons)
    .where(
      and(
        eq(syncClientReceiptHorizons.ownerId, ownerId),
        eq(syncClientReceiptHorizons.clientId, mutation.clientId)
      )
    )
    .limit(1);
  if (!horizon || sequence > horizon.prunedThroughSequence) return "open";
  return horizon.unreceived ? "unreceived" : "pruned";
}

/** A sequence that now has a receipt is no longer a never-received gap. */
async function forgetUnreceivedSequence(
  transaction: TaskRepositoryDatabase,
  ownerId: string,
  clientId: string,
  clientSequence: string
): Promise<void> {
  await transaction
    .update(syncClientReceiptHorizons)
    .set({
      unreceivedSequences: sql`array_remove(${syncClientReceiptHorizons.unreceivedSequences}, ${clientSequence}::bigint)`
    })
    .where(
      and(
        eq(syncClientReceiptHorizons.ownerId, ownerId),
        eq(syncClientReceiptHorizons.clientId, clientId),
        sql`${clientSequence}::bigint = any(${syncClientReceiptHorizons.unreceivedSequences})`
      )
    );
}

function createPostgresSyncPersistence(database: Database = getDb()): PlannerSyncPersistence {
  async function applyMutationOnce({
    ownerId,
    mutation,
    rawMutation,
    canWrite,
    now
  }: {
    ownerId: string;
    mutation: SyncMutation;
    rawMutation: unknown;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult> {
    const hashes: MutationRequestHashes = {
      canonical: canonicalMutationRequestHash(rawMutation),
      legacy: legacyMutationRequestHash(mutation)
    };

    // The owner advisory lock is the serialization boundary. READ COMMITTED
    // lets a waiter observe the predecessor after that lock is released.
    // Every writer records its own change, so no reconciliation runs here
    // (ADR 0010, 2026-11-08 amendment).
    return database.transaction(
      async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        const [profile] = await transaction
          .select({ userId: profiles.userId, timezone: profiles.timezone })
          .from(profiles)
          .where(eq(profiles.userId, ownerId))
          .limit(1);
        if (!profile) {
          throw new Error("The authenticated planner profile was not found.");
        }

        const loadTask = async (lock = false): Promise<Task | null> =>
          loadActiveTask(transaction, ownerId, mutation.taskId, lock);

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
          if (!receiptMatchesRequest(receipt, hashes)) {
            return rejectedResult(mutation.mutationId, "invalid");
          }
          return resultFromReceipt(receipt, mutation.mutationId, await loadTask());
        }

        // Receipts expire. A mutation at or below this client's pruned
        // sequence was settled once already, so applying it again could repeat
        // a stale effect such as an old placement or completion. The lookup
        // follows the receipt lookup under the owner lock, which the pruner
        // also holds, so it cannot miss both a receipt and its horizon.
        const horizonState = await receiptHorizonState(transaction, ownerId, mutation);
        const storeResult = async (
          result: PersistedMutationResult
        ): Promise<SyncMutationResult> => {
          await transaction
            .insert(syncMutationReceipts)
            .values(receiptValues(ownerId, mutation, hashes, result, now));
          if (horizonState === "unreceived") {
            await forgetUnreceivedSequence(
              transaction,
              ownerId,
              mutation.clientId,
              mutation.clientSequence
            );
          }
          return result;
        };
        if (horizonState === "pruned") {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }

        if (!canWrite) {
          return storeResult(rejectedResult(mutation.mutationId, "read-only"));
        }

        const canonical = createCanonicalSyncApplication(
          transaction,
          ownerId,
          now,
          profile.timezone
        );
        const advanced = createCanonicalAdvancedSyncApplication(
          transaction,
          ownerId,
          now,
          profile.timezone
        );
        const canonicalTaskRepository = createTaskRepository(transaction);
        const currentTaskView = async (includeTrash = false) =>
          includeTrash
            ? canonicalTaskRepository.getByIdIncludingTrash(ownerId, mutation.taskId)
            : canonicalTaskRepository.getById(ownerId, mutation.taskId);
        const currentSyncTask = async () => {
          const task = await currentTaskView();
          if (!task) return null;
          return (
            await serializeSyncTasksWithMetadata(ownerId, [task], {
              checklist: createTaskChecklistRepository(transaction),
              labels: createTaskLabelRepository(transaction),
              recurrence: createTaskRecurrenceRepository(transaction),
              reminders: createTaskReminderRepository(transaction),
              attachments: createTaskAttachmentRepository(transaction),
              statuses: createTaskStatusRepository(transaction),
              workSessions: createTaskWorkSessionRepository(transaction)
            })
          )[0]!;
        };
        const canonicalConflict = async (
          error: unknown,
          fields: string[],
          includeMetadata = false
        ): Promise<SyncMutationResult | null> => {
          if (error instanceof ApplicationError) {
            if (error.code === "INVALID_INPUT") {
              return storeResult(rejectedResult(mutation.mutationId, "invalid"));
            }
            if (error.code === "NOT_FOUND") {
              const deletion = await latestTaskChange();
              return storeResult(
                deletion?.changeKind === "delete"
                  ? conflictResult(mutation.mutationId, "deleted", [], null)
                  : rejectedResult(mutation.mutationId, "not-found")
              );
            }
            if (error.code === "CONFLICT") {
              const metadataTask = includeMetadata ? await currentSyncTask() : null;
              return storeResult(
                metadataTask
                  ? metadataConflictResult(
                      mutation.mutationId,
                      "changed-field",
                      fields,
                      metadataTask
                    )
                  : conflictResult(mutation.mutationId, "changed-field", fields, await loadTask())
              );
            }
            return null;
          }
          if (error instanceof TaskConflictError) {
            const metadataTask = includeMetadata ? await currentSyncTask() : null;
            return storeResult(
              metadataTask
                ? metadataConflictResult(mutation.mutationId, "changed-field", fields, metadataTask)
                : conflictResult(mutation.mutationId, "changed-field", fields, await loadTask())
            );
          }
          return null;
        };

        if (mutation.kind === "create") {
          if (mutation.task.id !== mutation.taskId) {
            return storeResult(rejectedResult(mutation.mutationId, "invalid"));
          }
          const canonicalInput = canonicalSyncCreateInput(mutation);
          if (!canonicalInput) {
            return storeResult(rejectedResult(mutation.mutationId, "invalid"));
          }

          const current = await loadTask(true);
          if (current || (await latestTaskChange())?.changeKind === "delete") {
            return storeResult(conflictResult(mutation.mutationId, "already-exists", [], current));
          }

          try {
            await canonical.application.create(canonical.principal, canonicalInput);
          } catch (error) {
            if (error instanceof TaskConflictError || error instanceof ApplicationError) {
              if (error instanceof ApplicationError && error.code !== "CONFLICT") {
                if (error.code === "INVALID_INPUT") {
                  return storeResult(rejectedResult(mutation.mutationId, "invalid"));
                }
                if (error.code !== "NOT_FOUND") throw error;
              }
              return storeResult(conflictResult(mutation.mutationId, "already-exists", [], null));
            }
            throw error;
          }
          const created = await currentTaskView();
          if (!created || created.revision === null) {
            throw new Error("Canonical task creation did not allocate a sync revision.");
          }
          const sortKey = legacySortKey(mutation.task.positionKey);
          if (created.positionKey !== mutation.task.positionKey || created.sortKey !== sortKey) {
            await transaction
              .update(tasks)
              .set({ positionKey: mutation.task.positionKey, sortKey })
              .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, created.id)));
          }
          return storeResult(appliedResult(mutation.mutationId, created.revision));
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

        if (mutation.kind === "assign-list") {
          const currentView = await currentSyncTask();
          if (!currentView) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
          if (currentView.listId === mutation.listId) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }
          if (currentView.listId !== mutation.previousListId) {
            return storeResult(
              metadataConflictResult(mutation.mutationId, "changed-field", ["listId"], currentView)
            );
          }
          try {
            await canonical.application.assignOrganization(canonical.principal, {
              mutationId: mutation.mutationId,
              taskIds: [mutation.taskId],
              organization:
                mutation.listId === null
                  ? { kind: "braindump" }
                  : { kind: "list", listId: mutation.listId },
              expectedVersions: { [mutation.taskId]: current.version ?? 0 },
              ...(mutation.listId === null
                ? {}
                : { expectedListVersion: mutation.expectedListVersion })
            });
          } catch (error) {
            const result = await canonicalConflict(error, ["listId"], true);
            if (result) return result;
            throw error;
          }
          const updated = await currentTaskView();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
        }

        if (mutation.kind === "set-labels") {
          const currentView = await currentSyncTask();
          if (!currentView) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
          const currentLabelIds = currentView.labels.map(({ id }) => id).sort();
          const previousLabelIds = [...mutation.previousLabelIds].sort();
          const nextLabelIds = mutation.labels.map(({ id }) => id).sort();
          if (JSON.stringify(currentLabelIds) === JSON.stringify(nextLabelIds)) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }
          if (JSON.stringify(currentLabelIds) !== JSON.stringify(previousLabelIds)) {
            return storeResult(
              metadataConflictResult(mutation.mutationId, "changed-field", ["labels"], currentView)
            );
          }
          try {
            await advanced.application.assignLabels(advanced.principal, {
              idempotencyKey: mutation.mutationId,
              taskId: mutation.taskId,
              expectedTaskVersion: current.version ?? 0,
              labelIds: mutation.labels.map(({ id }) => id)
            });
          } catch (error) {
            const result = await canonicalConflict(error, ["labels"], true);
            if (result) return result;
            throw error;
          }
          const updated = await currentTaskView();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
        }

        if (mutation.kind === "patch") {
          const currentView =
            mutation.values.dueDate === undefined ? null : await currentSyncTask();
          const fields =
            mutation.values.dueDate === undefined
              ? conflictingPatchFields(current, mutation)
              : currentView &&
                  (currentView.dueDate !== mutation.expected.dueDate ||
                    currentView.dueTime !== mutation.expected.dueTime) &&
                  (currentView.dueDate !== mutation.values.dueDate ||
                    currentView.dueTime !== mutation.values.dueTime)
                ? ["dueDate", "dueTime"]
                : [];
          if (fields.length > 0) {
            return storeResult(
              currentView
                ? metadataConflictResult(mutation.mutationId, "changed-field", fields, currentView)
                : conflictResult(mutation.mutationId, "changed-field", fields, current)
            );
          }

          const alreadyApplied =
            mutation.values.dueDate === undefined
              ? PATCH_FIELDS.every(
                  (field) =>
                    !Object.prototype.hasOwnProperty.call(mutation.values, field) ||
                    current[field] === mutation.values[field]
                )
              : currentView?.dueDate === mutation.values.dueDate &&
                currentView.dueTime === mutation.values.dueTime;
          if (alreadyApplied) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          try {
            if (mutation.values.dueDate !== undefined) {
              if (mutation.values.dueDate === null) {
                await canonical.application.clearDue(canonical.principal, {
                  mutationId: mutation.mutationId,
                  taskId: mutation.taskId,
                  expectedVersion: current.version ?? 0
                });
              } else {
                await canonical.application.setDue(
                  canonical.principal,
                  canonicalSyncSetDueInput({
                    mutationId: mutation.mutationId,
                    taskId: mutation.taskId,
                    expectedVersion: current.version ?? 0,
                    dueDate: mutation.values.dueDate,
                    dueTime: mutation.values.dueTime ?? null
                  })
                );
              }
            } else if (mutation.values.plannedStartMinutes !== undefined) {
              await canonical.application.setTimeline(canonical.principal, {
                mutationId: mutation.mutationId,
                taskId: mutation.taskId,
                expectedVersion: current.version ?? 0,
                plannedStartMinutes: mutation.values.plannedStartMinutes
              });
            } else {
              const { dueDate: _dueDate, dueTime: _dueTime, ...updateValues } = mutation.values;
              await canonical.application.update(canonical.principal, {
                mutationId: mutation.mutationId,
                taskId: mutation.taskId,
                expectedVersion: current.version ?? 0,
                changes: updateValues
              });
            }
          } catch (error) {
            const result = await canonicalConflict(
              error,
              fields.length > 0 ? fields : ["task"],
              mutation.values.dueDate !== undefined
            );
            if (result) return result;
            throw error;
          }
          const updated = await currentTaskView();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
        }

        if (mutation.kind === "set-completion") {
          const currentCompleted = current.completedAt !== null;
          if (currentCompleted === mutation.completed) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          try {
            await canonical.application.setCompleted(canonical.principal, {
              mutationId: mutation.mutationId,
              taskId: mutation.taskId,
              expectedVersion: current.version ?? 0,
              completed: mutation.completed
            });
          } catch (error) {
            const result = await canonicalConflict(error, ["completion"]);
            if (result) return result;
            throw error;
          }
          const updated = await currentTaskView();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
        }

        if (mutation.kind === "correct-completed-timeline") {
          const currentCompletedAt = current.completedAt?.toISOString() ?? null;
          const alreadyApplied =
            current.plannedStartMinutes === mutation.plannedStartMinutes &&
            current.plannedMinutes === mutation.plannedMinutes &&
            currentCompletedAt === mutation.completedAt;
          if (alreadyApplied) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }
          const changedFields = [
            current.plannedStartMinutes !== mutation.previousPlannedStartMinutes
              ? "plannedStartMinutes"
              : null,
            current.plannedMinutes !== mutation.previousPlannedMinutes ? "plannedMinutes" : null,
            currentCompletedAt !== mutation.previousCompletedAt ? "completion" : null
          ].filter((field): field is string => field !== null);
          if (changedFields.length > 0) {
            return storeResult(
              conflictResult(mutation.mutationId, "changed-field", changedFields, current)
            );
          }

          try {
            await canonical.application.correctCompletedTimeline(canonical.principal, {
              mutationId: mutation.mutationId,
              taskId: mutation.taskId,
              expectedVersion: current.version ?? 0,
              plannedStartMinutes: mutation.plannedStartMinutes,
              plannedMinutes: mutation.plannedMinutes
            });
          } catch (error) {
            const result = await canonicalConflict(error, [
              "plannedStartMinutes",
              "plannedMinutes",
              "completion"
            ]);
            if (result) return result;
            throw error;
          }
          const updated = await currentTaskView();
          if (!updated) throw new Error("The task disappeared during synchronization.");
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
        }

        if (mutation.kind === "place") {
          if (
            current.plannedDate === mutation.plannedDate &&
            current.backlogWeekStart === mutation.backlogWeekStart &&
            current.positionKey === mutation.positionKey
          ) {
            return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
          }

          const placement =
            mutation.plannedDate !== null
              ? { kind: "planned_day" as const, date: mutation.plannedDate }
              : mutation.backlogWeekStart !== null
                ? {
                    kind: "weekly_backlog" as const,
                    weekStart: mutation.backlogWeekStart
                  }
                : { kind: "none" as const };
          try {
            await canonical.application.move(canonical.principal, {
              mutationId: mutation.mutationId,
              taskId: mutation.taskId,
              expectedVersion: current.version ?? 0,
              placement
            });
          } catch (error) {
            const result = await canonicalConflict(error, ["placement"]);
            if (result) return result;
            throw error;
          }
          const moved = await currentTaskView();
          if (!moved) throw new Error("The task disappeared during synchronization.");
          const sortKey = legacySortKey(mutation.positionKey);
          if (moved.positionKey !== mutation.positionKey || moved.sortKey !== sortKey) {
            await transaction
              .update(tasks)
              .set({ positionKey: mutation.positionKey, sortKey })
              .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)));
          }
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(moved)));
        }

        try {
          await canonical.application.trash(canonical.principal, {
            mutationId: mutation.mutationId,
            taskId: mutation.taskId,
            expectedVersion: current.version ?? 0
          });
        } catch (error) {
          const result = await canonicalConflict(error, ["lifecycle"]);
          if (result) return result;
          throw error;
        }
        const deleted = await currentTaskView(true);
        if (!deleted) throw new Error("The task disappeared during synchronization.");
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(deleted)));
      },
      {
        isolationLevel: "read committed",
        accessMode: "read write"
      }
    );
  }

  async function settleInvalidMutationOnce({
    ownerId,
    rawMutation,
    now,
    deferWithoutReceipt = false
  }: {
    ownerId: string;
    rawMutation: { mutationId: string };
    now: Date;
    deferWithoutReceipt?: boolean;
  }): Promise<SyncMutationResult | null> {
    const mutationId = rawMutation.mutationId;
    const canonical = canonicalMutationRequestHash(rawMutation);
    const identity = syncMutationReceiptIdentitySchema.safeParse(rawMutation);
    const kind = (rawMutation as { kind?: unknown }).kind;
    return database.transaction(
      async (transaction) => {
        // The owner lock serializes this receipt with a concurrent apply of the same ID.
        await lockTaskSyncOwner(transaction, ownerId);
        const [receipt] = await transaction
          .select()
          .from(syncMutationReceipts)
          .where(
            and(
              eq(syncMutationReceipts.ownerId, ownerId),
              eq(syncMutationReceipts.mutationId, mutationId)
            )
          )
          .limit(1);
        if (receipt) {
          // An earlier build applied this exact intent; replay that outcome.
          if (!receiptMatchesRequest(receipt, { canonical, legacy: null })) {
            return rejectedResult(mutationId, "invalid");
          }
          return resultFromReceipt(
            receipt,
            mutationId,
            // An entity receipt (ADR 0055) addresses no task.
            receipt.entityKind === null
              ? await loadActiveTask(transaction, ownerId, receipt.taskId)
              : null
          );
        }
        // During a rollback, a newer client's mutation may become valid again
        // once this server rolls forward; a permanent receipt would lose it.
        if (deferWithoutReceipt) return null;
        const result = rejectedResult(mutationId, "invalid");
        // Without receipt identity the outcome is still returned, just not stored.
        if (!identity.success) return result;
        const knownKind = knownMutationKind(kind);
        await transaction.insert(syncMutationReceipts).values({
          ownerId,
          mutationId,
          clientId: identity.data.clientId,
          clientSequence: BigInt(identity.data.clientSequence),
          taskId: identity.data.taskId,
          mutationKind: knownKind ? LEGACY_RECEIPT_MUTATION_KIND[knownKind] : "patch",
          protocolMutationKind:
            typeof kind === "string" && RECEIPT_KIND_TOKEN.test(kind) ? kind : null,
          requestHash: canonical,
          canonicalRequestHash: canonical,
          status: result.status,
          reason: result.reason,
          conflictFields: [],
          appliedRevision: null,
          createdAt: now
        });
        await forgetUnreceivedSequence(
          transaction,
          ownerId,
          identity.data.clientId,
          identity.data.clientSequence
        );
        return result;
      },
      {
        isolationLevel: "read committed",
        accessMode: "read write"
      }
    );
  }

  async function withTransactionRetry<Result>(operation: () => Promise<Result>): Promise<Result> {
    for (let attempt = 0; attempt < TRANSACTION_RETRY_LIMIT; attempt += 1) {
      try {
        return await operation();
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
  }

  return {
    async applyMutation(input) {
      return withTransactionRetry(() => applyMutationOnce(input));
    },

    async settleInvalidMutation(input) {
      return withTransactionRetry(() => settleInvalidMutationOnce(input));
    },

    async pullChanges({
      ownerId,
      cursor,
      cursorAnchor = null,
      continuation,
      recurrencePreviewToday,
      admitCostlyPull
    }) {
      const afterRevision = BigInt(cursor ?? "0");
      const continuationRevision = continuation ? BigInt(continuation.revision) : null;
      const snapshotContinuation =
        continuationRevision !== null &&
        continuationRevision >= PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET;
      // At cursor zero only a marked snapshot continuation is valid. An
      // unmarked one is a pre-amendment replay page; the client rebuilds.
      if (continuation !== null && (afterRevision === 0n) !== snapshotContinuation) {
        throw new PlannerSyncCursorError();
      }
      if (afterRevision === 0n) await admitCostlyPull?.();
      if (afterRevision === 0n && continuation === null) {
        // A device without a cursor starts a snapshot bootstrap. This is the
        // only remaining reconciliation: it repairs any write that skipped the
        // change log before the snapshot reads the owner's tasks, at a cost
        // proportionate to the snapshot itself (ADR 0010, 2026-11-08 amendment).
        await withTransactionRetry(() =>
          database.transaction(
            async (transaction) => {
              await reconcileOwnerTaskChanges(transaction, ownerId);
            },
            { isolationLevel: "read committed", accessMode: "read write" }
          )
        );
      }

      // A pull takes no owner lock. Revisions commit in allocation order behind
      // that lock, so each READ COMMITTED statement sees a gap-free prefix of
      // the history. A later statement may see newer commits: their rows have
      // revisions above this page's cursor and arrive with the next pull, and a
      // task whose row moved past its change is skipped until then. (Task
      // status metadata still locks its catalog rows, so the transaction stays
      // read-write.)
      return database.transaction(
        async (transaction) => {
          const position = await readOwnerTaskSyncPosition(transaction, ownerId);
          if (!position) {
            throw new Error("The authenticated planner profile was not found.");
          }
          const ownerHeadRevision = position.headRevision;
          // A horizon above the head (for example after a restore) never
          // requires more than the head.
          const horizonRevision =
            position.horizonRevision < ownerHeadRevision
              ? position.horizonRevision
              : ownerHeadRevision;
          if (afterRevision > ownerHeadRevision) throw new PlannerSyncCursorError();
          // Superseded changes below the horizon may be pruned, including the
          // change that anchors such a cursor, so its lineage can no longer be
          // verified; the client rebuilds from a snapshot instead.
          if (afterRevision > 0n && afterRevision < horizonRevision) {
            throw new PlannerSyncCursorError();
          }

          const taskRepository = createTaskRepository(transaction);
          const statusRepository = createTaskStatusRepository(transaction);
          const serialize = (currentTasks: TaskView[]) =>
            serializeSyncTasksWithMetadata(
              ownerId,
              currentTasks,
              {
                checklist: createTaskChecklistRepository(transaction),
                labels: createTaskLabelRepository(transaction),
                recurrence: createTaskRecurrenceRepository(transaction),
                reminders: createTaskReminderRepository(transaction),
                attachments: createTaskAttachmentRepository(transaction),
                // The pull holds no owner lock; read statuses without one too, and
                // tolerate a task hard-deleted since its row was read.
                statuses: { getForTasks: statusRepository.readForTasks },
                workSessions: createTaskWorkSessionRepository(transaction)
              },
              { recurrencePreviewToday }
            );
          const anchorAt = async (revision: bigint): Promise<string | null> => {
            const change = await readOwnerRevisionAnchorChange(transaction, ownerId, revision);
            return change ? plannerSyncCursorAnchor(change) : null;
          };

          if (afterRevision === 0n) {
            // Snapshot bootstrap: the owner's active tasks as one atomic
            // revision group at the head, paged by task ID. The browser stages
            // every page and applies them together; tasks absent from a
            // completed snapshot leave its replica, so no tombstones are needed.
            // Changes after the snapshot revision arrive through the next pull.
            let snapshotRevision = ownerHeadRevision;
            let afterTaskId: string | null = null;
            if (continuation) {
              snapshotRevision = continuationRevision! - PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET;
              afterTaskId = continuation.afterTaskId;
              if (
                // A task snapshot pages tasks only; entity snapshots have their own paging.
                continuation.afterEntity !== undefined ||
                snapshotRevision === 0n ||
                snapshotRevision > ownerHeadRevision ||
                snapshotRevision < horizonRevision
              ) {
                throw new PlannerSyncCursorError();
              }
            }
            if (snapshotRevision === 0n) {
              return {
                changes: [],
                cursor: "0",
                cursorAnchor: null,
                continuation: null,
                hasMore: false
              };
            }

            const pageIds = await taskRepository.listActiveIdsAfter(
              ownerId,
              afterTaskId,
              PLANNER_SYNC_CHANGE_LIMIT + 1
            );
            const hasMorePages = pageIds.length > PLANNER_SYNC_CHANGE_LIMIT;
            const ids = pageIds.slice(0, PLANNER_SYNC_CHANGE_LIMIT);
            // Keep the page's database order; a task trashed since the ID read is dropped.
            const viewsById = new Map(
              (await taskRepository.getManyByIds(ownerId, ids)).map((task) => [task.id, task])
            );
            const currentTasks = ids.flatMap((id) => viewsById.get(id) ?? []);
            const serializedTasks = await serialize(currentTasks);
            const changes: SyncChange[] = serializedTasks.map((task, index) => ({
              kind: "upsert",
              revision: requireTaskRevision(currentTasks[index]!).toString(),
              task
            }));
            if (hasMorePages) {
              return {
                changes,
                cursor: "0",
                cursorAnchor: null,
                continuation: {
                  revision: snapshotContinuationRevision(snapshotRevision),
                  afterTaskId: ids.at(-1)!
                },
                hasMore: true
              };
            }
            // Writes may have committed since the head was read; this page's
            // statements could already see them, so read the head again.
            const latest = await readOwnerTaskSyncPosition(transaction, ownerId);
            return {
              changes,
              cursor: snapshotRevision.toString(),
              cursorAnchor: await anchorAt(snapshotRevision),
              continuation: null,
              hasMore: snapshotRevision < (latest?.headRevision ?? ownerHeadRevision)
            };
          }

          const requestAnchor = await anchorAt(afterRevision);
          // After a point-in-time restore, a later write can reuse this revision
          // number for a different change. The client must then pull again.
          if (cursorAnchor !== null && requestAnchor !== cursorAnchor) {
            throw new PlannerSyncCursorError();
          }
          // Fast path: an up-to-date poll reads only the head and the anchor.
          if (continuation === null && afterRevision === ownerHeadRevision) {
            return {
              changes: [],
              cursor: ownerHeadRevision.toString(),
              cursorAnchor: requestAnchor,
              continuation: null,
              hasMore: false
            };
          }
          await admitCostlyPull?.();

          let groupRevision: bigint | null = null;
          const groupPosition = continuation ? continuationPosition(continuation) : null;
          if (groupPosition) {
            groupRevision = groupPosition.revision;
            if (groupRevision <= afterRevision || groupRevision > ownerHeadRevision) {
              throw new PlannerSyncCursorError();
            }
            // The continuation names the last change it served, task or entity.
            if (!(await ownerChangeExists(transaction, ownerId, groupPosition))) {
              throw new PlannerSyncCursorError();
            }
          }

          // A change that a later change of the same task or entity supersedes
          // is never served: the pull serves each record's current row, so it
          // adds only an empty slot to the page. Skipping it in SQL keeps every
          // page full. The page reads both change logs in one statement.
          const rows = await listOwnerChanges(transaction, {
            ownerId,
            afterRevision,
            position: groupPosition,
            entityKinds: SERVED_ENTITY_KINDS,
            limit: PLANNER_SYNC_CHANGE_LIMIT + 1
          });

          if (rows.length === 0) {
            // Every remaining change of a continued group was superseded since
            // the previous page, or was an entity change this client does not
            // receive; the group is complete.
            const cursorRevision = groupRevision ?? ownerHeadRevision;
            return {
              changes: [],
              cursor: cursorRevision.toString(),
              cursorAnchor:
                cursorRevision === afterRevision ? requestAnchor : await anchorAt(cursorRevision),
              continuation: null,
              hasMore: cursorRevision < ownerHeadRevision
            };
          }

          const page = rows.slice(0, PLANNER_SYNC_CHANGE_LIMIT);
          const pageRevision = page.at(-1)!.revision;
          const overflow = rows.at(PLANNER_SYNC_CHANGE_LIMIT);
          const groupHasMore = overflow?.revision === pageRevision;
          const nextContinuation = groupHasMore ? continuationAfter(page.at(-1)!) : null;
          // A forward page without overflow served every change this client
          // receives up to the head it read, so its cursor is that head even
          // when the newest revisions hold only entity changes it does not
          // receive. Rows committed after the head read can make the page
          // revision higher; that is the cursor then.
          const pageCursor = groupHasMore
            ? afterRevision
            : groupPosition === null && overflow === undefined && pageRevision < ownerHeadRevision
              ? ownerHeadRevision
              : pageRevision;
          const latestByTask = new Map<string, StoredOwnerTaskChange>();
          for (const change of page) {
            if (change.source !== "task") {
              // Release A serves no entity kinds, so the page cannot hold one.
              throw new Error("This release does not serve entity changes.");
            }
            latestByTask.set(change.taskId, change);
          }

          const upsertTaskIds = [...latestByTask.values()]
            .filter(({ changeKind }) => changeKind === "upsert")
            .map(({ taskId }) => taskId);
          const currentTasks = await taskRepository.getManyByIds(ownerId, upsertTaskIds);
          const serializedTasks = await serialize(currentTasks);
          const currentById = new Map(currentTasks.map((task) => [task.id, task]));
          const serializedById = new Map(serializedTasks.map((task) => [task.id, task]));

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
            const serialized = serializedById.get(task.id);
            if (!serialized) continue;
            changes.push({
              kind: "upsert",
              revision: revision.toString(),
              task: serialized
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
            cursorAnchor: pageCursor === afterRevision ? requestAnchor : await anchorAt(pageCursor),
            continuation: nextContinuation,
            // A row past this page may belong to a commit made after the head
            // was read; it is still unread.
            hasMore:
              nextContinuation !== null || overflow !== undefined || pageCursor < ownerHeadRevision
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

/**
 * The record a raw mutation addresses: `entityKind:entityId` for an
 * entity-addressed mutation (ADR 0055), `task:<id>` for a task mutation.
 * Later mutations of a record whose mutation was left unsettled wait for it.
 */
function mutationEntityKey(rawMutation: Record<string, unknown>): string | null {
  if (typeof rawMutation.entityKind === "string" && typeof rawMutation.entityId === "string") {
    return `${rawMutation.entityKind}:${rawMutation.entityId}`;
  }
  return typeof rawMutation.taskId === "string" ? `task:${rawMutation.taskId}` : null;
}

/** Entities a task mutation references besides its own task (ADR 0055). */
function referencedEntityKeys(mutation: SyncMutation): string[] {
  if (mutation.kind === "assign-list") {
    return mutation.listId === null ? [] : [`list:${mutation.listId}`];
  }
  if (mutation.kind === "set-labels") return mutation.labels.map(({ id }) => `label:${id}`);
  return [];
}

export async function syncPlanner(
  context: PlannerSyncContext,
  request: PlannerSyncRequestEnvelope,
  persistence: PlannerSyncPersistence = createPostgresSyncPersistence()
): Promise<PlannerSyncOutcome> {
  const results: SyncMutationResult[] = [];
  // A client newer than this server (for example during a rollback) may send
  // mutations this build cannot read yet. They stay unsettled without a
  // receipt, and so does each later mutation of the same task, keeping that
  // task's queue in order until a server that understands them answers.
  const clientIsNewer = (context.clientRevision ?? 1) > PLANNER_SYNC_CLIENT_REVISION;
  // Keyed by `entityKind:entityId`, with `task:<id>` for tasks (ADR 0055).
  const deferredEntityKeys = new Set<string>();
  for (const [mutationIndex, rawMutation] of request.mutations.entries()) {
    const entityKey = mutationEntityKey(rawMutation);
    if (entityKey !== null && deferredEntityKeys.has(entityKey)) continue;
    // Each mutation is validated on its own so one poison item cannot block the batch.
    const parsed = syncMutationSchema.safeParse(rawMutation);
    // A mutation that references an entity whose own mutation was left
    // unsettled waits too, as does every later mutation of its record, so an
    // assignment never reaches the server before the List or label it names.
    if (
      parsed.success &&
      referencedEntityKeys(parsed.data).some((key) => deferredEntityKeys.has(key))
    ) {
      if (entityKey !== null) deferredEntityKeys.add(entityKey);
      continue;
    }
    try {
      const result = parsed.success
        ? await persistence.applyMutation({
            ownerId: context.ownerId,
            mutation: parsed.data,
            rawMutation,
            canWrite: context.entitlement.canWrite,
            now: context.now
          })
        : await persistence.settleInvalidMutation({
            ownerId: context.ownerId,
            rawMutation,
            now: context.now,
            deferWithoutReceipt: clientIsNewer
          });
      if (result === null) {
        if (entityKey !== null) deferredEntityKeys.add(entityKey);
        continue;
      }
      results.push(result);
    } catch (cause) {
      throw new PlannerSyncExecutionError({
        cause,
        phase: "mutation",
        mutationIndex,
        mutationKind: parsed.success ? parsed.data.kind : null
      });
    }
  }

  let pull: Awaited<ReturnType<PlannerSyncPersistence["pullChanges"]>>;
  try {
    const admit = context.admitCostlyPull;
    pull = await persistence.pullChanges({
      ownerId: context.ownerId,
      cursor: request.cursor,
      cursorAnchor: request.cursor === null ? null : (context.cursorAnchor ?? null),
      continuation: request.continuation,
      recurrencePreviewToday: context.localToday,
      admitCostlyPull: admit
        ? async () => {
            try {
              await admit();
            } catch (error) {
              throw new PlannerSyncAdmissionError(error);
            }
          }
        : undefined
    });
  } catch (cause) {
    if (cause instanceof PlannerSyncCursorError) throw cause;
    if (cause instanceof PlannerSyncAdmissionError) throw cause.cause;
    throw new PlannerSyncExecutionError({ cause, phase: "pull" });
  }

  try {
    if (
      pull.continuation?.afterEntity !== undefined &&
      (context.clientRevision ?? 1) < PLANNER_SYNC_ENTITY_CLIENT_REVISION
    ) {
      // Earlier browsers parse the continuation strictly and would refuse the page.
      throw new Error("An entity continuation was addressed to a client that cannot parse it.");
    }
    return {
      response: plannerSyncResponseSchema.parse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results,
        changes: pull.changes,
        cursor: pull.cursor,
        continuation: pull.continuation,
        hasMore: pull.hasMore,
        serverNow: context.now.toISOString(),
        entitlement: context.entitlement
      }),
      cursorAnchor: pull.cursorAnchor ?? null
    };
  } catch (cause) {
    throw new PlannerSyncExecutionError({ cause, phase: "response" });
  }
}

export { createPostgresSyncPersistence };
