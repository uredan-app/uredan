import { parseCalendarEventsResponse } from "../calendar-events-client";
import type { PlannerTask } from "../planner";
import { positionKeyFromLegacySortKey } from "../planner-position";
import type { SyncTask } from "../planner-sync-protocol";

import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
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
  sessionChannelName,
  type PlannerReplicaCalendarEventRange,
  type PlannerReplicaCalendarEventRangeInput,
  type PlannerReplicaOptions,
  type PlannerReplicaPendingCreate,
  type PlannerReplicaSessionEndResult,
  type PlannerReplicaSnapshot,
  type PlannerReplicaTaskMetadataCatalog,
  type PlannerReplicaTaskMetadataCatalogUpdate,
  type ReplicaBroadcastMessage,
  type ReplicaCalendarEventRangeRecord,
  type ReplicaMetaRecord,
  type ReplicaSessionBroadcastMessage
} from "./storage";
import {
  compareTasks,
  emptySnapshot,
  isSyncTask,
  normalizeEntitlement,
  syncTasksToPlannerTasks
} from "./task-materialization";

export abstract class PlannerReplicaBase {
  protected readonly db: ReplicaDatabase;
  private readonly listeners = new Set<() => void>();
  private readonly calendarEventPurgeListeners = new Set<() => void>();
  private readonly channel: BroadcastChannel | null;
  private readonly sessionChannel: BroadcastChannel | null;
  protected readonly databaseName: string;
  protected readonly coordinationKey: string;
  protected snapshot = emptySnapshot();
  protected initialized = false;
  protected purged = false;
  protected syncing = false;
  protected syncPromise: Promise<PlannerReplicaSnapshot> | null = null;

  constructor(protected readonly options: PlannerReplicaOptions) {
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

  protected notifyPeers(message: ReplicaBroadcastMessage) {
    this.channel?.postMessage(message);
  }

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

  async loadTaskAttachmentThumbnail(attachmentId: string): Promise<string | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return null;
    return await this.db.transaction("r", this.db.attachmentThumbnails, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      const record = await this.db.attachmentThumbnails.get([this.options.ownerId, attachmentId]);
      return record && isTaskAttachmentThumbnailDataUrl(record.dataUrl) ? record.dataUrl : null;
    });
  }

  async cacheTaskAttachmentThumbnail(attachmentId: string, dataUrl: string): Promise<void> {
    if (!isTaskAttachmentThumbnailDataUrl(dataUrl)) {
      throw new Error("The task attachment thumbnail was invalid.");
    }
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) {
      throw new Error("Planner replica has not been initialized.");
    }
    await this.db.transaction("rw", this.db.attachmentThumbnails, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      await this.db.attachmentThumbnails.put({
        ownerId: this.options.ownerId,
        attachmentId,
        dataUrl,
        cachedAt: this.now()
      });
      const records = await this.db.attachmentThumbnails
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
      await this.db.attachmentThumbnails.bulkDelete(oldest);
    });
  }

  async removeTaskAttachmentThumbnail(attachmentId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return;
    await this.db.transaction("rw", this.db.attachmentThumbnails, this.db.meta, async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      await this.db.attachmentThumbnails.delete([this.options.ownerId, attachmentId]);
    });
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

  protected assertActiveSession(meta: ReplicaMetaRecord, active?: ReplicaMetaRecord) {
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
        // Adopting the first projection epoch has no cached range to invalidate,
        // so it must not ask the planner to discard and refetch what it just
        // loaded. Only a later epoch replacing a known one is a purge.
        const adoptsFirstEpoch = meta.calendarProjectionEpoch === undefined;
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status === "stale") return next.status;
        if (next.status === "changed") {
          if (!adoptsFirstEpoch) {
            await this.db.calendarEventRanges
              .where("ownerId")
              .equals(this.options.ownerId)
              .delete();
          }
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
        return next.status === "changed" && adoptsFirstEpoch ? "current" : next.status;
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

  protected async refresh(): Promise<PlannerReplicaSnapshot> {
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
    const recordById = new Map(records.map((record) => [record.id, record]));
    this.snapshot = {
      initialized: true,
      syncTasks: [...syncTasks].sort(compareTasks),
      tasks: syncTasksToPlannerTasks(syncTasks),
      pendingCount: outbox.length,
      queuedChanges: [...outbox]
        .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey))
        .map((pending) => {
          const record = recordById.get(pending.taskId);
          return {
            mutationId: pending.mutationId,
            taskId: pending.taskId,
            taskTitle:
              record?.task?.title ??
              record?.serverTask?.title ??
              (pending.mutation.kind === "create" ? pending.mutation.task.title : "Task"),
            mutation: pending.mutation,
            failed: pending.mutationId === meta.lastFailedMutationId
          };
        }),
      syncError: meta.lastError,
      pendingTaskIds: [...new Set(outbox.map(({ taskId }) => taskId))].sort(),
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
