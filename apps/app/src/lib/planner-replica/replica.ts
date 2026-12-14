import {
  PLANNER_SYNC_BATCH_LIMIT,
  PLANNER_SYNC_CLIENT_REVISION,
  PLANNER_SYNC_CLIENT_REVISION_HEADER,
  PLANNER_SYNC_CURSOR_ANCHOR_HEADER,
  PLANNER_SYNC_ERROR_CODES,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  PLANNER_SYNC_SERVER_REVISION_HEADER,
  parsePlannerSyncCursorAnchor,
  parsePlannerSyncEntityResponse,
  parsePlannerSyncProtocolRevision,
  parseSyncFeaturesHeader,
  PLANNER_SYNC_ENTITIES_HEADER,
  PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER,
  PLANNER_SYNC_FEATURES_HEADER,
  plannerSyncErrorBodySchema,
  plannerSyncFailureSchema,
  isSyncEntityMutation,
  type PlannerSyncEntityResponse,
  type PlannerSyncMutation,
  type PlannerSyncRequest,
  type SyncChange,
  type SyncEntityChange,
  type SyncEntityMutation,
  type SyncFeatures,
  type SyncTask
} from "../planner-sync-protocol";
import { reportPlannerSyncUpdate, settlePlannerSyncUpdateRequired } from "../planner-sync-update";

import type { PlannerTask } from "../planner";
import { PlannerReplicaTaskOperations } from "./task-operations";
import {
  applyEntityChanges,
  clearEntityStages,
  entityFeatureState,
  entitySnapshotHeader,
  REPLICA_ENTITY_KINDS,
  resetEntityHistory,
  stageEntitySnapshotPages
} from "./entities";
import type { ConflictRetryOutcome, ConflictRetryReplica } from "./conflict-retry";
import {
  gateHeldOutboxRecords,
  heldOutboxRecords,
  isEntityCreate,
  uploadableOutboxRecords
} from "./entity-dependencies";
import { foldSettledEntityMutation } from "./entity-projection";
import {
  applyQueuedToRow,
  parseQueuedMutation,
  queuedFields,
  queuedRowIds,
  storedEntityMutationTitle,
  uploadedMutation
} from "./queued-mutations";
import {
  rebuildRowsFromQueue,
  unsyncedCreatedRows,
  usesAnyRow,
  writtenRowIds
} from "./queued-row-rebuild";
import { PlannerQueueRecoveryError } from "../planner-queue-recovery-error";
import {
  committedTaskRowsStep,
  type ReplicaCommittedWrite,
  type ReplicaTaskRowsStep
} from "./replica-base";
import {
  ACTIVE_REPLICA_META_KEY,
  outboxEntityKey,
  syncLockName,
  type FailedMutationResult,
  type PlannerReplicaBootstrap,
  type PlannerReplicaConflict,
  type PlannerReplicaOptions,
  type PlannerReplicaSnapshot,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord,
  type ReplicaTaskRecord,
  type ReplicaTransactionTables,
  transactionTables,
  withTaskRowsStamp
} from "./storage";
import {
  PlannerSyncCadence,
  pullAppliedRemoteChange,
  pulledTaskId,
  remoteChangeCandidates,
  type PlannerPulledTaskChange,
  startPlannerSyncSchedule,
  uploadedRevisions,
  type PlannerSyncReason,
  type PlannerSyncScheduleEnvironment
} from "./sync-cadence";
import {
  PlannerReplicaSyncLeadership,
  type SyncLeaderOutcome,
  type SyncLeaderSyncResult
} from "./sync-leader";
import type { SyncActivityTracker } from "../sync-activity";
import {
  PlannerSyncCursorResetError,
  PlannerSyncRejectedError,
  PlannerSyncRequestError,
  PlannerSyncTransientError,
  PlannerSyncUpdateRequiredError,
  retryAfterMilliseconds
} from "./sync-errors";
import {
  canonicalSyncTask,
  hasPlacement,
  plannerTaskFromSyncTask,
  syncTasksEqual,
  taskKey
} from "./task-materialization";

/** Requests per sync call when the caller does not configure explicit delays. */
const DEFAULT_REQUEST_ATTEMPTS = 3;
const REQUEST_RETRY_BASE_MS = 250;
/** A longer server-directed wait ends this call and defers to the next trigger. */
const IN_CALL_RETRY_AFTER_LIMIT_MS = 2_000;
const SYNC_BACKOFF_BASE_MS = 1_000;
const SYNC_BACKOFF_MAX_MS = 5 * 60_000;
/** Bounds a hostile or mistaken `Retry-After` so a tab cannot stall for hours. */
const SYNC_RETRY_AFTER_MAX_MS = 10 * 60_000;

/**
 * Sync-owned replica metadata. The anchor records the cursor it belongs to:
 * an older tab that advances `cursor` with `{ ...meta, cursor }` keeps this
 * field, so an anchor is sent only while its cursor is still the current one.
 */
type StoredCursorAnchor = { cursor: string; anchor: string };
type SyncMetaRecord = ReplicaMetaRecord & { cursorAnchor?: StoredCursorAnchor | null };

type PlannerSyncExchange = {
  response: PlannerSyncEntityResponse;
  cursorAnchor: string | null;
  /** The `x-uredan-sync-features` advertisement; null when the response had none. */
  features: SyncFeatures | null;
};

function isEntityChange(change: SyncChange | SyncEntityChange): change is SyncEntityChange {
  return change.kind === "entity-upsert" || change.kind === "entity-delete";
}

export type PlannerReplicaSyncOptions = PlannerReplicaOptions & {
  /** Uniform random source in [0, 1) for retry jitter. */
  random?: () => number;
  /** Whether this call follows a user gesture, which may retry during backoff. */
  userActivation?: () => boolean;
  /**
   * Monotonic milliseconds for backoff deadlines. Defaults to
   * `performance.now()`, so a wall-clock change cannot stall or skip a wait.
   */
  monotonicNow?: () => number;
  /** Schedules the single wake-up sync when backoff ends; returns its cancel. */
  scheduleWakeUp?: (callback: () => void, delayMs: number) => () => void;
  /**
   * Whether this replica joins the per-owner-and-session sync leader election (LF-30). Defaults
   * to on for a live replica with a session binding that follows the browser's connectivity;
   * a forced-offline shell never leads or forwards.
   */
  syncLeadership?: boolean;
  /** How long one attachment transfer may hold the sync lock; see the transfer deadline below. */
  attachmentTransferDeadlineMs?: number;
  /** Adaptive visible cadence (ADR 0057 A.3); defaults to `PLANNER_SYNC_ADAPTIVE_CADENCE`. */
  adaptiveSyncCadence?: boolean;
  /**
   * Caps each sync run, for the Background Sync drain only (ADR 0057 B); page syncs never pass
   * one. Without it a run behaves exactly as before.
   */
  syncBudget?: PlannerReplicaSyncBudget;
  /**
   * The caller holds this owner's sync lock for the replica's whole life (the Background Sync
   * drain, ADR 0057 B), so syncs run without requesting it again. Page replicas never set it.
   */
  syncLockHeld?: boolean;
  /**
   * Review's Retry for a conflicted change: `retryRegisteredConflict`, which the page-facing
   * `createPlannerReplica` always supplies, or null where nothing resolves a conflict. The
   * Background Sync drain passes null, so the worker leaves out Retry's rebuilders. Without a
   * function, Retry fails closed: it keeps every conflict and queues nothing.
   */
  retryConflict: PlannerReplicaConflictRetry | null;
  /**
   * Parses an entity mutation with its registered schema before `write.appendEntity` queues it:
   * `syncEntityMutationSchema.parse`, which the page-facing `createPlannerReplica` always
   * supplies, or null where nothing queues one. The Background Sync drain passes null, so the
   * worker leaves out the entity mutation schemas. Without a function, queueing an entity change
   * fails closed: the write throws and queues nothing.
   */
  parseEntityMutation: ((input: unknown) => SyncEntityMutation) | null;
};

/** Rebuilds a conflicted change for Review's Retry, or returns null for a built-in kind. */
export type PlannerReplicaConflictRetry = (
  mutation: PlannerSyncMutation,
  replica: ConflictRetryReplica
) => Promise<ConflictRetryOutcome | null>;

/**
 * A cap on one sync run. A run stops only between pages, after the previous page committed, so
 * the cursor, entity floors, and staged changes stay where that page left them, queued changes
 * stay queued, and no error or conflict is recorded. A run always sends its first request, unless
 * `uploadsOnly` finds nothing to upload.
 */
export type PlannerReplicaSyncBudget = {
  /** Sync requests one run may send. */
  maxRequests: number;
  /** Monotonic milliseconds after the run starts; no request starts after it. */
  deadlineMs: number;
  /**
   * Every request aborts at the deadline, or this long after it starts if that is later, so a
   * hung request cannot hold the sync lock. Defaults to 10 seconds.
   */
  minRequestMs?: number;
  /**
   * Asked before each request. `true` stops the run there, like the budget, for example once a
   * tab leads and should sync instead.
   */
  shouldYield?: () => boolean | Promise<boolean>;
  /**
   * Sends a request only while a queued change is uploadable, so the run never pulls for its
   * own sake (the drain, ADR 0057 B). It still pulls the rest of an interrupted initial snapshot
   * that a queued change waits behind.
   */
  uploadsOnly?: boolean;
};

/** The default for `PlannerReplicaSyncBudget.minRequestMs`. */
const BUDGETED_REQUEST_MIN_MS = 10_000;

/**
 * How long one attachment transfer may hold the sync lock. The engine then aborts the run and
 * ends the sync, so a stalled upload never blocks later syncs or another tab's leadership; the
 * next sync starts a new run once this one settles.
 */
export const PLANNER_ATTACHMENT_TRANSFER_DEADLINE_MS = 120_000;

/** A replica store a transfer may read or write; the owner's `meta` row is always included. */
export type PlannerReplicaTransferStore = keyof ReplicaTransactionTables;

/**
 * One transfer run, bound to this replica's owner and session. There is no raw database: every
 * read and write goes through a transaction that first checks the run and the session, so a run
 * the engine has cancelled, or one that outlives a sign-out, purge, or account switch, cannot
 * write.
 */
export type PlannerReplicaAttachmentTransferContext = {
  readonly ownerId: string;
  /**
   * Aborted when the replica closes or is purged, when this tab loses sync leadership, and at the
   * transfer deadline. Pass it to every upload request; once it aborts the engine has moved on.
   */
  readonly signal: AbortSignal;
  /** Reads in one transaction over `stores`, for the active session only. */
  read<T>(
    stores: readonly PlannerReplicaTransferStore[],
    scope: (tables: ReplicaTransactionTables) => Promise<T>
  ): Promise<T>;
  /**
   * Writes in one read-write transaction over `stores`. It rejects without running `scope` once
   * `signal` has aborted or the owner's session is no longer the active one.
   */
  write<T>(
    stores: readonly PlannerReplicaTransferStore[],
    scope: (tables: ReplicaTransactionTables) => Promise<T>
  ): Promise<T>;
};

