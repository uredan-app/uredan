import { createHash } from "node:crypto";

import { ApplicationError } from "@uredan/application";
import {
  createTaskAttachmentRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  createTaskStatusRepository,
  createTaskWorkSessionRepository,
  getDb,
  listOwnerChanges,
  lockTaskSyncOwner,
  ownerChangeExists,
  ownerEntityChanges,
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
  isSyncEntityKind,
  isSyncEntityMutation,
  PLANNER_SYNC_CHANGE_LIMIT,
  PLANNER_SYNC_ENTITY_CLIENT_REVISION,
  PLANNER_SYNC_SCHEMA_VERSION,
  PLANNER_SYNC_SERVER_ACCEPTED_REVISION,
  plannerSyncEntityResponseSchema,
  plannerSyncResponseSchema,
  SYNC_CONTINUATION_ENTITY_TASK_ID,
  SYNC_MUTATION_GATES,
  SYNC_MUTATION_KINDS,
  syncDeferredMutationResultSchema,
  syncEntityMutationReceiptIdentitySchema,
  syncMutationKindSwitchedOff,
  syncMutationAddressKey,
  syncMutationRecordKeys,
  syncMutationReceiptIdentitySchema,
  syncMutationResultSchema,
  syncMutationSchema,
  type PlannerSyncEntityResponse,
  type PlannerSyncMutation,
  type PlannerSyncRequestEnvelope,
  type PlannerSyncResponse,
  type SyncChange,
  type SyncContinuation,
  type SyncEntityChange,
  type SyncEntityKind,
  type SyncEntitySnapshotPage,
  type SyncEntitySnapshotRequest,
  type SyncDeferredMutationResult,
  type SyncEntityMutation,
  type SyncMutation,
  type SyncMutationResult,
  type SyncTask
} from "./planner-sync-protocol";
import { isEntityCreate, referencedEntityKeys } from "./planner-sync-protocol/gates";
import { syncEntityMutationSchema } from "./planner-sync-protocol/entity-schemas";
import {
  readEntitySnapshotPages,
  serializeEntityChanges,
  type StoredEntityChange
} from "./planner-sync-server/entity-reads";
import {
  createCanonicalAdvancedSyncApplication,
  createCanonicalSyncApplication
} from "./planner-sync-server/canonical";
import type { SyncEntityMutationHandlers } from "./planner-sync-server/context";
import {
  dispatchSyncEntityMutation,
  dispatchSyncMutation,
  legacyReceiptMutationKind,
  SYNC_ENTITY_MUTATION_HANDLERS
} from "./planner-sync-server/registry";
import {
  conflictResult,
  rejectedResult,
  requireTaskRevision,
  type PersistedMutationResult
} from "./planner-sync-server/results";
import { serializeSyncTasksWithMetadata, type SyncEntitlementView } from "./planner-server";
import { createTaskReminderRepository } from "./reminder-wakeup";

/**
 * The sync route's server: receipts, replay protection, and pulls. Mutation
 * dispatch lives in per-family modules under `planner-sync-server/` behind
 * one handler registry; this entrypoint keeps every name it exported before.
 */
export {
  canonicalSyncCreateInput,
  canonicalSyncSetDueInput,
  canonicalSyncTaskProfile
} from "./planner-sync-server/canonical";

const TRANSACTION_RETRY_LIMIT = 3;
const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);

type StoredReceipt = typeof syncMutationReceipts.$inferSelect;
type StoredTaskChange = typeof taskChanges.$inferSelect;
type StoredOwnerTaskChange = Extract<OwnerChange, { source: "task" }>;

export interface PlannerSyncPersistence {
  applyMutation(input: {
    ownerId: string;
    /** A task mutation, or an entity mutation of a registered kind (ADR 0055). */
    mutation: PlannerSyncMutation;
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
    /**
     * Entity kinds whose changes this pull serves (ADR 0055, Release B); empty
     * for every client below revision 3, whose pulls stay task-only.
     */
    entityKinds?: readonly SyncEntityKind[];
  }): Promise<{
    changes: PlannerSyncChange[];
    cursor: string;
    /** Anchor of the returned cursor, or null at revision zero. */
    cursorAnchor?: string | null;
    continuation: SyncContinuation | null;
    hasMore: boolean;
  }>;
  /**
   * Snapshot pages for the entity kinds a revision-3 client still needs to
   * bootstrap, read in their own transaction after the pull. `complete` is
   * false while any requested kind has pages left.
   */
  readEntitySnapshots?(input: {
    ownerId: string;
    requests: readonly SyncEntitySnapshotRequest[];
    recurrencePreviewToday: string;
  }): Promise<{ pages: SyncEntitySnapshotPage[]; complete: boolean }>;
}

