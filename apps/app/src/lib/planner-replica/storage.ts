import type { SyncActivityTracker } from "../sync-activity";
import type { TaskLabelOption, TaskListColorToken, TaskListIconName } from "@uredan/ui";
import Dexie, { type Table, type Transaction } from "dexie";

import type { PersistentStorageResult, StorageDurabilityEnvironment } from "../storage-durability";
import type { CalendarEventProjection } from "../calendar-events-client";
import type { EntitlementView, PlannerTask, TaskPriority } from "../planner";
import type {
  PlannerSyncMutation,
  PlannerSyncResponse,
  SyncChange,
  SyncContinuation,
  SyncEntityChange,
  SyncEntityKind,
  SyncEntityPayloads,
  SyncFeatures,
  SyncMutation,
  SyncMutationResult,
  SyncTask
} from "../planner-sync-protocol";

export type ReplicaMode = "live" | "mock";
export type ReplicaPhase = "idle" | "offline" | "syncing" | "error";
export type ReplicaBroadcastMessage = {
  kind: "changed" | "purged" | "calendar-events-purged";
  requestSync: boolean;
  /**
   * For `changed`: the task rows the change wrote, so peers reread only those. Absent from
   * older tabs and from very large changes, which make peers reread every row.
   */
  taskIds?: string[];
  /**
   * For `changed` with `taskIds`: the owner's task-row state before and after the write (see
   * `taskRowsKey`). A peer whose projection matched `before` matches the stored rows again once
   * it rereads `taskIds`, without rereading every row.
   */
  taskRows?: { before: string; after: string };
};
/**
 * Cross-tab probe for tabs running different `TASK_PROJECTION_VERSION`s. A tab
 * whose code is older than the stored projection asks whether a newer tab is
 * still open before it resets the projection. Tabs from before this probe ignore
 * these kinds, because they validate `kind` against `ReplicaBroadcastMessage`.
 */
export type ReplicaProjectionBroadcastMessage = {
  kind: "projection-probe" | "projection-present";
  requestSync: false;
  projectionVersion: number;
  probeId: string;
};
export type ReplicaSessionBroadcastMessage = {
  kind: "active-session";
  ownerId: string | null;
  sessionBinding: string | null;
};
export const COMPACTION_SORT_KEY_STEP = 1024;
export const CALENDAR_EVENT_RETENTION_MILLISECONDS = 30 * 24 * 60 * 60_000;
export const TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT = 512;
export const TASK_ATTACHMENT_THUMBNAIL_MAX_DATA_URL_LENGTH = 16_384;
/**
 * Version 4 (ADR 0055, Release C) adds the entity stores. A tab of an earlier version must not
 * advance the shared cursor without asking for entity changes, so it is refused writes as
 * superseded while a version-4 tab is open, and the first version-4 tab re-pulls its tasks.
 */
export const TASK_PROJECTION_VERSION = 4;
export const CALENDAR_PROJECTION_EPOCH_PATTERN =
  /^(0|[1-9][0-9]{0,18}):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class PositionCompactionRequiredError extends Error {
  constructor() {
    super("The destination needs position compaction.");
    this.name = "PositionCompactionRequiredError";
  }
}

/**
 * A write tried to queue a mutation kind whose gate the server's last advertisement leaves
 * closed (ADR 0055, "Feature advertisement"). The write rolls back; the command shows the
 * "needs a connection" state instead. Command routing already refuses this, so it only follows a
 * command that skipped `commandRoute` or raced a new advertisement.
 */
export class PlannerReplicaClosedKindError extends Error {
  constructor(readonly kind: string) {
    super("This change needs a connection.");
    this.name = "PlannerReplicaClosedKindError";
  }
}
export type ReplicaEntitlement = PlannerSyncResponse["entitlement"];
export type PlannerReplicaBootstrap = {
  schemaVersion: 1;
  user: {
    id: string;
    name: string | null;
    email: string;
    avatarUrl: string | null;
    timeZone: string;
  };
  mode: ReplicaMode;
  offlineAccessEndsAt: string;
};

export type FailedMutationResult =
  | Extract<SyncMutationResult, { status: "conflict" }>
  | Extract<SyncMutationResult, { status: "rejected" }>;

export type ReplicaTaskRecord = {
  ownerId: string;
  id: string;
  serverTask: SyncTask | null;
  task: SyncTask | null;
  seededFromInitial?: boolean;
};

export type ReplicaCalendarEventRangeRecord = {
  ownerId: string;
  startDate: string;
  endDate: string;
  projectionEpoch: string;
  events: CalendarEventProjection[];
  cachedAt: string;
};

export type ReplicaAttachmentThumbnailRecord = {
  ownerId: string;
  attachmentId: string;
  dataUrl: string;
  cachedAt: string;
};

