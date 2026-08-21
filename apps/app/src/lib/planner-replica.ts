import type { TaskLabelOption, TaskListColorToken, TaskListIconName } from "@uredan/ui";
import Dexie, { type Table } from "dexie";

import type { BillingMode } from "./billing-mode";
import {
  parseCalendarEventsResponse,
  type CalendarEventProjection
} from "./calendar-events-client";
import type { EntitlementView, PlannerTask, TaskPriority } from "./planner";
import {
  comparePositionKeys,
  positionKeyBetween,
  positionKeyFromLegacySortKey
} from "./planner-position";
import {
  PLANNER_SYNC_BATCH_LIMIT,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncResponseSchema,
  syncMutationSchema,
  syncTaskPlacementSchema,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncChange,
  type SyncContinuation,
  type SyncMutation,
  type SyncMutationResult,
  type SyncTask
} from "./planner-sync-protocol";

type ReplicaMode = "live" | "mock";
type ReplicaPhase = "idle" | "offline" | "syncing" | "error";
type ReplicaBroadcastMessage = {
  kind: "changed" | "purged" | "calendar-events-purged";
  requestSync: boolean;
};
type ReplicaSessionBroadcastMessage = {
  kind: "active-session";
  ownerId: string | null;
  sessionBinding: string | null;
};
const COMPACTION_SORT_KEY_STEP = 1024;
const CALENDAR_EVENT_RETENTION_MILLISECONDS = 30 * 24 * 60 * 60_000;
const TASK_PROJECTION_VERSION = 3;
const CALENDAR_PROJECTION_EPOCH_PATTERN =
  /^(0|[1-9][0-9]{0,18}):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class PositionCompactionRequiredError extends Error {
  constructor() {
    super("The destination needs position compaction.");
    this.name = "PositionCompactionRequiredError";
  }
}
type ReplicaEntitlement = PlannerSyncResponse["entitlement"];
export type PlannerReplicaBootstrap = {
  schemaVersion: 1;
  user: {
    id: string;
    name: string | null;
    email: string;
    avatarUrl: string | null;
    timeZone: string;
  };
  billingMode: BillingMode;
  mode: ReplicaMode;
  offlineAccessEndsAt: string;
};

type FailedMutationResult =
  | Extract<SyncMutationResult, { status: "conflict" }>
  | Extract<SyncMutationResult, { status: "rejected" }>;

type ReplicaTaskRecord = {
  ownerId: string;
  id: string;
  serverTask: SyncTask | null;
  task: SyncTask | null;
  seededFromInitial?: boolean;
};

type ReplicaCalendarEventRangeRecord = {
  ownerId: string;
  startDate: string;
  endDate: string;
  projectionEpoch: string;
  events: CalendarEventProjection[];
  cachedAt: string;
};

export type PlannerReplicaCalendarEventRange = Omit<ReplicaCalendarEventRangeRecord, "ownerId">;

export type PlannerReplicaCalendarEventRangeInput = Pick<
  PlannerReplicaCalendarEventRange,
  "startDate" | "endDate" | "projectionEpoch" | "events"
>;

type ReplicaOutboxRecord = {
  ownerId: string;
  mutationId: string;
  taskId: string;
  sequenceKey: string;
  mutation: SyncMutation;
  createdAt: string;
  attempts: number;
};

type ReplicaMetaRecord = {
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
};

export type PlannerReplicaTaskMetadataList = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken: TaskListColorToken | null;
  version: number;
  sortKey?: number;
  archivedAt?: string | null;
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
  mutation: SyncMutation;
  status: "conflict" | "rejected";
  reason: string;
  fields: string[];
  taskTitle: string;
  localTask: SyncTask | null;
  serverTask: SyncTask | null;
  createdAt: string;
};

class ReplicaDatabase extends Dexie {
  tasks!: Table<ReplicaTaskRecord, [string, string]>;
  outbox!: Table<ReplicaOutboxRecord, [string, string]>;
  meta!: Table<ReplicaMetaRecord, string>;
  conflicts!: Table<PlannerReplicaConflict, [string, string]>;
  calendarEventRanges!: Table<ReplicaCalendarEventRangeRecord, [string, string, string]>;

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
  }
}