/** A task change, or an entity change for a revision-3 client that listed its kind. */
export type PlannerSyncChange = SyncChange | SyncEntityChange;

export type PlannerSyncOutcome = {
  response: PlannerSyncResponse | PlannerSyncEntityResponse;
  /** Sent as a header so that strict revision-1 response parsers never see it. */
  cursorAnchor: string | null;
  /**
   * The request's mutations held because a closed gate holds a change that writes their record,
   * so the route logs them as held, never as invalid.
   */
  gateHeldMutationIndexes?: number[];
};

export class PlannerSyncExecutionError extends Error {
  readonly phase: "mutation" | "pull" | "response";
  readonly mutationIndex: number | null;
  /** A parsed, registered kind: a task kind, or an entity kind (ADR 0055). */
  readonly mutationKind: PlannerSyncMutation["kind"] | null;

  constructor(input: {
    cause: unknown;
    phase: "mutation" | "pull" | "response";
    mutationIndex?: number;
    mutationKind?: PlannerSyncMutation["kind"] | null;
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
  /**
   * Entity kinds switched on for this deployment (ADR 0055, Release B). A
   * mutation for any other entity kind stays unsettled, so switching its
   * kind back on applies it.
   */
  enabledEntityKinds?: readonly SyncEntityKind[];
  /** Entity kinds this request receives: listed by a revision-3 client and switched on. */
  entityKinds?: readonly SyncEntityKind[];
  /** Entity snapshots a revision-3 client asked for, limited to `entityKinds`. */
  entitySnapshots?: readonly SyncEntitySnapshotRequest[];
  /**
   * Mutation kinds switched on through `UREDAN_SYNC_MUTATION_KINDS`. A
   * registered kind whose gate is closed, by this list or by
   * `enabledEntityKinds`, stays unsettled, so opening it again applies it.
   * Revision-2 kinds are always open.
   */
  enabledMutationKinds?: readonly string[];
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

/** Byte order, the `collate "C"` order the change-log page uses for entity kinds. */
function byteOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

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
    mutationKind: legacyReceiptMutationKind(mutation.kind),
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

/**
 * An entity mutation's receipt (ADR 0055): it is addressed by its entity, whose ID goes in the
 * `task_id` column with `entity_kind` set, exactly as an unparsed entity mutation's receipt is.
 * No legacy server knows these kinds, so only the canonical hash identifies the request.
 */
function entityReceiptValues(
  ownerId: string,
  mutation: SyncEntityMutation,
  canonicalHash: string,
  result: PersistedMutationResult,
  now: Date
): typeof syncMutationReceipts.$inferInsert {
  return {
    ownerId,
    mutationId: mutation.mutationId,
    clientId: mutation.clientId,
    clientSequence: BigInt(mutation.clientSequence),
    taskId: mutation.entityId,
    entityKind: mutation.entityKind,
    mutationKind: "patch",
    protocolMutationKind: mutation.kind,
    requestHash: canonicalHash,
    canonicalRequestHash: canonicalHash,
    status: result.status,
    reason: result.status === "applied" ? null : result.reason,
    conflictFields: result.status === "conflict" ? result.fields : [],
    appliedRevision:
      result.status === "applied" && result.revision !== null ? BigInt(result.revision) : null,
    createdAt: now
  };
}

/**
 * The outcome a receipt recorded, replayed for a retry. A conflict carries the task as it is now,
 * metadata-complete as `currentSyncTaskOf` reads it, so a retry whose first response was lost
 * rolls the client back to the same task, with its List, labels, due date, and the rest.
 */
function resultFromReceipt(
  receipt: StoredReceipt,
  mutationId: string,
  serverTask: SyncTask | null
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
      serverTask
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

/**
 * A task outside Trash as a pull serializes it, with its List, labels, due date, checklist,
 * reminders, recurrence, attachments, status, and work sessions, or null. Conflict results carry
 * it as `serverTask`, which the client stores as its server copy.
 */
async function currentSyncTaskOf(
  transaction: TaskRepositoryDatabase,
  ownerId: string,
  taskId: string
): Promise<SyncTask | null> {
  const task = await createTaskRepository(transaction).getById(ownerId, taskId);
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
}

/** Serializes tasks for a pull or snapshot page inside its transaction. */
function pullTaskSerializer(
  transaction: TaskRepositoryDatabase,
  ownerId: string,
  recurrencePreviewToday: string
) {
  const statusRepository = createTaskStatusRepository(transaction);
  return (currentTasks: TaskView[]) =>
    serializeSyncTasksWithMetadata(
      ownerId,
      currentTasks,
      {
        checklist: createTaskChecklistRepository(transaction),
        labels: createTaskLabelRepository(transaction),
        recurrence: createTaskRecurrenceRepository(transaction),
        reminders: createTaskReminderRepository(transaction),
        attachments: createTaskAttachmentRepository(transaction),
        // A pull holds no owner lock; read statuses without one too, and
        // tolerate a task hard-deleted since its row was read.
        statuses: { getForTasks: statusRepository.readForTasks },
        workSessions: createTaskWorkSessionRepository(transaction)
      },
      { recurrencePreviewToday }
    );
}

function createPostgresSyncPersistence(
  database: Database = getDb(),
  options: {
    /**
     * The entity handlers to dispatch to; the registry by default. Tests pass their own to
     * exercise the entity path before a kind is registered.
     */
    entityHandlers?: SyncEntityMutationHandlers;
  } = {}
): PlannerSyncPersistence {
  const entityHandlers = options.entityHandlers ?? SYNC_ENTITY_MUTATION_HANDLERS;
  async function applyMutationOnce({
    ownerId,
    mutation,
    rawMutation,
    canWrite,
    now
  }: {
    ownerId: string;
    mutation: PlannerSyncMutation;
    rawMutation: unknown;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult> {
    if (isSyncEntityMutation(mutation)) {
      return applyEntityMutationOnce({ ownerId, mutation, rawMutation, canWrite, now });
    }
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
        // The metadata-complete task, for conflict results and their replay.
        const currentSyncTask = () => currentSyncTaskOf(transaction, ownerId, mutation.taskId);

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
          return resultFromReceipt(
            receipt,
            mutation.mutationId,
            receipt.status === "conflict" ? await currentSyncTask() : null
          );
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
        const canonicalConflict = async (
          error: unknown,
          fields: string[]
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
              return storeResult(
                conflictResult(
                  mutation.mutationId,
                  "changed-field",
                  fields,
                  await currentSyncTask()
                )
              );
            }
            return null;
          }
          if (error instanceof TaskConflictError) {
            return storeResult(
              conflictResult(mutation.mutationId, "changed-field", fields, await currentSyncTask())
            );
          }
          return null;
        };

        return dispatchSyncMutation(
          {
            transaction,
            ownerId,
            canonical,
            advanced,
            loadTask,
            latestTaskChange,
            currentTaskView,
            currentSyncTask,
            canonicalConflict,
            storeResult
          },
          mutation
        );
      },
      {
        isolationLevel: "read committed",
        accessMode: "read write"
      }
    );
  }

  /**
   * Applies one entity-addressed mutation (ADR 0055) with the task path's replay rules: the
   * owner lock, the receipt replay, the client's receipt horizon, and the read-only gate, in
   * the same order. Only the address and the dispatch differ.
   */
  async function applyEntityMutationOnce({
    ownerId,
    mutation,
    rawMutation,
    canWrite,
    now
  }: {
    ownerId: string;
    mutation: SyncEntityMutation;
    rawMutation: unknown;
    canWrite: boolean;
    now: Date;
  }): Promise<SyncMutationResult> {
    const canonicalHash = canonicalMutationRequestHash(rawMutation);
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
          if (!receiptMatchesRequest(receipt, { canonical: canonicalHash, legacy: null })) {
            return rejectedResult(mutation.mutationId, "invalid");
          }
          return resultFromReceipt(receipt, mutation.mutationId, null);
        }

        const horizonState = await receiptHorizonState(transaction, ownerId, mutation);
        const storeResult = async (
          result: PersistedMutationResult
        ): Promise<SyncMutationResult> => {
          await transaction
            .insert(syncMutationReceipts)
            .values(entityReceiptValues(ownerId, mutation, canonicalHash, result, now));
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

        const latestEntityChange = async () => {
          const [change] = await transaction
            .select({
              revision: ownerEntityChanges.revision,
              changeKind: ownerEntityChanges.changeKind
            })
            .from(ownerEntityChanges)
            .where(
              and(
                eq(ownerEntityChanges.ownerId, ownerId),
                eq(ownerEntityChanges.entityKind, mutation.entityKind),
                eq(ownerEntityChanges.entityId, mutation.entityId)
              )
            )
            .orderBy(desc(ownerEntityChanges.revision))
            .limit(1);
          if (!change) return null;
          return {
            revision: change.revision,
            changeKind: change.changeKind === "delete" ? ("delete" as const) : ("upsert" as const)
          };
        };

        return dispatchSyncEntityMutation(
          {
            transaction,
            ownerId,
            canonical: createCanonicalSyncApplication(transaction, ownerId, now, profile.timezone),
            advanced: createCanonicalAdvancedSyncApplication(
              transaction,
              ownerId,
              now,
              profile.timezone
            ),
            latestEntityChange,
            storeResult
          },
          mutation,
          entityHandlers
        );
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
    const taskIdentity = syncMutationReceiptIdentitySchema.safeParse(rawMutation);
    // An entity-addressed mutation (ADR 0055) is receipted under its entity ID.
    const entityIdentity = taskIdentity.success
      ? null
      : syncEntityMutationReceiptIdentitySchema.safeParse(rawMutation);
    const identity = taskIdentity.success
      ? {
          clientId: taskIdentity.data.clientId,
          clientSequence: taskIdentity.data.clientSequence,
          taskId: taskIdentity.data.taskId,
          entityKind: null
        }
      : entityIdentity?.success
        ? {
            clientId: entityIdentity.data.clientId,
            clientSequence: entityIdentity.data.clientSequence,
            taskId: entityIdentity.data.entityId,
            entityKind: entityIdentity.data.entityKind
          }
        : null;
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
            receipt.status === "conflict" && receipt.entityKind === null
              ? await currentSyncTaskOf(transaction, ownerId, receipt.taskId)
              : null
          );
        }
        // During a rollback, a newer client's mutation may become valid again
        // once this server rolls forward; a permanent receipt would lose it.
        if (deferWithoutReceipt) return null;
        const result = rejectedResult(mutationId, "invalid");
        // Without receipt identity the outcome is still returned, just not stored.
        if (identity === null) return result;
        const knownKind = knownMutationKind(kind);
        await transaction.insert(syncMutationReceipts).values({
          ownerId,
          mutationId,
          clientId: identity.clientId,
          clientSequence: BigInt(identity.clientSequence),
          taskId: identity.taskId,
          entityKind: identity.entityKind,
          mutationKind: knownKind ? legacyReceiptMutationKind(knownKind) : "patch",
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
          identity.clientId,
          identity.clientSequence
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

    async readEntitySnapshots({ ownerId, requests, recurrencePreviewToday }) {
      return database.transaction(
        async (transaction) => {
          const position = await readOwnerTaskSyncPosition(transaction, ownerId);
          if (!position) {
            throw new Error("The authenticated planner profile was not found.");
          }
          return readEntitySnapshotPages({
            database: transaction,
            ownerId,
            headRevision: position.headRevision,
            requests,
            limit: PLANNER_SYNC_CHANGE_LIMIT,
            serializeTasks: pullTaskSerializer(transaction, ownerId, recurrencePreviewToday)
          });
        },
        // Like the pull: no owner lock, and task status metadata reads stay read-write.
        { isolationLevel: "read committed", accessMode: "read write" }
      );
    },

    async pullChanges({
      ownerId,
      cursor,
      cursorAnchor = null,
      continuation,
      recurrencePreviewToday,
      admitCostlyPull,
      entityKinds = []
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
          const serialize = pullTaskSerializer(transaction, ownerId, recurrencePreviewToday);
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
            entityKinds,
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
          const entityChanges: StoredEntityChange[] = [];
          for (const change of page) {
            if (change.source === "task") {
              latestByTask.set(change.taskId, change);
              continue;
            }
            // The page reads only the kinds this client receives.
            if (!isSyncEntityKind(change.entityKind) || !entityKinds.includes(change.entityKind)) {
              throw new Error("A pull page held an entity kind this client does not receive.");
            }
            entityChanges.push({
              revision: change.revision,
              entityKind: change.entityKind,
              entityId: change.entityId,
              changeKind: change.changeKind
            });
          }

          const upsertTaskIds = [...latestByTask.values()]
            .filter(({ changeKind }) => changeKind === "upsert")
            .map(({ taskId }) => taskId);
          const currentTasks = await taskRepository.getManyByIds(ownerId, upsertTaskIds);
          const serializedTasks = await serialize(currentTasks);
          const currentById = new Map(currentTasks.map((task) => [task.id, task]));
          const serializedById = new Map(serializedTasks.map((task) => [task.id, task]));

          const changes: PlannerSyncChange[] = [];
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
          if (entityChanges.length > 0) {
            changes.push(
              ...(await serializeEntityChanges({
                database: transaction,
                ownerId,
                changes: entityChanges,
                serializeTasks: serialize
              }))
            );
          }
          // Pull order: revision, then the group's task changes by task ID,
          // then its entity changes by kind and ID, as the page was read.
          changes.sort((left, right) => {
            const revisionOrder =
              BigInt(left.revision) < BigInt(right.revision)
                ? -1
                : BigInt(left.revision) > BigInt(right.revision)
                  ? 1
                  : 0;
            if (revisionOrder !== 0) return revisionOrder;

            const leftEntity = left.kind === "entity-upsert" || left.kind === "entity-delete";
            const rightEntity = right.kind === "entity-upsert" || right.kind === "entity-delete";
            if (leftEntity !== rightEntity) return leftEntity ? 1 : -1;
            if (leftEntity && rightEntity) {
              return left.entityKind === right.entityKind
                ? byteOrder(left.entityId, right.entityId)
                : byteOrder(left.entityKind, right.entityKind);
            }
            const leftTaskId =
              left.kind === "upsert"
                ? left.task.id
                : (left as SyncChange & { kind: "delete" }).taskId;
            const rightTaskId =
              right.kind === "upsert"
                ? right.task.id
                : (right as SyncChange & { kind: "delete" }).taskId;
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
 * A well-formed mutation kind token this build does not know, from a
 * revision-3 or later client. A later build may have added it (Track B's `restore` or
 * `list-create`, say) and the application rolled back to this one, so it
 * waits unsettled instead of losing the user's intent to a permanent
 * rejection (ADR 0055, "Rollback"). A known kind that fails validation is
 * still `rejected/invalid`, and earlier clients, which only send kinds this
 * build knows, keep that rule for every kind.
 */
function unknownKindFromEntityClient(
  rawMutation: Record<string, unknown>,
  clientRevision: number
): boolean {
  const kind = rawMutation.kind;
  return (
    clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION &&
    // Only a well-formed kind token can ever be registered by a later build.
    // A malformed kind would wait forever and hold back every later mutation
    // of its record, so it is settled as invalid like any other bad input.
    typeof kind === "string" &&
    RECEIPT_KIND_TOKEN.test(kind) &&
    // Registered task and entity kinds alike (ADR 0055): a registered kind is never unknown.
    !Object.hasOwn(SYNC_MUTATION_GATES, kind)
  );
}

/**
 * An entity-addressed mutation (ADR 0055) whose entity kind is not switched on
 * here. It stays unsettled without a receipt, like a newer client's mutation.
 */
function entityKindSwitchedOff(
  rawMutation: Record<string, unknown>,
  enabledEntityKinds: ReadonlySet<string>
): boolean {
  return (
    typeof rawMutation.entityKind === "string" && !enabledEntityKinds.has(rawMutation.entityKind)
  );
}

/**
 * One uploaded mutation, validated on its own against the schema its shape selects: an
 * entity-addressed mutation (ADR 0055) only against the registered entity kinds, and any other
 * only against the task kinds. An open entity kind therefore never reaches the task schema and
 * settles as `rejected/invalid` only when its own schema refuses it.
 */
function parsePlannerSyncMutation(
  rawMutation: Record<string, unknown>
): { success: true; data: PlannerSyncMutation } | { success: false } {
  const parsed = isSyncEntityMutation(rawMutation)
    ? syncEntityMutationSchema.safeParse(rawMutation)
    : syncMutationSchema.safeParse(rawMutation);
  return parsed.success ? { success: true, data: parsed.data } : { success: false };
}

export async function syncPlanner(
  context: PlannerSyncContext,
  request: PlannerSyncRequestEnvelope,
  persistence: PlannerSyncPersistence = createPostgresSyncPersistence()
): Promise<PlannerSyncOutcome> {
  const results: (SyncMutationResult | SyncDeferredMutationResult)[] = [];
  const clientRevision = context.clientRevision ?? 1;
  // A client newer than this server (for example during a rollback) may send
  // mutations this build cannot read yet. They stay unsettled without a
  // receipt, and so does each later mutation of the same task, keeping that
  // task's queue in order until a server that understands them answers.
  const clientIsNewer = clientRevision > PLANNER_SYNC_SERVER_ACCEPTED_REVISION;
  // An entity mutation whose kind is switched off waits the same way, so
  // switching the kind back on applies it (ADR 0055, "Rollback").
  const enabledEntityKinds = new Set<string>(context.enabledEntityKinds ?? []);
  // Only a client that parses entity changes receives them.
  const entityKinds =
    clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION ? [...(context.entityKinds ?? [])] : [];
  // Keyed by `entityKind:entityId`, with `task:<id>` for tasks (ADR 0055).
  const deferredEntityKeys = new Set<string>();
  // The gates the route also advertises from (ADR 0055, "Feature advertisement").
  const gateSwitches = {
    mutationKinds: context.enabledMutationKinds ?? [],
    entityKinds: context.enabledEntityKinds ?? []
  };
  // The records a closed gate holds: a held change writes them, so later changes wait too.
  const gateHeldKeys = new Set<string>();
  const gateHeldMutationIndexes: number[] = [];
  // Only a revision-3 client parses a `deferred` result; an earlier one sees an unsettled item.
  const reportsDeferred = clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION;
  for (const [mutationIndex, rawMutation] of request.mutations.entries()) {
    // Every record the mutation writes, including those its kind's gate declares.
    const recordKeys = syncMutationRecordKeys(rawMutation, SYNC_MUTATION_GATES);
    const hold = (gateHeld: boolean) => {
      for (const key of recordKeys) {
        deferredEntityKeys.add(key);
        if (gateHeld) gateHeldKeys.add(key);
      }
      if (!gateHeld) return;
      gateHeldMutationIndexes.push(mutationIndex);
      const deferred = syncDeferredMutationResultSchema.safeParse({
        mutationId: rawMutation.mutationId,
        status: "deferred",
        reason: "gate-closed"
      });
      if (reportsDeferred && deferred.success) results.push(deferred.data);
    };
    if (recordKeys.some((key) => deferredEntityKeys.has(key))) {
      hold(recordKeys.some((key) => gateHeldKeys.has(key)));
      continue;
    }
    // A registered kind whose gate is closed here waits without a receipt or a
    // conflict, parsed or not, and so does every later mutation of its records.
    if (syncMutationKindSwitchedOff(rawMutation.kind, gateSwitches, SYNC_MUTATION_GATES)) {
      hold(true);
      continue;
    }
    // Each mutation is validated on its own so one poison item cannot block the batch.
    const parsed = parsePlannerSyncMutation(rawMutation);
    // A mutation that references an entity whose create was left unsettled, or
    // was not created (below), waits too, as does every later mutation of its
    // record, so an assignment never reaches the server before the List or
    // label it names. The client holds with the same mapping.
    const referenced = parsed.success ? referencedEntityKeys(parsed.data) : [];
    if (referenced.some((key) => deferredEntityKeys.has(key))) {
      hold(referenced.some((key) => gateHeldKeys.has(key)));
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
            deferWithoutReceipt:
              clientIsNewer ||
              entityKindSwitchedOff(rawMutation, enabledEntityKinds) ||
              unknownKindFromEntityClient(rawMutation, clientRevision)
          });
      if (result === null) {
        hold(false);
        continue;
      }
      results.push(result);
      // ADR 0055, "Ordering and dependencies": a List, label, or saved-view create
      // answered with a conflict or a rejection created nothing, so the rest of this
      // request treats its entity as unsettled. Later mutations that write or
      // reference it wait without a receipt, instead of each settling against an
      // entity that does not exist. The client stores the create's conflict from
      // this response and holds the same mutations behind it (`heldOutboxRecords`),
      // so none is sent again while it needs attention. An applied or `duplicate`
      // create settled it; a task `create` is not an entity create.
      if (
        // The request envelope checks only `mutationId`, so a raw `kind` may be anything.
        typeof rawMutation.kind === "string" &&
        isEntityCreate({ kind: rawMutation.kind, entityKind: rawMutation.entityKind }) &&
        (result.status === "conflict" || result.status === "rejected")
      ) {
        const created = syncMutationAddressKey(rawMutation);
        if (created !== null) deferredEntityKeys.add(created);
      }
    } catch (cause) {
      throw new PlannerSyncExecutionError({
        cause,
        phase: "mutation",
        mutationIndex,
        mutationKind: parsed.success ? parsed.data.kind : null
      });
    }
  }

  // A request is admitted at most once, whether its pull or its entity
  // snapshot does the costly work first.
  const admit = context.admitCostlyPull;
  let admission: Promise<void> | null = null;
  const admitCostlyPull = admit
    ? () =>
        (admission ??= (async () => {
          try {
            await admit();
          } catch (error) {
            throw new PlannerSyncAdmissionError(error);
          }
        })())
    : undefined;

  let pull: Awaited<ReturnType<PlannerSyncPersistence["pullChanges"]>>;
  try {
    pull = await persistence.pullChanges({
      ownerId: context.ownerId,
      cursor: request.cursor,
      cursorAnchor: request.cursor === null ? null : (context.cursorAnchor ?? null),
      continuation: request.continuation,
      recurrencePreviewToday: context.localToday,
      admitCostlyPull,
      // Only a revision-3 request that receives entity kinds passes any.
      ...(entityKinds.length > 0 ? { entityKinds } : {})
    });
  } catch (cause) {
    if (cause instanceof PlannerSyncCursorError) throw cause;
    if (cause instanceof PlannerSyncAdmissionError) throw cause.cause;
    throw new PlannerSyncExecutionError({ cause, phase: "pull" });
  }

  // Entity snapshots (ADR 0055) are read after the pull, at the head they
  // see. Each page's revision becomes the kind's floor on the client.
  const snapshotRequests = (context.entitySnapshots ?? []).filter(({ entityKind }) =>
    entityKinds.includes(entityKind)
  );
  let snapshots: { pages: SyncEntitySnapshotPage[]; complete: boolean } | null = null;
  if (snapshotRequests.length > 0 && persistence.readEntitySnapshots) {
    try {
      await admitCostlyPull?.();
      snapshots = await persistence.readEntitySnapshots({
        ownerId: context.ownerId,
        requests: snapshotRequests,
        recurrencePreviewToday: context.localToday
      });
    } catch (cause) {
      if (cause instanceof PlannerSyncAdmissionError) throw cause.cause;
      throw new PlannerSyncExecutionError({ cause, phase: "pull" });
    }
  }

  try {
    const fields = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      results,
      changes: pull.changes,
      cursor: pull.cursor,
      continuation: pull.continuation,
      // A kind with snapshot pages left keeps the client pulling.
      hasMore: pull.hasMore || (snapshots !== null && !snapshots.complete),
      serverNow: context.now.toISOString(),
      entitlement: context.entitlement
    };
    if (clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION) {
      return {
        response: plannerSyncEntityResponseSchema.parse({
          ...fields,
          ...(snapshots ? { entitySnapshots: snapshots.pages } : {})
        }),
        cursorAnchor: pull.cursorAnchor ?? null,
        gateHeldMutationIndexes
      };
    }
    if (pull.continuation?.afterEntity !== undefined) {
      // Earlier browsers parse the continuation strictly and would refuse the page.
      throw new Error("An entity continuation was addressed to a client that cannot parse it.");
    }
    // The strict schema also refuses an entity change addressed to such a client.
    return {
      response: plannerSyncResponseSchema.parse(fields),
      cursorAnchor: pull.cursorAnchor ?? null,
      gateHeldMutationIndexes
    };
  } catch (cause) {
    throw new PlannerSyncExecutionError({ cause, phase: "response" });
  }
}

export { createPostgresSyncPersistence };