export function isTaskAttachmentThumbnailDataUrl(value: string): boolean {
  return (
    value.length <= TASK_ATTACHMENT_THUMBNAIL_MAX_DATA_URL_LENGTH &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

export type PlannerReplicaCalendarEventRange = Omit<ReplicaCalendarEventRangeRecord, "ownerId">;

export type PlannerReplicaCalendarEventRangeInput = Pick<
  PlannerReplicaCalendarEventRange,
  "startDate" | "endDate" | "projectionEpoch" | "events"
>;

export type ReplicaOutboxRecord = {
  ownerId: string;
  mutationId: string;
  taskId: string;
  /**
   * The record the mutation addresses (ADR 0055): `task:<id>` for a task mutation,
   * `<entityKind>:<entityId>` for an entity mutation. Indexed from Dexie schema 5; records an
   * older tab wrote are backfilled by the upgrade, and `outboxEntityKey` derives it when absent.
   */
  entityKey?: string;
  sequenceKey: string;
  mutation: PlannerSyncMutation;
  createdAt: string;
  attempts: number;
};

export type ReplicaMetaRecord = {
  ownerId: string;
  clientId: string;
  clientSequence: string;
  cursor: string | null;
  continuation?: SyncContinuation | null;
  stagedChanges?: SyncChange[];
  initialSnapshotTaskIds?: string[];
  seeded: boolean;
  fullySynced?: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastFailedMutationId?: string | null;
  entitlement: ReplicaEntitlement | null;
  bootstrap?: PlannerReplicaBootstrap;
  lastOpenedAt?: string;
  activeOwnerId?: string;
  activeSessionBinding?: string;
  sessionBinding?: string;
  sessionEnding?: boolean;
  activationAttemptId?: string;
  activationOwnerId?: string;
  activationSessionBinding?: string;
  activationState?: "pending" | "failed" | "cancelled";
  namespaceMigrationCompleted?: boolean;
  taskCreationDrafts?: Record<string, PlannerReplicaTaskCreationDraftRecord>;
  calendarProjectionEpoch?: string;
  taskProjectionVersion?: number;
  taskProjectionRefreshPending?: boolean;
  taskMetadataCatalog?: PlannerReplicaTaskMetadataCatalog;
  /**
   * Replaced in every transaction that writes this owner's task rows, so a tab can tell whether
   * its in-memory projection still matches IndexedDB without rereading every row (LF-29).
   * Transactions that write entity rows replace it too.
   */
  taskRowsStamp?: string;
  /**
   * The kinds the server last advertised in `x-uredan-sync-features` (ADR 0055). Absent until a
   * revision-3 response arrives; a command routes through the outbox only for an advertised kind.
   */
  syncFeatures?: SyncFeatures | null;
  /**
   * The server stopped advertising after it had (a rollback): the entity stores are kept but are
   * not authoritative, and surfaces use their online catalog fetches until snapshots replace them.
   */
  entityStoresStale?: boolean;
  /**
   * Per kind, the revision of the last completed snapshot. A later change at or below it is
   * ignored. A kind without a floor still needs a snapshot.
   */
  entityFloors?: Partial<Record<SyncEntityKind, string>>;
  /** Per kind, the snapshot being staged: its revision and the `next` item to send back. */
  entitySnapshots?: Partial<Record<SyncEntityKind, { revision: string; next: string }>>;
  /** Entity changes of a revision group still being paged, applied with its final page. */
  stagedEntityChanges?: SyncEntityChange[];
};

/** A replicated entity row (ADR 0055): its payload and the revision of the last change applied. */
export type ReplicaEntityRecord<Kind extends SyncEntityKind = SyncEntityKind> = {
  ownerId: string;
  id: string;
  entity: SyncEntityPayloads[Kind];
  /** "0" for a row whose entity predates the entity log. */
  revision: string;
  /**
   * Kept from a replaced history (a cursor reset or a projection re-pull): the next snapshot of
   * its kind replaces or removes it whatever its revision, and any change replaces it.
   */
  provisional?: true;
};

/** A label row also stores its List (an empty string for a global label) for the List index. */
export type ReplicaLabelRecord = ReplicaEntityRecord<"label"> & { listId: string };

/** A snapshot entity staged until every page of its kind arrived; `entity` null is a tombstone. */
export type ReplicaEntityStageRecord = {
  ownerId: string;
  entityKind: SyncEntityKind;
  id: string;
  revision: string;
  entity: SyncEntityPayloads[SyncEntityKind] | null;
};

/**
 * A `status-catalog` row (ADR 0032, 2026-11-08 amendment): the global catalog or one List's,
 * with its List (an empty string for the global catalog) for the List index. Schema 6 added the
 * store empty; the `status-catalog` kind fills it from its snapshots and changes once advertised.
 */
export type ReplicaStatusCatalogRecord = ReplicaEntityRecord<"status-catalog"> & { listId: string };

/**
 * An attachment descriptor row (ADR 0056): one uploaded attachment the server sent as an
 * `attachment` entity, with its task for the task index. Like every entity store, it holds only
 * server rows. A history reset marks them provisional, and the next complete snapshot of the
 * kind removes any it does not contain. So a file still waiting on this device never gets a row
 * here: its queued `add-attachment` record carries its descriptor until the add is acknowledged,
 * and surfaces fold that record over these rows.
 */
export type ReplicaAttachmentRecord = ReplicaEntityRecord<"attachment"> & { taskId: string };

/**
 * A file kept on this device until it uploads (ADR 0056, "Local file storage"); see
 * `attachment-blobs.ts`, which writes it.
 * - `staged`: the file is written, but no `add-attachment` record refers to it yet.
 * - `stored`: its `add-attachment` record, which carries the descriptor, was committed in the
 *   same transaction. A queued add always resets its file to `stored`.
 * - `uploaded`: the object is in Blob storage at `pathname`, and the add can be sent.
 *
 * A rejected, conflicting, or set-aside add moves from the outbox to `conflicts`, and its
 * `stored` or `uploaded` file stays there for Review's Save file and Upload again. The row is
 * deleted once the add is acknowledged, or with its record when an unsynced capture is undone or
 * Review discards it. The sweep deletes any other row no `add-attachment` record refers to, in the
 * outbox or `conflicts`; a `staged` row only after a grace period. It is the owner's own unsynced
 * data, not a copy of server history, so it is never marked provisional.
 */
export type ReplicaAttachmentBlobRecord = {
  ownerId: string;
  attachmentId: string;
  /**
   * The task the file is for. A capture saves its files before the task exists, so a `staged`
   * row may have `""`; queueing the add binds the row to the add's task.
   */
  taskId: string;
  blob: Blob;
  /** The sanitized file name; the upload path and the token route's payload need it. */
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** Lowercase hex SHA-256 of the file's bytes. */
  sha256: string;
  state: "staged" | "stored" | "uploaded";
  /** The Blob storage path the upload returned; set with state `uploaded`. */
  pathname?: string;
  /**
   * Set when the token route refused the upload with a permanent 4xx (ADR 0056, "Retry"): the
   * file stays `stored` and the transfer no longer tries it, so Review can explain it and offer
   * Save file. A transient failure is never written here; its backoff lives in the transfer.
   */
  needsAttention?: { reason: AttachmentTransferRefusal; at: string };
  createdAt: string;
};

/** Why the token route refused an upload: deleted task, read-only access, or anything else. */
export type AttachmentTransferRefusal = "not-found" | "read-only" | "refused";

/** A queued `add-attachment` whose file is no longer on this device; the write commits nothing. */
export class ReplicaAttachmentFileMissingError extends Error {
  constructor() {
    super("This file is no longer saved on this device.");
    this.name = "ReplicaAttachmentFileMissingError";
  }
}

/**
 * Every entity store (ADR 0055). Each must key its rows' owner by `ownerId`, as an index or as
 * the whole primary key of a store with one row per owner; `planner-replica-entity-store-registry`
 * checks that against the declared schema. Sign-out, the session fence, the orphan sweep at
 * session activation, history resets (provisional marking), and the transactions that apply or
 * reset entity state all iterate this list. A new store is added by declaring it in a new Dexie
 * version, registering it here, and adding its `ReplicaTransactionTables` entry; none of those
 * paths changes.
 */
export const REPLICA_ENTITY_STORES = Object.freeze([
  { table: "lists" },
  { table: "labels" },
  { table: "savedViews" },
  { table: "plannerPreferences" },
  { table: "trashedTasks" },
  { table: "statusCatalogs" },
  { table: "attachments" }
] as const satisfies readonly { table: keyof ReplicaTransactionTables }[]);
export type ReplicaEntityStoreName = (typeof REPLICA_ENTITY_STORES)[number]["table"];

/**
 * Owner-scoped stores of this device's own data, which are not entity stores (ADR 0056). Like
 * entity stores, each keys its rows' owner by `ownerId`, and sign-out, the session fence, and the
 * orphan sweep at session activation clear them. Unlike entity stores, their rows are not a copy
 * of server history: a history reset never marks them provisional, and the transactions that
 * apply, reset, or read entity state never include them.
 */
export const REPLICA_OWNER_DATA_STORES = Object.freeze([
  { table: "attachmentBlobs" }
] as const satisfies readonly { table: keyof ReplicaTransactionTables }[]);

/** Every registered owner store, for the paths that clear, count, or sweep an owner's rows. */
export const REPLICA_OWNER_STORES = Object.freeze([
  ...REPLICA_ENTITY_STORES,
  ...REPLICA_OWNER_DATA_STORES
] as const);
export type ReplicaOwnerStore = (typeof REPLICA_OWNER_STORES)[number];

/** The store of each entity kind. */
export const ENTITY_KIND_TABLES = {
  list: "lists",
  label: "labels",
  "saved-view": "savedViews",
  "planner-preferences": "plannerPreferences",
  "trashed-task": "trashedTasks",
  attachment: "attachments",
  "status-catalog": "statusCatalogs"
} as const satisfies Record<SyncEntityKind, string>;
export type ReplicaEntityTableName = (typeof ENTITY_KIND_TABLES)[SyncEntityKind];

export function taskEntityKey(taskId: string): string {
  return `task:${taskId}`;
}

/** The `entityKey` of a queued record, for records an older tab wrote without one. */
export function outboxEntityKey(record: Pick<ReplicaOutboxRecord, "entityKey" | "taskId">): string {
  return record.entityKey ?? taskEntityKey(record.taskId);
}

/** The metadata record to write in a transaction that also writes task rows. */
export function withTaskRowsStamp<T extends ReplicaMetaRecord>(meta: T): T {
  // Never the injected `randomUUID`, so stamps do not change the ids a test expects.
  return { ...meta, taskRowsStamp: crypto.randomUUID() };
}

/**
 * The owner's task-row state as of a metadata record: equal keys mean no task row was written in
 * between. Every write in this build replaces `taskRowsStamp`; the other fields also change when
 * a tab running an older build writes rows for a local command or a sync.
 */
export function taskRowsKey(meta: ReplicaMetaRecord): string {
  return JSON.stringify([
    meta.taskRowsStamp ?? null,
    meta.clientSequence,
    meta.cursor,
    meta.lastSyncedAt
  ]);
}

export type PlannerReplicaTaskMetadataList = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken: TaskListColorToken | null;
  version: number;
  sortKey?: number;
  archivedAt?: string | null;
  parentListId?: string | null;
  hasCustomIcon?: boolean;
};

export type PlannerReplicaTaskMetadataLabel = TaskLabelOption & {
  normalizedName?: string;
  archived?: boolean;
};

export type PlannerReplicaTaskMetadataCatalog = {
  schemaVersion: 1;
  savedAt: string;
  lists: PlannerReplicaTaskMetadataList[];
  globalLabels: PlannerReplicaTaskMetadataLabel[];
  listLabels: PlannerReplicaTaskMetadataLabel[];
};

export type PlannerReplicaTaskMetadataCatalogUpdate = Partial<
  Pick<PlannerReplicaTaskMetadataCatalog, "lists" | "globalLabels" | "listLabels">
>;

export type PlannerReplicaTaskCreationDraftRecord = {
  kind: "contextual" | "quick_add";
  value: unknown;
  operation: unknown;
  updatedAt: string;
};

export type PlannerReplicaConflict = {
  ownerId: string;
  mutationId: string;
  taskId: string;
  /** As on `ReplicaOutboxRecord`; indexed from Dexie schema 5. */
  entityKey?: string;
  mutation: PlannerSyncMutation;
  status: "conflict" | "rejected" | "paused";
  /** Original immutable intent, retained for reversible queue recovery. */
  queuedRecord?: ReplicaOutboxRecord;
  reason: string;
  fields: string[];
  taskTitle: string;
  localTask: SyncTask | null;
  serverTask: SyncTask | null;
  createdAt: string;
};

export class ReplicaDatabase extends Dexie {
  tasks!: Table<ReplicaTaskRecord, [string, string]>;
  outbox!: Table<ReplicaOutboxRecord, [string, string]>;
  meta!: Table<ReplicaMetaRecord, string>;
  conflicts!: Table<PlannerReplicaConflict, [string, string]>;
  calendarEventRanges!: Table<ReplicaCalendarEventRangeRecord, [string, string, string]>;
  attachmentThumbnails!: Table<ReplicaAttachmentThumbnailRecord, [string, string]>;
  lists!: Table<ReplicaEntityRecord<"list">, [string, string]>;
  labels!: Table<ReplicaLabelRecord, [string, string]>;
  savedViews!: Table<ReplicaEntityRecord<"saved-view">, [string, string]>;
  plannerPreferences!: Table<ReplicaEntityRecord<"planner-preferences">, string>;
  trashedTasks!: Table<ReplicaEntityRecord<"trashed-task">, [string, string]>;
  entityStages!: Table<ReplicaEntityStageRecord, [string, string, string]>;
  statusCatalogs!: Table<ReplicaStatusCatalogRecord, [string, string]>;
  attachments!: Table<ReplicaAttachmentRecord, [string, string]>;
  attachmentBlobs!: Table<ReplicaAttachmentBlobRecord, [string, string]>;

  constructor(name: string, indexedDB?: IDBFactory, IDBKeyRangeImpl?: typeof IDBKeyRange) {
    super(
      name,
      indexedDB && IDBKeyRangeImpl ? { indexedDB, IDBKeyRange: IDBKeyRangeImpl } : undefined
    );
    this.version(1).stores({
      tasks: "[ownerId+id], ownerId",
      outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]"
    });
    this.version(2).stores({
      tasks: "[ownerId+id], ownerId",
      outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]"
    });
    this.version(3)
      .stores({
        tasks: "[ownerId+id], ownerId",
        outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
        meta: "ownerId",
        conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]",
        calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]"
      })
      .upgrade(async (transaction) => {
        // V2 ranges predate the server projection epoch and cannot be proven current.
        await transaction.table("calendarEventRanges").clear();
      });
    this.version(4).stores({
      tasks: "[ownerId+id], ownerId",
      outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]"
    });
    // ADR 0055: entity stores, an entity key on queued records, and a staging store for
    // snapshots. An older tab closes on `versionchange`.
    this.version(5)
      .stores({
        tasks: "[ownerId+id], ownerId",
        outbox:
          "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
        meta: "ownerId",
        conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
        calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
        attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
        lists: "[ownerId+id], ownerId",
        labels: "[ownerId+id], ownerId, [ownerId+listId]",
        savedViews: "[ownerId+id], ownerId",
        plannerPreferences: "ownerId",
        trashedTasks: "[ownerId+id], ownerId",
        entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]"
      })
      .upgrade(async (transaction) => {
        await transaction
          .table("outbox")
          .toCollection()
          .modify((record: ReplicaOutboxRecord) => {
            record.entityKey ??= taskEntityKey(record.taskId);
          });
        await transaction
          .table("conflicts")
          .toCollection()
          .modify((record: PlannerReplicaConflict) => {
            record.entityKey ??= taskEntityKey(record.taskId);
          });
        // Entity stores start empty and fill only from snapshots of advertised kinds. Rows that a
        // build predating them leaves behind at sign-out are swept on the next session activation.
      });
    // ADR 0032 (2026-11-08 amendment): the status catalogs a task's Status picker reads offline.
    // The store starts empty, with no upgrade step: nothing from another store or owner is
    // copied into it, and it fills only from snapshots of the advertised `status-catalog` kind.
    // An older tab closes on `versionchange`.
    this.version(6).stores({
      tasks: "[ownerId+id], ownerId",
      outbox:
        "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
      lists: "[ownerId+id], ownerId",
      labels: "[ownerId+id], ownerId, [ownerId+listId]",
      savedViews: "[ownerId+id], ownerId",
      plannerPreferences: "ownerId",
      trashedTasks: "[ownerId+id], ownerId",
      entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]",
      statusCatalogs: "[ownerId+id], ownerId, [ownerId+listId]"
    });
    // ADR 0056: attachment descriptors, an entity store that the `attachment` kind fills, and
    // the files this device keeps until they upload, an owner data store. Both start empty, with
    // no upgrade step: nothing from another store or owner is copied into them. An older tab
    // closes on `versionchange`.
    this.version(7).stores({
      tasks: "[ownerId+id], ownerId",
      outbox:
        "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
      lists: "[ownerId+id], ownerId",
      labels: "[ownerId+id], ownerId, [ownerId+listId]",
      savedViews: "[ownerId+id], ownerId",
      plannerPreferences: "ownerId",
      trashedTasks: "[ownerId+id], ownerId",
      entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]",
      statusCatalogs: "[ownerId+id], ownerId, [ownerId+listId]",
      attachments: "[ownerId+id], ownerId, [ownerId+taskId]",
      attachmentBlobs: "[ownerId+attachmentId], ownerId"
    });
  }
}