export type PlannerReplicaSnapshot = {
  initialized: boolean;
  tasks: PlannerTask[];
  syncTasks: SyncTask[];
  pendingCount: number;
  pendingCreates: PlannerReplicaPendingCreate[];
  conflicts: PlannerReplicaConflict[];
  phase: ReplicaPhase;
  lastSyncedAt: string | null;
  storageError: string | null;
  entitlement: ReplicaEntitlement | null;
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

const DEFAULT_REPLICA_DATABASE_NAME = "uredan-planner-replica-v1";
const TRANSITIONAL_REPLICA_DATABASE_NAME = "nunc-planner-replica-v1";
const ACTIVE_REPLICA_META_KEY = "__uredan_active_owner__";
const TRANSITIONAL_ACTIVE_REPLICA_META_KEY = "__nunc_active_owner__";
const SESSION_ACTIVATION_META_KEY = "__uredan_session_activation__";
const TRANSITIONAL_SESSION_ACTIVATION_META_KEY = "__nunc_session_activation__";
const NAMESPACE_MIGRATION_META_KEY = "__uredan_namespace_migration__";
const REPLICA_CHANNEL_PREFIX = "uredan-planner";
const TRANSITIONAL_REPLICA_CHANNEL_PREFIX = "nunc-planner";
export const PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT = 32;

function sessionChannelName(databaseName: string): string {
  return `${REPLICA_CHANNEL_PREFIX}:${databaseName}:active-session`;
}

function transitionalSessionChannelName(databaseName: string): string {
  return `${TRANSITIONAL_REPLICA_CHANNEL_PREFIX}:${databaseName}:active-session`;
}

function replicaChannelName(databaseName: string, ownerId: string): string {
  return `${REPLICA_CHANNEL_PREFIX}:${databaseName}:${ownerId}`;
}

function syncLockName(coordinationKey: string): string {
  return `${REPLICA_CHANNEL_PREFIX}-sync:${coordinationKey}`;
}

function broadcastActiveReplicaSession(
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

function activeReplicaMeta(ownerId: string, sessionBinding?: string | null): ReplicaMetaRecord {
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

function sessionEndingMeta(ownerId: string, sessionBinding: string): ReplicaMetaRecord {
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

function sessionActivationMeta(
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

function namespaceMigrationMeta(): ReplicaMetaRecord {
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

type ReplicaNamespaceSnapshot = {
  tasks: ReplicaTaskRecord[];
  outbox: ReplicaOutboxRecord[];
  meta: ReplicaMetaRecord[];
  conflicts: PlannerReplicaConflict[];
  calendarEventRanges: ReplicaCalendarEventRangeRecord[];
};

function migratedMetaRecord(record: ReplicaMetaRecord): ReplicaMetaRecord {
  if (record.ownerId === TRANSITIONAL_ACTIVE_REPLICA_META_KEY) {
    return { ...record, ownerId: ACTIVE_REPLICA_META_KEY };
  }
  if (record.ownerId === TRANSITIONAL_SESSION_ACTIVATION_META_KEY) {
    return {
      ...record,
      ownerId: SESSION_ACTIVATION_META_KEY,
      activationState: record.activationState === "pending" ? "failed" : record.activationState
    };
  }
  return record;
}

function hasReplicaNamespaceData(snapshot: ReplicaNamespaceSnapshot): boolean {
  return (
    snapshot.tasks.length > 0 ||
    snapshot.outbox.length > 0 ||
    snapshot.meta.length > 0 ||
    snapshot.conflicts.length > 0 ||
    snapshot.calendarEventRanges.length > 0
  );
}

async function replicaNamespaceSnapshot(
  database: ReplicaDatabase
): Promise<ReplicaNamespaceSnapshot> {
  return database.transaction(
    "rw",
    database.tasks,
    database.outbox,
    database.meta,
    database.conflicts,
    database.calendarEventRanges,
    async () => {
      const [tasks, outbox, meta, conflicts, calendarEventRanges] = await Promise.all([
        database.tasks.toArray(),
        database.outbox.toArray(),
        database.meta.toArray(),
        database.conflicts.toArray(),
        database.calendarEventRanges.toArray()
      ]);
      await Promise.all([
        database.meta.delete(TRANSITIONAL_ACTIVE_REPLICA_META_KEY),
        database.meta.put({
          ...sessionActivationMeta(crypto.randomUUID(), "cancelled"),
          ownerId: TRANSITIONAL_SESSION_ACTIVATION_META_KEY
        })
      ]);
      return { tasks, outbox, meta, conflicts, calendarEventRanges };
    }
  );
}

function broadcastTransitionalReplicaQuarantine(databaseName: string): void {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
  const channel = new BroadcastChannel(transitionalSessionChannelName(databaseName));
  channel.postMessage({
    kind: "active-session",
    ownerId: null,
    sessionBinding: null
  } satisfies ReplicaSessionBroadcastMessage);
  channel.close();
}

async function requestReplicaDatabaseDeletion(database: ReplicaDatabase): Promise<boolean> {
  database.close();
  return await new Promise((resolve) => {
    const timeoutId = setTimeout(() => resolve(false), 500);
    void database.delete().then(
      () => {
        clearTimeout(timeoutId);
        resolve(true);
      },
      () => {
        clearTimeout(timeoutId);
        resolve(false);
      }
    );
  });
}

async function performPlannerReplicaNamespaceMigration(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  const source = new ReplicaDatabase(
    TRANSITIONAL_REPLICA_DATABASE_NAME,
    options.indexedDB,
    options.IDBKeyRange
  );
  const destination = new ReplicaDatabase(
    DEFAULT_REPLICA_DATABASE_NAME,
    options.indexedDB,
    options.IDBKeyRange
  );
  let copied = false;

  try {
    await source.open();
    const snapshot = await replicaNamespaceSnapshot(source);
    broadcastTransitionalReplicaQuarantine(TRANSITIONAL_REPLICA_DATABASE_NAME);
    if (!hasReplicaNamespaceData(snapshot)) {
      await requestReplicaDatabaseDeletion(source);
      return false;
    }

    await destination.open();
    const destinationCounts = await Promise.all([
      destination.tasks.count(),
      destination.outbox.count(),
      destination.meta.count(),
      destination.conflicts.count(),
      destination.calendarEventRanges.count()
    ]);
    const destinationHasData = destinationCounts.some((count) => count > 0);
    const completedMigration = await destination.meta.get(NAMESPACE_MIGRATION_META_KEY);
    if (destinationHasData && !completedMigration?.namespaceMigrationCompleted) {
      throw new Error("The Uredan planner replica already contains unverified data.");
    }

    if (!destinationHasData) {
      const migratedMeta = snapshot.meta.map(migratedMetaRecord);
      await destination.transaction(
        "rw",
        destination.tasks,
        destination.outbox,
        destination.meta,
        destination.conflicts,
        destination.calendarEventRanges,
        async () => {
          if (snapshot.tasks.length) await destination.tasks.bulkPut(snapshot.tasks);
          if (snapshot.outbox.length) await destination.outbox.bulkPut(snapshot.outbox);
          if (migratedMeta.length) await destination.meta.bulkPut(migratedMeta);
          if (snapshot.conflicts.length) await destination.conflicts.bulkPut(snapshot.conflicts);
          // Calendar projections are provider-derived and never cross a product namespace.
          // Re-fetching is safer than copying data without a verified projection epoch.
          await destination.meta.put(namespaceMigrationMeta());
        }
      );
      copied = true;

      const verifiedCounts = await Promise.all([
        destination.tasks.count(),
        destination.outbox.count(),
        destination.meta.count(),
        destination.conflicts.count(),
        destination.calendarEventRanges.count()
      ]);
      const expectedCounts = [
        snapshot.tasks.length,
        snapshot.outbox.length,
        migratedMeta.length + 1,
        snapshot.conflicts.length,
        0
      ];
      if (verifiedCounts.some((count, index) => count !== expectedCounts[index])) {
        throw new Error("The Uredan planner replica copy could not be verified.");
      }
    }
  } catch (error) {
    destination.close();
    source.close();
    if (copied) await destination.delete().catch(() => undefined);
    throw error;
  }

  destination.close();
  await requestReplicaDatabaseDeletion(source);
  return copied;
}

export async function migratePlannerReplicaNamespace(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  if (options.databaseName) return false;
  const lockManager =
    typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
  if (!lockManager) return performPlannerReplicaNamespaceMigration(options);
  return await lockManager.request(
    `${REPLICA_CHANNEL_PREFIX}:namespace-migration:v1`,
    async () => await performPlannerReplicaNamespaceMigration(options)
  );
}

function hasValidBootstrap(
  meta: ReplicaMetaRecord
): meta is ReplicaMetaRecord & { bootstrap: PlannerReplicaBootstrap } {
  const bootstrap = meta.bootstrap;
  const entitlement = meta.entitlement;
  if (
    meta.sessionEnding ||
    !meta.seeded ||
    !meta.fullySynced ||
    !bootstrap ||
    bootstrap.schemaVersion !== 1 ||
    bootstrap.user.id !== meta.ownerId ||
    typeof bootstrap.user.id !== "string" ||
    (bootstrap.user.name !== null && typeof bootstrap.user.name !== "string") ||
    typeof bootstrap.user.email !== "string" ||
    bootstrap.user.email.length === 0 ||
    (bootstrap.user.avatarUrl !== null && typeof bootstrap.user.avatarUrl !== "string") ||
    typeof bootstrap.user.timeZone !== "string" ||
    typeof bootstrap.offlineAccessEndsAt !== "string" ||
    Number.isNaN(new Date(bootstrap.offlineAccessEndsAt).getTime()) ||
    !["mock", "disabled", "live"].includes(bootstrap.billingMode) ||
    !["mock", "live"].includes(bootstrap.mode) ||
    (entitlement !== null &&
      (!["trialing", "active", "past_due", "expired", "read_only"].includes(entitlement.state) ||
        typeof entitlement.canWrite !== "boolean" ||
        (entitlement.writeEndsAt !== null &&
          (typeof entitlement.writeEndsAt !== "string" ||
            Number.isNaN(new Date(entitlement.writeEndsAt).getTime())))))
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: bootstrap.user.timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

const emptySnapshot = (): PlannerReplicaSnapshot => ({
  initialized: false,
  tasks: [],
  syncTasks: [],
  pendingCount: 0,
  pendingCreates: [],
  conflicts: [],
  phase: "idle",
  lastSyncedAt: null,
  storageError: null,
  entitlement: null
});

const sequenceKey = (value: string) => value.padStart(30, "0");
const nextSequence = (value: string) => (BigInt(value) + 1n).toString();
const taskKey = (ownerId: string, taskId: string): [string, string] => [ownerId, taskId];
const calendarEventRangeKey = (
  ownerId: string,
  startDate: string,
  endDate: string
): [string, string, string] => [ownerId, startDate, endDate];

function calendarDateEpoch(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("The calendar event range is not valid.");
  }
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const epoch = Date.UTC(year, month - 1, day);
  if (new Date(epoch).toISOString().slice(0, 10) !== date) {
    throw new Error("The calendar event range is not valid.");
  }
  return epoch;
}

function assertCalendarEventRange(startDate: string, endDate: string): void {
  const start = calendarDateEpoch(startDate);
  const end = calendarDateEpoch(endDate);
  const days = Math.round((end - start) / 86_400_000) + 1;
  if (days < 1 || days > 28) {
    throw new Error("The calendar event range must contain between 1 and 28 days.");
  }
}

function calendarProjectionEpoch(value: string): { value: string; generation: bigint } {
  if (!CALENDAR_PROJECTION_EPOCH_PATTERN.test(value)) {
    throw new Error("The calendar projection epoch is not valid.");
  }
  const normalized = value.toLowerCase();
  return {
    value: normalized,
    generation: BigInt(normalized.slice(0, normalized.indexOf(":")))
  };
}

type CalendarProjectionEpochReconciliation =
  | { status: "current"; meta: ReplicaMetaRecord }
  | { status: "changed"; meta: ReplicaMetaRecord }
  | { status: "stale"; meta: ReplicaMetaRecord };

function reconcileCalendarProjectionEpochMeta(
  meta: ReplicaMetaRecord,
  nextEpochValue: string
): CalendarProjectionEpochReconciliation {
  const nextEpoch = calendarProjectionEpoch(nextEpochValue);
  const currentEpoch = meta.calendarProjectionEpoch
    ? calendarProjectionEpoch(meta.calendarProjectionEpoch)
    : null;
  if (currentEpoch?.value === nextEpoch.value) return { status: "current", meta };
  if (currentEpoch && nextEpoch.generation <= currentEpoch.generation) {
    return { status: "stale", meta };
  }
  return {
    status: "changed",
    meta: {
      ...meta,
      calendarProjectionEpoch: nextEpoch.value
    }
  };
}

type ReplicaPlacement = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

function assertValidPlacement({ plannedDate, backlogWeekStart }: ReplicaPlacement): void {
  const parsed = syncTaskPlacementSchema.safeParse({ plannedDate, backlogWeekStart });
  if (parsed.success) return;
  throw new Error(parsed.error.issues[0]?.message ?? "The task placement is not valid.");
}

function placementKey({ plannedDate, backlogWeekStart }: ReplicaPlacement): string {
  if (plannedDate) return `day:${plannedDate}`;
  if (backlogWeekStart) return `backlog:${backlogWeekStart}`;
  return "braindump";
}

function hasPlacement(task: SyncTask, placement: ReplicaPlacement): boolean {
  return (
    task.plannedDate === placement.plannedDate &&
    task.backlogWeekStart === placement.backlogWeekStart
  );
}

function isSyncTask(task: PlannerTask | SyncTask): task is SyncTask {
  return "positionKey" in task && "revision" in task;
}

function normalizeEntitlement(
  value: EntitlementView | ReplicaEntitlement | undefined
): ReplicaEntitlement | null {
  if (!value) return null;
  if ("writeEndsAt" in value) return value;
  return {
    state: value.state,
    canWrite: value.canWrite,
    writeEndsAt:
      value.state === "trialing" ? (value.trialEndsAt ?? null) : (value.currentPeriodEnd ?? null)
  };
}

async function clearReplicaForSessionEnd(
  database: ReplicaDatabase,
  ownerId: string,
  discardPending: boolean,
  sessionBinding?: string | null,
  retainFence = true
): Promise<PlannerReplicaSessionEndResult> {
  return database.transaction(
    "rw",
    database.tasks,
    database.outbox,
    database.meta,
    database.conflicts,
    database.calendarEventRanges,
    async () => {
      const [meta, active, taskCount, pendingCount, conflictCount, calendarRangeCount] =
        await Promise.all([
          database.meta.get(ownerId),
          database.meta.get(ACTIVE_REPLICA_META_KEY),
          database.tasks.where("ownerId").equals(ownerId).count(),
          database.outbox.where("ownerId").equals(ownerId).count(),
          database.conflicts.where("ownerId").equals(ownerId).count(),
          database.calendarEventRanges.where("ownerId").equals(ownerId).count()
        ]);
      if (!discardPending && (pendingCount > 0 || conflictCount > 0)) {
        return { status: "blocked", pendingCount, conflictCount };
      }

      const fenceBinding = retainFence ? (sessionBinding ?? meta?.sessionBinding) : undefined;
      await Promise.all([
        database.tasks.where("ownerId").equals(ownerId).delete(),
        database.outbox.where("ownerId").equals(ownerId).delete(),
        database.conflicts.where("ownerId").equals(ownerId).delete(),
        database.calendarEventRanges.where("ownerId").equals(ownerId).delete(),
        fenceBinding
          ? database.meta.put(sessionEndingMeta(ownerId, fenceBinding))
          : database.meta.delete(ownerId),
        retainFence
          ? database.meta.put(sessionActivationMeta(crypto.randomUUID(), "cancelled"))
          : Promise.resolve(),
        retainFence || active?.activeOwnerId === ownerId
          ? database.meta.delete(ACTIVE_REPLICA_META_KEY)
          : Promise.resolve()
      ]);
      return {
        status: "cleared",
        hadReplica:
          meta !== undefined ||
          taskCount > 0 ||
          pendingCount > 0 ||
          conflictCount > 0 ||
          calendarRangeCount > 0,
        fenced: fenceBinding !== undefined
      };
    }
  );
}

function compareTasks(left: SyncTask, right: SyncTask): number {
  const leftGroup = placementKey(left);
  const rightGroup = placementKey(right);
  return (
    leftGroup.localeCompare(rightGroup) ||
    comparePositionKeys(left.positionKey, right.positionKey) ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
}

export function syncTasksToPlannerTasks(tasks: SyncTask[]): PlannerTask[] {
  const groupIndexes = new Map<string, number>();
  const projected = [...tasks].sort(compareTasks).map((task) => {
    const group = placementKey(task);
    const index = groupIndexes.get(group) ?? 0;
    groupIndexes.set(group, index + 1);
    return {
      id: task.id,
      ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
      title: task.title,
      notes: task.notes ?? undefined,
      plannedMinutes: task.plannedMinutes ?? undefined,
      plannedStartMinutes: task.plannedStartMinutes ?? null,
      priority: task.priority,
      plannedDate: task.plannedDate,
      backlogWeekStart: task.backlogWeekStart,
      completed: task.completedAt !== null,
      completedAt: task.completedAt,
      rolloverCount: task.rolloverCount,
      sortKey: (index + 1) * 1024,
      createdAt: task.createdAt,
      version: task.version,
      listId: task.listId,
      organizationSortKey: task.organizationSortKey ?? (index + 1) * 1024,
      dueDate: task.dueDate,
      dueTime: task.dueTime,
      checklistProgress: task.checklistProgress,
      checklistPlannedMinutes: task.checklistPlannedMinutes,
      checklistItems: task.checklistItems,
      labels: task.labels.map(({ name }) => name),
      labelIds: task.labels.map(({ id }) => id),
      status: task.status,
      statusOptions: task.statusOptions,
      workSessions: task.workSessions,
      recurrenceStatus: task.recurrenceStatus,
      recurrenceFutureDates: task.recurrenceFutureDates ?? [],
      recurrencePreviewTemplate: task.recurrencePreviewTemplate,
      reminder: task.reminder,
      attachmentPreview: task.attachmentPreview ?? null,
      origin: task.origin ?? null
    };
  });
  const childrenByParent = new Map<string, PlannerTask[]>();
  for (const task of projected) {
    if (!task.parentTaskId) continue;
    const children = childrenByParent.get(task.parentTaskId) ?? [];
    children.push(task);
    childrenByParent.set(task.parentTaskId, children);
  }
  return projected.map((task) => {
    const children = childrenByParent.get(task.id);
    if (!children) return task;
    const childrenById = new Map(children.map((child) => [child.id, child]));
    return {
      ...task,
      checklistTasks: (task.checklistItems ?? []).flatMap(({ taskId }) => {
        const child = taskId ? childrenById.get(taskId) : undefined;
        return child ? [child] : [];
      })
    };
  });
}

function mutationFields(mutation: SyncMutation): string[] {
  switch (mutation.kind) {
    case "create":
    case "delete":
      return ["task"];
    case "patch":
      return Object.keys(mutation.values);
    case "set-completion":
      return ["completion"];
    case "correct-completed-timeline":
      return ["plannedStartMinutes", "plannedMinutes", "completion"];
    case "place":
      return ["plannedDate", "backlogWeekStart", "position"];
    case "assign-list":
      return ["listId"];
    case "set-labels":
      return ["labels"];
  }
}

function applyMutation(task: SyncTask | null, mutation: SyncMutation, at: string): SyncTask | null {
  if (mutation.kind === "create") {
    return (
      task ?? {
        ...mutation.task,
        completedAt: null,
        rolloverCount: 0,
        version: 0,
        listId: null,
        organizationSortKey: null,
        dueDate: mutation.task.dueDate ?? null,
        dueTime: mutation.task.dueTime ?? null,
        checklistProgress: null,
        checklistPlannedMinutes: null,
        checklistItems: [],
        labels: [],
        workSessions: [],
        recurrenceStatus: null,
        reminder: null,
        origin: null,
        revision: "0",
        createdAt: at,
        updatedAt: at
      }
    );
  }
  if (!task) return null;
  switch (mutation.kind) {
    case "patch":
      return { ...task, ...mutation.values, updatedAt: at };
    case "set-completion":
      return { ...task, completedAt: mutation.completed ? at : null, updatedAt: at };
    case "correct-completed-timeline":
      return {
        ...task,
        plannedStartMinutes: mutation.plannedStartMinutes,
        plannedMinutes: mutation.plannedMinutes,
        completedAt: mutation.completedAt,
        updatedAt: at
      };
    case "place":
      return {
        ...task,
        plannedDate: mutation.plannedDate,
        backlogWeekStart: mutation.backlogWeekStart,
        plannedStartMinutes:
          mutation.plannedDate === null ? null : (task.plannedStartMinutes ?? null),
        positionKey: mutation.positionKey,
        updatedAt: at
      };
    case "assign-list":
      return { ...task, listId: mutation.listId, updatedAt: at };
    case "set-labels":
      return { ...task, labels: mutation.labels, updatedAt: at };
    case "delete":
      return null;
  }
}

export class PlannerReplica {
  private readonly db: ReplicaDatabase;
  private readonly listeners = new Set<() => void>();
  private readonly calendarEventPurgeListeners = new Set<() => void>();
  private readonly channel: BroadcastChannel | null;
  private readonly sessionChannel: BroadcastChannel | null;
  private readonly databaseName: string;
  private readonly coordinationKey: string;
  private snapshot = emptySnapshot();
  private initialized = false;
  private purged = false;
  private syncing = false;
  private syncPromise: Promise<PlannerReplicaSnapshot> | null = null;

  constructor(private readonly options: PlannerReplicaOptions) {
    const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
    this.databaseName = databaseName;
    this.db = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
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
  }

  getSnapshot = (): PlannerReplicaSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeCalendarEventPurges = (listener: () => void): (() => void) => {
    this.calendarEventPurgeListeners.add(listener);
    return () => this.calendarEventPurgeListeners.delete(listener);
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private notifyCalendarEventPurged() {
    for (const listener of this.calendarEventPurgeListeners) listener();
    this.channel?.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
  }

  private readonly handlePeerMessage = (event: MessageEvent<ReplicaBroadcastMessage>) => {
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
      this.purged = true;
      this.initialized = false;
      this.snapshot = emptySnapshot();
      this.emit();
      return;
    }
    if (!this.initialized) return;
    void this.refresh()
      .then(() => (event.data.requestSync ? this.sync() : undefined))
      .catch(() => undefined);
  };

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
    this.purged = true;
    this.initialized = false;
    this.snapshot = emptySnapshot();
    this.emit();
  };

  private notifyPeers(message: ReplicaBroadcastMessage) {
    this.channel?.postMessage(message);
  }

  private notifySessionPeers(ownerId: string | null, sessionBinding: string | null) {
    this.sessionChannel?.postMessage({
      kind: "active-session",
      ownerId,
      sessionBinding
    } satisfies ReplicaSessionBroadcastMessage);
  }

  private now() {
    return (this.options.now ?? (() => new Date()))().toISOString();
  }

  private randomUUID() {
    return (this.options.randomUUID ?? (() => crypto.randomUUID()))();
  }

  private isOnline() {
    return (this.options.online ?? (() => typeof navigator === "undefined" || navigator.onLine))();
  }

  private async meta(): Promise<ReplicaMetaRecord> {
    const meta = await this.db.meta.get(this.options.ownerId);
    if (!meta) throw new Error("Planner replica has not been initialized.");
    return meta;
  }

  async loadTaskMetadataCatalog(): Promise<PlannerReplicaTaskMetadataCatalog | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return null;
    const meta = await this.meta();
    const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
    this.assertActiveSession(meta, active);
    return meta.taskMetadataCatalog ?? null;
  }

  async updateTaskMetadataCatalog(
    update: PlannerReplicaTaskMetadataCatalogUpdate
  ): Promise<PlannerReplicaTaskMetadataCatalog> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) throw new Error("Planner replica has not been initialized.");
    return await this.db.transaction("rw", this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      const previous = meta.taskMetadataCatalog;
      const next: PlannerReplicaTaskMetadataCatalog = {
        schemaVersion: 1,
        savedAt: this.now(),
        lists: update.lists ?? previous?.lists ?? [],
        globalLabels: update.globalLabels ?? previous?.globalLabels ?? [],
        listLabels: update.listLabels ?? previous?.listLabels ?? []
      };
      await this.db.meta.put({ ...meta, taskMetadataCatalog: next });
      return next;
    });
  }

  private assertWritable(meta: ReplicaMetaRecord) {
    if (meta.sessionEnding) throw new Error("The planner session is ending.");
    const entitlement = meta.entitlement;
    if (!entitlement) return;
    const expired =
      entitlement.writeEndsAt !== null &&
      new Date(entitlement.writeEndsAt).getTime() <= new Date(this.now()).getTime();
    if (!entitlement.canWrite || expired) throw new Error("The planner is read-only.");
  }

  private assertActiveSession(meta: ReplicaMetaRecord, active?: ReplicaMetaRecord) {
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
      if (this.options.mode === "live" && this.options.syncScopeToken) {
        await activatePlannerReplicaSession(this.options.ownerId, this.options.syncScopeToken, {
          databaseName: this.databaseName,
          indexedDB: this.options.indexedDB,
          IDBKeyRange: this.options.IDBKeyRange,
          fetch: this.options.sessionVerificationFetch
        });
      }
      await this.db.open();
      const at = this.now();
      let activatedSession = false;
      await this.db.transaction("rw", this.db.tasks, this.db.meta, async () => {
        let meta = await this.db.meta.get(this.options.ownerId);
        const existingMeta = Boolean(meta);
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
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
        if (existingMeta && meta.taskProjectionVersion !== TASK_PROJECTION_VERSION) {
          if (this.options.mode === "live") {
            const records = await this.db.tasks
              .where("ownerId")
              .equals(this.options.ownerId)
              .toArray();
            if (records.length > 0) {
              await this.db.tasks.bulkPut(
                records.map((record) => ({ ...record, seededFromInitial: true }))
              );
            }
            meta.cursor = null;
            meta.continuation = null;
            meta.stagedChanges = [];
            meta.initialSnapshotTaskIds = [];
            meta.lastError = null;
            meta.taskProjectionRefreshPending = true;
          }
          meta.taskProjectionVersion = TASK_PROJECTION_VERSION;
        }
        if (this.options.syncScopeToken) meta.sessionBinding = this.options.syncScopeToken;
        meta.sessionEnding = false;
        if (this.options.bootstrap) {
          meta.bootstrap = this.options.bootstrap;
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
          if (records.length) await this.db.tasks.bulkPut(records);
          meta.seeded = true;
        }
        await this.db.meta.put(meta);
        if (
          this.options.bootstrap &&
          (this.options.mode !== "live" || this.options.syncScopeToken)
        ) {
          await this.db.meta.put(
            activeReplicaMeta(this.options.ownerId, this.options.syncScopeToken)
          );
          activatedSession = true;
        }
      });
      this.initialized = true;
      if (activatedSession) {
        this.notifySessionPeers(this.options.ownerId, this.options.syncScopeToken ?? null);
      }
      return await this.refresh();
    } catch (error) {
      this.snapshot = {
        ...this.snapshot,
        phase: "error",
        storageError: error instanceof Error ? error.message : "Browser storage is unavailable."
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
    const reconciliation = await this.db.transaction(
      "rw",
      this.db.calendarEventRanges,
      this.db.meta,
      async () => {
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status === "stale") return next.status;
        if (next.status === "changed") {
          await this.db.calendarEventRanges.where("ownerId").equals(this.options.ownerId).delete();
          await this.db.meta.put(next.meta);
        }
        await this.db.calendarEventRanges.put(record);
        const ownerRanges = await this.db.calendarEventRanges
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
          await this.db.calendarEventRanges.bulkDelete(oldestKeys);
        }
        return next.status;
      }
    );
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
    return await this.db.transaction("rw", this.db.calendarEventRanges, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      const key = calendarEventRangeKey(this.options.ownerId, startDate, endDate);
      const record = await this.db.calendarEventRanges.get(key);
      if (!record || record.projectionEpoch !== meta.calendarProjectionEpoch) return null;
      const retentionCutoff = Date.parse(this.now()) - CALENDAR_EVENT_RETENTION_MILLISECONDS;
      const retainedEvents = parseCalendarEventsResponse({ events: record.events }).filter(
        (event) => Date.parse(event.lastConfirmedAt) >= retentionCutoff
      );
      if (retainedEvents.length === 0 && record.events.length > 0) {
        await this.db.calendarEventRanges.delete(key);
        return null;
      }
      if (retainedEvents.length !== record.events.length) {
        await this.db.calendarEventRanges.put({ ...record, events: retainedEvents });
      }
      return {
        startDate: record.startDate,
        endDate: record.endDate,
        projectionEpoch: record.projectionEpoch,
        events: retainedEvents,
        cachedAt: record.cachedAt
      };
    });
  }

  async reconcileCalendarProjectionEpoch(projectionEpochValue: string): Promise<boolean | null> {
    const projectionEpoch = calendarProjectionEpoch(projectionEpochValue).value;
    await this.ensureInitializedForCalendarEvents();
    const status = await this.db.transaction(
      "rw",
      this.db.calendarEventRanges,
      this.db.meta,
      async () => {
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status !== "changed") return next.status;
        await this.db.calendarEventRanges.where("ownerId").equals(this.options.ownerId).delete();
        await this.db.meta.put(next.meta);
        return next.status;
      }
    );
    if (status === "stale") return null;
    if (status === "changed") this.notifyCalendarEventPurged();
    return status === "changed";
  }

  private async refresh(): Promise<PlannerReplicaSnapshot> {
    if (!this.initialized) return this.snapshot;
    const [records, outbox, conflicts, meta, active] = await Promise.all([
      this.db.tasks.where("ownerId").equals(this.options.ownerId).toArray(),
      this.db.outbox.where("ownerId").equals(this.options.ownerId).toArray(),
      this.db.conflicts.where("ownerId").equals(this.options.ownerId).toArray(),
      this.meta(),
      this.db.meta.get(ACTIVE_REPLICA_META_KEY)
    ]);
    try {
      this.assertActiveSession(meta, active);
    } catch {
      this.purged = true;
      this.initialized = false;
      this.snapshot = emptySnapshot();
      this.emit();
      return this.snapshot;
    }
    const syncTasks = records.flatMap(({ task }) => (task ? [task] : []));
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
                status: this.syncing ? ("syncing" as const) : ("waiting" as const),
                reason: null
              }
            ]
          : []
      ),
      ...conflicts.flatMap((conflict) =>
        conflict.mutation.kind === "create"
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
    this.snapshot = {
      initialized: true,
      syncTasks: [...syncTasks].sort(compareTasks),
      tasks: syncTasksToPlannerTasks(syncTasks),
      pendingCount: outbox.length,
      pendingCreates,
      conflicts,
      phase: this.syncing
        ? "syncing"
        : !this.isOnline()
          ? "offline"
          : meta.lastError
            ? "error"
            : "idle",
      lastSyncedAt: meta.lastSyncedAt,
      storageError: null,
      entitlement: meta.entitlement
    };
    this.emit();
    return this.snapshot;
  }

  private async append(
    build: (
      meta: ReplicaMetaRecord,
      records: ReplicaTaskRecord[]
    ) => {
      taskId: string;
      mutation: Omit<SyncMutation, "mutationId" | "clientId" | "clientSequence">;
    }
  ): Promise<SyncTask | null> {
    let projected: SyncTask | null = null;
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      this.assertWritable(meta);
      const records = await this.db.tasks.where("ownerId").equals(this.options.ownerId).toArray();
      const { taskId, mutation: partial } = build(meta, records);
      const sequence = nextSequence(meta.clientSequence);
      const at = this.now();
      const mutation = {
        ...partial,
        mutationId: this.randomUUID(),
        clientId: meta.clientId,
        clientSequence: sequence
      } as SyncMutation;
      const current =
        records.find((record) => record.id === taskId) ??
        ({
          ownerId: this.options.ownerId,
          id: taskId,
          serverTask: null,
          task: null
        } satisfies ReplicaTaskRecord);
      projected = applyMutation(current.task, mutation, at);
      if (this.options.mode === "mock") {
        if (projected) {
          await this.db.tasks.put({ ...current, serverTask: projected, task: projected });
        } else {
          await this.db.tasks.delete(taskKey(this.options.ownerId, taskId));
        }
      } else {
        await this.db.tasks.put({ ...current, task: projected });
        await this.db.outbox.put({
          ownerId: this.options.ownerId,
          mutationId: mutation.mutationId,
          taskId,
          sequenceKey: sequenceKey(sequence),
          mutation,
          createdAt: at,
          attempts: 0
        });
      }
      await this.db.meta.put({ ...meta, clientSequence: sequence, lastError: null });
    });
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    return projected;
  }

  async create(input: PlannerReplicaCreateInput): Promise<PlannerTask> {
    assertValidPlacement(input);
    const taskId = input.id ?? this.randomUUID();
    const task = await this.append((_meta, records) => {
      const destination = records
        .flatMap(({ task }) => (task && hasPlacement(task, input) ? [task] : []))
        .sort(compareTasks);
      const positionKey = positionKeyBetween(null, destination[0]?.positionKey ?? null);
      if (!positionKey) throw new Error("The destination needs position compaction.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: null,
          kind: "create",
          task: {
            id: taskId,
            title: input.title.trim(),
            notes: input.notes ?? null,
            plannedMinutes: input.plannedMinutes ?? null,
            plannedStartMinutes: null,
            priority: input.priority ?? "none",
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            dueDate: input.dueDate ?? null,
            dueTime: input.dueTime ?? null,
            positionKey
          }
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async patch(taskId: string, values: PlannerReplicaPatch): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      const expected = Object.fromEntries(
        Object.keys(values).map((field) => [field, current[field as keyof PlannerReplicaPatch]])
      );
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "patch",
          values,
          expected
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async setCompletion(taskId: string, completed: boolean): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "set-completion",
          completed
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async correctCompletedTimeline(
    taskId: string,
    input: PlannerReplicaCompletedTimelineCorrection
  ): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current?.completedAt || !current.plannedDate) {
        throw new Error("A completed task on a planned day is required.");
      }
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "correct-completed-timeline",
          ...input,
          previousPlannedStartMinutes: current.plannedStartMinutes ?? null,
          previousPlannedMinutes: current.plannedMinutes,
          previousCompletedAt: current.completedAt
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async assignList(
    taskId: string,
    listId: string | null,
    expectedListVersion?: number
  ): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "assign-list",
          listId,
          previousListId: current.listId,
          ...(listId === null ? {} : { expectedListVersion })
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async setLabels(taskId: string, labels: readonly PlannerReplicaLabel[]): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "set-labels",
          labels: [...labels],
          previousLabelIds: current.labels.map(({ id }) => id)
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async place(taskId: string, input: ReplicaPlacement & { index: number }): Promise<PlannerTask> {
    assertValidPlacement(input);
    try {
      const task = await this.append((_meta, records) => {
        const current = records.find((record) => record.id === taskId)?.task;
        if (!current) throw new Error("Task not found.");
        const destination = records
          .flatMap(({ task }) =>
            task && task.id !== taskId && hasPlacement(task, input) ? [task] : []
          )
          .sort(compareTasks);
        const index = Math.max(0, Math.min(input.index, destination.length));
        const previous = destination[index - 1] ?? null;
        const next = destination[index] ?? null;
        const positionKey = positionKeyBetween(
          previous?.positionKey ?? null,
          next?.positionKey ?? null
        );
        if (!positionKey) throw new PositionCompactionRequiredError();
        return {
          taskId,
          mutation: {
            schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
            taskId,
            baseRevision: current.revision,
            kind: "place",
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            positionKey,
            previousPlannedDate: current.plannedDate,
            previousBacklogWeekStart: current.backlogWeekStart,
            previousPositionKey: current.positionKey,
            beforeId: next?.id ?? null,
            afterId: previous?.id ?? null
          }
        };
      });
      return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
    } catch (error) {
      if (!(error instanceof PositionCompactionRequiredError)) throw error;
      return this.compactAndPlace(taskId, input);
    }
  }

  private async compactAndPlace(
    taskId: string,
    input: ReplicaPlacement & { index: number }
  ): Promise<PlannerTask> {
    let projected: SyncTask | null = null;
    await this.db.transaction("rw", this.db.tasks, this.db.outbox, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      this.assertWritable(meta);
      const records = await this.db.tasks.where("ownerId").equals(this.options.ownerId).toArray();
      const recordById = new Map(records.map((record) => [record.id, record]));
      const current = recordById.get(taskId)?.task;
      if (!current) throw new Error("Task not found.");

      const destination = records
        .flatMap(({ task }) =>
          task && task.id !== taskId && hasPlacement(task, input) ? [task] : []
        )
        .sort(compareTasks);
      const index = Math.max(0, Math.min(input.index, destination.length));
      const ordered = [...destination];
      ordered.splice(index, 0, current);
      const at = this.now();
      let sequence = meta.clientSequence;

      for (const [taskIndex, task] of ordered.entries()) {
        const positionKey = positionKeyFromLegacySortKey(
          (taskIndex + 1) * COMPACTION_SORT_KEY_STEP
        );
        if (hasPlacement(task, input) && task.positionKey === positionKey) continue;

        sequence = nextSequence(sequence);
        const mutation: SyncMutation = {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: this.randomUUID(),
          clientId: meta.clientId,
          clientSequence: sequence,
          taskId: task.id,
          baseRevision: task.revision,
          kind: "place",
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart,
          positionKey,
          previousPlannedDate: task.plannedDate,
          previousBacklogWeekStart: task.backlogWeekStart,
          previousPositionKey: task.positionKey,
          beforeId: ordered[taskIndex + 1]?.id ?? null,
          afterId: ordered[taskIndex - 1]?.id ?? null
        };
        const record = recordById.get(task.id);
        if (!record) throw new Error("Task not found.");
        const nextTask = applyMutation(record.task, mutation, at);
        if (!nextTask) throw new Error("The compacted task could not be placed.");
        record.task = nextTask;
        if (this.options.mode === "mock") {
          record.serverTask = nextTask;
        } else {
          await this.db.outbox.put({
            ownerId: this.options.ownerId,
            mutationId: mutation.mutationId,
            taskId: task.id,
            sequenceKey: sequenceKey(sequence),
            mutation,
            createdAt: at,
            attempts: 0
          });
        }
        await this.db.tasks.put(record);
        if (task.id === taskId) projected = nextTask;
      }

      projected = recordById.get(taskId)?.task ?? null;

      await this.db.meta.put({
        ...meta,
        clientSequence: sequence,
        lastError: null
      });
    });
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    if (!projected) throw new Error("The compacted task could not be placed.");
    return syncTasksToPlannerTasks([projected])[0]!;
  }

  async delete(taskId: string): Promise<void> {
    await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "delete"
        }
      };
    });
  }

  async discardPendingCreate(taskId: string): Promise<PlannerReplicaCreateInput | null> {
    const discard = async () => {
      let discarded: PlannerReplicaCreateInput | null = null;
      await this.db.transaction("rw", this.db.tasks, this.db.outbox, this.db.meta, async () => {
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const record = await this.db.tasks.get(taskKey(this.options.ownerId, taskId));
        if (!record || record.serverTask !== null || !record.task) return;
        const mutations = await this.db.outbox
          .where("[ownerId+taskId]")
          .equals([this.options.ownerId, taskId])
          .toArray();
        if (!mutations.some(({ mutation }) => mutation.kind === "create")) return;
        discarded = {
          id: record.task.id,
          title: record.task.title,
          notes: record.task.notes,
          plannedMinutes: record.task.plannedMinutes,
          priority: record.task.priority,
          plannedDate: record.task.plannedDate,
          backlogWeekStart: record.task.backlogWeekStart
        };
        await Promise.all([
          this.db.outbox.where("[ownerId+taskId]").equals([this.options.ownerId, taskId]).delete(),
          this.db.tasks.delete(taskKey(this.options.ownerId, taskId))
        ]);
      });
      return discarded;
    };
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!lockManager && (this.isOnline() || this.syncPromise)) {
      throw new Error("A local capture can be deleted after synchronization pauses.");
    }
    const discarded = lockManager
      ? await lockManager.request(syncLockName(this.coordinationKey), async () => await discard())
      : await discard();
    if (!discarded) return null;
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: false });
    return discarded;
  }

  private async rebase(response: PlannerSyncResponse) {
    await this.db.transaction(
      "rw",
      this.db.tasks,
      this.db.outbox,
      this.db.meta,
      this.db.conflicts,
      async () => {
        const ownerId = this.options.ownerId;
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const stagedChanges = meta.stagedChanges ?? [];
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
          for (const change of response.changes) {
            if (change.kind === "upsert") initialSnapshotTaskIds.add(change.task.id);
          }
        }
        const completesInitialSnapshot =
          initialSnapshotTaskIds !== null && response.continuation === null && !response.hasMore;
        const changesToApply =
          response.continuation === null ? [...stagedChanges, ...response.changes] : [];
        const resultById = new Map(response.results.map((result) => [result.mutationId, result]));
        const outbox = await this.db.outbox.where("ownerId").equals(ownerId).toArray();
        const records = await this.db.tasks.where("ownerId").equals(ownerId).toArray();
        const recordById = new Map(records.map((record) => [record.id, record]));

        for (const pending of outbox) {
          const result = resultById.get(pending.mutationId);
          if (!result) continue;
          const record = recordById.get(pending.taskId);
          if (result.status === "applied" || result.status === "duplicate") {
            if (record) {
              record.serverTask = applyMutation(
                record.serverTask,
                pending.mutation,
                pending.createdAt
              );
              if (record.serverTask && result.revision) {
                record.serverTask = { ...record.serverTask, revision: result.revision };
              }
            }
          } else {
            const serverTask =
              result.status === "conflict" ? result.serverTask : (record?.serverTask ?? null);
            if (record && result.status === "conflict") record.serverTask = serverTask;
            if (record && result.status === "rejected" && result.reason === "not-found") {
              record.serverTask = null;
            }
            await this.db.conflicts.put(
              this.toConflict(
                pending,
                result as FailedMutationResult,
                record?.task ?? null,
                serverTask
              )
            );
          }
          await this.db.outbox.delete(taskKey(ownerId, pending.mutationId));
        }

        for (const change of changesToApply) {
          const existing =
            recordById.get(change.kind === "upsert" ? change.task.id : change.taskId) ??
            ({
              ownerId,
              id: change.kind === "upsert" ? change.task.id : change.taskId,
              serverTask: null,
              task: null,
              seededFromInitial: false
            } satisfies ReplicaTaskRecord);
          existing.serverTask = change.kind === "upsert" ? change.task : null;
          existing.seededFromInitial = false;
          recordById.set(existing.id, existing);
        }

        if (completesInitialSnapshot) {
          for (const record of recordById.values()) {
            const seededFromInitial =
              record.seededFromInitial ?? record.serverTask?.revision === "0";
            if (seededFromInitial && !initialSnapshotTaskIds.has(record.id)) {
              record.serverTask = null;
            }
            record.seededFromInitial = false;
          }
        }

        const remaining = (await this.db.outbox.where("ownerId").equals(ownerId).toArray()).sort(
          (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
        );
        for (const record of recordById.values()) record.task = record.serverTask;
        for (const pending of remaining) {
          const record =
            recordById.get(pending.taskId) ??
            ({
              ownerId,
              id: pending.taskId,
              serverTask: null,
              task: null,
              seededFromInitial: false
            } satisfies ReplicaTaskRecord);
          record.task = applyMutation(record.task, pending.mutation, pending.createdAt);
          recordById.set(record.id, record);
        }
        await this.db.tasks.bulkPut([...recordById.values()]);
        const nextMeta = {
          ...meta,
          cursor: response.cursor,
          continuation: response.continuation,
          stagedChanges:
            response.continuation === null ? [] : [...stagedChanges, ...response.changes],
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
          entitlement: response.entitlement
        };
        await this.db.meta.put(nextMeta);
      }
    );
    this.notifyPeers({ kind: "changed", requestSync: false });
  }

  private toConflict(
    pending: ReplicaOutboxRecord,
    result: FailedMutationResult,
    localTask: SyncTask | null,
    serverTask: SyncTask | null
  ): PlannerReplicaConflict {
    return {
      ownerId: pending.ownerId,
      mutationId: pending.mutationId,
      taskId: pending.taskId,
      mutation: pending.mutation,
      status: result.status,
      reason: result.reason,
      fields: result.status === "conflict" ? result.fields : mutationFields(pending.mutation),
      taskTitle: localTask?.title ?? serverTask?.title ?? "Task",
      localTask,
      serverTask,
      createdAt: this.now()
    };
  }

  async sync(): Promise<PlannerReplicaSnapshot> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return this.snapshot;
    if (this.options.mode === "mock" || !this.isOnline()) return this.refresh();
    if (this.syncPromise) return this.syncPromise;
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    const synchronize = () => this.performSync();
    const coordinatedSync = async (): Promise<PlannerReplicaSnapshot> => {
      if (!lockManager) return synchronize();
      return await lockManager.request(
        syncLockName(this.coordinationKey),
        async () => await synchronize()
      );
    };
    const promise = coordinatedSync().finally(() => {
      this.syncPromise = null;
    });
    this.syncPromise = promise;
    return promise;
  }

  retry = () => this.sync();

  private async performSync(): Promise<PlannerReplicaSnapshot> {
    this.syncing = true;
    await this.refresh();
    try {
      for (let page = 0; page < 1_000; page += 1) {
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
        const candidates = meta.continuation
          ? []
          : (await this.db.outbox.where("ownerId").equals(this.options.ownerId).toArray())
              .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey))
              .slice(0, PLANNER_SYNC_BATCH_LIMIT);
        const pending: ReplicaOutboxRecord[] = [];
        for (const candidate of candidates) {
          const mutations = [...pending, candidate].map(({ mutation }) =>
            syncMutationSchema.parse(mutation)
          );
          const byteLength = new TextEncoder().encode(
            JSON.stringify({ ...requestBase, mutations })
          ).byteLength;
          if (byteLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
            if (pending.length === 0) {
              throw new Error("A planner change exceeds the synchronization request limit.");
            }
            break;
          }
          pending.push(candidate);
        }
        const response = await this.post({
          ...requestBase,
          mutations: pending.map(({ mutation }) => syncMutationSchema.parse(mutation))
        });
        if (!response.hasMore && pending.length > 0 && response.results.length === 0) {
          throw new Error("The sync response did not settle the uploaded changes.");
        }
        await this.rebase(response);
        const pullAgain =
          response.hasMore ||
          (await this.db.outbox.where("ownerId").equals(this.options.ownerId).count()) > 0;
        if (!pullAgain) return await this.refresh();
      }
      throw new Error("Planner sync exceeded its bounded page limit.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Planner sync failed.";
      await this.db.meta.update(this.options.ownerId, { lastError: message });
      throw error;
    } finally {
      this.syncing = false;
      await this.refresh();
    }
  }

  private async post(body: PlannerSyncRequest) {
    const fetcher = this.options.fetch ?? globalThis.fetch;
    if (!fetcher) throw new Error("Fetch is unavailable.");
    const delays = this.options.retryDelaysMs ?? [0, 250, 1_000];
    let lastError: unknown;
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (delays[attempt]) await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      try {
        const response = await fetcher("/api/sync", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        });
        if (response.ok) return plannerSyncResponseSchema.parse(await response.json());
        if (response.status < 500 && response.status !== 429) {
          throw new Error(`Planner sync was rejected (${response.status}).`);
        }
        lastError = new Error(`Planner sync is unavailable (${response.status}).`);
      } catch (error) {
        lastError = error;
        if (error instanceof Error && error.message.includes("rejected")) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Planner sync failed.");
  }

  async resolveConflict(mutationId: string, action: "discard" | "retry"): Promise<boolean> {
    const conflict = await this.db.conflicts.get(taskKey(this.options.ownerId, mutationId));
    if (!conflict) return false;
    if (action === "discard") {
      await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
      await this.refresh();
      this.notifyPeers({ kind: "changed", requestSync: false });
      return true;
    }
    if (conflict.mutation.kind === "create") {
      await this.create({
        ...conflict.mutation.task,
        id: conflict.mutation.task.id
      });
      await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
      await this.refresh();
      this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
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
      const plannedDate = conflict.mutation.plannedDate;
      const backlogWeekStart = conflict.mutation.backlogWeekStart;
      const tasks = this.snapshot.syncTasks.filter(
        (task) =>
          task.id !== conflict.taskId && hasPlacement(task, { plannedDate, backlogWeekStart })
      );
      await this.place(conflict.taskId, {
        plannedDate,
        backlogWeekStart,
        index: tasks.length
      });
    } else {
      await this.delete(conflict.taskId);
    }
    await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    return true;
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
      await this.refresh();
      return result;
    }
    this.initialized = false;
    this.purged = true;
    this.snapshot = emptySnapshot();
    this.emit();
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
    this.initialized = false;
    this.purged = true;
    this.snapshot = emptySnapshot();
    this.emit();
    this.notifyPeers({ kind: "purged", requestSync: false });
  }

  close() {
    this.channel?.removeEventListener("message", this.handlePeerMessage);
    this.channel?.close();
    this.sessionChannel?.removeEventListener("message", this.handleSessionPeerMessage);
    this.sessionChannel?.close();
    this.db.close();
  }
}

