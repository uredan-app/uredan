import { parseCalendarEventsResponse } from "../calendar-events-client";
import type { PlannerTask } from "../planner";
import type { SyncTask } from "../planner-sync-protocol";
import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";

import { followAttachmentUploads } from "./attachment-transfer";
import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
import { retryRegisteredConflict } from "./conflict-retry";
import { entityKindServed } from "./entity-projection";
import { applyQueuedToRow, queuedRowIds } from "./queued-mutations";
import { PlannerReplica, type PlannerReplicaSyncOptions } from "./replica";
import { committedTaskRowsStep, type ReplicaCommittedWrite } from "./replica-base";
import {
  ACTIVE_REPLICA_META_KEY,
  CALENDAR_EVENT_RETENTION_MILLISECONDS,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  syncLockName,
  transactionTables,
  type PlannerReplicaCalendarEventRange,
  type PlannerReplicaCalendarEventRangeInput,
  type ReplicaCalendarEventRangeRecord,
  type ReplicaOutboxRecord,
  type ReplicaTaskRecord,
  withTaskRowsStamp
} from "./storage";
import { plannerTaskFromSyncTask, syncTasksToPlannerTasks, taskKey } from "./task-materialization";

/**
 * A page replica's options: Review's Retry is always the registered rebuilders, and entity
 * changes are always parsed with the registered schemas.
 */
export type PlannerPageReplicaOptions = Omit<
  PlannerReplicaSyncOptions,
  "retryConflict" | "parseEntityMutation"
>;

/** An attachment change task details can cancel while it has not left this device. */
export type UnsentAttachmentChangeKind = "add-attachment" | "remove-attachment";

/**
 * A page's replica. Pages are the only callers of the commands below, so they live here, outside
 * the engine the Background Sync worker bundles (ADR 0057 keeps the worker small). That includes
 * the calendar range cache, which `use-planner-calendar` fills and reads; the base replica, the
 * drain's, refuses it.
 */