/**
 * The replica's tables bound to one transaction. Operations on them always run in that
 * transaction, whatever Dexie's ambient zone is after awaiting nested async functions, so a lost
 * zone fails loudly instead of silently writing outside the transaction.
 */
export type ReplicaTransactionTables = {
  readonly tasks: Table<ReplicaTaskRecord, [string, string]>;
  readonly outbox: Table<ReplicaOutboxRecord, [string, string]>;
  readonly meta: Table<ReplicaMetaRecord, string>;
  readonly conflicts: Table<PlannerReplicaConflict, [string, string]>;
  readonly calendarEventRanges: Table<ReplicaCalendarEventRangeRecord, [string, string, string]>;
  readonly attachmentThumbnails: Table<ReplicaAttachmentThumbnailRecord, [string, string]>;
  readonly lists: Table<ReplicaEntityRecord<"list">, [string, string]>;
  readonly labels: Table<ReplicaLabelRecord, [string, string]>;
  readonly savedViews: Table<ReplicaEntityRecord<"saved-view">, [string, string]>;
  readonly plannerPreferences: Table<ReplicaEntityRecord<"planner-preferences">, string>;
  readonly trashedTasks: Table<ReplicaEntityRecord<"trashed-task">, [string, string]>;
  readonly entityStages: Table<ReplicaEntityStageRecord, [string, string, string]>;
  readonly statusCatalogs: Table<ReplicaStatusCatalogRecord, [string, string]>;
  readonly attachments: Table<ReplicaAttachmentRecord, [string, string]>;
  readonly attachmentBlobs: Table<ReplicaAttachmentBlobRecord, [string, string]>;
};