export function createPlannerReplica(options: PlannerReplicaOptions): PlannerReplica {
  return new PlannerReplica(options);
}

function entitlementView(entitlement: ReplicaEntitlement | null): EntitlementView {
  if (!entitlement) return { state: "read_only", canWrite: false };
  const writeEnd =
    entitlement.writeEndsAt === null
      ? {}
      : entitlement.state === "trialing"
        ? { trialEndsAt: entitlement.writeEndsAt }
        : { currentPeriodEnd: entitlement.writeEndsAt };
  return {
    state: entitlement.state,
    canWrite: entitlement.canWrite,
    ...writeEnd
  };
}

export async function loadLatestPlannerReplicaBootstrap(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<PlannerReplicaBootstrapSnapshot | null> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const [active, activation] = await Promise.all([
      database.meta.get(ACTIVE_REPLICA_META_KEY),
      database.meta.get(SESSION_ACTIVATION_META_KEY)
    ]);
    if (
      activation?.activationState &&
      ["pending", "failed", "cancelled"].includes(activation.activationState)
    ) {
      return null;
    }
    if (!active?.activeOwnerId) return null;
    const latest = await database.meta.get(active.activeOwnerId);
    if (!latest || !hasValidBootstrap(latest)) return null;
    if (
      new Date(latest.bootstrap.offlineAccessEndsAt).getTime() <=
      (options.now ?? (() => new Date()))().getTime()
    ) {
      return null;
    }
    return {
      ownerId: latest.ownerId,
      bootstrap: latest.bootstrap,
      entitlement: entitlementView(latest.entitlement)
    };
  } finally {
    database.close();
  }
}