/**
 * Moves files saved on this device to the server (ADR 0056, "Transfer").
 *
 * - **When.** The sync engine runs it only in the tab that holds sync leadership, under the sync
 *   Web Lock, once a sync has uploaded every releasable outbox record and reached the server head,
 *   so the tasks those files belong to are acknowledged. A follower tab, or a browser without Web
 *   Locks, never runs it. A finished run releases held `add-attachment` records, and the engine
 *   uploads them in one more exchange.
 * - **Bounds.** The engine races the run against its `signal` (close, purge, leadership loss, and
 *   the deadline) and never starts a second run while an abandoned one is still settling. The
 *   transfer owns its upload concurrency: at most two uploads at once (ADR 0056).
 * - **Failures.** A rejection or a deadline is reported as attachment state: the
 *   `attachmentTransferError` property and an "Attachments" entry in sync details. It is not a
 *   task-sync failure: it writes no `lastError` and starts no backoff. The transfer marks the files
 *   it gives up on itself, so they can be reviewed.
 * - **Pending work.** Every file waiting to upload keeps a queued `add-attachment` outbox record,
 *   held until its upload finishes and released for the add to settle. The snapshot's
 *   `pendingCount`, the sync cadence, and the service worker's background drain read the outbox,
 *   so they see waiting files without calling the transfer.
 */
export type PlannerReplicaAttachmentTransfer = (
  context: PlannerReplicaAttachmentTransferContext
) => Promise<void>;

/** Why the engine stopped waiting for a transfer run. */
type AttachmentTransferStop = "closed" | "purged" | "leadership" | "deadline";

class AttachmentTransferStopped extends Error {
  constructor(readonly reason: AttachmentTransferStop) {
    super(
      reason === "deadline"
        ? "Attachment uploads took too long; they continue at the next sync."
        : "The attachment transfer was cancelled."
    );
    this.name = "AttachmentTransferStopped";
  }
}

function stoppedBy(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

/** Options for one sync request. */
export type PlannerReplicaSyncRequestOptions = {
  /** A user-requested retry: skips the client backoff, still honours `Retry-After`. */
  explicit?: boolean;
  /** An interval tick is dropped when the leader synced recently. */
  reason?: PlannerSyncReason;
};

/** How strongly a request needs a sync: an explicit Retry, then a trigger, then an interval tick. */
function syncRequestStrength(options: PlannerReplicaSyncRequestOptions): number {
  if (options.explicit) return 2;
  return options.reason === "interval" ? 0 : 1;
}

/** A sync the leader tab ran for this follower ended with an error. */
export class PlannerSyncLeaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlannerSyncLeaderError";
  }
}

/**
 * What one sync request did. `sync()` keeps returning only the snapshot; a
 * caller that must know whether the server was reached uses `attemptSync()`.
 */
export type PlannerReplicaSyncAttempt =
  | { status: "synced"; snapshot: PlannerReplicaSnapshot }
  | {
      /** Backoff or a server `Retry-After` is active; a wake-up sync is scheduled. */
      status: "deferred";
      snapshot: PlannerReplicaSnapshot;
      retryInMs: number;
    }
  | {
      status: "offline" | "local" | "unavailable";
      snapshot: PlannerReplicaSnapshot;
    };

/** What a budgeted sync did: stopping at its budget is distinct from finishing (ADR 0057 B). */
export type PlannerReplicaBudgetedSyncAttempt =
  | PlannerReplicaSyncAttempt
  | { status: "incomplete"; reason: "budget" | "yielded"; snapshot: PlannerReplicaSnapshot };

function defaultScheduleWakeUp(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  // A pending wake-up must not keep a non-browser process alive.
  (handle as unknown as { unref?: () => void }).unref?.();
  return () => clearTimeout(handle);
}

function defaultMonotonicNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}

/**
 * Index for retrying a conflicted placement: next to the original neighbour
 * that still exists in the destination, then the original edge, then the end.
 */
export function placementRetryIndex(
  destination: readonly { id: string }[],
  beforeId: string | null,
  afterId: string | null
): number {
  const afterIndex = afterId ? destination.findIndex(({ id }) => id === afterId) : -1;
  if (afterIndex >= 0) return afterIndex + 1;
  const beforeIndex = beforeId ? destination.findIndex(({ id }) => id === beforeId) : -1;
  if (beforeIndex >= 0) return beforeIndex;
  if (afterId === null && beforeId !== null) return 0;
  return destination.length;
}

export class PlannerReplica extends PlannerReplicaTaskOperations {
  private readonly syncOptions: PlannerReplicaSyncOptions;
  private consecutiveSyncFailures = 0;
  /** Exponential backoff after a failed sync (monotonic ms); a user gesture may retry sooner. */
  private backoffUntil = Number.NEGATIVE_INFINITY;
  /** A server `Retry-After` (monotonic ms); honoured by every automatic and manual sync. */
  private serverRetryAt = Number.NEGATIVE_INFINITY;
  private cancelWakeUp: (() => void) | null = null;
  private wakeUpAt = Number.POSITIVE_INFINITY;
  private readonly leadership: PlannerReplicaSyncLeadership | null;
  /** Monotonic start of this tab's latest sync, for coalescing interval ticks. */
  private lastSyncStartedAt = Number.NEGATIVE_INFINITY;
  /** The changes a closed gate held in this tab's last successful sync (ADR 0055, "Rollback"). */
  private lastGateHeldMutationIds: ReadonlySet<string> = new Set();
  private remoteSyncing = false;
  private forwardedSyncs = 0;
  private scheduleUsers = 0;
  private stopSchedule: (() => void) | null = null;
  private syncActivity: SyncActivityTracker | undefined;
  /** A remote user gesture forwarded by a follower tab, honoured for one sync. */
  private forwardedGesture = false;
  private pendingForward: {
    promise: Promise<PlannerReplicaSyncAttempt | null>;
    strength: number;
  } | null = null;
  /** Aggregate counts of this tab's latest sync, reported to follower tabs. */
  private lastSyncCounts: { label: string; value: number }[] = [];
  /** Why this replica's latest sync run stopped early under its `syncBudget`, if it did. */
  private budgetStop: "budget" | "yielded" | null = null;
  private attachmentTransfer: PlannerReplicaAttachmentTransfer | null = null;
  /** The latest transfer run until it settles, even after the engine stopped waiting for it. */
  private transferRun: { controller: AbortController; settled: Promise<void> } | null = null;
  private transferError: string | null = null;
  /** The adaptive visible interval (ADR 0057 A.3), shared with this owner's other tabs. */
  private readonly syncCadence: PlannerSyncCadence;

  constructor(options: PlannerReplicaSyncOptions) {
    super(options);
    this.syncOptions = options;
    this.syncCadence = new PlannerSyncCadence({
      now: () => this.monotonicNow(),
      post: (message) => this.postCoordinationMessage(message),
      adaptive: options.adaptiveSyncCadence,
      // Queued changes keep the steady interval; an upload queue joins this check (ADR 0056).
      pendingWork: () => this.snapshot.pendingCount > 0
    });
    this.syncActivity = options.syncActivity;
    const locks = typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    const leads =
      options.syncLeadership ??
      (options.mode === "live" && Boolean(options.syncScopeToken) && options.online === undefined);
    this.leadership =
      leads && options.mode === "live" && options.syncScopeToken && locks
        ? new PlannerReplicaSyncLeadership({
            locks,
            coordinationKey: this.coordinationKey,
            sessionBinding: options.syncScopeToken,
            post: (message) => this.postCoordinationMessage(message),
            runSync: (request) => this.runLeaderSync(request),
            leadershipChanged: (leader) => this.handleLeadershipChange(leader),
            remoteSyncChanged: (syncing, result) => this.handleRemoteSync(syncing, result)
          })
        : null;
  }

  parseEntityMutation(input: unknown): SyncEntityMutation {
    const parse = this.syncOptions.parseEntityMutation;
    if (!parse) throw new Error("This replica does not queue entity changes.");
    return parse(input);
  }

  /** Whether this tab currently runs syncs for every tab of its owner and session. */
  get isSyncLeader(): boolean {
    return this.leadership ? this.leadership.isLeader : true;
  }

  /** Replaces the diagnostics tracker that records this tab's syncs. */
  setSyncActivity(tracker: SyncActivityTracker | undefined) {
    this.syncActivity = tracker;
  }

  override async initialize(): Promise<PlannerReplicaSnapshot> {
    const snapshot = await super.initialize();
    if (this.initialized && !this.purged) void this.leadership?.start();
    return snapshot;
  }

  protected override syncActive(): boolean {
    return this.syncing || this.remoteSyncing || this.forwardedSyncs > 0;
  }

  protected override handleCoordinationMessage(message: unknown): void {
    if (this.syncCadence.receive(message)) return;
    this.leadership?.receive(message);
  }

  protected override handleConnectionClosed(): void {
    // A newer tab is upgrading the database: let another tab lead.
    this.leadership?.stop();
  }

  protected override markPurged(): void {
    this.stopAttachmentTransfer("purged");
    this.attachmentTransfer = null;
    this.transferError = null;
    this.leadership?.stop();
    this.stopSchedule?.();
    this.stopSchedule = null;
    super.markPurged();
  }

  /** An older tab asked peers to sync; only the leader answers. */
  protected override handlePeerSyncRequest(): Promise<unknown> {
    if (!this.isSyncLeader) return Promise.resolve();
    return this.sync();
  }

  private handleLeadershipChange(leader: boolean) {
    if (!leader) {
      // Only the leader moves files; another tab takes over at its next sync, and reports its own
      // failures, so this tab's report is stale.
      this.stopAttachmentTransfer("leadership");
      this.transferError = null;
      return;
    }
    // A sync the previous leader was showing ended with it; this tab now reports its own.
    if (this.remoteSyncing) {
      this.remoteSyncing = false;
      this.republish();
    }
    if (!this.initialized || this.purged) return;
    // Work queued while the previous leader was closing is uploaded now.
    if (this.outboxRecords.size > 0) this.requestSync("trigger");
  }

  private handleRemoteSync(syncing: boolean, result?: SyncLeaderSyncResult) {
    // Every tab's sync details list the leader's syncs, as each tab used to list its own.
    if (!syncing && result) {
      this.syncActivity
        ?.start("Tasks", result.counts)
        .finish(result.succeeded ? "succeeded" : "failed");
    }
    if (this.remoteSyncing === syncing) return;
    this.remoteSyncing = syncing;
    this.republish();
  }

  private republish() {
    if (!this.initialized || this.purged) return;
    void this.enqueueProjection(async () => {
      if (this.currentMeta && this.initialized && !this.purged) {
        await this.publish(this.currentMeta, { probeRecovery: false });
      }
    });
  }