export function transactionTables(transaction: Transaction): ReplicaTransactionTables {
  return {
    get tasks() {
      return transaction.table("tasks") as Table<ReplicaTaskRecord, [string, string]>;
    },
    get outbox() {
      return transaction.table("outbox") as Table<ReplicaOutboxRecord, [string, string]>;
    },
    get meta() {
      return transaction.table("meta") as Table<ReplicaMetaRecord, string>;
    },
    get conflicts() {
      return transaction.table("conflicts") as Table<PlannerReplicaConflict, [string, string]>;
    },
    get calendarEventRanges() {
      return transaction.table("calendarEventRanges") as Table<
        ReplicaCalendarEventRangeRecord,
        [string, string, string]
      >;
    },
    get attachmentThumbnails() {
      return transaction.table("attachmentThumbnails") as Table<
        ReplicaAttachmentThumbnailRecord,
        [string, string]
      >;
    },
    get lists() {
      return transaction.table("lists") as Table<ReplicaEntityRecord<"list">, [string, string]>;
    },
    get labels() {
      return transaction.table("labels") as Table<ReplicaLabelRecord, [string, string]>;
    },
    get savedViews() {
      return transaction.table("savedViews") as Table<
        ReplicaEntityRecord<"saved-view">,
        [string, string]
      >;
    },
    get plannerPreferences() {
      return transaction.table("plannerPreferences") as Table<
        ReplicaEntityRecord<"planner-preferences">,
        string
      >;
    },
    get trashedTasks() {
      return transaction.table("trashedTasks") as Table<
        ReplicaEntityRecord<"trashed-task">,
        [string, string]
      >;
    },
    get entityStages() {
      return transaction.table("entityStages") as Table<
        ReplicaEntityStageRecord,
        [string, string, string]
      >;
    },
    get statusCatalogs() {
      return transaction.table("statusCatalogs") as Table<
        ReplicaStatusCatalogRecord,
        [string, string]
      >;
    },
    get attachments() {
      return transaction.table("attachments") as Table<ReplicaAttachmentRecord, [string, string]>;
    },
    get attachmentBlobs() {
      return transaction.table("attachmentBlobs") as Table<
        ReplicaAttachmentBlobRecord,
        [string, string]
      >;
    }
  };
}