export type PlannerReplicaStatus = {
  pendingCount: number;
  conflictCount: number;
};

export async function getPlannerReplicaStatus(
  ownerId: string,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<PlannerReplicaStatus | null> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const meta = await database.meta.get(ownerId);
    if (!meta || meta.sessionEnding) return null;
    const [pendingCount, conflictCount] = await Promise.all([
      database.outbox.where("ownerId").equals(ownerId).count(),
      database.conflicts.where("ownerId").equals(ownerId).count()
    ]);
    return { pendingCount, conflictCount };
  } finally {
    database.close();
  }
}

function activeDraftSession(
  ownerId: string,
  sessionBinding: string | null,
  meta: ReplicaMetaRecord | undefined,
  active: ReplicaMetaRecord | undefined
): meta is ReplicaMetaRecord {
  if (!meta || meta.sessionEnding || active?.activeOwnerId !== ownerId) return false;
  if (sessionBinding !== null) {
    return meta.sessionBinding === sessionBinding && active.activeSessionBinding === sessionBinding;
  }
  return (
    active.activeSessionBinding === undefined || meta.sessionBinding === active.activeSessionBinding
  );
}

function assertTaskCreationDraftKey(key: string): void {
  if (!key || key.length > 200) throw new Error("The task draft key was not valid.");
}