class PlannerPageReplica extends PlannerReplica {
  private async ensureInitializedForCalendarEvents(): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) {
      throw new Error("Planner replica has not been initialized.");
    }
  }

  override async cacheCalendarEventRange(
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

  override async loadCalendarEventRange(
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

  override async reconcileCalendarProjectionEpoch(
    projectionEpochValue: string
  ): Promise<boolean | null> {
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
   * ADR 0055, "Task restore", local cancel: Undo of a Move to Trash that never left this device.
   * When the task's latest queued change is a `delete` with no delivery attempt and no sync is in
   * flight in any tab, the `delete` is removed and the row is rebuilt from its server row and the
   * rest of the queue, in one transaction. Nothing is uploaded.
   *
   * Returns null when that does not hold, because the `delete` may have reached the server; the
   * caller then restores through the server instead. The sync lock is a Web Lock, so a Background
   * Sync drain (ADR 0057), which holds it for its whole run, keeps the `delete` too.
   *
   * Pages are its only callers, so it lives here, outside the engine the worker bundles.
   */
  async cancelUnsentDelete(taskId: string): Promise<PlannerTask | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return null;
    if (!this.projection.loaded) await this.reloadAll();
    let step: ReturnType<typeof committedTaskRowsStep> | undefined;
    const cancel = () =>
      this.enqueueProjection(async () => {
        const ownerId = this.options.ownerId;
        let applied: ReplicaCommittedWrite | null = null;
        let restored: SyncTask | null = null;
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
              const record = await tables.tasks.get(taskKey(ownerId, taskId));
              if (!record) return;
              const trashed = beforeQueuedDelete(
                taskId,
                record.serverTask,
                await tables.outbox.where("ownerId").equals(ownerId).toArray()
              );
              if (!trashed || (trashed.delete.attempts ?? 0) > 0) return;
              const { task, delete: latest } = trashed;
              if (!task) return;
              const next: ReplicaTaskRecord = { ...record, task };
              await tables.outbox.delete(taskKey(ownerId, latest.mutationId));
              await tables.tasks.put(next);
              const nextMeta = withTaskRowsStamp(meta);
              await tables.meta.put(nextMeta);
              restored = task;
              applied = {
                rows: new Map([[taskId, next]]),
                outboxDeleted: [latest.mutationId],
                meta: nextMeta,
                metaBefore: meta
              };
            }
          );
        } catch (error) {
          throw this.recordStorageWriteFailure(error);
        }
        this.recordStorageWriteSuccess();
        const committed = applied as ReplicaCommittedWrite | null;
        if (!committed) return null;
        this.applyCommittedWriteNow(committed);
        step = committedTaskRowsStep(committed);
        return restored as SyncTask | null;
      });
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    let restored: SyncTask | null;
    if (lockManager) {
      // Every tab syncs under this lock, and so does the Background Sync worker's drain: when it
      // is taken, a sync is in flight somewhere.
      restored = await lockManager.request(
        syncLockName(this.coordinationKey),
        { ifAvailable: true },
        async (lock) => (lock ? await cancel() : null)
      );
    } else {
      // Without locks, only an offline tab with no sync running can rule out an upload.
      if (this.isOnline() || this.syncActive() || this.syncPromise) return null;
      restored = await cancel();
    }
    if (!restored) return null;
    this.notifyChanged([taskId], false, step);
    return this.projection.task(taskId) ?? syncTaskToPlannerTask(restored);
  }

  /**
   * The tasks in Trash as this device shows them (ADR 0055, Track B step B4): the stored
   * `trashed-task` rows, and each task whose Move to Trash is queued here, as it was before that
   * move. Newest first, as the server orders Trash: by when each was moved there, then by ID.
   * Null while the replica cannot answer for the kind, because the server does not advertise
   * it, the stores are stale after a rollback, or its first snapshot has not completed; the Trash
   * view then keeps its server read.
   */
  async readTrash(): Promise<SyncTask[] | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized || this.purged) return null;
    const ownerId = this.options.ownerId;
    return await this.db.transaction(
      "r",
      [this.db.meta, this.db.tasks, this.db.outbox, this.db.trashedTasks],
      async (transaction) => {
        const tables = transactionTables(transaction);
        const meta = await this.boundMeta(tables);
        this.assertSessionFence(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
        if (!entityKindServed(meta, "trashed-task")) return null;
        const [stored, outbox] = await Promise.all([
          tables.trashedTasks.where("ownerId").equals(ownerId).toArray(),
          tables.outbox.where("ownerId").equals(ownerId).toArray()
        ]);
        const trash = new Map(
          stored.map(({ entity }) => [entity.task.id, { task: entity.task, at: entity.trashedAt }])
        );
        const deleted = new Set(
          outbox.flatMap(({ taskId, mutation }) => (mutation.kind === "delete" ? [taskId] : []))
        );
        for (const taskId of deleted) {
          const record = await tables.tasks.get(taskKey(ownerId, taskId));
          const trashed = beforeQueuedDelete(taskId, record?.serverTask ?? null, outbox);
          if (trashed?.task) {
            trash.set(taskId, { task: trashed.task, at: trashed.delete.createdAt });
          }
        }
        return [...trash.values()]
          .sort(
            (left, right) =>
              Date.parse(right.at) - Date.parse(left.at) ||
              left.task.id.localeCompare(right.task.id)
          )
          .map(({ task }) => task);
      }
    );
  }

  /**
   * ADR 0056, "Removal": cancels an attachment change that never left this device, under the same
   * lock and fallback as `cancelUnsentDelete`.
   * - `add-attachment` cancels a file never sent: its queued records and its file go in one
   *   transaction, and nothing is sent.
   * - `remove-attachment` is task details' Undo of a queued removal.
   *
   * Returns false when a record of the change may have reached the server, when a sync holds the
   * lock, or when none is queued.
   */
  async cancelUnsentAttachmentChange(
    taskId: string,
    attachmentId: string,
    kind: UnsentAttachmentChangeKind
  ): Promise<boolean> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return false;
    const ownerId = this.options.ownerId;
    const cancel = () =>
      this.enqueueProjection(() =>
        this.db.transaction(
          "rw",
          [this.db.outbox, this.db.attachmentBlobs, this.db.meta],
          async (transaction) => {
            const tables = transactionTables(transaction);
            this.assertActiveSession(
              await this.boundMeta(tables),
              await tables.meta.get(ACTIVE_REPLICA_META_KEY)
            );
            const records = (
              await tables.outbox.where("[ownerId+taskId]").equals([ownerId, taskId]).toArray()
            ).filter(
              ({ mutation }) =>
                "attachmentId" in mutation &&
                mutation.attachmentId === attachmentId &&
                (kind === "add-attachment" || mutation.kind === kind)
            );
            // A delivery attempt may have reached the server.
            if (records.length === 0 || records.some(({ attempts }) => (attempts ?? 0) > 0)) {
              return false;
            }
            await tables.outbox.bulkDelete(
              records.map(({ mutationId }) => taskKey(ownerId, mutationId))
            );
            if (kind === "add-attachment") {
              await tables.attachmentBlobs.delete([ownerId, attachmentId]);
            }
            return true;
          }
        )
      );
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    let cancelled: boolean;
    if (lockManager) {
      // Every tab syncs and uploads under this lock: when it is taken, a sync is in flight.
      cancelled = await lockManager.request(
        syncLockName(this.coordinationKey),
        { ifAvailable: true },
        async (lock) => (lock ? await cancel() : false)
      );
    } else {
      // Without locks, only an offline tab with no sync running can rule out an upload.
      if (this.isOnline() || this.syncActive() || this.syncPromise) return false;
      cancelled = await cancel();
    }
    if (!cancelled) return false;
    await this.refresh();
    this.notifyChanged([taskId]);
    return true;
  }
}