/**
 * One owner's rows in a registered owner store, through its `ownerId` index or primary key.
 * Typed loosely on purpose: the callers clear, sweep, or mark rows, never read their payloads.
 */
export function ownerEntityStoreRows(
  tables: ReplicaTransactionTables,
  store: ReplicaOwnerStore,
  ownerId: string
) {
  return (tables[store.table] as Table<{ ownerId: string; provisional?: true }, unknown>)
    .where("ownerId")
    .equals(ownerId);
}

/** The owners that have rows in a registered owner store. */
export async function entityStoreOwners(
  tables: ReplicaTransactionTables,
  store: ReplicaOwnerStore
): Promise<string[]> {
  // `ownerId` is an index or the whole primary key of every registered store, so its unique
  // values are always owners, never a compound key.
  const table = tables[store.table] as Table<{ ownerId: string }, unknown>;
  const keys = await table.orderBy("ownerId").uniqueKeys();
  return keys.map(String);
}

/** The registered entity stores of a database, for a transaction's table list. */
export function replicaEntityStoreTables(database: ReplicaDatabase): Table[] {
  return REPLICA_ENTITY_STORES.map(({ table }) => database[table] as Table);
}

/** Every registered owner store of a database, for a transaction that clears or sweeps owners. */
export function replicaOwnerStoreTables(database: ReplicaDatabase): Table[] {
  return REPLICA_OWNER_STORES.map(({ table }) => database[table] as Table);
}