export async function loadPlannerReplicaTaskCreationDrafts(
  ownerId: string,
  sessionBinding: string | null,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<Record<string, PlannerReplicaTaskCreationDraftRecord>> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const [meta, active] = await Promise.all([
      database.meta.get(ownerId),
      database.meta.get(ACTIVE_REPLICA_META_KEY)
    ]);
    if (!activeDraftSession(ownerId, sessionBinding, meta, active)) return {};
    return { ...(meta.taskCreationDrafts ?? {}) };
  } finally {
    database.close();
  }
}

export async function savePlannerReplicaTaskCreationDraft(
  ownerId: string,
  sessionBinding: string | null,
  key: string,
  draft: PlannerReplicaTaskCreationDraftRecord | null,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<void> {
  assertTaskCreationDraftKey(key);
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    await database.transaction("rw", database.meta, async () => {
      const [meta, active] = await Promise.all([
        database.meta.get(ownerId),
        database.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (!activeDraftSession(ownerId, sessionBinding, meta, active)) {
        throw new Error("The active planner session changed before the task draft was saved.");
      }
      const taskCreationDrafts = { ...(meta.taskCreationDrafts ?? {}) };
      if (draft === null) delete taskCreationDrafts[key];
      else taskCreationDrafts[key] = draft;
      await database.meta.put({
        ...meta,
        ...(Object.keys(taskCreationDrafts).length > 0
          ? { taskCreationDrafts }
          : { taskCreationDrafts: undefined })
      });
    });
  } finally {
    database.close();
  }
}

async function activateVerifiedPlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  recoverEndingSession: boolean,
  options: PlannerReplicaSessionActivationOptions
): Promise<void> {
  const fetcher = options.fetch ?? globalThis.fetch;
  if (!fetcher) throw new Error("Fetch is unavailable.");
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  let activationAttemptId = crypto.randomUUID();
  let ownsAttempt = true;
  let activated = false;
  let quarantined = false;
  try {
    await database.open();
    await database.transaction("rw", database.meta, async () => {
      const [attempt, active] = await Promise.all([
        database.meta.get(SESSION_ACTIVATION_META_KEY),
        database.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (
        attempt?.activationState === "pending" &&
        attempt.activationOwnerId === ownerId &&
        attempt.activationSessionBinding === sessionBinding &&
        attempt.activationAttemptId
      ) {
        activationAttemptId = attempt.activationAttemptId;
        ownsAttempt = false;
        return;
      }
      await database.meta.put(
        sessionActivationMeta(activationAttemptId, "pending", ownerId, sessionBinding)
      );
      if (active?.activeOwnerId !== ownerId || active.activeSessionBinding !== sessionBinding) {
        await database.meta.delete(ACTIVE_REPLICA_META_KEY);
        quarantined = true;
      }
    });
    if (quarantined) broadcastActiveReplicaSession(databaseName, null, null);
    const verification = await fetcher("/api/sync/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scopeToken: sessionBinding })
    });
    if (!verification.ok) {
      throw new Error("The authenticated planner session could not be verified.");
    }
    const payload = (await verification.json()) as { ownerId?: unknown };
    if (payload.ownerId !== ownerId) {
      throw new Error("The authenticated planner account changed.");
    }

    await database.transaction(
      "rw",
      database.tasks,
      database.outbox,
      database.meta,
      database.conflicts,
      database.calendarEventRanges,
      async () => {
        const attempt = await database.meta.get(SESSION_ACTIVATION_META_KEY);
        if (
          attempt?.activationAttemptId !== activationAttemptId ||
          !["pending", "failed"].includes(attempt.activationState ?? "")
        ) {
          const active = await database.meta.get(ACTIVE_REPLICA_META_KEY);
          if (active?.activeOwnerId === ownerId && active.activeSessionBinding === sessionBinding) {
            activated = true;
            return;
          }
          throw new Error("The planner session activation was superseded.");
        }
        const meta = await database.meta.get(ownerId);
        if (meta?.sessionEnding) {
          if (!recoverEndingSession && meta.sessionBinding === sessionBinding) {
            throw new Error("The planner session is ending.");
          }
          await Promise.all([
            database.tasks.where("ownerId").equals(ownerId).delete(),
            database.outbox.where("ownerId").equals(ownerId).delete(),
            database.conflicts.where("ownerId").equals(ownerId).delete(),
            database.calendarEventRanges.where("ownerId").equals(ownerId).delete(),
            database.meta.delete(ownerId)
          ]);
        }
        await Promise.all([
          database.meta.put(activeReplicaMeta(ownerId, sessionBinding)),
          database.meta.delete(SESSION_ACTIVATION_META_KEY)
        ]);
        activated = true;
      }
    );
  } catch (error) {
    if (ownsAttempt) {
      await database
        .transaction("rw", database.meta, async () => {
          const attempt = await database.meta.get(SESSION_ACTIVATION_META_KEY);
          if (attempt?.activationAttemptId === activationAttemptId) {
            await database.meta.put(
              sessionActivationMeta(activationAttemptId, "failed", ownerId, sessionBinding)
            );
          }
        })
        .catch(() => undefined);
    }
    throw error;
  } finally {
    database.close();
  }
  if (activated) broadcastActiveReplicaSession(databaseName, ownerId, sessionBinding);
}

export async function activatePlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  options: PlannerReplicaSessionActivationOptions = {}
): Promise<void> {
  await activateVerifiedPlannerReplicaSession(ownerId, sessionBinding, false, options);
}

export async function recoverPlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  options: PlannerReplicaSessionActivationOptions = {}
): Promise<void> {
  await activateVerifiedPlannerReplicaSession(ownerId, sessionBinding, true, options);
}

