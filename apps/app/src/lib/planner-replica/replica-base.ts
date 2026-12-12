import { parseCalendarEventsResponse } from "../calendar-events-client";
import type { PlannerTask } from "../planner";
import { positionKeyFromLegacySortKey } from "../planner-position";
import { isSyncEntityMutation, type SyncEntityKind, type SyncTask } from "../planner-sync-protocol";
import {
  readPersistedStorage,
  readStorageEstimate,
  requestPersistentStorage,
  type PersistentStorageResult
} from "../storage-durability";

import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
import {
  PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE,
  PlannerReplicaStorageError,
  staleOutboxWarning,
  toPlannerReplicaStorageError
} from "./durability";
import { migratePlannerReplicaNamespace } from "./namespace";
import { activatePlannerReplicaSession, clearReplicaForSessionEnd } from "./session";
import {
  ACTIVE_REPLICA_META_KEY,
  CALENDAR_EVENT_RETENTION_MILLISECONDS,
  DEFAULT_REPLICA_DATABASE_NAME,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  ReplicaDatabase,
  TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT,
  TASK_PROJECTION_VERSION,
  activeReplicaMeta,
  isTaskAttachmentThumbnailDataUrl,
  replicaChannelName,
  replicaEntityStoreTables,
  sessionChannelName,
  type PlannerReplicaBootstrap,
  type PlannerReplicaCalendarEventRange,
  type PlannerReplicaCalendarEventRangeInput,
  type PlannerReplicaOptions,
  type PlannerReplicaPendingCreate,
  type PlannerReplicaSessionEndResult,
  type PlannerReplicaSnapshot,
  type PlannerReplicaStorageDiagnostics,
  type PlannerReplicaTaskMetadataCatalog,
  type PlannerReplicaTaskMetadataCatalogUpdate,
  type ReplicaBroadcastMessage,
  type ReplicaCalendarEventRangeRecord,
  type PlannerReplicaConflict,
  type PlannerReplicaQueuedChange,
  type ReplicaEntityRecord,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord,
  type ReplicaProjectionBroadcastMessage,
  type ReplicaSessionBroadcastMessage,
  type ReplicaTaskRecord,
  type ReplicaTransactionTables,
  taskEntityKey,
  taskRowsKey,
  transactionTables
} from "./storage";
import { ReplicaTaskProjection } from "./projection";
import { readEntities, resetEntityHistory } from "./entities";
import { entityKindServed, projectEntities, type ProjectedEntityRecord } from "./entity-projection";
import { heldOutboxRecords } from "./entity-dependencies";
import { entityMutationTitle, queuedRowIds } from "./queued-mutations";
import {
  emptySnapshot,
  isSyncTask,
  normalizeEntitlement,
  syncTasksEqual
} from "./task-materialization";

/** Default wait for a newer tab to answer the cross-tab projection probe. */
export const PROJECTION_PROBE_TIMEOUT_MS = 300;
/**
 * A `changed` message names at most this many tasks. A larger change (a snapshot bootstrap or a
 * cursor reset) omits the list, and peers reload every row once.
 */
export const CHANGED_TASK_IDS_LIMIT = 512;

/** The rows, queue records, and metadata one committed transaction wrote. */
export type ReplicaCommittedWrite = {
  /** Written task rows by ID; `null` means the row was deleted. */
  rows: ReadonlyMap<string, ReplicaTaskRecord | null>;
  outboxPut?: readonly ReplicaOutboxRecord[];
  outboxDeleted?: readonly string[];
  /** The owner's complete conflict list, when the transaction changed it. */
  conflicts?: readonly PlannerReplicaConflict[];
  meta: ReplicaMetaRecord;
  /** The metadata record the transaction read before writing. */
  metaBefore?: ReplicaMetaRecord;
  /** Every task row after the write, when the transaction read them all. */
  allRows?: readonly ReplicaTaskRecord[];
};

/** One transaction's change of the owner's task-row state (`taskRowsKey`), for peers. */
export type ReplicaTaskRowsStep = { before: string; after: string };

/** The task-row step a committed write made, when it knows what it read. */
export function committedTaskRowsStep(
  write: ReplicaCommittedWrite
): ReplicaTaskRowsStep | undefined {
  return write.metaBefore
    ? { before: taskRowsKey(write.metaBefore), after: taskRowsKey(write.meta) }
    : undefined;
}

function parseTaskRowsStep(value: unknown): ReplicaTaskRowsStep | null {
  if (typeof value !== "object" || value === null) return null;
  const { before, after } = value as Record<string, unknown>;
  return typeof before === "string" && typeof after === "string" ? { before, after } : null;
}

/** Task-row steps a tab keeps while they do not yet lead to the stored state. */
const KNOWN_TASK_ROWS_STEPS_LIMIT = 64;

/** A full reload on visibility regain heals a missed `changed` message at most this often. */
export const PROJECTION_VERIFY_INTERVAL_MS = 60_000;

function sameArray<T>(previous: readonly T[], next: readonly T[]): boolean {
  return previous.length === next.length && syncTasksEqual(previous, next);
}
const STORAGE_DURABILITY_CHECK_INTERVAL_MS = 5 * 60_000;

// One persistence request per page for replicas using the browser's own storage.
let browserPersistentStorageRequest: Promise<PersistentStorageResult> | null = null;

function storedProjectionVersion(meta: Pick<ReplicaMetaRecord, "taskProjectionVersion">): number {
  return meta.taskProjectionVersion ?? 0;
}

/** Keys queued records and conflicts that an older build wrote without `entityKey`. */
async function backfillEntityKeys(tables: ReplicaTransactionTables, ownerId: string) {
  const key = (record: { entityKey?: string; taskId: string }) => {
    record.entityKey = taskEntityKey(record.taskId);
  };
  await tables.outbox
    .where("ownerId")
    .equals(ownerId)
    .filter((record) => !record.entityKey)
    .modify(key);
  await tables.conflicts
    .where("ownerId")
    .equals(ownerId)
    .filter((record) => !record.entityKey)
    .modify(key);
}

export abstract class PlannerReplicaBase {
  protected readonly db: ReplicaDatabase;
  private readonly listeners = new Set<() => void>();
  private readonly calendarEventPurgeListeners = new Set<() => void>();
  private readonly channel: BroadcastChannel | null;
  private readonly sessionChannel: BroadcastChannel | null;
  protected readonly databaseName: string;
  protected readonly coordinationKey: string;
  protected snapshot = emptySnapshot();
  /** In-memory projection of every task row, kept current without rereading IndexedDB. */
  protected readonly projection = new ReplicaTaskProjection();
  /**
   * The task-row state (`taskRowsKey`) the projection is known to match. Every transaction that
   * writes task rows changes it, so a write that finds a different state knows another tab or
   * build wrote rows this tab may not have applied yet, and reads them from IndexedDB.
   */
  protected freshRows: string | null = null;
  /**
   * Steps whose rows the projection already holds (a peer's named rows reread, or this tab's
   * own write), kept until they lead from `freshRows` to the stored state.
   */
  private knownRowsSteps: ReplicaTaskRowsStep[] = [];
  private lastFullReloadAt = Number.NEGATIVE_INFINITY;
  /** The owner's queued mutations, by mutation ID. */
  protected readonly outboxRecords = new Map<string, ReplicaOutboxRecord>();
  protected conflictRecords: readonly PlannerReplicaConflict[] = [];
  protected currentMeta: ReplicaMetaRecord | null = null;
  /** Server titles of rows whose queued change deleted them locally, for queue review. */
  private readonly serverTitles = new Map<string, string>();
  /**
   * Projection updates apply in this order. A local write reserves its slot before its
   * transaction starts, so a peer reload queued behind it can never be overwritten by it.
   */
  private projectionTail: Promise<void> = Promise.resolve();
  /** Projection updates queued or running. */
  private projectionUpdates = 0;
  private pendingPeerRows: Set<string> | "all" | null = null;
  /** The task-row steps of the peer changes in `pendingPeerRows`. */
  private pendingPeerSteps: ReplicaTaskRowsStep[] = [];
  private peerReload: Promise<void> | null = null;
  /** The session checks peers' `active-session` messages started, run one at a time. */
  private sessionPeerCheck: Promise<void> = Promise.resolve();
  protected initialized = false;
  /** A bootstrap adopted after construction, by a tab that shares this replica. */
  protected bootstrapOverride: PlannerReplicaBootstrap | undefined;
  protected purged = false;
  protected syncing = false;
  protected syncPromise: Promise<PlannerReplicaSnapshot> | null = null;
  /**
   * A failed write, closed database, or superseded projection. Transient failures
   * clear after a successful write or refresh; only a versionchange is permanent.
   */
  private storageFailure: PlannerReplicaStorageError | null = null;
  /** Set by versionchange: the connection is closed for good and needs a reload. */
  private databaseVersionChanged = false;
  private upgradeBlocked = false;
  private oldestPendingCreatedAt: string | null = null;
  private storageDiagnostics: PlannerReplicaStorageDiagnostics | null = null;
  private storageDurabilityCheck: Promise<void> | null = null;
  private lastStorageDurabilityCheckAt = Number.NEGATIVE_INFINITY;
  private persistentStorageRequest: Promise<PersistentStorageResult> | null = null;
  private readonly projectionProbes = new Map<string, () => void>();