export type PlannerReplicaSnapshot = {
  initialized: boolean;
  tasks: PlannerTask[];
  syncTasks: SyncTask[];
  pendingCount: number;
  queuedChanges: PlannerReplicaQueuedChange[];
  syncError: string | null;
  /**
   * Tasks whose local projection is ahead of the last server response because
   * the outbox still holds one of their mutations. A server page fetched while
   * an id is listed here describes an older world for that task.
   */
  pendingTaskIds: string[];
  pendingCreates: PlannerReplicaPendingCreate[];
  conflicts: PlannerReplicaConflict[];
  phase: ReplicaPhase;
  lastSyncedAt: string | null;
  /**
   * Unsafe-storage state for the existing recovery notice: a failed write (for
   * example QuotaExceededError), a closed or blocked database, or a newer
   * projection written by another tab. Changes already committed are kept.
   */
  storageError: string | null;
  entitlement: ReplicaEntitlement | null;
  /**
   * Set when the oldest queued change has waited more than three days and the
   * browser has not granted persistent storage, so it could be evicted.
   */
  durabilityWarning?: string | null;
  /** Owner-session-local, in-memory storage diagnostics (ADR 0010). */
  storageDiagnostics?: PlannerReplicaStorageDiagnostics | null;
  /**
   * The kinds the server last advertised (ADR 0055), or null before a revision-3 response or
   * after a rollback. A command uses the outbox only for an advertised kind.
   */
  syncFeatures?: SyncFeatures | null;
  /** The server stopped advertising: entity stores are kept but not authoritative. */
  entityStoresStale?: boolean;
};