export async function reconcilePlannerReplicaCalendarProjectionEpoch(
  ownerId: string,
  projectionEpochValue: string,
  options: PlannerReplicaCalendarEventPurgeOptions = {}
): Promise<boolean | null> {
  const projectionEpoch = calendarProjectionEpoch(projectionEpochValue).value;
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  const sessionBinding = options.sessionBinding ?? null;

  const reconcileWithFence = async (
    verifiedCurrentSession: boolean
  ): Promise<"changed" | "current" | "stale" | "empty" | "verification-required"> =>
    await database.transaction("rw", database.calendarEventRanges, database.meta, async () => {
      const [rangeCount, meta, active] = await Promise.all([
        database.calendarEventRanges.where("ownerId").equals(ownerId).count(),
        database.meta.get(ownerId),
        database.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (!meta && rangeCount === 0) return "empty";
      if (!meta || meta.sessionEnding) throw new Error("The planner session is ending.");
      const activeSessionMatches =
        active?.activeOwnerId === ownerId &&
        (sessionBinding === null || active.activeSessionBinding === sessionBinding);
      const storedSessionMatches =
        sessionBinding === null || meta.sessionBinding === sessionBinding;
      if (!activeSessionMatches || (!verifiedCurrentSession && !storedSessionMatches)) {
        return "verification-required";
      }
      const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
      if (next.status !== "changed") return next.status;
      await database.calendarEventRanges.where("ownerId").equals(ownerId).delete();
      await database.meta.put(next.meta);
      return next.status;
    });

  let result: "changed" | "current" | "stale" | "empty" | "verification-required";
  try {
    await database.open();
    result = await reconcileWithFence(false);
    if (result === "verification-required") {
      database.close();
      if (!sessionBinding) {
        throw new Error("The authenticated planner session must be activated online.");
      }
      await activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB: options.indexedDB,
        IDBKeyRange: options.IDBKeyRange,
        fetch: options.fetch
      });
      await database.open();
      result = await reconcileWithFence(true);
      if (result === "verification-required") {
        throw new Error("The authenticated planner session could not be verified.");
      }
    }
  } finally {
    database.close();
  }

  if (result === "changed" && typeof window !== "undefined" && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  if (result === "stale") return null;
  return result === "changed";
}

export async function purgePlannerReplicaCalendarEventRanges(
  ownerId: string,
  options: PlannerReplicaCalendarEventPurgeOptions = {}
): Promise<boolean> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  const sessionBinding = options.sessionBinding ?? null;

  const clearWithFence = async (
    verifiedCurrentSession: boolean
  ): Promise<"cleared" | "empty" | "verification-required"> =>
    await database.transaction("rw", database.calendarEventRanges, database.meta, async () => {
      const [rangeCount, meta, active] = await Promise.all([
        database.calendarEventRanges.where("ownerId").equals(ownerId).count(),
        database.meta.get(ownerId),
        database.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (rangeCount === 0) return "empty";
      if (meta?.sessionEnding) throw new Error("The planner session is ending.");
      const activeSessionMatches =
        active?.activeOwnerId === ownerId &&
        (sessionBinding === null || active.activeSessionBinding === sessionBinding);
      const storedSessionMatches =
        sessionBinding === null || meta?.sessionBinding === sessionBinding;
      if (!activeSessionMatches || (!verifiedCurrentSession && !storedSessionMatches)) {
        return "verification-required";
      }
      await database.calendarEventRanges.where("ownerId").equals(ownerId).delete();
      return "cleared";
    });

  let result: "cleared" | "empty" | "verification-required";
  try {
    await database.open();
    result = await clearWithFence(false);
    if (result === "verification-required") {
      database.close();
      if (!sessionBinding) {
        throw new Error("The authenticated planner session must be activated online.");
      }
      await activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB: options.indexedDB,
        IDBKeyRange: options.IDBKeyRange,
        fetch: options.fetch
      });
      await database.open();
      result = await clearWithFence(true);
      if (result === "verification-required") {
        throw new Error("The authenticated planner session could not be verified.");
      }
    }
  } finally {
    database.close();
  }

  if (
    (result === "cleared" || result === "empty") &&
    typeof window !== "undefined" &&
    "BroadcastChannel" in window
  ) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  return result === "cleared";
}

export async function preparePlannerReplicaForSessionEnd(
  ownerId: string,
  options: PlannerReplicaSessionEndOptions = {}
): Promise<PlannerReplicaSessionEndResult> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const result = await clearReplicaForSessionEnd(
      database,
      ownerId,
      options.discardPending ?? false,
      options.sessionBinding,
      true
    );
    if (
      result.status === "cleared" &&
      (result.hadReplica || result.fenced) &&
      typeof window !== "undefined" &&
      "BroadcastChannel" in window
    ) {
      const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
      channel.postMessage({ kind: "purged", requestSync: false } satisfies ReplicaBroadcastMessage);
      channel.close();
    }
    if (result.status === "cleared" && result.fenced) {
      broadcastActiveReplicaSession(databaseName, null, null);
    }
    return result;
  } finally {
    database.close();
  }
}

export async function purgePlannerReplica(
  ownerId: string,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  let purged = false;
  try {
    await database.open();
    const result = await clearReplicaForSessionEnd(database, ownerId, true, null, false);
    purged = result.status === "cleared" && result.hadReplica;
  } finally {
    database.close();
  }

  if (purged && typeof window !== "undefined" && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({ kind: "purged", requestSync: false } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  return purged;
}