  constructor(protected readonly options: PlannerReplicaOptions) {
    const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
    this.databaseName = databaseName;
    this.db = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
    // Another tab is upgrading or deleting the database. Close cleanly, without
    // Dexie's silent auto-reopen, and ask for a reload. Committed outbox records
    // stay in IndexedDB; only writes from this outdated tab stop.
    this.db.on("versionchange", this.handleVersionChange);
    this.db.on("blocked", this.handleUpgradeBlocked);
    this.coordinationKey = `${databaseName}:${options.ownerId}`;
    this.channel =
      typeof window !== "undefined" && "BroadcastChannel" in window
        ? new BroadcastChannel(replicaChannelName(databaseName, options.ownerId))
        : null;
    this.sessionChannel =
      typeof window !== "undefined" && "BroadcastChannel" in window
        ? new BroadcastChannel(sessionChannelName(databaseName))
        : null;
    this.channel?.addEventListener("message", this.handlePeerMessage);
    this.sessionChannel?.addEventListener("message", this.handleSessionPeerMessage);
    if (this.channel && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.verifyProjection);
      window.addEventListener("pageshow", this.verifyProjection);
    }
  }

  getSnapshot = (): PlannerReplicaSnapshot => this.snapshot;

  private closedValue = false;

  /** True after `close()`; a closed replica never reopens. */
  get isClosed(): boolean {
    return this.closedValue;
  }

  /** True after a purge, session end, or account switch cleared this replica. */
  get isPurged(): boolean {
    return this.purged;
  }

  abstract sync(): Promise<PlannerReplicaSnapshot>;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeCalendarEventPurges = (listener: () => void): (() => void) => {
    this.calendarEventPurgeListeners.add(listener);
    return () => this.calendarEventPurgeListeners.delete(listener);
  };

  protected emit() {
    for (const listener of this.listeners) listener();
  }

  private notifyCalendarEventPurged() {
    for (const listener of this.calendarEventPurgeListeners) listener();
    this.channel?.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
  }

  private readonly handleVersionChange = () => {
    this.databaseVersionChanged = true;
    this.handleConnectionClosed();
    this.db.close({ disableAutoOpen: true });
    this.publishStorageFailure(new PlannerReplicaStorageError("closed"));
    // Returning false skips Dexie's default handler, which would reopen later.
    return false;
  };

  /** The connection closed for good after a versionchange; subclasses stop syncing. */
  protected handleConnectionClosed(): void {}

  private readonly handleUpgradeBlocked = () => {
    this.upgradeBlocked = true;
    this.publishStorageState();
  };

  private handleProjectionMessage(message: ReplicaProjectionBroadcastMessage) {
    if (typeof message.projectionVersion !== "number" || typeof message.probeId !== "string") {
      return;
    }
    if (message.kind === "projection-present") {
      if (message.projectionVersion > TASK_PROJECTION_VERSION) {
        this.projectionProbes.get(message.probeId)?.();
      }
      return;
    }
    if (this.purged || TASK_PROJECTION_VERSION <= message.projectionVersion) return;
    this.channel?.postMessage({
      kind: "projection-present",
      requestSync: false,
      projectionVersion: TASK_PROJECTION_VERSION,
      probeId: message.probeId
    } satisfies ReplicaProjectionBroadcastMessage);
  }

  /** Resolves true when another open tab runs a newer task projection. */
  private async newerProjectionTabOpen(): Promise<boolean> {
    if (!this.channel) return false;
    // Not this.randomUUID(): probe identifiers must not consume deterministic task IDs.
    const probeId = crypto.randomUUID();
    return await new Promise<boolean>((resolve) => {
      const timeoutId = setTimeout(() => {
        this.projectionProbes.delete(probeId);
        resolve(false);
      }, this.options.projectionProbeTimeoutMs ?? PROJECTION_PROBE_TIMEOUT_MS);
      this.projectionProbes.set(probeId, () => {
        clearTimeout(timeoutId);
        this.projectionProbes.delete(probeId);
        resolve(true);
      });
      this.channel?.postMessage({
        kind: "projection-probe",
        requestSync: false,
        projectionVersion: TASK_PROJECTION_VERSION,
        probeId
      } satisfies ReplicaProjectionBroadcastMessage);
    });
  }

  private readonly handlePeerMessage = (
    event: MessageEvent<ReplicaBroadcastMessage | ReplicaProjectionBroadcastMessage>
  ) => {
    if (event.data?.kind === "projection-probe" || event.data?.kind === "projection-present") {
      this.handleProjectionMessage(event.data);
      return;
    }
    if (
      event.data &&
      typeof event.data === "object" &&
      typeof (event.data as { kind?: unknown }).kind === "string" &&
      (event.data as { kind: string }).kind.startsWith("sync-")
    ) {
      this.handleCoordinationMessage(event.data);
      return;
    }
    if (
      !event.data ||
      !["changed", "purged", "calendar-events-purged"].includes(event.data.kind) ||
      typeof event.data.requestSync !== "boolean"
    ) {
      return;
    }
    if (event.data.kind === "calendar-events-purged") {
      for (const listener of this.calendarEventPurgeListeners) listener();
      return;
    }
    if (event.data.kind === "purged") {
      this.markPurged();
      return;
    }
    if (!this.initialized) return;
    const taskIds = (event.data as ReplicaBroadcastMessage).taskIds;
    const rows =
      Array.isArray(taskIds) && taskIds.every((id) => typeof id === "string") ? taskIds : null;
    const requestSync = event.data.requestSync;
    const step = rows ? parseTaskRowsStep((event.data as ReplicaBroadcastMessage).taskRows) : null;
    void this.reloadAfterPeerChange(rows, step)
      .then(() => (requestSync ? this.handlePeerSyncRequest() : undefined))
      .catch(() => undefined);
  };

  /** A tab running an older build asked every tab to sync after its local change. */
  protected handlePeerSyncRequest(): Promise<unknown> {
    return this.sync();
  }

  /**
   * Coalesces peer change messages that arrive while a reload is queued into one keyed read, or
   * one complete reload when a message did not name its tasks.
   */
  private reloadAfterPeerChange(
    taskIds: readonly string[] | null,
    step: ReplicaTaskRowsStep | null
  ): Promise<void> {
    if (taskIds === null || this.pendingPeerRows === "all") this.pendingPeerRows = "all";
    else {
      this.pendingPeerRows ??= new Set<string>();
      for (const id of taskIds) this.pendingPeerRows.add(id);
      if (step) this.pendingPeerSteps.push(step);
    }
    if (this.peerReload) return this.peerReload;
    const reload = Promise.resolve().then(async () => {
      const rows = this.pendingPeerRows;
      const steps = this.pendingPeerSteps;
      this.pendingPeerRows = null;
      this.pendingPeerSteps = [];
      this.peerReload = null;
      if (rows === "all" || rows === null || !this.projection.loaded) await this.reloadAll();
      else await this.reloadRows([...rows], steps);
    });
    this.peerReload = reload;
    return reload;
  }

  private readonly handleSessionPeerMessage = (
    event: MessageEvent<ReplicaSessionBroadcastMessage>
  ) => {
    if (!event.data || event.data.kind !== "active-session") return;
    const sameOwner = event.data.ownerId === this.options.ownerId;
    const sameSession =
      event.data.sessionBinding === null ||
      this.options.syncScopeToken === null ||
      this.options.syncScopeToken === undefined ||
      event.data.sessionBinding === this.options.syncScopeToken;
    if (sameOwner && sameSession) return;
    if (!this.initialized) return;
    // A message can land after a newer write: this tab's own activation quarantines (null, null)
    // before it activates, and that message may arrive after this tab initialized. The stored
    // marker decides, and checks run in order, so close messages purge at most once.
    this.sessionPeerCheck = this.sessionPeerCheck
      .then(() => this.purgeUnlessSessionActive())
      .catch(() => undefined);
  };

  /**
   * Purges this tab unless the stored active marker still names its session, the rule
   * `assertSessionFence` applies to reads. Every sender commits the marker before it broadcasts,
   * and IndexedDB starts this read-only transaction on `meta` only after any read-write one on
   * `meta` created before it (an activation's included) has committed, so it never reads a marker
   * mid-write. It only ever purges: a purged or closed tab stays as it is.
   */
  private async purgeUnlessSessionActive(): Promise<void> {
    if (!this.initialized || this.purged || this.closedValue) return;
    let active = false;
    try {
      active = await this.db.transaction("r", this.db.meta, async (transaction) => {
        const tables = transactionTables(transaction);
        const [meta, marker] = await Promise.all([
          tables.meta.get(this.options.ownerId),
          tables.meta.get(ACTIVE_REPLICA_META_KEY)
        ]);
        return this.storedSessionIsActive(meta, marker);
      });
    } catch {
      // Without a readable marker the message decides, as it always did.
      active = false;
    }
    if (active || !this.initialized || this.purged || this.closedValue) return;
    this.markPurged();
  }

  private storedSessionIsActive(
    meta: ReplicaMetaRecord | undefined,
    marker: ReplicaMetaRecord | undefined
  ): boolean {
    if (!meta) return false;
    try {
      this.assertSessionFence(meta, marker);
    } catch {
      return false;
    }
    // The fence checks the owner only for a live replica; the message names one in every mode.
    return marker?.activeOwnerId === this.options.ownerId;
  }

  /** Forgets every in-memory row after a purge, session end, or account switch. */
  protected markPurged() {
    this.purged = true;
    this.initialized = false;
    this.clearInMemoryState();
    this.snapshot = emptySnapshot();
    this.emit();
  }

  private clearInMemoryState() {
    this.projection.clear();
    this.freshRows = null;
    this.knownRowsSteps = [];
    this.outboxRecords.clear();
    this.conflictRecords = [];
    this.currentMeta = null;
    this.serverTitles.clear();
  }

  protected notifyPeers(message: ReplicaBroadcastMessage) {
    this.channel?.postMessage(message);
  }

  /**
   * Tells other tabs which rows changed, so they reread only those. `taskRows` is the write's
   * task-row step when `taskIds` names every row it wrote.
   */
  protected notifyChanged(
    taskIds: Iterable<string> | null,
    requestSync = false,
    taskRows?: ReplicaTaskRowsStep
  ) {
    const ids = taskIds === null ? null : [...new Set(taskIds)];
    this.notifyPeers({
      kind: "changed",
      requestSync,
      ...(ids && ids.length <= CHANGED_TASK_IDS_LIMIT
        ? { taskIds: ids, ...(taskRows ? { taskRows } : {}) }
        : {})
    });
  }

  /** After a local command, tells peers which rows changed (and, without a leader, to sync). */
  protected announceLocalChange(taskIds: Iterable<string> | null, taskRows?: ReplicaTaskRowsStep) {
    this.notifyChanged(taskIds, this.options.mode === "live", taskRows);
  }

  /** Posts a coordination message on the owner's replica channel. */
  protected postCoordinationMessage(message: object) {
    this.channel?.postMessage(message);
  }

  /** Receives coordination messages other than the replica's own kinds. */
  protected handleCoordinationMessage(_message: unknown): void {}

  protected notifySessionPeers(ownerId: string | null, sessionBinding: string | null) {
    this.sessionChannel?.postMessage({
      kind: "active-session",
      ownerId,
      sessionBinding
    } satisfies ReplicaSessionBroadcastMessage);
  }

  protected now() {
    return (this.options.now ?? (() => new Date()))().toISOString();
  }

  protected randomUUID() {
    return (this.options.randomUUID ?? (() => crypto.randomUUID()))();
  }

  protected isOnline() {
    return (this.options.online ?? (() => typeof navigator === "undefined" || navigator.onLine))();
  }

  /** The owner's metadata, read through one transaction's bound tables. */
  protected async boundMeta(tables: ReplicaTransactionTables): Promise<ReplicaMetaRecord> {
    const meta = await tables.meta.get(this.options.ownerId);
    if (!meta) throw new Error("Planner replica has not been initialized.");
    return meta;
  }

  protected async meta(): Promise<ReplicaMetaRecord> {
    const meta = await this.db.meta.get(this.options.ownerId);
    if (!meta) throw new Error("Planner replica has not been initialized.");
    return meta;
  }

  async loadTaskMetadataCatalog(): Promise<PlannerReplicaTaskMetadataCatalog | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return null;
    const meta = await this.meta();
    const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
    this.assertSessionFence(meta, active);
    return meta.taskMetadataCatalog ?? null;
  }

  async updateTaskMetadataCatalog(
    update: PlannerReplicaTaskMetadataCatalogUpdate
  ): Promise<PlannerReplicaTaskMetadataCatalog> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) throw new Error("Planner replica has not been initialized.");
    try {
      const catalog = await this.db.transaction("rw", this.db.meta, async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const previous = meta.taskMetadataCatalog;
        const next: PlannerReplicaTaskMetadataCatalog = {
          schemaVersion: 1,
          savedAt: this.now(),
          lists: update.lists ?? previous?.lists ?? [],
          globalLabels: update.globalLabels ?? previous?.globalLabels ?? [],
          listLabels: update.listLabels ?? previous?.listLabels ?? []
        };
        await tables.meta.put({ ...meta, taskMetadataCatalog: next });
        return next;
      });
      this.recordStorageWriteSuccess();
      return catalog;
    } catch (error) {
      throw this.recordStorageWriteFailure(error);
    }
  }

  /**
   * Derived caches give their space back when the device is full, so task changes
   * can still be saved. They are refetched from the server later.
   */
  private async releaseDerivedCacheOnQuota(
    error: unknown,
    table: "attachmentThumbnails" | "calendarEventRanges"
  ) {
    if (toPlannerReplicaStorageError(error)?.code !== "quota") return;
    await this.db[table]
      .where("ownerId")
      .equals(this.options.ownerId)
      .delete()
      .catch(() => undefined);
  }

  async loadTaskAttachmentThumbnail(attachmentId: string): Promise<string | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return null;
    return await this.db.transaction(
      "r",
      this.db.attachmentThumbnails,
      this.db.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertSessionFence(meta, active);
        const record = await tables.attachmentThumbnails.get([this.options.ownerId, attachmentId]);
        return record && isTaskAttachmentThumbnailDataUrl(record.dataUrl) ? record.dataUrl : null;
      }
    );
  }

  async cacheTaskAttachmentThumbnail(attachmentId: string, dataUrl: string): Promise<void> {
    if (!isTaskAttachmentThumbnailDataUrl(dataUrl)) {
      throw new Error("The task attachment thumbnail was invalid.");
    }
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) {
      throw new Error("Planner replica has not been initialized.");
    }
    try {
      await this.db.transaction(
        "rw",
        this.db.attachmentThumbnails,
        this.db.meta,
        async (transaction) => {
          const tables = transactionTables(transaction);
          const meta = await this.boundMeta(tables);
          const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
          this.assertSessionFence(meta, active);
          await tables.attachmentThumbnails.put({
            ownerId: this.options.ownerId,
            attachmentId,
            dataUrl,
            cachedAt: this.now()
          });
          const records = await tables.attachmentThumbnails
            .where("ownerId")
            .equals(this.options.ownerId)
            .toArray();
          const excess = records.length - TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT;
          if (excess <= 0) return;
          const oldest = records
            .toSorted(
              (left, right) =>
                left.cachedAt.localeCompare(right.cachedAt) ||
                left.attachmentId.localeCompare(right.attachmentId)
            )
            .slice(0, excess)
            .map(({ ownerId, attachmentId: id }) => [ownerId, id] as [string, string]);
          await tables.attachmentThumbnails.bulkDelete(oldest);
        }
      );
    } catch (error) {
      await this.releaseDerivedCacheOnQuota(error, "attachmentThumbnails");
      throw error;
    }
  }

  async removeTaskAttachmentThumbnail(attachmentId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return;
    await this.db.transaction(
      "rw",
      this.db.attachmentThumbnails,
      this.db.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertSessionFence(meta, active);
        await tables.attachmentThumbnails.delete([this.options.ownerId, attachmentId]);
      }
    );
  }

  protected assertWritable(meta: ReplicaMetaRecord) {
    if (meta.sessionEnding) throw new Error("The planner session is ending.");
    const entitlement = meta.entitlement;
    if (!entitlement) return;
    const expired =
      entitlement.writeEndsAt !== null &&
      new Date(entitlement.writeEndsAt).getTime() <= new Date(this.now()).getTime();
    if (!entitlement.canWrite || expired) throw new Error("The planner is read-only.");
  }

  /**
   * Guards every replica write, including synchronization in `replica.ts`. On top
   * of the session fence, a tab whose code is older than the stored task
   * projection must not write it: resetting would force the newer tab into another
   * full re-pull, and rebasing would drop fields this code does not know.
   */
  protected assertActiveSession(meta: ReplicaMetaRecord, active?: ReplicaMetaRecord) {
    this.assertSessionFence(meta, active);
    if (storedProjectionVersion(meta) > TASK_PROJECTION_VERSION) {
      throw new PlannerReplicaStorageError("superseded");
    }
  }

  /** Owner and session checks only; reads and derived caches use this. */
  protected assertSessionFence(meta: ReplicaMetaRecord, active?: ReplicaMetaRecord) {
    if (meta.sessionEnding) throw new Error("The planner session is ending.");
    if (this.options.mode === "live" && active?.activeOwnerId !== this.options.ownerId) {
      throw new Error("The planner account changed.");
    }
    if (
      this.options.mode === "live" &&
      this.options.syncScopeToken &&
      (active?.activeOwnerId !== this.options.ownerId ||
        active.activeSessionBinding !== this.options.syncScopeToken ||
        meta.sessionBinding !== this.options.syncScopeToken)
    ) {
      throw new Error("The planner session changed.");
    }
  }

  private storageErrorMessage(): string | null {
    if (this.storageFailure) return this.storageFailure.message;
    return this.upgradeBlocked ? PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE : null;
  }

  private durabilityWarning(): string | null {
    // Until the persistence check resolves, a persisted device would flash the warning.
    if (!this.oldestPendingCreatedAt || !this.storageDiagnostics) return null;
    return staleOutboxWarning(
      [{ createdAt: this.oldestPendingCreatedAt }],
      new Date(this.now()),
      this.storageDiagnostics.persisted
    );
  }

  /** The unsafe-storage message, including a newer projection another tab stored. */
  private currentStorageError(meta: ReplicaMetaRecord | null = this.currentMeta): string | null {
    return (
      this.storageErrorMessage() ??
      (meta && storedProjectionVersion(meta) > TASK_PROJECTION_VERSION
        ? new PlannerReplicaStorageError("superseded").message
        : null)
    );
  }

  private publishStorageState() {
    this.snapshot = {
      ...this.snapshot,
      storageError: this.currentStorageError(),
      durabilityWarning: this.durabilityWarning(),
      storageDiagnostics: this.storageDiagnostics
    };
    this.emit();
  }

  private publishStorageFailure(failure: PlannerReplicaStorageError) {
    this.storageFailure = failure;
    this.publishStorageState();
  }

  /**
   * Maps a failed replica write to the unsafe-storage state. Returns the error to
   * throw: a `PlannerReplicaStorageError` for IndexedDB failures such as
   * QuotaExceededError, or the original domain error unchanged.
   */
  protected recordStorageWriteFailure(error: unknown): unknown {
    let failure = toPlannerReplicaStorageError(error);
    if (!failure) return error;
    // After a versionchange the connection never reopens; keep asking for a reload
    // rather than reporting the resulting DatabaseClosedError as transient.
    if (this.databaseVersionChanged && failure.code !== "closed") {
      failure = new PlannerReplicaStorageError("closed", { cause: error });
    }
    this.publishStorageFailure(failure);
    return failure;
  }

  /** A committed write proves storage works again, whatever failed before. */
  protected recordStorageWriteSuccess() {
    if (!this.storageFailure) return;
    this.storageFailure = null;
    this.publishStorageState();
  }

  private requestPersistentStorage(): Promise<PersistentStorageResult> {
    const environment = this.options.storageDurability;
    if (environment) {
      this.persistentStorageRequest ??= requestPersistentStorage(environment);
      return this.persistentStorageRequest;
    }
    browserPersistentStorageRequest ??= requestPersistentStorage();
    return browserPersistentStorageRequest;
  }

  /**
   * Requests persistent storage once the replica holds a completed bootstrap or
   * unsynced changes, and records rounded usage and quota for diagnostics.
   */
  private maintainStorageDurability() {
    if (this.storageDurabilityCheck) return;
    const startedAt = Date.parse(this.now());
    if (startedAt - this.lastStorageDurabilityCheckAt < STORAGE_DURABILITY_CHECK_INTERVAL_MS) {
      return;
    }
    this.lastStorageDurabilityCheckAt = startedAt;
    const environment = this.options.storageDurability;
    this.storageDurabilityCheck = (async () => {
      const persistence = await this.requestPersistentStorage();
      const [persisted, estimate] = await Promise.all([
        persistence === "persisted" || persistence === "granted"
          ? Promise.resolve(true)
          : readPersistedStorage(environment),
        readStorageEstimate(environment)
      ]);
      this.storageDiagnostics = {
        persisted,
        persistence,
        usageBytes: estimate?.usageBytes ?? null,
        quotaBytes: estimate?.quotaBytes ?? null,
        checkedAt: this.now()
      };
      if (this.initialized && !this.purged) this.publishStorageState();
    })()
      .catch(() => {
        // An unknown persistence state still lets the stale-outbox warning appear.
        if (this.storageDiagnostics) return;
        this.storageDiagnostics = {
          persisted: null,
          persistence: "unsupported",
          usageBytes: null,
          quotaBytes: null,
          checkedAt: this.now()
        };
        if (this.initialized && !this.purged) this.publishStorageState();
      })
      .finally(() => {
        this.storageDurabilityCheck = null;
      });
  }

  private normalizeSeed(task: PlannerTask | SyncTask, at: string): SyncTask {
    if (isSyncTask(task)) return { ...task, checklistItems: task.checklistItems ?? [] };
    return {
      id: task.id,
      parentTaskId: task.parentTaskId ?? null,
      title: task.title,
      notes: task.notes ?? null,
      plannedMinutes: task.plannedMinutes ?? null,
      plannedStartMinutes: task.plannedStartMinutes ?? null,
      priority: task.priority,
      plannedDate: task.plannedDate,
      backlogWeekStart: task.backlogWeekStart,
      positionKey: positionKeyFromLegacySortKey(task.sortKey),
      completedAt: task.completed ? (task.completedAt ?? at) : null,
      rolloverCount: task.rolloverCount,
      version: task.version ?? 0,
      listId: task.listId ?? null,
      organizationSortKey: task.organizationSortKey ?? null,
      dueDate: task.dueDate ?? null,
      dueTime: task.dueTime ?? null,
      checklistProgress: task.checklistProgress ?? null,
      checklistPlannedMinutes: task.checklistPlannedMinutes ?? null,
      checklistItems: (task.checklistItems ?? []).map((item) => ({
        ...item,
        taskId: item.taskId ?? null
      })),
      labels: (task.labelIds ?? []).flatMap((id, index) => {
        const name = task.labels?.[index];
        return name ? [{ id, name }] : [];
      }),
      status: task.status,
      statusOptions: task.statusOptions,
      workSessions: task.workSessions ?? [],
      recurrenceStatus: task.recurrenceStatus ?? null,
      recurrenceFutureDates: task.recurrenceFutureDates ?? [],
      recurrencePreviewTemplate: task.recurrencePreviewTemplate,
      reminder: task.reminder ?? null,
      origin: task.origin ?? null,
      revision: "0",
      createdAt: task.createdAt ?? at,
      updatedAt: at
    };
  }

  async initialize(): Promise<PlannerReplicaSnapshot> {
    if (this.purged) return this.snapshot;
    if (this.initialized) return this.refresh();
    try {
      await migratePlannerReplicaNamespace({
        databaseName: this.options.databaseName,
        indexedDB: this.options.indexedDB,
        IDBKeyRange: this.options.IDBKeyRange
      });
      if (
        this.options.mode === "live" &&
        this.options.syncScopeToken &&
        !this.options.backgroundDrain
      ) {
        await activatePlannerReplicaSession(this.options.ownerId, this.options.syncScopeToken, {
          databaseName: this.databaseName,
          indexedDB: this.options.indexedDB,
          IDBKeyRange: this.options.IDBKeyRange,
          fetch: this.options.sessionVerificationFetch
        });
      }
      await this.db.open();
      if (this.upgradeBlocked) {
        this.upgradeBlocked = false;
        this.publishStorageState();
      }
      // Ask other tabs before the transaction: awaiting a BroadcastChannel reply
      // inside a Dexie transaction would let it commit early.
      const storedMeta = await this.db.meta.get(this.options.ownerId);
      // The drain never migrates a projection, so it has no tab to ask.
      const newerProjectionTabOpen =
        !this.options.backgroundDrain &&
        storedMeta !== undefined &&
        storedProjectionVersion(storedMeta) > TASK_PROJECTION_VERSION
          ? await this.newerProjectionTabOpen()
          : false;
      const at = this.now();
      let activatedSession = false;
      await this.db.transaction(
        "rw",
        [this.db.tasks, this.db.meta, this.db.outbox, this.db.conflicts, ...this.entityTables()],
        async (transaction) => {
          const tables = transactionTables(transaction);
          let meta = await tables.meta.get(this.options.ownerId);
          const existingMeta = Boolean(meta);
          const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
          if (meta?.sessionEnding) throw new Error("The planner session is ending.");
          if (this.options.mode === "live") {
            if (!this.options.syncScopeToken) {
              if (active?.activeOwnerId !== this.options.ownerId) {
                throw new Error("The authenticated planner session must be activated online.");
              }
            } else if (
              active?.activeOwnerId !== this.options.ownerId ||
              active.activeSessionBinding !== this.options.syncScopeToken
            ) {
              throw new Error("The authenticated planner session must be activated online.");
            }
          }
          if (this.options.backgroundDrain) {
            // The drain only uploads what a tab left. It never creates the owner's record, and a
            // projection of another build is migrated by a tab of that build, whatever changed
            // since the drain read it (ADR 0057 B).
            if (!meta) throw new Error("The planner session is ending.");
            if (storedProjectionVersion(meta) !== TASK_PROJECTION_VERSION) {
              throw new Error("Another build's task projection is stored.");
            }
          }
          if (!meta) {
            meta = {
              ownerId: this.options.ownerId,
              clientId: this.randomUUID(),
              clientSequence: "0",
              cursor: this.options.cursor ?? null,
              continuation: null,
              stagedChanges: [],
              seeded: false,
              fullySynced: this.options.mode === "mock",
              lastSyncedAt: null,
              lastError: null,
              entitlement: normalizeEntitlement(this.options.entitlement),
              taskProjectionVersion: TASK_PROJECTION_VERSION
            };
          }
          const projectionVersion = storedProjectionVersion(meta);
          // A newer tab owns a newer projection: leave it alone. This tab stays
          // readable, and assertActiveSession stops its writes until it reloads.
          // Without an open newer tab (for example after a rollback), this code's
          // projection replaces the newer one exactly like an upgrade.
          const supersededByOpenTab =
            projectionVersion > TASK_PROJECTION_VERSION && newerProjectionTabOpen;
          if (
            existingMeta &&
            projectionVersion !== TASK_PROJECTION_VERSION &&
            !supersededByOpenTab
          ) {
            if (this.options.mode === "live") {
              const records = await tables.tasks
                .where("ownerId")
                .equals(this.options.ownerId)
                .toArray();
              if (records.length > 0) {
                await tables.tasks.bulkPut(
                  records.map((record) => ({ ...record, seededFromInitial: true }))
                );
              }
              meta.cursor = null;
              meta.continuation = null;
              meta.stagedChanges = [];
              meta.initialSnapshotTaskIds = [];
              meta.lastError = null;
              meta.taskProjectionRefreshPending = true;
              // The re-pull is a task snapshot at the head. Entity changes behind it would never
              // arrive, so every entity kind needs a fresh snapshot too (ADR 0055).
              Object.assign(meta, await resetEntityHistory(tables, this.options.ownerId));
            }
            meta.taskProjectionVersion = TASK_PROJECTION_VERSION;
          }
          // An older build can open this schema and queue records without an entity key; key them
          // here so the `[ownerId+entityKey]` index stays complete.
          await backfillEntityKeys(tables, this.options.ownerId);
          if (this.options.syncScopeToken) meta.sessionBinding = this.options.syncScopeToken;
          meta.sessionEnding = false;
          const bootstrap = this.bootstrapOverride ?? this.options.bootstrap;
          if (bootstrap) {
            meta.bootstrap = bootstrap;
            meta.lastOpenedAt = at;
          }
          if (this.options.mode === "mock") meta.fullySynced = true;
          if (!meta.seeded) {
            const records = (this.options.initialTasks ?? []).map((input) => {
              const task = this.normalizeSeed(input, at);
              return {
                ownerId: this.options.ownerId,
                id: task.id,
                serverTask: task,
                task,
                seededFromInitial: this.options.mode === "live" && !isSyncTask(input)
              };
            });
            if (records.length) await tables.tasks.bulkPut(records);
            meta.seeded = true;
          }
          await tables.meta.put(meta);
          if (bootstrap && (this.options.mode !== "live" || this.options.syncScopeToken)) {
            await tables.meta.put(
              activeReplicaMeta(this.options.ownerId, this.options.syncScopeToken)
            );
            activatedSession = true;
          }
        }
      );
      this.initialized = true;
      if (activatedSession) {
        this.notifySessionPeers(this.options.ownerId, this.options.syncScopeToken ?? null);
      }
      return await this.refresh();
    } catch (error) {
      // Without a loaded projection, commands would write against an empty one.
      if (!this.projection.loaded) this.initialized = false;
      // Opening can fail for reasons the write messages do not describe, such as a
      // private window without IndexedDB. Only a full device gets the quota copy; a
      // versionchange during startup has already recorded its reload message.
      const failure = toPlannerReplicaStorageError(error);
      if (failure?.code === "quota") this.storageFailure = failure;
      this.snapshot = {
        ...this.snapshot,
        phase: "error",
        storageError:
          this.storageFailure?.message ??
          (error instanceof Error ? error.message : "Browser storage is unavailable.")
      };
      this.emit();
      throw error;
    }
  }

  private async ensureInitializedForCalendarEvents(): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) {
      throw new Error("Planner replica has not been initialized.");
    }
  }

  async cacheCalendarEventRange(
    input: PlannerReplicaCalendarEventRangeInput
  ): Promise<PlannerReplicaCalendarEventRange | null> {
    assertCalendarEventRange(input.startDate, input.endDate);
    const projectionEpoch = calendarProjectionEpoch(input.projectionEpoch).value;
    const events = parseCalendarEventsResponse({ events: input.events });
    await this.ensureInitializedForCalendarEvents();
    const record: ReplicaCalendarEventRangeRecord = {
      ownerId: this.options.ownerId,
      startDate: input.startDate,
      endDate: input.endDate,
      projectionEpoch,
      events,
      cachedAt: this.now()
    };
    const reconciliation = await this.db
      .transaction("rw", this.db.calendarEventRanges, this.db.meta, async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertSessionFence(meta, active);
        // Adopting the first projection epoch has no cached range to invalidate,
        // so it must not ask the planner to discard and refetch what it just
        // loaded. Only a later epoch replacing a known one is a purge.
        const adoptsFirstEpoch = meta.calendarProjectionEpoch === undefined;
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status === "stale") return next.status;
        if (next.status === "changed") {
          if (!adoptsFirstEpoch) {
            await tables.calendarEventRanges.where("ownerId").equals(this.options.ownerId).delete();
          }
          await tables.meta.put(next.meta);
        }
        await tables.calendarEventRanges.put(record);
        const ownerRanges = await tables.calendarEventRanges
          .where("ownerId")
          .equals(this.options.ownerId)
          .toArray();
        const excess = ownerRanges.length - PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT;
        if (excess > 0) {
          const oldestKeys = ownerRanges
            .toSorted(
              (left, right) =>
                left.cachedAt.localeCompare(right.cachedAt) ||
                left.startDate.localeCompare(right.startDate) ||
                left.endDate.localeCompare(right.endDate)
            )
            .slice(0, excess)
            .map((range) => calendarEventRangeKey(range.ownerId, range.startDate, range.endDate));
          await tables.calendarEventRanges.bulkDelete(oldestKeys);
        }
        return next.status === "changed" && adoptsFirstEpoch ? "current" : next.status;
      })
      .catch(async (error: unknown) => {
        await this.releaseDerivedCacheOnQuota(error, "calendarEventRanges");
        throw error;
      });
    if (reconciliation === "stale") return null;
    if (reconciliation === "changed") this.notifyCalendarEventPurged();
    return {
      startDate: record.startDate,
      endDate: record.endDate,
      projectionEpoch: record.projectionEpoch,
      events: record.events,
      cachedAt: record.cachedAt
    };
  }

  async loadCalendarEventRange(
    startDate: string,
    endDate: string
  ): Promise<PlannerReplicaCalendarEventRange | null> {
    assertCalendarEventRange(startDate, endDate);
    await this.ensureInitializedForCalendarEvents();
    return await this.db.transaction(
      "rw",
      this.db.calendarEventRanges,
      this.db.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertSessionFence(meta, active);
        const key = calendarEventRangeKey(this.options.ownerId, startDate, endDate);
        const record = await tables.calendarEventRanges.get(key);
        if (!record || record.projectionEpoch !== meta.calendarProjectionEpoch) return null;
        const retentionCutoff = Date.parse(this.now()) - CALENDAR_EVENT_RETENTION_MILLISECONDS;
        const retainedEvents = parseCalendarEventsResponse({ events: record.events }).filter(
          (event) => Date.parse(event.lastConfirmedAt) >= retentionCutoff
        );
        if (retainedEvents.length === 0 && record.events.length > 0) {
          await tables.calendarEventRanges.delete(key);
          return null;
        }
        if (retainedEvents.length !== record.events.length) {
          await tables.calendarEventRanges.put({ ...record, events: retainedEvents });
        }
        return {
          startDate: record.startDate,
          endDate: record.endDate,
          projectionEpoch: record.projectionEpoch,
          events: retainedEvents,
          cachedAt: record.cachedAt
        };
      }
    );
  }

  async reconcileCalendarProjectionEpoch(projectionEpochValue: string): Promise<boolean | null> {
    const projectionEpoch = calendarProjectionEpoch(projectionEpochValue).value;
    await this.ensureInitializedForCalendarEvents();
    const status = await this.db.transaction(
      "rw",
      this.db.calendarEventRanges,
      this.db.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertSessionFence(meta, active);
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status !== "changed") return next.status;
        await tables.calendarEventRanges.where("ownerId").equals(this.options.ownerId).delete();
        await tables.meta.put(next.meta);
        return next.status;
      }
    );
    if (status === "stale") return null;
    if (status === "changed") this.notifyCalendarEventPurged();
    return status === "changed";
  }

  /**
   * Publishes the current queue and metadata. Task rows are reread only when this tab has not
   * loaded them yet: every write in this tab updates the projection directly, and other tabs
   * name the rows they wrote (LF-29).
   */
  protected async refresh(): Promise<PlannerReplicaSnapshot> {
    if (!this.initialized) return this.snapshot;
    // Without a channel no peer can name its changes, so every refresh rereads every row.
    if (!this.projection.loaded || !this.channel) return this.reloadAll();
    return this.reloadQueue();
  }

  /**
   * Runs one projection update after every update queued before it. Every transaction this
   * replica starts for its projection (local writes, rebases, canonical results, and reloads)
   * runs here, one at a time, so a reload never overwrites a newer write and no two of this
   * replica's transactions interleave.
   */
  protected enqueueProjection<T>(update: () => Promise<T>): Promise<T> {
    // An idle queue starts at once, so a write opens its transaction in the caller's tick, as
    // a direct IndexedDB call would; anything queued behind waits its turn.
    const idle = this.projectionUpdates === 0;
    this.projectionUpdates += 1;
    const run = (idle ? update() : this.projectionTail.then(update)).finally(() => {
      this.projectionUpdates -= 1;
    });
    this.projectionTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /** Rereads every row, the queue, and metadata. */
  protected reloadAll(): Promise<PlannerReplicaSnapshot> {
    return this.enqueueProjection(async () => {
      if (!this.initialized) return this.snapshot;
      const ownerId = this.options.ownerId;
      const [records, outbox, conflicts, meta, active] = await this.db.transaction(
        "r",
        this.db.tasks,
        this.db.outbox,
        this.db.conflicts,
        this.db.meta,
        (transaction) => {
          const tables = transactionTables(transaction);
          return Promise.all([
            tables.tasks.where("ownerId").equals(ownerId).toArray(),
            tables.outbox.where("ownerId").equals(ownerId).toArray(),
            tables.conflicts.where("ownerId").equals(ownerId).toArray(),
            tables.meta.get(ownerId),
            tables.meta.get(ACTIVE_REPLICA_META_KEY)
          ]);
        }
      );
      if (!meta) throw new Error("Planner replica has not been initialized.");
      if (!this.acceptFence(meta, active)) return this.snapshot;
      this.outboxRecords.clear();
      for (const record of outbox) this.outboxRecords.set(record.mutationId, record);
      this.conflictRecords = conflicts;
      this.serverTitles.clear();
      this.rememberServerTitles(records);
      this.projection.reset(records.flatMap(({ task }) => (task ? [task] : [])));
      this.freshRows = taskRowsKey(meta);
      this.knownRowsSteps = [];
      this.lastFullReloadAt = Date.now();
      return await this.publish(meta);
    });
  }

  /** Whether the projection matches IndexedDB as of this metadata record. */
  protected projectionMatches(meta: ReplicaMetaRecord): boolean {
    return (
      this.projection.loaded && this.freshRows !== null && this.freshRows === taskRowsKey(meta)
    );
  }

  /**
   * Records steps whose rows the projection now holds. The projection matches IndexedDB again
   * once known steps lead from the state it matched to the stored one: every row written in
   * between is in the projection. A step this tab never received (or an older tab's write)
   * breaks the chain, and the next write that needs every row reads them all.
   */
  private advanceFreshRows(meta: ReplicaMetaRecord, steps: readonly ReplicaTaskRowsStep[]) {
    if (!this.projection.loaded || this.freshRows === null) return;
    const target = taskRowsKey(meta);
    if (this.freshRows === target) {
      this.knownRowsSteps = [];
      return;
    }
    this.knownRowsSteps.push(...steps);
    if (this.knownRowsSteps.length > KNOWN_TASK_ROWS_STEPS_LIMIT) {
      this.knownRowsSteps.splice(0, this.knownRowsSteps.length - KNOWN_TASK_ROWS_STEPS_LIMIT);
    }
    const after = new Map(this.knownRowsSteps.map(({ before, after }) => [before, after]));
    let state: string | undefined = this.freshRows;
    for (let hops = 0; state !== undefined && state !== target; hops += 1) {
      if (hops > this.knownRowsSteps.length) return;
      state = after.get(state);
    }
    if (state !== target) return;
    this.freshRows = target;
    this.knownRowsSteps = [];
  }

  /**
   * Rereads every row when the tab becomes visible again (at most once a minute) or returns
   * from the back/forward cache, so a `changed` message this tab missed cannot leave rows stale
   * for long.
   */
  private readonly verifyProjection = (event?: Event) => {
    if (!this.initialized || this.purged || !this.projection.loaded) return;
    const restored = event?.type === "pageshow" && (event as PageTransitionEvent).persisted;
    if (event?.type === "visibilitychange" && document.visibilityState !== "visible") return;
    if (!restored && Date.now() - this.lastFullReloadAt < PROJECTION_VERIFY_INTERVAL_MS) return;
    void this.reloadAll().catch(() => undefined);
  };

  /** Rereads the named rows, plus the queue and metadata. */
  protected reloadRows(
    taskIds: readonly string[],
    steps: readonly ReplicaTaskRowsStep[] = []
  ): Promise<PlannerReplicaSnapshot> {
    return this.enqueueProjection(async () => {
      if (!this.initialized) return this.snapshot;
      const ownerId = this.options.ownerId;
      const [records, outbox, conflicts, meta, active] = await this.db.transaction(
        "r",
        this.db.tasks,
        this.db.outbox,
        this.db.conflicts,
        this.db.meta,
        (transaction) => {
          const tables = transactionTables(transaction);
          return Promise.all([
            tables.tasks.bulkGet(taskIds.map((id) => [ownerId, id] as [string, string])),
            tables.outbox.where("ownerId").equals(ownerId).toArray(),
            tables.conflicts.where("ownerId").equals(ownerId).toArray(),
            tables.meta.get(ownerId),
            tables.meta.get(ACTIVE_REPLICA_META_KEY)
          ]);
        }
      );
      if (!meta) throw new Error("Planner replica has not been initialized.");
      if (!this.acceptFence(meta, active)) return this.snapshot;
      this.outboxRecords.clear();
      for (const record of outbox) this.outboxRecords.set(record.mutationId, record);
      this.conflictRecords = conflicts;
      const changes = new Map<string, SyncTask | null>();
      for (const [index, id] of taskIds.entries()) {
        const record = records[index];
        changes.set(id, record?.task ?? null);
        this.serverTitles.delete(id);
        if (record) this.rememberServerTitles([record]);
      }
      this.projection.apply(changes);
      this.advanceFreshRows(meta, steps);
      return await this.publish(meta);
    });
  }

  /** Rereads the queue and metadata only; the queue holds unsynced work, not every task. */
  protected reloadQueue(): Promise<PlannerReplicaSnapshot> {
    return this.enqueueProjection(async () => {
      if (!this.initialized) return this.snapshot;
      const ownerId = this.options.ownerId;
      const [outbox, conflicts, meta, active] = await this.db.transaction(
        "r",
        this.db.outbox,
        this.db.conflicts,
        this.db.meta,
        (transaction) => {
          const tables = transactionTables(transaction);
          return Promise.all([
            tables.outbox.where("ownerId").equals(ownerId).toArray(),
            tables.conflicts.where("ownerId").equals(ownerId).toArray(),
            tables.meta.get(ownerId),
            tables.meta.get(ACTIVE_REPLICA_META_KEY)
          ]);
        }
      );
      if (!meta) throw new Error("Planner replica has not been initialized.");
      if (!this.acceptFence(meta, active)) return this.snapshot;
      this.outboxRecords.clear();
      for (const record of outbox) this.outboxRecords.set(record.mutationId, record);
      this.conflictRecords = conflicts;
      return await this.publish(meta);
    });
  }

  /** Applies a committed write to the in-memory state and publishes it, in projection order. */
  protected applyCommittedWrite(write: ReplicaCommittedWrite): Promise<void> {
    return this.enqueueProjection(async () => {
      this.applyCommittedWriteNow(write);
    });
  }

  /** Applies a committed write; call only from a queued projection update. */
  protected applyCommittedWriteNow(write: ReplicaCommittedWrite) {
    if (!this.initialized || this.purged) return;
    if (!this.projection.loaded) {
      // Never publish a partial projection; load every row instead.
      void Promise.resolve()
        .then(() => this.reloadAll())
        .catch(() => undefined);
      return;
    }
    for (const mutationId of write.outboxDeleted ?? []) this.outboxRecords.delete(mutationId);
    for (const record of write.outboxPut ?? []) this.outboxRecords.set(record.mutationId, record);
    if (write.conflicts) this.conflictRecords = write.conflicts;
    if (write.allRows) {
      this.serverTitles.clear();
      this.rememberServerTitles(write.allRows);
      this.projection.reset(write.allRows.flatMap(({ task }) => (task ? [task] : [])));
      this.freshRows = taskRowsKey(write.meta);
      this.knownRowsSteps = [];
    } else {
      const changes = new Map<string, SyncTask | null>();
      for (const [id, record] of write.rows) {
        changes.set(id, record?.task ?? null);
        this.serverTitles.delete(id);
        if (record) this.rememberServerTitles([record]);
      }
      const wasFresh = write.metaBefore !== undefined && this.projectionMatches(write.metaBefore);
      this.projection.apply(changes);
      // Another tab's rows may still be missing; only a write made against a matching
      // projection keeps it matching, or one whose missing rows were reread since.
      const step = committedTaskRowsStep(write);
      if (wasFresh) {
        this.freshRows = taskRowsKey(write.meta);
        this.knownRowsSteps = [];
      } else if (step) this.advanceFreshRows(write.meta, [step]);
    }
    void this.publish(write.meta, { probeRecovery: false });
  }

  private rememberServerTitles(records: readonly ReplicaTaskRecord[]) {
    for (const record of records) {
      if (!record.task && record.serverTask)
        this.serverTitles.set(record.id, record.serverTask.title);
    }
  }

  /** Applies the session fence to a read; a changed session clears this tab. */
  private acceptFence(meta: ReplicaMetaRecord, active: ReplicaMetaRecord | undefined): boolean {
    try {
      this.assertSessionFence(meta, active);
      return true;
    } catch {
      this.markPurged();
      return false;
    }
  }

  /** Whether a sync is running for this tab, here or in the sync leader tab. */
  protected syncActive(): boolean {
    return this.syncing;
  }

  /** Builds the snapshot from in-memory state, keeping unchanged arrays and tasks identical. */
  protected async publish(
    meta: ReplicaMetaRecord,
    options: { probeRecovery?: boolean } = {}
  ): Promise<PlannerReplicaSnapshot> {
    this.currentMeta = meta;
    if (
      this.storageFailure?.code === "superseded" &&
      storedProjectionVersion(meta) <= TASK_PROJECTION_VERSION
    ) {
      this.storageFailure = null;
    }
    if (
      options.probeRecovery !== false &&
      this.storageFailure &&
      this.storageFailure.code !== "superseded"
    ) {
      await this.probeStorageRecovery();
    }
    const outbox = [...this.outboxRecords.values()].sort((left, right) =>
      left.sequenceKey.localeCompare(right.sequenceKey)
    );
    const conflicts = this.conflictRecords;
    const syncing = this.syncActive();
    this.oldestPendingCreatedAt = outbox.reduce<string | null>(
      (oldest, { createdAt }) =>
        oldest === null || Date.parse(createdAt) < Date.parse(oldest) ? createdAt : oldest,
      null
    );
    const pendingCreates: PlannerReplicaPendingCreate[] = [
      ...outbox.flatMap((record) =>
        record.mutation.kind === "create"
          ? [
              {
                taskId: record.taskId,
                mutationId: record.mutationId,
                title: record.mutation.task.title,
                createdAt: record.createdAt,
                attempts: record.attempts,
                status: syncing ? ("syncing" as const) : ("waiting" as const),
                reason: null
              }
            ]
          : []
      ),
      ...conflicts.flatMap((conflict) =>
        conflict.mutation.kind === "create" && conflict.status !== "paused"
          ? [
              {
                taskId: conflict.taskId,
                mutationId: conflict.mutationId,
                title: conflict.taskTitle,
                createdAt: conflict.createdAt,
                attempts: 1,
                status: "needs_attention" as const,
                reason: conflict.reason
              }
            ]
          : []
      )
    ].sort(
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
        left.mutationId.localeCompare(right.mutationId)
    );
    const held = heldOutboxRecords(outbox, conflicts);
    const queuedChanges: PlannerReplicaQueuedChange[] = outbox.map((pending) => {
      const heldByAll = held.get(pending.mutationId);
      return {
        mutationId: pending.mutationId,
        taskId: pending.taskId,
        taskTitle: isSyncEntityMutation(pending.mutation)
          ? entityMutationTitle(pending.mutation, null)
          : (this.projection.syncTask(pending.taskId)?.title ??
            this.serverTitles.get(pending.taskId) ??
            (pending.mutation.kind === "create" ? pending.mutation.task.title : "Task")),
        mutation: pending.mutation,
        failed: pending.mutationId === meta.lastFailedMutationId,
        ...(heldByAll === undefined ? {} : { heldBy: heldByAll[0]!, heldByAll })
      };
    });
    // A queued record writes every row in `queuedRowIds`: a split's copy, new checklist
    // children, and grouped sources are ahead of the server as much as the addressed task.
    const pendingTaskIds = [
      ...new Set(outbox.flatMap(({ taskId, mutation }) => [taskId, ...queuedRowIds(mutation)]))
    ].sort();
    const previous = this.snapshot;
    const tasks = this.projection.tasks();
    this.snapshot = {
      initialized: true,
      syncTasks: this.projection.syncTasks(),
      tasks,
      pendingCount: outbox.length,
      queuedChanges: sameArray(previous.queuedChanges, queuedChanges)
        ? previous.queuedChanges
        : queuedChanges,
      syncError: meta.lastError,
      pendingTaskIds: sameArray(previous.pendingTaskIds, pendingTaskIds)
        ? previous.pendingTaskIds
        : pendingTaskIds,
      pendingCreates: sameArray(previous.pendingCreates, pendingCreates)
        ? previous.pendingCreates
        : pendingCreates,
      conflicts: sameArray(previous.conflicts, conflicts) ? previous.conflicts : [...conflicts],
      phase: syncing ? "syncing" : !this.isOnline() ? "offline" : meta.lastError ? "error" : "idle",
      lastSyncedAt: meta.lastSyncedAt,
      storageError: this.currentStorageError(meta),
      entitlement: meta.entitlement,
      durabilityWarning: this.durabilityWarning(),
      storageDiagnostics: this.storageDiagnostics,
      syncFeatures: meta.syncFeatures ?? null,
      entityStoresStale: meta.entityStoresStale ?? false
    };
    this.emit();
    if (outbox.length > 0 || meta.fullySynced === true || meta.lastSyncedAt !== null) {
      this.maintainStorageDurability();
    }
    return this.snapshot;
  }

  /** The entity stores (ADR 0055) a transaction that resets or applies entity state includes. */
  protected entityTables() {
    return [...replicaEntityStoreTables(this.db), this.db.entityStages];
  }

  /**
   * Every stored row of one entity kind (ADR 0055), read in one transaction behind the session
   * fence, for replica tests and diagnostics. It is neither gated nor overlaid: rows can be stale
   * after a rollback, provisional rows were kept from a replaced history until the next snapshot
   * of their kind, and this device's queued changes are missing. Surfaces and task commands read
   * `readProjectedEntities` only.
   */
  async readEntities<Kind extends SyncEntityKind>(
    kind: Kind
  ): Promise<ReplicaEntityRecord<Kind>[]> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return [];
    return await this.db.transaction(
      "r",
      [this.db.meta, ...replicaEntityStoreTables(this.db)],
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        this.assertSessionFence(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
        return readEntities(tables, this.options.ownerId, kind);
      }
    );
  }

  /**
   * One entity kind as surfaces show it (ADR 0055): the stored server rows with this device's
   * queued changes folded over them. Null while the replica cannot answer for the kind, because
   * the server does not advertise it, the stores went stale after a rollback, or the kind's first
   * snapshot has not completed; the surface then keeps its online catalog.
   */
  async readProjectedEntities<Kind extends SyncEntityKind>(
    kind: Kind
  ): Promise<ProjectedEntityRecord<Kind>[] | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return null;
    return await this.db.transaction(
      "r",
      [this.db.meta, this.db.outbox, ...replicaEntityStoreTables(this.db)],
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        this.assertSessionFence(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
        if (!entityKindServed(meta, kind)) return null;
        const [stored, outbox] = await Promise.all([
          readEntities(tables, this.options.ownerId, kind),
          tables.outbox.where("ownerId").equals(this.options.ownerId).toArray()
        ]);
        return projectEntities(kind, stored, outbox);
      }
    );
  }

  /** Projected task by ID from memory, or undefined before the first load. */
  getTask = (taskId: string) => this.projection.task(taskId);

  /**
   * One placement group's tasks in display order. The array is the same object until that group
   * changes, so a component that renders one day can subscribe to it alone.
   */
  getGroupTasks = (placement: { plannedDate: string | null; backlogWeekStart: string | null }) =>
    this.projection.group(placement);

  /** Tasks assigned to a List (or to no List, for `null`); stable until one of them changes. */
  getListTasks = (listId: string | null) => this.projection.list(listId);

  /**
   * After a quota or write failure, rewrites the owner's metadata record inside one
   * transaction. Success means storage accepts writes again, so the unsafe-storage
   * notice can clear without waiting for the next task change.
   */
  private async probeStorageRecovery() {
    if (this.databaseVersionChanged) return;
    try {
      await this.db.transaction("rw", this.db.meta, async (transaction) => {
        const tables = transactionTables(transaction);
        const current = await tables.meta.get(this.options.ownerId);
        if (current) await tables.meta.put(current);
      });
      this.storageFailure = null;
    } catch {
      // Still failing; keep the existing notice.
    }
  }

  async prepareForSessionEnd(
    options: { discardPending?: boolean } = {}
  ): Promise<PlannerReplicaSessionEndResult> {
    const result = await clearReplicaForSessionEnd(
      this.db,
      this.options.ownerId,
      options.discardPending ?? false,
      this.options.syncScopeToken,
      this.options.mode === "live"
    );
    if (result.status === "blocked") {
      // Another tab's queued work blocked the session end; show all of it.
      await this.reloadAll();
      return result;
    }
    this.markPurged();
    this.notifyPeers({ kind: "purged", requestSync: false });
    this.notifySessionPeers(null, null);
    return result;
  }

  async purge(): Promise<void> {
    const result = await clearReplicaForSessionEnd(
      this.db,
      this.options.ownerId,
      true,
      null,
      false
    );
    if (result.status === "blocked") return;
    this.markPurged();
    this.notifyPeers({ kind: "purged", requestSync: false });
  }

  close() {
    this.closedValue = true;
    if (this.channel && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.verifyProjection);
      window.removeEventListener("pageshow", this.verifyProjection);
    }
    this.db.on.versionchange.unsubscribe(this.handleVersionChange);
    this.db.on.blocked.unsubscribe(this.handleUpgradeBlocked);
    // Pending probes resolve "no newer tab" through their own timeouts.
    this.projectionProbes.clear();
    this.channel?.removeEventListener("message", this.handlePeerMessage);
    this.channel?.close();
    this.sessionChannel?.removeEventListener("message", this.handleSessionPeerMessage);
    this.sessionChannel?.close();
    this.db.close();
  }
}