export type PlannerReplicaStorageDiagnostics = {
  /** True when the browser keeps this origin's storage, null when unknown. */
  persisted: boolean | null;
  persistence: PersistentStorageResult;
  /** Rounded up to 64 KiB. */
  usageBytes: number | null;
  /** Rounded up to 64 KiB. */
  quotaBytes: number | null;
  checkedAt: string;
};

export type PlannerReplicaQueuedChange = {
  mutationId: string;
  taskId: string;
  taskTitle: string;
  mutation: PlannerSyncMutation;
  failed: boolean;
  /**
   * The first entity create this change waits for (ADR 0055): it references that entity, or an
   * earlier change of its own record does, and the create needs attention. It is not uploaded
   * meanwhile.
   */
  heldBy?: string;
  /** Every entity create this change waits for, `heldBy` first; discarding any sets it aside. */
  heldByAll?: readonly string[];
};

export type PlannerReplicaPendingCreate = {
  taskId: string;
  mutationId: string;
  title: string;
  createdAt: string;
  attempts: number;
  status: "waiting" | "syncing" | "needs_attention";
  reason: string | null;
};

export type PlannerReplicaCreateInput = {
  id?: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  priority?: TaskPriority;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
};

export type PlannerReplicaPatch = {
  title?: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  priority?: TaskPriority;
  dueDate?: string | null;
  dueTime?: string | null;
};

export type PlannerReplicaCompletedTimelineCorrection = {
  plannedStartMinutes: number;
  plannedMinutes: number;
  completedAt: string;
};

export type PlannerReplicaLabel = {
  id: string;
  name: string;
};

export type PlannerReplicaOptions = {
  syncActivity?: SyncActivityTracker;
  ownerId: string;
  mode: ReplicaMode;
  initialTasks?: readonly (PlannerTask | SyncTask)[];
  entitlement?: EntitlementView | ReplicaEntitlement;
  bootstrap?: PlannerReplicaBootstrap;
  cursor?: string | null;
  databaseName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof globalThis.IDBKeyRange;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
  randomUUID?: () => string;
  online?: () => boolean;
  retryDelaysMs?: readonly number[];
  syncScopeToken?: string | null;
  sessionVerificationFetch?: typeof globalThis.fetch;
  /** Overrides `navigator.storage`/`navigator.permissions` for durability checks. */
  storageDurability?: StorageDurabilityEnvironment;
  /** How long to wait for a newer tab to answer the projection probe. */
  projectionProbeTimeoutMs?: number;
  /**
   * The Background Sync drain's replica (ADR 0057 B). The drain verified the session itself, so
   * `initialize()` does not activate it again. It also never writes a projection or owner record a
   * tab did not leave: another version's projection, or a missing record, ends `initialize()`
   * with an error instead. Page replicas never set it.
   */
  backgroundDrain?: boolean;
};

export type PlannerReplicaBootstrapSnapshot = {
  ownerId: string;
  bootstrap: PlannerReplicaBootstrap;
  entitlement: EntitlementView;
};

export type PlannerReplicaBootstrapOptions = {
  databaseName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof globalThis.IDBKeyRange;
  now?: () => Date;
};

export type PlannerReplicaSessionEndResult =
  | {
      status: "blocked";
      pendingCount: number;
      conflictCount: number;
    }
  | {
      status: "cleared";
      hadReplica: boolean;
      fenced: boolean;
    };