  /**
   * Runs this tab's foreground sync triggers (focus, visibility, `online`, and the visible
   * interval in `sync-cadence.ts`) until every caller stops them. Every trigger goes to the
   * sync leader, so several tabs cost one poll.
   */
  startSyncSchedule(environment?: PlannerSyncScheduleEnvironment): () => void {
    this.scheduleUsers += 1;
    // A mock replica has no server, but its triggers still republish the offline phase.
    this.stopSchedule ??= startPlannerSyncSchedule(
      (reason) => this.requestSync(reason),
      environment,
      this.syncCadence
    );
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.scheduleUsers -= 1;
      if (this.scheduleUsers > 0) return;
      this.stopSchedule?.();
      this.stopSchedule = null;
    };
  }

  /** Fire-and-forget sync through the leader; failures publish the durable error state. */
  requestSync(reason: PlannerSyncReason = "trigger") {
    if (!this.initialized || this.purged) return;
    void this.attemptSync({ reason }).catch(() => undefined);
  }

  /** Records the bootstrap a shared tab replica was not created with (offline shell data). */
  async adoptBootstrap(bootstrap: PlannerReplicaBootstrap): Promise<void> {
    if (!this.initialized) {
      this.bootstrapOverride = bootstrap;
      return;
    }
    await this.db.transaction("rw", this.db.meta, async (transaction) => {
      const tables = transactionTables(transaction);
      const meta = await this.boundMeta(tables);
      const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertSessionFence(meta, active);
      await tables.meta.put({ ...meta, bootstrap, lastOpenedAt: this.now() });
    });
  }

  /**
   * Writes canonical task results from online endpoints (status, checklist, recurrence, reminders,
   * grouping, split, and the like) into the replica as server state (LF-37). Nothing becomes
   * pending: queued local changes are replayed on top, as after a pull. A result older than the
   * server state already held (a lower task version) is ignored, and the next pull replaces
   * these rows with their revisioned server records.
   */
  async applyCanonicalTasks(tasks: readonly PlannerTask[]): Promise<void> {
    if (tasks.length === 0) return;
    const latest = new Map(tasks.map((task) => [task.id, task]));
    await this.commitCanonical([...latest.keys()], (id, record, at) => {
      const canonical = latest.get(id)!;
      const server = record.serverTask;
      // An equal version is no newer than what a pull already stored.
      if (server && (canonical.version ?? 0) <= server.version) return null;
      return canonicalSyncTask(canonical, server ?? record.task, at);
    });
  }

  /**
   * Merges canonical field values from an online endpoint (recurrence, reminder, checklist
   * progress, and the like) into the stored server row of one task. The values land on the
   * server state the replica last received, never on queued local edits; a result without a
   * newer task version than that server state is ignored.
   */
  async applyCanonicalTaskValues(taskId: string, values: Partial<PlannerTask>): Promise<void> {
    await this.commitCanonical([taskId], (_id, record, at) => {
      const server = record.serverTask;
      if (!server || values.version === undefined || values.version <= server.version) {
        return null;
      }
      // The round trip through PlannerTask is lossy (a missing organization order becomes a
      // group index), so only the fields these values change replace the stored ones.
      const current = plannerTaskFromSyncTask(server, 0);
      const unchanged = canonicalSyncTask(current, server, at) as Record<string, unknown>;
      const changed = canonicalSyncTask(
        { ...current, ...values, id: server.id },
        server,
        at
      ) as Record<string, unknown>;
      const next: Record<string, unknown> = { ...server, updatedAt: at };
      for (const key of Object.keys(changed)) {
        if (!syncTasksEqual(changed[key], unchanged[key])) next[key] = changed[key];
      }
      return next as SyncTask;
    });
  }

  /** Writes canonical server rows and replays queued local work on top, without queueing. */
  private async commitCanonical(
    ids: readonly string[],
    serverTaskFor: (id: string, record: ReplicaTaskRecord, at: string) => SyncTask | null
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return;
    const ownerId = this.options.ownerId;
    const write = await this.enqueueProjection(async () => {
      let committed: ReplicaCommittedWrite | null = null;
      try {
        await this.db.transaction(
          "rw",
          this.db.tasks,
          this.db.outbox,
          this.db.meta,
          async (transaction) => {
            const tables = transactionTables(transaction);
            const meta = await tables.meta.get(ownerId);
            if (!meta) throw new Error("Planner replica has not been initialized.");
            this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
            const stored = await tables.tasks.bulkGet(ids.map((id) => taskKey(ownerId, id)));
            const outbox = (await tables.outbox.where("ownerId").equals(ownerId).toArray()).sort(
              (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
            );
            const at = this.now();
            const rows = new Map<string, ReplicaTaskRecord | null>();
            for (const [index, id] of ids.entries()) {
              const record: ReplicaTaskRecord = stored[index] ?? {
                ownerId,
                id,
                serverTask: null,
                task: null,
                seededFromInitial: false
              };
              const serverTask = serverTaskFor(id, record, at);
              if (!serverTask) continue;
              let task: SyncTask | null = serverTask;
              for (const pending of outbox) {
                if (queuedRowIds(pending.mutation).includes(id)) {
                  task = applyQueuedToRow(task, pending.mutation, pending.createdAt, id);
                }
              }
              rows.set(id, { ...record, serverTask, task, seededFromInitial: false });
            }
            if (rows.size === 0) return;
            await tables.tasks.bulkPut(
              [...rows.values()].filter((row): row is ReplicaTaskRecord => row !== null)
            );
            const nextMeta = withTaskRowsStamp(meta);
            await tables.meta.put(nextMeta);
            committed = { rows, meta: nextMeta, metaBefore: meta };
          }
        );
      } catch (error) {
        throw this.recordStorageWriteFailure(error);
      }
      const applied = committed as ReplicaCommittedWrite | null;
      if (applied) this.applyCommittedWriteNow(applied);
      return applied;
    });
    if (write) this.notifyChanged(write.rows.keys(), false, committedTaskRowsStep(write));
  }

  /** Wall-clock milliseconds, only for parsing an HTTP-date `Retry-After`. */
  private nowMs(): number {
    return Date.parse(this.now());
  }

  private monotonicNow(): number {
    return (this.syncOptions.monotonicNow ?? defaultMonotonicNow)();
  }

  private random(): number {
    return (this.syncOptions.random ?? Math.random)();
  }

  private userActivated(): boolean {
    if (this.syncOptions.userActivation) return this.syncOptions.userActivation();
    if (typeof navigator === "undefined") return false;
    const activation = (navigator as Navigator & { userActivation?: { isActive?: boolean } })
      .userActivation;
    return activation?.isActive === true;
  }

  /** True while an automatic sync should leave the server alone. */
  private syncDeferred(): boolean {
    const now = this.monotonicNow();
    if (now < this.serverRetryAt) return true;
    return now < this.backoffUntil && !(this.forwardedGesture || this.userActivated());
  }

  /** When an automatic sync may next reach the server. */
  private syncAllowedAt(): number {
    return Math.max(this.serverRetryAt, this.backoffUntil);
  }

  /**
   * Keeps exactly one pending wake-up for the end of the current wait, so a
   * trigger dropped during backoff (an `online` event, a peer request, an
   * edit) still leads to a sync once the wait is over.
   */
  private scheduleWakeUp() {
    const at = this.syncAllowedAt();
    if (!Number.isFinite(at) || at <= this.monotonicNow()) return;
    if (this.cancelWakeUp && this.wakeUpAt === at) return;
    this.clearWakeUp();
    this.wakeUpAt = at;
    const schedule = this.syncOptions.scheduleWakeUp ?? defaultScheduleWakeUp;
    this.cancelWakeUp = schedule(
      () => {
        this.cancelWakeUp = null;
        this.wakeUpAt = Number.POSITIVE_INFINITY;
        // The replica publishes a durable error state; nobody awaits a wake-up.
        void this.sync().catch(() => undefined);
      },
      Math.max(0, at - this.monotonicNow())
    );
  }

  private clearWakeUp() {
    this.cancelWakeUp?.();
    this.cancelWakeUp = null;
    this.wakeUpAt = Number.POSITIVE_INFINITY;
  }

  private recordSyncFailure(error: unknown) {
    this.consecutiveSyncFailures += 1;
    const exponent = Math.min(this.consecutiveSyncFailures - 1, 20);
    const ceiling = Math.min(SYNC_BACKOFF_MAX_MS, SYNC_BACKOFF_BASE_MS * 2 ** exponent);
    // Equal jitter keeps a minimum wait while spreading tabs and devices apart.
    const delay = ceiling / 2 + this.random() * (ceiling / 2);
    const now = this.monotonicNow();
    this.backoffUntil = now + delay;
    if (error instanceof PlannerSyncTransientError && error.retryAfterMs !== null) {
      this.serverRetryAt = now + Math.min(error.retryAfterMs, SYNC_RETRY_AFTER_MAX_MS);
    }
    this.scheduleWakeUp();
  }

  private recordSyncSuccess() {
    this.consecutiveSyncFailures = 0;
    this.backoffUntil = Number.NEGATIVE_INFINITY;
    this.serverRetryAt = Number.NEGATIVE_INFINITY;
    this.clearWakeUp();
    settlePlannerSyncUpdateRequired();
  }

  override close() {
    this.stopAttachmentTransfer("closed");
    this.attachmentTransfer = null;
    this.transferError = null;
    this.clearWakeUp();
    this.leadership?.stop();
    this.stopSchedule?.();
    this.stopSchedule = null;
    super.close();
  }

  private async rebase(
    response: PlannerSyncEntityResponse,
    cursorAnchor: string | null = null,
    features: SyncFeatures | null = null
  ) {
    try {
      await this.commitRebase(response, cursorAnchor, features);
    } catch (error) {
      // QuotaExceededError and other IndexedDB write failures commit nothing and
      // surface through the unsafe-storage state; other errors pass through.
      throw this.recordStorageWriteFailure(error);
    }
  }

  /**
   * Applies one response in one IndexedDB transaction (ADR 0010). It reads by key only the rows
   * the response or its settled mutations touch, replays the remaining outbox over those rows,
   * and writes only the records that changed (LF-29). Completing an initial snapshot still visits
   * every row once, to drop tasks the server no longer has.
   */
  private async commitRebase(
    response: PlannerSyncEntityResponse,
    cursorAnchor: string | null,
    features: SyncFeatures | null
  ) {
    let reloadEverything = false;
    const write = await this.enqueueProjection(async () => {
      let committed: ReplicaCommittedWrite | null = null;
      await this.db.transaction(
        "rw",
        [
          this.db.tasks,
          this.db.outbox,
          this.db.meta,
          this.db.conflicts,
          this.db.attachmentBlobs,
          ...this.entityTables()
        ],
        async (transaction) => {
          const tables = transactionTables(transaction);
          const ownerId = this.options.ownerId;
          const meta = await tables.meta.get(ownerId);
          if (!meta) throw new Error("Planner replica has not been initialized.");
          const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
          this.assertActiveSession(meta, active);
          const stagedChanges = meta.stagedChanges ?? [];
          const stagedEntityChanges = meta.stagedEntityChanges ?? [];
          // Entity changes (ADR 0055) share the page with task changes; a revision group's
          // entity rows follow its task rows, so both apply with the group's final page.
          const responseTaskChanges = response.changes.filter(
            (change): change is SyncChange => !isEntityChange(change)
          );
          const responseEntityChanges = response.changes.filter(isEntityChange);
          const startsInitialSnapshot =
            this.options.mode === "live" &&
            (!meta.fullySynced || meta.taskProjectionRefreshPending === true) &&
            meta.cursor === null &&
            (meta.continuation ?? null) === null;
          const collectingInitialSnapshot =
            meta.initialSnapshotTaskIds !== undefined || startsInitialSnapshot;
          const initialSnapshotTaskIds = collectingInitialSnapshot
            ? new Set(meta.initialSnapshotTaskIds ?? [])
            : null;
          if (initialSnapshotTaskIds) {
            for (const change of responseTaskChanges) {
              if (change.kind === "upsert") initialSnapshotTaskIds.add(change.task.id);
            }
          }
          const completesInitialSnapshot =
            initialSnapshotTaskIds !== null && response.continuation === null && !response.hasMore;
          const changesToApply =
            response.continuation === null ? [...stagedChanges, ...responseTaskChanges] : [];
          // A `deferred` result is not a settlement: a closed gate holds the change (ADR 0055).
          const resultById = new Map(
            response.results.flatMap((result) =>
              result.status === "deferred" ? [] : [[result.mutationId, result] as const]
            )
          );
          const outbox = (await tables.outbox.where("ownerId").equals(ownerId).toArray()).sort(
            (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
          );
          const settled = outbox.filter(({ mutationId }) => resultById.has(mutationId));
          const remaining = outbox.filter(({ mutationId }) => !resultById.has(mutationId));

          const touched = new Set<string>();
          for (const pending of settled) {
            for (const id of queuedRowIds(pending.mutation)) touched.add(id);
          }
          for (const change of changesToApply) {
            touched.add(change.kind === "upsert" ? change.task.id : change.taskId);
          }
          const recordById = new Map<string, ReplicaTaskRecord>();
          if (completesInitialSnapshot) {
            reloadEverything = true;
            for (const record of await tables.tasks.where("ownerId").equals(ownerId).toArray()) {
              recordById.set(record.id, record);
            }
          } else if (touched.size > 0) {
            const ids = [...touched];
            const stored = await tables.tasks.bulkGet(ids.map((id) => taskKey(ownerId, id)));
            for (const [index, id] of ids.entries()) {
              const record = stored[index];
              if (record) recordById.set(id, record);
            }
          }
          const recordFor = (id: string): ReplicaTaskRecord => {
            const existing = recordById.get(id);
            if (existing) return existing;
            const created: ReplicaTaskRecord = {
              ownerId,
              id,
              serverTask: null,
              task: null,
              seededFromInitial: false
            };
            recordById.set(id, created);
            return created;
          };

          const conflicts: PlannerReplicaConflict[] = [];
          const foldedEntities = new Set<string>();
          let settledEntityWrites = 0;
          for (const pending of settled) {
            const result = resultById.get(pending.mutationId)!;
            const rowIds = queuedRowIds(pending.mutation);
            const record = recordById.get(pending.taskId);
            if (result.status === "applied" || result.status === "duplicate") {
              // ADR 0056: the device copy goes once the server has the file.
              if (pending.mutation.kind === "add-attachment") {
                await tables.attachmentBlobs.delete([ownerId, pending.mutation.attachmentId]);
              }
              if (
                await foldSettledEntityMutation(
                  tables,
                  ownerId,
                  pending,
                  result.revision ?? null,
                  // Every change through the request's cursor was applied before it was sent:
                  // mutations upload only when no revision group is staged.
                  meta.cursor,
                  foldedEntities
                )
              ) {
                settledEntityWrites += 1;
              }
              for (const rowId of rowIds) {
                const row = recordById.get(rowId);
                // Recovery may already have pulled this receipt's canonical version.
                // Replaying an older duplicate must not replace newer server fields.
                const alreadyObserved =
                  row?.serverTask &&
                  result.revision &&
                  BigInt(row.serverTask.revision) >= BigInt(result.revision);
                if (!row || alreadyObserved) continue;
                row.serverTask = applyQueuedToRow(
                  row.serverTask,
                  pending.mutation,
                  pending.createdAt,
                  rowId
                );
                if (row.serverTask && result.revision) {
                  row.serverTask = { ...row.serverTask, revision: result.revision };
                }
              }
            } else {
              const serverTask =
                result.status === "conflict" ? result.serverTask : (record?.serverTask ?? null);
              if (record && result.status === "conflict") record.serverTask = serverTask;
              if (record && result.status === "rejected" && result.reason === "not-found") {
                record.serverTask = null;
              }
              const conflict = this.toConflict(
                pending,
                result as FailedMutationResult,
                record?.task ?? null,
                serverTask,
                await this.entityTitle(tables, pending)
              );
              conflicts.push(conflict);
              await tables.conflicts.put(conflict);
            }
          }
          if (settled.length > 0) {
            await tables.outbox.bulkDelete(
              settled.map(({ mutationId }) => taskKey(ownerId, mutationId))
            );
          }

          for (const change of changesToApply) {
            const id = change.kind === "upsert" ? change.task.id : change.taskId;
            const existing = recordFor(id);
            // A canonical online result (LF-37) can be newer than a page read before it. During
            // a forward pull, a lower task version for the same task is that older page; a
            // snapshot always replaces, so a restored server can lower it.
            const supersededByCanonical =
              !collectingInitialSnapshot &&
              change.kind === "upsert" &&
              existing.serverTask !== null &&
              change.task.version < existing.serverTask.version;
            if (!supersededByCanonical) {
              existing.serverTask = change.kind === "upsert" ? change.task : null;
            }
            existing.seededFromInitial = false;
          }

          if (completesInitialSnapshot) {
            for (const record of recordById.values()) {
              const seededFromInitial =
                record.seededFromInitial ?? record.serverTask?.revision === "0";
              if (seededFromInitial && !initialSnapshotTaskIds.has(record.id)) {
                record.serverTask = null;
              }
              record.seededFromInitial = false;
              touched.add(record.id);
            }
          }

          const pendingByRow = new Map<string, ReplicaOutboxRecord[]>();
          for (const pending of remaining) {
            for (const id of queuedRowIds(pending.mutation)) {
              if (!touched.has(id)) continue;
              const list = pendingByRow.get(id) ?? [];
              list.push(pending);
              pendingByRow.set(id, list);
            }
          }
          const rows = new Map<string, ReplicaTaskRecord | null>();
          const written: ReplicaTaskRecord[] = [];
          for (const id of touched) {
            const record = recordFor(id);
            let task = record.serverTask;
            for (const pending of pendingByRow.get(id) ?? []) {
              task = applyQueuedToRow(task, pending.mutation, pending.createdAt, id);
            }
            record.task = task;
            written.push(record);
            rows.set(id, record);
          }
          if (written.length > 0) await tables.tasks.bulkPut(written);

          // Entities (ADR 0055): the advertisement first, then snapshot pages, then the changes
          // of completed revision groups, so a change newer than a completed snapshot applies.
          const featureState = entityFeatureState(meta, features);
          if (featureState.clearStages.length > 0) {
            await clearEntityStages(tables, ownerId, featureState.clearStages);
          }
          const snapshotState = await stageEntitySnapshotPages(
            tables,
            ownerId,
            featureState.fields,
            response.entitySnapshots ?? []
          );
          const entityWrites =
            settledEntityWrites +
            snapshotState.written +
            (response.continuation === null
              ? await applyEntityChanges(tables, ownerId, snapshotState, [
                  ...stagedEntityChanges,
                  ...responseEntityChanges
                ])
              : 0);
          const nextMeta: SyncMetaRecord = {
            ...(written.length > 0 || entityWrites > 0 ? withTaskRowsStamp(meta) : meta),
            ...featureState.fields,
            entityFloors: snapshotState.entityFloors,
            entitySnapshots: snapshotState.entitySnapshots,
            stagedEntityChanges:
              response.continuation === null
                ? []
                : [...stagedEntityChanges, ...responseEntityChanges],
            cursor: response.cursor,
            cursorAnchor: cursorAnchor ? { cursor: response.cursor, anchor: cursorAnchor } : null,
            continuation: response.continuation,
            stagedChanges:
              response.continuation === null ? [] : [...stagedChanges, ...responseTaskChanges],
            initialSnapshotTaskIds: completesInitialSnapshot
              ? undefined
              : initialSnapshotTaskIds
                ? [...initialSnapshotTaskIds]
                : undefined,
            taskProjectionRefreshPending: completesInitialSnapshot
              ? false
              : meta.taskProjectionRefreshPending,
            fullySynced: meta.fullySynced || (!response.hasMore && response.continuation === null),
            lastSyncedAt: response.serverNow,
            lastError: null,
            lastFailedMutationId: null,
            entitlement: response.entitlement
          };
          await tables.meta.put(nextMeta);
          const conflictRecords =
            conflicts.length > 0
              ? await tables.conflicts.where("ownerId").equals(ownerId).toArray()
              : undefined;
          committed = {
            rows,
            outboxDeleted: settled.map(({ mutationId }) => mutationId),
            conflicts: conflictRecords,
            meta: nextMeta,
            metaBefore: meta
          };
        }
      );
      const applied = committed as ReplicaCommittedWrite | null;
      if (applied && !reloadEverything) this.applyCommittedWriteNow(applied);
      return applied;
    });
    if (!write) return;
    if (reloadEverything) {
      await this.reloadAll();
      this.notifyChanged(null);
      return;
    }
    this.notifyChanged(write.rows.keys(), false, committedTaskRowsStep(write));
  }

  /**
   * The conflict record of a failed or set-aside mutation. An entity mutation (ADR 0055) is named
   * by `entityTitle`, which the caller reads from the entity stores in its transaction.
   */
  private toConflict(
    pending: ReplicaOutboxRecord,
    result: FailedMutationResult,
    localTask: SyncTask | null,
    serverTask: SyncTask | null,
    entityTitle: string | null = null
  ): PlannerReplicaConflict {
    return {
      ownerId: pending.ownerId,
      mutationId: pending.mutationId,
      taskId: pending.taskId,
      entityKey: outboxEntityKey(pending),
      mutation: pending.mutation,
      status: result.status,
      reason: result.reason,
      fields: result.status === "conflict" ? result.fields : queuedFields(pending.mutation),
      taskTitle: entityTitle ?? localTask?.title ?? serverTask?.title ?? "Task",
      localTask,
      serverTask,
      createdAt: this.now()
    };
  }

  /** The queue-review title of an entity mutation, or null for a task mutation. */
  private async entityTitle(
    tables: ReplicaTransactionTables,
    pending: ReplicaOutboxRecord
  ): Promise<string | null> {
    return isSyncEntityMutation(pending.mutation)
      ? storedEntityMutationTitle(tables, this.options.ownerId, pending.mutation)
      : null;
  }

  /** Resolves with the snapshot, including when the sync was deferred or offline. */
  async sync(options: PlannerReplicaSyncRequestOptions = {}): Promise<PlannerReplicaSnapshot> {
    return (await this.attemptSync(options)).snapshot;
  }

  /**
   * Like `sync()`, but says whether the server was reached. A deferred attempt
   * keeps local work and the last error visible, as offline does, and leaves
   * one wake-up sync scheduled for the end of the wait.
   *
   * In a follower tab the request goes to the sync leader (LF-30), which runs it and answers
   * with its outcome; its committed changes arrive here as ordinary peer changes.
   */
  async attemptSync(
    options: PlannerReplicaSyncRequestOptions = {}
  ): Promise<PlannerReplicaSyncAttempt> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return { status: "unavailable", snapshot: this.snapshot };
    if (this.options.mode === "mock") return { status: "local", snapshot: await this.refresh() };
    if (!this.isOnline()) return { status: "offline", snapshot: await this.refresh() };
    // The session key is derived asynchronously; until it exists this tab cannot tell
    // whether it follows.
    if (this.leadership) await this.leadership.start();
    if (this.leadership?.isFollower) {
      // A request joins one already with the leader only if that one is at least as strong:
      // an edit's trigger must not be dropped as an early interval tick, and a Retry must skip
      // the backoff a plain trigger honours.
      const strength = syncRequestStrength(options);
      let pending = this.pendingForward;
      if (!pending || pending.strength < strength) {
        const promise: Promise<PlannerReplicaSyncAttempt | null> = this.forwardToLeader(
          options
        ).finally(() => {
          if (this.pendingForward?.promise === promise) this.pendingForward = null;
        });
        pending = { promise, strength };
        this.pendingForward = pending;
      }
      const outcome = await pending.promise;
      if (outcome) return outcome;
    }
    return this.attemptLocalSync(options, this.userActivated());
  }

  private async forwardToLeader(
    options: PlannerReplicaSyncRequestOptions
  ): Promise<PlannerReplicaSyncAttempt | null> {
    this.forwardedSyncs += 1;
    if (this.forwardedSyncs === 1) this.republish();
    let outcome: SyncLeaderOutcome | null;
    try {
      outcome = await this.leadership!.forward({
        explicit: options.explicit === true,
        reason: options.reason ?? "trigger",
        userGesture: this.userActivated()
      });
    } finally {
      this.forwardedSyncs -= 1;
    }
    if (!outcome) return null;
    const snapshot = await this.refresh();
    if (outcome.status === "failed") throw new PlannerSyncLeaderError(outcome.message);
    if (outcome.status === "deferred") {
      return { status: "deferred", snapshot, retryInMs: outcome.retryInMs };
    }
    return { status: outcome.status, snapshot };
  }

  /** The leader runs a follower's request as its own sync. */
  private async runLeaderSync(request: {
    explicit: boolean;
    userGesture: boolean;
    reason: PlannerSyncReason;
  }): Promise<SyncLeaderOutcome> {
    if (!this.initialized || this.purged) return { status: "unavailable" };
    if (!this.isOnline()) return { status: "offline" };
    const attempt = await this.attemptLocalSync(
      { explicit: request.explicit, reason: request.reason },
      request.userGesture
    );
    return attempt.status === "deferred"
      ? { status: "deferred", retryInMs: attempt.retryInMs }
      : { status: attempt.status };
  }

  private async attemptLocalSync(
    options: PlannerReplicaSyncRequestOptions,
    userGesture: boolean,
    rerun = 0
  ): Promise<PlannerReplicaSyncAttempt> {
    if (this.syncPromise) {
      const snapshot = await this.syncPromise;
      // The joined sync may have read the outbox before a record this request is about (from
      // this tab or a follower) committed; upload anything still queued.
      if (rerun < 2 && (await this.outboxHasRecords())) {
        return this.attemptLocalSync({ ...options, reason: "trigger" }, userGesture, rerun + 1);
      }
      return { status: "synced", snapshot };
    }
    if (options.explicit) this.backoffUntil = Number.NEGATIVE_INFINITY;
    if (
      options.reason === "interval" &&
      !this.syncCadence.intervalSyncDue(this.lastSyncStartedAt)
    ) {
      return { status: "synced", snapshot: await this.refresh() };
    }
    this.forwardedGesture = userGesture;
    const deferred = this.syncDeferred();
    this.forwardedGesture = false;
    if (deferred) {
      this.scheduleWakeUp();
      return {
        status: "deferred",
        snapshot: await this.refresh(),
        retryInMs: Math.max(0, this.syncAllowedAt() - this.monotonicNow())
      };
    }
    return { status: "synced", snapshot: await this.coordinatedSync() };
  }

  /**
   * Queued records a sync may upload: every record except those held for an entity create, and
   * those a closed gate holds (ADR 0055, "Rollback"). Without `gateHeld`, the records the last
   * sync found held count as held, so they never start another sync on their own; the next
   * sync still offers them first, and applies them once the gate reopens.
   */
  private async uploadableOutboxCount(
    gateHeld: ReadonlySet<string> = this.lastGateHeldMutationIds
  ): Promise<number> {
    const queued = await this.db.outbox.where("ownerId").equals(this.options.ownerId).toArray();
    if (queued.length === 0) return 0;
    const uploadable = uploadableOutboxRecords(queued, await this.storedConflicts());
    const gated = gateHeldOutboxRecords(uploadable, gateHeld);
    return uploadable.length - gated.size;
  }

  private storedConflicts(): Promise<PlannerReplicaConflict[]> {
    return this.db.conflicts.where("ownerId").equals(this.options.ownerId).toArray();
  }

  private async outboxHasRecords(): Promise<boolean> {
    return (await this.uploadableOutboxCount()) > 0;
  }

  private coordinatedSync(): Promise<PlannerReplicaSnapshot> {
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    const synchronize = () => this.performSync();
    const run = async (): Promise<PlannerReplicaSnapshot> => {
      if (!lockManager || this.syncOptions.syncLockHeld) return synchronize();
      return await lockManager.request(
        syncLockName(this.coordinationKey),
        async () => await synchronize()
      );
    };
    const promise = run().finally(() => {
      this.syncPromise = null;
    });
    this.syncPromise = promise;
    return promise;
  }

  /** An explicit retry skips the client backoff but still honours `Retry-After`. */
  retry = () => this.sync({ explicit: true });

  /**
   * One sync within this replica's `syncBudget`, for the Background Sync drain (ADR 0057 B).
   * A run that stopped at its budget answers `incomplete`, so the caller can ask to run again.
   */
  async attemptBudgetedSync(): Promise<PlannerReplicaBudgetedSyncAttempt> {
    this.budgetStop = null;
    const attempt = await this.attemptSync();
    if (attempt.status === "synced" && this.budgetStop) {
      return { status: "incomplete", reason: this.budgetStop, snapshot: attempt.snapshot };
    }
    return attempt;
  }

  /**
   * Registers the attachment transfer each sync runs (ADR 0056); null removes it, with its
   * failure report. A closed or purged replica drops its transfer and ignores a new one.
   */
  setAttachmentTransfer(transfer: PlannerReplicaAttachmentTransfer | null): void {
    this.attachmentTransfer = this.isClosed || this.purged ? null : transfer;
    if (!this.attachmentTransfer) this.transferError = null;
  }

  /**
   * Fenced reads and writes of the files saved on this device (ADR 0056), for the active session
   * only, like a transfer run's. `attachment-blobs.ts` saves and sweeps files through it.
   */
  attachmentFiles(): Omit<PlannerReplicaAttachmentTransferContext, "signal"> {
    return this.transferContext(new AbortController().signal);
  }

  /**
   * The latest transfer run's failure, never a task-sync error. A later run that finishes clears
   * it, and so do a cancelled run, a lost leadership, and removing the transfer.
   */
  get attachmentTransferError(): string | null {
    return this.transferError;
  }

  private stopAttachmentTransfer(reason: AttachmentTransferStop) {
    const controller = this.transferRun?.controller;
    if (controller && !controller.signal.aborted) {
      controller.abort(new AttachmentTransferStopped(reason));
    }
  }

  private transferContext(signal: AbortSignal): PlannerReplicaAttachmentTransferContext {
    const fenced = <T>(
      mode: "r" | "rw",
      stores: readonly PlannerReplicaTransferStore[],
      scope: (tables: ReplicaTransactionTables) => Promise<T>
    ): Promise<T> => {
      if (signal.aborted) return Promise.reject(signal.reason);
      const names = [...new Set<string>(["meta", ...stores])];
      return this.db.transaction(mode, names, async (transaction) => {
        const tables = transactionTables(transaction);
        if (signal.aborted) throw signal.reason;
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        if (mode === "rw") this.assertActiveSession(meta, active);
        else this.assertSessionFence(meta, active);
        return scope(tables);
      });
    };
    return {
      ownerId: this.options.ownerId,
      signal,
      read: (stores, scope) => fenced("r", stores, scope),
      write: (stores, scope) => fenced("rw", stores, scope)
    };
  }

  /**
   * Runs the registered transfer in the sync leader; true when it released outbox records to
   * upload. A close or purge during the run ends the sync; any other failure or cancellation is
   * attachment state, so the task sync that already reached the head still succeeds.
   */
  private async transferAttachments(
    activity: SyncActivityTracker | undefined,
    gateHeld: ReadonlySet<string>
  ): Promise<boolean> {
    const transfer = this.attachmentTransfer;
    if (!transfer || this.leadership?.isLeader !== true) return false;
    // A budgeted run (the Background Sync drain, ADR 0057 B) uploads queued task changes only.
    // A transfer has its own deadline and abort, which the drain's budget does not bound.
    if (this.syncOptions.syncBudget) return false;
    // A run the engine stopped waiting for may still be settling; never start one beside it.
    if (this.transferRun) return false;
    const controller = new AbortController();
    const deadline = setTimeout(
      () => controller.abort(new AttachmentTransferStopped("deadline")),
      this.syncOptions.attachmentTransferDeadlineMs ?? PLANNER_ATTACHMENT_TRANSFER_DEADLINE_MS
    );
    const running = Promise.resolve().then(() => transfer(this.transferContext(controller.signal)));
    const run = {
      controller,
      settled: running.then(
        () => undefined,
        () => undefined
      )
    };
    this.transferRun = run;
    void run.settled.then(() => {
      clearTimeout(deadline);
      if (this.transferRun === run) this.transferRun = null;
    });
    const transferActivity = activity?.start("Attachments");
    try {
      await Promise.race([running, stoppedBy(controller.signal)]);
    } catch (error) {
      const stopped = error instanceof AttachmentTransferStopped ? error.reason : null;
      if (stopped === "closed" || stopped === "purged" || this.isClosed || this.purged) {
        transferActivity?.finish("cancelled");
        throw error;
      }
      if (stopped === "leadership") {
        transferActivity?.finish("cancelled");
        this.transferError = null;
        return false;
      }
      this.transferError = error instanceof Error ? error.message : "Attachment transfer failed.";
      transferActivity?.finish("failed");
      return false;
    } finally {
      clearTimeout(deadline);
    }
    transferActivity?.finish("succeeded");
    this.transferError = null;
    // A released record a closed gate holds in this sync is not uploadable: it must not start
    // another exchange (ADR 0055, "Rollback").
    return (await this.uploadableOutboxCount(gateHeld)) > 0;
  }

  /** The stored server version of each task a pulled change is about (ADR 0057 A.3). */
  private async storedServerVersions(
    changes: readonly PlannerPulledTaskChange[]
  ): Promise<Map<string, number | null>> {
    const ids = [...new Set(changes.map(pulledTaskId))];
    const rows = await this.db.tasks.bulkGet(ids.map((id) => taskKey(this.options.ownerId, id)));
    const versions = new Map<string, number | null>();
    rows.forEach((row, index) => {
      if (row) versions.set(ids[index]!, row.serverTask?.version ?? null);
    });
    return versions;
  }

  private async performSync(): Promise<PlannerReplicaSnapshot> {
    this.lastSyncStartedAt = this.monotonicNow();
    this.lastSyncCounts = [];
    this.leadership?.reportSyncing(true);
    const activity = this.syncActivity?.start("Tasks", [
      { label: "Changes acknowledged", value: 0 },
      { label: "Task updates received", value: 0 },
      { label: "Pages received", value: 0 }
    ]);
    let acknowledged = 0;
    let received = 0;
    let pagesReceived = 0;
    // Exchanges that only upload what a transfer released are counted apart from pages.
    let transferExchanges = 0;
    let afterTransfer = false;
    let succeeded = false;
    // An older server refuses a whole batch for one invalid item; isolate it.
    let batchLimit = PLANNER_SYNC_BATCH_LIMIT;
    let cursorResets = 0;
    const unsettledUploads = new Map<string, number>();
    /** Revisions this sync's uploads were applied at, so their echoes are not remote edits. */
    const ownRevisions = new Set<string>();
    // Changes the server answered with `deferred` in this sync: a closed gate holds them.
    const gateDeferred = new Set<string>();
    const budget = this.syncOptions.syncBudget;
    const startedAt = this.lastSyncStartedAt;
    let requests = 0;
    this.budgetStop = null;
    this.syncing = true;
    try {
      await this.refresh();
      for (let page = 0; page < 1_000; page += 1) {
        // A budgeted run stops only here, after the previous page committed (ADR 0057 B).
        if (budget) {
          if (
            requests > 0 &&
            (requests >= budget.maxRequests || this.monotonicNow() - startedAt >= budget.deadlineMs)
          ) {
            this.budgetStop = "budget";
            return await this.refresh();
          }
          // Nothing left to upload: an upload-only run is done, whatever the server still has.
          if (budget.uploadsOnly && (await this.uploadableOutboxCount(gateDeferred)) === 0) {
            this.lastGateHeldMutationIds = gateDeferred;
            this.recordSyncSuccess();
            const snapshot = await this.refresh();
            succeeded = true;
            return snapshot;
          }
          if (await budget.shouldYield?.()) {
            this.budgetStop = "yielded";
            return await this.refresh();
          }
        }
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const scopeToken =
          this.options.syncScopeToken ??
          (() => {
            throw new Error("Planner synchronization requires a fresh authenticated page.");
          })();
        const requestBase = {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          scopeToken,
          cursor: meta.cursor,
          continuation: meta.continuation ?? null
        } satisfies Omit<PlannerSyncRequest, "mutations">;
        // A record that waits for an entity create needing attention (ADR 0055), or for a file to
        // upload (ADR 0056), is not uploaded.
        const queued = meta.continuation
          ? []
          : (await this.db.outbox.where("ownerId").equals(this.options.ownerId).toArray()).sort(
              (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
            );
        const unheld = uploadableOutboxRecords(queued, await this.storedConflicts());
        // Records a closed gate holds are skipped for the rest of this sync, so the records
        // behind them upload instead of the same held batch.
        const gateHeld = gateHeldOutboxRecords(unheld, gateDeferred);
        const candidates = unheld
          .filter(({ mutationId }) => !gateHeld.has(mutationId))
          .slice(0, batchLimit);
        const pending: ReplicaOutboxRecord[] = [];
        for (const candidate of candidates) {
          // The server validates each item, so a mutation this build no longer
          // accepts cannot block the queue.
          const byteLength = new TextEncoder().encode(
            JSON.stringify({
              ...requestBase,
              mutations: [...pending, candidate].map(({ mutation }) => uploadedMutation(mutation))
            })
          ).byteLength;
          if (byteLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
            if (pending.length === 0) {
              throw new PlannerSyncRequestError(
                "A planner change exceeds the synchronization request limit.",
                candidate.mutationId
              );
            }
            break;
          }
          pending.push(candidate);
        }
        let exchange: PlannerSyncExchange;
        requests += 1;
        try {
          exchange = await this.post(
            {
              ...requestBase,
              mutations: pending.map(({ mutation }) => uploadedMutation(mutation))
            },
            this.cursorAnchorFor(meta),
            entitySnapshotHeader(meta),
            budget
              ? Math.max(
                  startedAt + budget.deadlineMs,
                  this.monotonicNow() + (budget.minRequestMs ?? BUDGETED_REQUEST_MIN_MS)
                )
              : null
          );
        } catch (error) {
          if (error instanceof PlannerSyncCursorResetError && cursorResets === 0) {
            // Mutations in this request may have applied; receipts make the
            // re-upload after the fresh snapshot a duplicate, never a repeat.
            cursorResets += 1;
            await this.resetCursor();
            continue;
          }
          if (error instanceof PlannerSyncRejectedError && error.status === 400) {
            if (pending.length > 1) {
              batchLimit = 1;
              continue;
            }
            throw new PlannerSyncRejectedError(error.status, pending[0]?.mutationId ?? null);
          }
          throw error;
        }
        const response = exchange.response;
        // A server older than this client leaves a mutation it cannot validate
        // unsettled, with no receipt. It stays queued; if the next page leaves it
        // unsettled too, this sync ends and backoff schedules a later attempt.
        // A `deferred` result is not a failure: no error state, no backoff, no message.
        for (const result of response.results) {
          if (result.status === "deferred") gateDeferred.add(result.mutationId);
        }
        const settled = new Set(response.results.map(({ mutationId }) => mutationId));
        const deferred = pending.filter(({ mutationId }) => {
          if (settled.has(mutationId)) return false;
          const attempts = (unsettledUploads.get(mutationId) ?? 0) + 1;
          unsettledUploads.set(mutationId, attempts);
          return attempts > 1;
        });
        for (const revision of uploadedRevisions(response.results)) ownRevisions.add(revision);
        // Read before the rebase replaces them: the server rows these changes would update.
        const elsewhere = remoteChangeCandidates(
          requestBase.cursor,
          response.changes,
          ownRevisions
        );
        const remoteChange =
          elsewhere.length > 0 &&
          pullAppliedRemoteChange(elsewhere, await this.storedServerVersions(elsewhere));
        await this.rebase(response, exchange.cursorAnchor, exchange.features);
        if (remoteChange) this.syncCadence.noteRemoteChange();
        acknowledged += response.results.filter(
          (result) => result.status === "applied" || result.status === "duplicate"
        ).length;
        received += response.changes.length;
        if (afterTransfer) transferExchanges += 1;
        else pagesReceived += 1;
        afterTransfer = false;
        this.lastSyncCounts = [
          { label: "Changes acknowledged", value: acknowledged },
          { label: "Task updates received", value: received },
          { label: "Pages received", value: pagesReceived },
          ...(transferExchanges > 0
            ? [{ label: "Attachment exchanges", value: transferExchanges }]
            : [])
        ];
        activity?.counts(this.lastSyncCounts);
        if (deferred.length > 0) {
          throw new PlannerSyncTransientError({
            message: "Some changes need a newer server and are still saved on this device.",
            mutationId: deferred[0]!.mutationId
          });
        }
        const pullAgain = response.hasMore || (await this.uploadableOutboxCount(gateDeferred)) > 0;
        if (!pullAgain) {
          if (await this.transferAttachments(this.syncActivity, gateDeferred)) {
            afterTransfer = true;
            continue;
          }
          this.lastGateHeldMutationIds = gateDeferred;
          this.recordSyncSuccess();
          const snapshot = await this.refresh();
          succeeded = true;
          return snapshot;
        }
      }
      throw new PlannerSyncRequestError("Planner sync exceeded its bounded page limit.");
    } catch (error) {
      // A close or purge stopped the transfer: the replica is gone, so there is nothing to back
      // off from or record.
      if (error instanceof AttachmentTransferStopped) throw error;
      this.recordSyncFailure(error);
      const message = error instanceof Error ? error.message : "Planner sync failed.";
      await this.db.transaction("rw", this.db.meta, async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
        await tables.meta.update(this.options.ownerId, {
          lastError: message,
          lastFailedMutationId: error instanceof PlannerSyncRequestError ? error.mutationId : null
        });
      });
      // Other tabs show the leader's error without waiting for their own sync.
      this.notifyChanged([]);
      throw error;
    } finally {
      this.syncing = false;
      // A budget stop is not a failure: nothing was lost and the rest syncs on the next run.
      this.leadership?.reportSyncing(false, {
        succeeded: succeeded || this.budgetStop !== null,
        counts: this.lastSyncCounts
      });
      activity?.finish(succeeded ? "succeeded" : this.budgetStop ? "cancelled" : "failed");
      await this.refresh();
    }
  }

  /**
   * Forgets the server position while keeping queued intent and conflicts, then
   * lets the next pull rebuild this replica from a complete snapshot.
   */
  private async resetCursor(): Promise<void> {
    await this.enqueueProjection(() =>
      this.db.transaction(
        "rw",
        [this.db.tasks, this.db.meta, ...this.entityTables()],
        async (transaction) => {
          const tables = transactionTables(transaction);
          const ownerId = this.options.ownerId;
          const meta = await this.boundMeta(tables);
          this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
          // Another history, for example after a point-in-time restore: every entity kind needs a
          // fresh snapshot, which replaces every stored row whatever its revision (ADR 0055).
          const entityReset = await resetEntityHistory(tables, ownerId);
          const records = await tables.tasks.where("ownerId").equals(ownerId).toArray();
          // Tasks absent from the fresh snapshot leave the server-side view.
          if (records.length > 0) {
            await tables.tasks.bulkPut(
              records.map((record) => ({ ...record, seededFromInitial: true }))
            );
          }
          const reset: SyncMetaRecord = {
            ...meta,
            cursor: null,
            cursorAnchor: null,
            continuation: null,
            stagedChanges: [],
            initialSnapshotTaskIds: [],
            taskProjectionRefreshPending: true,
            ...entityReset,
            lastError: null
          };
          await tables.meta.put(reset);
        }
      )
    );
  }

  private cursorAnchorFor(meta: ReplicaMetaRecord): string | null {
    const stored = (meta as SyncMetaRecord).cursorAnchor;
    // An unbound or older-format value, or one for another cursor, is never sent.
    if (meta.cursor === null || !stored || typeof stored !== "object") return null;
    return stored.cursor === meta.cursor ? stored.anchor : null;
  }

  /** Counts each delivery attempt on the queued records it carries. */
  private async recordUploadAttempt(
    mutations: readonly Pick<PlannerSyncMutation, "mutationId">[]
  ): Promise<void> {
    if (mutations.length === 0) return;
    const ownerId = this.options.ownerId;
    await this.db.transaction("rw", this.db.outbox, this.db.meta, async (transaction) => {
      const tables = transactionTables(transaction);
      this.assertActiveSession(
        await this.boundMeta(tables),
        await tables.meta.get(ACTIVE_REPLICA_META_KEY)
      );
      const records = await tables.outbox.bulkGet(
        mutations.map(({ mutationId }) => taskKey(ownerId, mutationId))
      );
      const attempted = records.flatMap((record) =>
        record ? [{ ...record, attempts: (record.attempts ?? 0) + 1 }] : []
      );
      if (attempted.length > 0) await tables.outbox.bulkPut(attempted);
    });
  }

  private requestRetryDelay(attempt: number, previous: PlannerSyncRequestError | null): number {
    const configured = this.options.retryDelaysMs?.[attempt];
    const backoff =
      configured ??
      (attempt === 0
        ? 0
        : REQUEST_RETRY_BASE_MS * 2 ** (attempt - 1) * (0.5 + this.random() * 0.5));
    const serverDelay =
      previous instanceof PlannerSyncTransientError ? (previous.retryAfterMs ?? 0) : 0;
    return Math.max(backoff, serverDelay);
  }

  private observeServerRevision(value: string | null) {
    if (parsePlannerSyncProtocolRevision(value) > PLANNER_SYNC_CLIENT_REVISION) {
      reportPlannerSyncUpdate("available");
    }
  }

  private async readResponse(response: Response): Promise<PlannerSyncEntityResponse> {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      // A captive portal or proxy can answer 200 with HTML; that is not a protocol change.
      throw new PlannerSyncTransientError({
        message: "Planner sync received an unreadable response.",
        status: response.status
      });
    }
    const parsed = parsePlannerSyncEntityResponse(body);
    if (parsed.status === "incompatible") {
      reportPlannerSyncUpdate("required");
      throw new PlannerSyncUpdateRequiredError();
    }
    if (parsed.degraded.length > 0) reportPlannerSyncUpdate("available");
    return parsed.response;
  }

  private async readFailure(
    response: Response,
    body: PlannerSyncRequest
  ): Promise<PlannerSyncRequestError> {
    const detail: unknown = await response.json().catch(() => null);
    const envelope = plannerSyncErrorBodySchema.safeParse(detail);
    const code = envelope.success ? envelope.data.code : undefined;
    if (code === PLANNER_SYNC_ERROR_CODES.cursorReset) return new PlannerSyncCursorResetError();
    if (code === PLANNER_SYNC_ERROR_CODES.clientUpdateRequired) {
      reportPlannerSyncUpdate("required");
      return new PlannerSyncUpdateRequiredError();
    }
    if (response.status >= 500 || response.status === 429) {
      let mutationId: string | null = null;
      const failure = plannerSyncFailureSchema.safeParse(
        envelope.success ? envelope.data.failure : null
      );
      if (
        failure.success &&
        body.mutations.some((item) => item.mutationId === failure.data.mutationId)
      ) {
        mutationId = failure.data.mutationId;
      }
      return new PlannerSyncTransientError({
        message: `Planner sync is unavailable (${response.status}).`,
        status: response.status,
        retryAfterMs: retryAfterMilliseconds(response.headers.get("retry-after"), this.nowMs()),
        mutationId
      });
    }
    return new PlannerSyncRejectedError(response.status);
  }

  /**
   * Sends one sync request. With `abortAt` (monotonic milliseconds, budgeted runs only), the
   * request and its retries abort then, and the call fails as a transient timeout.
   */
  private async post(
    body: PlannerSyncRequest,
    cursorAnchor: string | null = null,
    entitySnapshot: string | null = null,
    abortAt: number | null = null
  ): Promise<PlannerSyncExchange> {
    if (abortAt === null) return await this.postUntil(body, cursorAnchor, entitySnapshot, null);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      Math.max(0, abortAt - this.monotonicNow())
    );
    try {
      return await this.postUntil(body, cursorAnchor, entitySnapshot, controller.signal);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async postUntil(
    body: PlannerSyncRequest,
    cursorAnchor: string | null,
    entitySnapshot: string | null,
    signal: AbortSignal | null
  ): Promise<PlannerSyncExchange> {
    const timedOut = (cause?: unknown) =>
      new PlannerSyncTransientError({ message: "Planner sync timed out.", cause });
    const fetcher = this.options.fetch ?? globalThis.fetch;
    if (!fetcher) throw new Error("Fetch is unavailable.");
    const attempts = this.options.retryDelaysMs?.length ?? DEFAULT_REQUEST_ATTEMPTS;
    let lastError: PlannerSyncRequestError | null = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const delay = this.requestRetryDelay(attempt, lastError);
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      if (signal?.aborted) throw timedOut();
      await this.recordUploadAttempt(body.mutations);
      if (signal?.aborted) throw timedOut();
      let response: Response;
      try {
        response = await fetcher("/api/sync", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            [PLANNER_SYNC_CLIENT_REVISION_HEADER]: String(PLANNER_SYNC_CLIENT_REVISION),
            [PLANNER_SYNC_ENTITIES_HEADER]: REPLICA_ENTITY_KINDS.join(", "),
            ...(entitySnapshot ? { [PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER]: entitySnapshot } : {}),
            ...(cursorAnchor ? { [PLANNER_SYNC_CURSOR_ANCHOR_HEADER]: cursorAnchor } : {})
          },
          body: JSON.stringify(body),
          ...(signal ? { signal } : {})
        });
      } catch (cause) {
        if (signal?.aborted) throw timedOut(cause);
        lastError = new PlannerSyncTransientError({
          message: "Planner sync could not reach the server.",
          cause
        });
        continue;
      }
      this.observeServerRevision(response.headers.get(PLANNER_SYNC_SERVER_REVISION_HEADER));
      if (response.ok) {
        try {
          return {
            response: await this.readResponse(response),
            cursorAnchor: parsePlannerSyncCursorAnchor(
              response.headers.get(PLANNER_SYNC_CURSOR_ANCHOR_HEADER)
            ),
            features: parseSyncFeaturesHeader(response.headers.get(PLANNER_SYNC_FEATURES_HEADER))
          };
        } catch (error) {
          if (signal?.aborted) throw timedOut(error);
          if (!(error instanceof PlannerSyncTransientError)) throw error;
          lastError = error;
          continue;
        }
      }
      const failure = await this.readFailure(response, body);
      if (!(failure instanceof PlannerSyncTransientError)) throw failure;
      lastError = failure;
      // A long server-directed wait ends this call; the next trigger honours it.
      if ((failure.retryAfterMs ?? 0) > IN_CALL_RETRY_AFTER_LIMIT_MS) break;
    }
    throw lastError ?? new PlannerSyncTransientError({ message: "Planner sync failed." });
  }

  /** Queue decisions serialize with uploads across tabs; never race a receipt. */
  private async coordinateQueueDecision(action: () => Promise<void>): Promise<void> {
    if (!this.initialized)
      throw new PlannerQueueRecoveryError("Reload before reviewing saved changes.");
    if (this.options.mode !== "live" || !this.isOnline()) {
      throw new PlannerQueueRecoveryError(
        "Connect to check your synced planner before changing the queue."
      );
    }
    const locks = typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!locks)
      throw new PlannerQueueRecoveryError(
        "This browser cannot safely coordinate queue recovery. Use Retry instead."
      );
    try {
      await locks.request(syncLockName(this.coordinationKey), action);
    } finally {
      // A queue decision rewrites rows outside the projection's incremental path.
      await this.reloadAll();
    }
    if (this.leadership) {
      this.notifyChanged(null);
      this.requestSync();
    } else this.notifyPeers({ kind: "changed", requestSync: true });
  }

  private async pullForQueueRecovery(): Promise<void> {
    let cursorResets = 0;
    for (let page = 0; page < 1_000; page += 1) {
      const meta = await this.meta();
      this.assertActiveSession(meta, await this.db.meta.get(ACTIVE_REPLICA_META_KEY));
      if (!this.options.syncScopeToken)
        throw new PlannerQueueRecoveryError("Reload before reviewing saved changes.");
      let exchange: PlannerSyncExchange;
      try {
        exchange = await this.post(
          {
            schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
            scopeToken: this.options.syncScopeToken,
            cursor: meta.cursor,
            continuation: meta.continuation ?? null,
            mutations: []
          },
          this.cursorAnchorFor(meta),
          entitySnapshotHeader(meta)
        );
      } catch (error) {
        if (error instanceof PlannerSyncCursorResetError && cursorResets === 0) {
          cursorResets += 1;
          await this.resetCursor();
          continue;
        }
        throw error;
      }
      const response = exchange.response;
      // A read-only check must never acknowledge or remove queued intent.
      if (response.results.length > 0)
        throw new PlannerQueueRecoveryError("The synced version could not be checked.");
      await this.rebase(response, exchange.cursorAnchor, exchange.features);
      if (!response.hasMore && response.continuation === null) return;
    }
    throw new PlannerQueueRecoveryError("The synced version could not be checked.");
  }

  async setAsideQueuedTask(taskId: string, reviewedMutationIds: readonly string[]): Promise<void> {
    await this.coordinateQueueDecision(async () => {
      await this.pullForQueueRecovery();
      await this.enqueueProjection(() =>
        this.db.transaction(
          "rw",
          [this.db.tasks, this.db.outbox, this.db.conflicts, this.db.meta, ...this.entityTables()],
          async (transaction) => {
            const tables = transactionTables(transaction);
            const ownerId = this.options.ownerId;
            const meta = await this.boundMeta(tables);
            this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
            const queued = await tables.outbox
              .where("[ownerId+taskId]")
              .equals([ownerId, taskId])
              .toArray();
            const expected = new Set(reviewedMutationIds);
            if (
              !queued.length ||
              queued.length !== expected.size ||
              queued.some((item) => !expected.has(item.mutationId))
            ) {
              throw new PlannerQueueRecoveryError(
                "The queue changed. Review it again before removing changes."
              );
            }
            const record = await tables.tasks.get(taskKey(ownerId, taskId));
            const allQueued = await tables.outbox.where("ownerId").equals(ownerId).toArray();
            const removedIds = new Set(queued.map(({ mutationId }) => mutationId));
            const remaining = allQueued.filter(({ mutationId }) => !removedIds.has(mutationId));
            const rowIds = writtenRowIds(queued);
            rowIds.add(taskId);
            // A row these changes create (a split's copy, new checklist children, a group's
            // parent) disappears with them, so a change still queued for it could never apply. A
            // row they only write, such as a source created offline that a group links, stays.
            const createdRows = await unsyncedCreatedRows(tables, ownerId, queued);
            if (remaining.some((item) => usesAnyRow(item, createdRows))) {
              throw new PlannerQueueRecoveryError(
                "Another queued change uses a task these changes create. Retry sync before removing these changes."
              );
            }
            if (
              !record?.serverTask ||
              queued.some((item) => ["create", "place", "delete"].includes(item.mutation.kind))
            ) {
              if (
                allQueued.some(
                  (item) =>
                    item.taskId !== taskId &&
                    item.mutation.kind === "place" &&
                    (item.mutation.beforeId === taskId || item.mutation.afterId === taskId)
                )
              ) {
                throw new PlannerQueueRecoveryError(
                  "Another queued task uses this task's position. Retry sync before removing these changes."
                );
              }
            }
            for (const pending of queued) {
              await tables.conflicts.put({
                ...this.toConflict(
                  pending,
                  { mutationId: pending.mutationId, status: "rejected", reason: "invalid" },
                  record?.task ?? null,
                  record?.serverTask ?? null,
                  await this.entityTitle(tables, pending)
                ),
                status: "paused",
                reason: "set-aside",
                queuedRecord: pending
              });
              await tables.outbox.delete(taskKey(ownerId, pending.mutationId));
            }
            await rebuildRowsFromQueue(tables, ownerId, rowIds, remaining);
            await tables.meta.put(withTaskRowsStamp(meta));
          }
        )
      );
    });
  }

  async restoreQueuedTask(taskId: string): Promise<void> {
    await this.coordinateQueueDecision(async () => {
      await this.enqueueProjection(() =>
        this.db.transaction(
          "rw",
          this.db.tasks,
          this.db.outbox,
          this.db.conflicts,
          this.db.meta,
          async (transaction) => {
            const tables = transactionTables(transaction);
            const ownerId = this.options.ownerId;
            const meta = await this.boundMeta(tables);
            this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
            try {
              this.assertWritable(meta);
            } catch {
              throw new PlannerQueueRecoveryError("Writable access is needed to restore changes.");
            }
            const queued = await tables.outbox
              .where("[ownerId+taskId]")
              .equals([ownerId, taskId])
              .count();
            if (queued > 0)
              throw new PlannerQueueRecoveryError(
                "Sync this task's newer changes before restoring the saved attempt."
              );
            const retained = (
              await tables.conflicts.where("[ownerId+taskId]").equals([ownerId, taskId]).toArray()
            )
              .filter((item) => item.status === "paused")
              .sort((left, right) =>
                (left.queuedRecord?.sequenceKey ?? "").localeCompare(
                  right.queuedRecord?.sequenceKey ?? ""
                )
              );
            if (
              !retained.length ||
              retained.some(
                (item) =>
                  !item.queuedRecord ||
                  item.queuedRecord.ownerId !== ownerId ||
                  item.queuedRecord.taskId !== taskId ||
                  item.queuedRecord.mutationId !== item.mutationId ||
                  item.queuedRecord.mutation.mutationId !== item.mutationId
              )
            ) {
              throw new PlannerQueueRecoveryError("The saved attempt could not be restored.");
            }
            const record = await tables.tasks.get(taskKey(ownerId, taskId));
            // An entity's set-aside changes (ADR 0055) write no task row.
            const entityGroup = retained.every(({ mutation }) => isSyncEntityMutation(mutation));
            const restored: ReplicaTaskRecord = record ?? {
              ownerId,
              id: taskId,
              serverTask: null,
              task: null
            };
            restored.task = restored.serverTask;
            for (const item of retained) {
              const pending = item.queuedRecord!;
              parseQueuedMutation(pending.mutation);
              await tables.outbox.add({ ...pending, entityKey: outboxEntityKey(pending) });
              await tables.conflicts.delete(taskKey(ownerId, item.mutationId));
            }
            if (!entityGroup || record) await tables.tasks.put(restored);
            // Every row the restored changes write, rebuilt with every change queued for it.
            const rowIds = writtenRowIds(retained.map((item) => item.queuedRecord!));
            rowIds.add(taskId);
            await rebuildRowsFromQueue(
              tables,
              ownerId,
              rowIds,
              await tables.outbox.where("ownerId").equals(ownerId).toArray()
            );
            await tables.meta.put(withTaskRowsStamp(meta));
          }
        )
      );
    });
  }

  async resolveConflict(mutationId: string, action: "discard" | "retry"): Promise<boolean> {
    const conflict = await this.db.conflicts.get(taskKey(this.options.ownerId, mutationId));
    if (!conflict) return false;
    const entityCreate = isEntityCreate(conflict.mutation as unknown as { kind: string });
    // Set-aside changes return through Restore to queue. The one exception is discarding a
    // set-aside entity create, which would otherwise hold its dependents forever (ADR 0055).
    if (conflict.status === "paused" && !(entityCreate && action === "discard")) return false;
    if (action === "discard" && entityCreate) {
      // ADR 0055: removing an entity create from the queue sets its waiting dependents aside,
      // where they stay restorable, before the create itself is discarded.
      await this.setAsideEntityDependents(conflict);
      return true;
    }
    if (action === "retry") {
      // Fail closed: without its rebuilders, a replica cannot tell a registered kind from a
      // built-in one, and the built-in path would drop a registered change. It keeps the
      // conflict for a replica that has them.
      const retryConflict = this.syncOptions.retryConflict;
      if (!retryConflict) return false;
      // A kind registered in `CONFLICT_RETRY_REBUILDERS`, task- or entity-addressed, is rebuilt
      // there and never reaches the built-in kinds below.
      const registered = await retryConflict(conflict.mutation, this);
      if (registered === "unavailable") return false;
      if (registered !== null) {
        await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
        await this.refresh();
        this.announceLocalChange([conflict.taskId]);
        return true;
      }
    }
    // An entity create is retried by its own command (Track B), not from here.
    if (entityCreate) return false;
    if (action === "discard") {
      const ownerId = this.options.ownerId;
      const { kind, attachmentId } = conflict.mutation as { kind: string; attachmentId?: string };
      const discarding = this.enqueueProjection(() =>
        this.db.transaction(
          "rw",
          [this.db.conflicts, this.db.outbox, this.db.attachmentBlobs],
          async () => {
            // ADR 0056: a discarded add takes its file on this device with it, unless a Retry in
            // another tab has queued the add again. One transaction checks and deletes, so the two
            // never leave a queued add without its file.
            const queued = await this.db.outbox
              .where("[ownerId+taskId]")
              .equals([ownerId, conflict.taskId])
              .toArray();
            if (
              kind === "add-attachment" &&
              !queued.some(
                ({ mutation }) =>
                  "attachmentId" in mutation && mutation.attachmentId === attachmentId
              )
            ) {
              await this.db.attachmentBlobs.delete([ownerId, attachmentId!]);
            }
            await this.db.conflicts.delete(taskKey(ownerId, mutationId));
          }
        )
      );
      // The task's row is reread right behind the discard, with the queue and Review, so no
      // reread of the queue alone shows the change gone while this tab's row still reflects it.
      // ADR 0056: a refused file stays the card's preview in each tab's row until its upload run
      // ends, and the card asks the server for no file still in Review (`unsyncedFileIds`).
      await Promise.all([discarding, this.reloadRows([conflict.taskId])]);
      await this.refresh();
      this.notifyChanged([conflict.taskId]);
      return true;
    }
    if (conflict.mutation.kind === "create") {
      await this.create({
        ...conflict.mutation.task,
        id: conflict.mutation.task.id
      });
      await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
      await this.refresh();
      this.announceLocalChange([conflict.taskId]);
      return true;
    }
    const record = await this.db.tasks.get(taskKey(this.options.ownerId, conflict.taskId));
    if (!record?.task) return false;
    const values = conflict.mutation.kind === "patch" ? conflict.mutation.values : undefined;
    if (values) await this.patch(conflict.taskId, values);
    else if (conflict.mutation.kind === "set-completion") {
      await this.setCompletion(conflict.taskId, conflict.mutation.completed);
    } else if (conflict.mutation.kind === "correct-completed-timeline") {
      await this.correctCompletedTimeline(conflict.taskId, {
        plannedStartMinutes: conflict.mutation.plannedStartMinutes,
        plannedMinutes: conflict.mutation.plannedMinutes,
        completedAt: conflict.mutation.completedAt
      });
    } else if (conflict.mutation.kind === "place") {
      const { plannedDate, backlogWeekStart, beforeId, afterId } = conflict.mutation;
      // `syncTasks` is in display order, matching how `place` reads its index.
      const destination = this.snapshot.syncTasks.filter(
        (task) =>
          task.id !== conflict.taskId && hasPlacement(task, { plannedDate, backlogWeekStart })
      );
      await this.place(conflict.taskId, {
        plannedDate,
        backlogWeekStart,
        index: placementRetryIndex(destination, beforeId, afterId)
      });
    } else if (conflict.mutation.kind === "assign-list") {
      // A stale List version is the usual cause of this conflict, so a retry uses the version
      // this device last read for the List instead of resending the rejected one.
      const listId = conflict.mutation.listId;
      const catalogVersion = listId
        ? (await this.loadTaskMetadataCatalog())?.lists.find(({ id }) => id === listId)?.version
        : undefined;
      await this.assignList(
        conflict.taskId,
        listId,
        listId === null ? undefined : (catalogVersion ?? conflict.mutation.expectedListVersion)
      );
    } else if (conflict.mutation.kind === "set-labels") {
      await this.setLabels(conflict.taskId, conflict.mutation.labels);
    } else if (conflict.mutation.kind === "delete") {
      await this.delete(conflict.taskId);
    }
    await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
    await this.refresh();
    this.announceLocalChange([conflict.taskId]);
    return true;
  }

  /**
   * Discards an entity create that needs attention and moves every queued record waiting for it
   * to Set aside, like Remove from queue. Each affected task row is rebuilt from its server row
   * and its remaining queue. A set-aside create is discarded with the rest of its entity's
   * set-aside changes, which cannot apply without it.
   */
  private async setAsideEntityDependents(conflict: PlannerReplicaConflict): Promise<void> {
    await this.enqueueProjection(() =>
      this.db.transaction(
        "rw",
        [this.db.tasks, this.db.outbox, this.db.conflicts, this.db.meta, ...this.entityTables()],
        async (transaction) => {
          const tables = transactionTables(transaction);
          const ownerId = this.options.ownerId;
          const meta = await this.boundMeta(tables);
          this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
          const outbox = await tables.outbox.where("ownerId").equals(ownerId).toArray();
          const conflicts = await tables.conflicts.where("ownerId").equals(ownerId).toArray();
          const held = heldOutboxRecords(outbox, conflicts);
          const dependents = outbox.filter(
            ({ mutationId }) => held.get(mutationId)?.includes(conflict.mutationId) === true
          );
          const rowIds = writtenRowIds(dependents);
          for (const pending of dependents) {
            const record = await tables.tasks.get(taskKey(ownerId, pending.taskId));
            await tables.conflicts.put({
              ...this.toConflict(
                pending,
                { mutationId: pending.mutationId, status: "rejected", reason: "invalid" },
                record?.task ?? null,
                record?.serverTask ?? null,
                await this.entityTitle(tables, pending)
              ),
              status: "paused",
              reason: "set-aside",
              queuedRecord: pending
            });
            await tables.outbox.delete(taskKey(ownerId, pending.mutationId));
          }
          const discarded =
            conflict.status === "paused"
              ? conflicts.filter(
                  (item) => item.status === "paused" && item.taskId === conflict.taskId
                )
              : [conflict];
          await tables.conflicts.bulkDelete(
            discarded.map(({ mutationId }) => taskKey(ownerId, mutationId))
          );
          if (rowIds.size === 0) return;
          const remaining = outbox.filter(
            ({ mutationId }) => !dependents.some((item) => item.mutationId === mutationId)
          );
          await rebuildRowsFromQueue(tables, ownerId, rowIds, remaining);
          await tables.meta.put(withTaskRowsStamp(meta));
        }
      )
    );
    // The rows changed outside the projection's incremental path.
    await this.reloadAll();
    this.notifyChanged(null);
  }

  /**
   * After a local command: with a sync leader, peers only reread the rows and the leader is
   * asked to sync; without one, every peer syncs as before LF-30.
   */
  protected override announceLocalChange(
    taskIds: Iterable<string> | null,
    taskRows?: ReplicaTaskRowsStep
  ) {
    if (!this.leadership) {
      super.announceLocalChange(taskIds, taskRows);
      return;
    }
    this.notifyChanged(taskIds, false, taskRows);
    if (this.options.mode === "live") this.requestSync();
  }
}

/**
 * Creates a replica with the caller's `retryConflict`. Pages use `createPlannerPageReplica`
 * (`./page-replica`), which `@/lib/planner-replica` also exports as `createPlannerReplica` and
 * which supplies Review's Retry; the Background Sync drain calls this one with null.
 */
export function createPlannerReplica(options: PlannerReplicaSyncOptions): PlannerReplica {
  return new PlannerReplica(options);
}