/**
 * Creates a replica for a page (Planner, Tasks, Quick Add, and the offline shells), whose Review
 * retries a conflicted change through `CONFLICT_RETRY_REBUILDERS`, and whose sync uploads the files
 * saved on this device while `add-attachment` is advertised (`followAttachmentUploads`), and
 * which queues entity changes parsed with `syncEntityMutationSchema`. The Background Sync drain
 * calls `createPlannerReplica` in `./replica` with `retryConflict: null` and
 * `parseEntityMutation: null` instead, so the worker leaves the rebuilders, the transfer, the
 * entity mutation schemas, and the page commands out.
 */
export function createPlannerPageReplica(options: PlannerPageReplicaOptions): PlannerReplica {
  const replica = new PlannerPageReplica({
    ...options,
    retryConflict: retryRegisteredConflict,
    parseEntityMutation: (input) => syncEntityMutationSchema.parse(input)
  });
  followAttachmentUploads(replica);
  return replica;
}

/**
 * {@link PlannerPageReplica.cancelUnsentAttachmentChange} for a page's replica; false for any other
 * replica, which never queues an attachment change.
 */
export function cancelUnsentAttachmentChange(
  replica: object,
  taskId: string,
  attachmentId: string,
  kind: UnsentAttachmentChangeKind
): Promise<boolean> {
  return replica instanceof PlannerPageReplica
    ? replica.cancelUnsentAttachmentChange(taskId, attachmentId, kind)
    : Promise.resolve(false);
}

/**
 * {@link PlannerPageReplica.cancelUnsentDelete} for a page's replica; null for any other replica,
 * which never queues a Move to Trash.
 */
export function cancelUnsentDelete(replica: object, taskId: string): Promise<PlannerTask | null> {
  return replica instanceof PlannerPageReplica
    ? replica.cancelUnsentDelete(taskId)
    : Promise.resolve(null);
}

function syncTaskToPlannerTask(task: SyncTask): PlannerTask {
  return syncTasksToPlannerTasks([task])[0] ?? plannerTaskFromSyncTask(task, 0);
}

/**
 * A task whose latest queued change is its Move to Trash, as it was before that move: its last
 * synced task with the rest of its queue, and the queued `delete`. Undefined when its latest
 * queued change is not its own `delete`.
 */
function beforeQueuedDelete(
  taskId: string,
  serverTask: SyncTask | null,
  outbox: readonly ReplicaOutboxRecord[]
): { task: SyncTask | null; delete: ReplicaOutboxRecord } | undefined {
  const touching = outbox
    .filter(({ mutation }) => queuedRowIds(mutation).includes(taskId))
    .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey));
  const latest = touching.at(-1);
  if (!latest || latest.taskId !== taskId || latest.mutation.kind !== "delete") return undefined;
  let task = serverTask;
  for (const pending of touching.slice(0, -1)) {
    task = applyQueuedToRow(task, pending.mutation, pending.createdAt, taskId);
  }
  return { task, delete: latest };
}

/**
 * {@link PlannerPageReplica.readTrash} for a page's replica, as Planner tasks; null for any other
 * replica, whose surfaces keep their server read.
 */
export async function readTrashOnDevice(replica: object): Promise<PlannerTask[] | null> {
  if (!(replica instanceof PlannerPageReplica)) return null;
  const trash = await replica.readTrash();
  if (!trash) return null;
  // The conversion orders tasks by placement; Trash keeps the read's order.
  const converted = new Map(syncTasksToPlannerTasks(trash).map((task) => [task.id, task]));
  return trash.flatMap(({ id }) => converted.get(id) ?? []);
}