export type PlannerReplicaSessionEndOptions = PlannerReplicaBootstrapOptions & {
  discardPending?: boolean;
  sessionBinding?: string | null;
};

export type PlannerReplicaSessionActivationOptions = PlannerReplicaBootstrapOptions & {
  fetch?: typeof globalThis.fetch;
};

export type PlannerReplicaCalendarEventPurgeOptions = PlannerReplicaSessionActivationOptions & {
  sessionBinding?: string | null;
};

export const DEFAULT_REPLICA_DATABASE_NAME = "uredan-planner-replica-v1";
export const TRANSITIONAL_REPLICA_DATABASE_NAME = "nunc-planner-replica-v1";
export const ACTIVE_REPLICA_META_KEY = "__uredan_active_owner__";
export const TRANSITIONAL_ACTIVE_REPLICA_META_KEY = "__nunc_active_owner__";
export const SESSION_ACTIVATION_META_KEY = "__uredan_session_activation__";
export const TRANSITIONAL_SESSION_ACTIVATION_META_KEY = "__nunc_session_activation__";
export const NAMESPACE_MIGRATION_META_KEY = "__uredan_namespace_migration__";
export const REPLICA_CHANNEL_PREFIX = "uredan-planner";
export const TRANSITIONAL_REPLICA_CHANNEL_PREFIX = "nunc-planner";
export const NAMESPACE_MIGRATION_LOCK_NAME = `${REPLICA_CHANNEL_PREFIX}:namespace-migration:v1`;
export const PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT = 32;

export function sessionChannelName(databaseName: string): string {
  return `${REPLICA_CHANNEL_PREFIX}:${databaseName}:active-session`;
}

export function transitionalSessionChannelName(databaseName: string): string {
  return `${TRANSITIONAL_REPLICA_CHANNEL_PREFIX}:${databaseName}:active-session`;
}

export function replicaChannelName(databaseName: string, ownerId: string): string {
  return `${REPLICA_CHANNEL_PREFIX}:${databaseName}:${ownerId}`;
}

export function syncLockName(coordinationKey: string): string {
  return `${REPLICA_CHANNEL_PREFIX}-sync:${coordinationKey}`;
}

export function broadcastActiveReplicaSession(
  databaseName: string,
  ownerId: string | null,
  sessionBinding: string | null
) {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
  const channel = new BroadcastChannel(sessionChannelName(databaseName));
  channel.postMessage({
    kind: "active-session",
    ownerId,
    sessionBinding
  } satisfies ReplicaSessionBroadcastMessage);
  channel.close();
}

export function activeReplicaMeta(
  ownerId: string,
  sessionBinding?: string | null
): ReplicaMetaRecord {
  return {
    ownerId: ACTIVE_REPLICA_META_KEY,
    clientId: "",
    clientSequence: "0",
    cursor: null,
    continuation: null,
    stagedChanges: [],
    seeded: false,
    fullySynced: false,
    lastSyncedAt: null,
    lastError: null,
    entitlement: null,
    activeOwnerId: ownerId,
    ...(sessionBinding ? { activeSessionBinding: sessionBinding } : {})
  };
}

export function sessionEndingMeta(ownerId: string, sessionBinding: string): ReplicaMetaRecord {
  return {
    ownerId,
    clientId: "",
    clientSequence: "0",
    cursor: null,
    continuation: null,
    stagedChanges: [],
    seeded: false,
    fullySynced: false,
    lastSyncedAt: null,
    lastError: null,
    entitlement: null,
    sessionBinding,
    sessionEnding: true
  };
}

export function sessionActivationMeta(
  activationAttemptId: string,
  activationState: "pending" | "failed" | "cancelled",
  ownerId?: string,
  sessionBinding?: string
): ReplicaMetaRecord {
  return {
    ownerId: SESSION_ACTIVATION_META_KEY,
    clientId: "",
    clientSequence: "0",
    cursor: null,
    continuation: null,
    stagedChanges: [],
    seeded: false,
    fullySynced: false,
    lastSyncedAt: null,
    lastError: null,
    entitlement: null,
    activationAttemptId,
    activationState,
    ...(ownerId ? { activationOwnerId: ownerId } : {}),
    ...(sessionBinding ? { activationSessionBinding: sessionBinding } : {})
  };
}

export function namespaceMigrationMeta(): ReplicaMetaRecord {
  return {
    ownerId: NAMESPACE_MIGRATION_META_KEY,
    clientId: "",
    clientSequence: "0",
    cursor: null,
    continuation: null,
    stagedChanges: [],
    seeded: false,
    fullySynced: false,
    lastSyncedAt: null,
    lastError: null,
    entitlement: null,
    namespaceMigrationCompleted: true
  };
}
