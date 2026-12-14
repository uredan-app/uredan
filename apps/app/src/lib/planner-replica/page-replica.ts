import { parseCalendarEventsResponse } from "../calendar-events-client";
import type { PlannerTask } from "../planner";
import type { SyncTask } from "../planner-sync-protocol";
import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";

import { rebuildRowAfterAttachmentChange } from "./attachment-blobs";
import { createAttachmentTransfer, followAttachmentUploads } from "./attachment-transfer";
import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
import { retryRegisteredConflict } from "./conflict-retry";
import { entityKindServed } from "./entity-projection";
import { applyQueuedToRow, queuedRowIds } from "./queued-mutations";
import {
  PlannerReplica,
  type PlannerReplicaAttachmentTransfer,
  type PlannerReplicaSyncOptions
} from "./replica";
import type { PlannerReplicaWrite } from "./task-operations";
import {
  committedTaskRowsStep,
  type ReplicaCommittedWrite,
  type ReplicaTaskRowsStep
} from "./replica-base";
import {
  ACTIVE_REPLICA_META_KEY,
  CALENDAR_EVENT_RETENTION_MILLISECONDS,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  syncLockName,
  taskRowsKey,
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

/**
 * How long Undo's local cancel waits for a sync in flight before it restores through the server
 * instead: the Background Sync drain's per-request timeout, so a sync that uploads one batch
 * lets go in time. A page sync has no deadline of its own, and a drain holds the lock for up to
 * 30 seconds, longer than Undo should wait.
 */
export const UNSENT_DELETE_LOCK_WAIT_MS = 10_000;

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
   * When the task's latest queued change is a `delete` with no delivery attempt, the `delete` is
   * removed and the row is rebuilt from its server row and the rest of the queue, in one
   * transaction. Nothing is uploaded.
   *
   * It runs under the sync lock, a Web Lock every tab and the Background Sync drain (ADR 0057)
   * sync under. While a sync holds it, the cancel waits, up to `lockWaitMs`, so it never races an
   * upload: it decides once that sync has finished, from whether that sync sent the `delete`.
   *
   * Returns null when the `delete` may have reached the server, or when no sync let go of the lock
   * in time; the caller then restores through the server instead.
   *
   * Pages are its only callers, so it lives here, outside the engine the worker bundles.
   */
  async cancelUnsentDelete(
    taskId: string,
    { lockWaitMs = UNSENT_DELETE_LOCK_WAIT_MS }: { lockWaitMs?: number } = {}
  ): Promise<PlannerTask | null> {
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
              // A task the server has never returned to this device has no stored row once it
              // is in Trash: one created here, or restored here from the server's Trash. Its
              // queue still rebuilds it.
              const record = (await tables.tasks.get(taskKey(ownerId, taskId))) ?? {
                ownerId,
                id: taskId,
                serverTask: null,
                task: null
              };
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
      // Every tab syncs under this lock, and so does the Background Sync worker's drain. Waiting
      // for it orders the cancel after any sync in flight.
      const waited = new AbortController();
      const timer = setTimeout(() => waited.abort(), lockWaitMs);
      try {
        restored = await lockManager.request(
          syncLockName(this.coordinationKey),
          { signal: waited.signal },
          async () => {
            clearTimeout(timer);
            return await cancel();
          }
        );
      } catch (error) {
        // The lock was still held when the wait ran out; the `delete` stays.
        if (waited.signal.aborted && error instanceof DOMException && error.name === "AbortError") {
          return null;
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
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
   * `trashed-task` rows, less the tasks this device shows as active (a `restore` queued here, or
   * applied before the pull caught up), and each task whose Move to Trash is queued here, as it
   * was before that move. Newest first, as the server orders Trash: by when each was moved
   * there, then by ID.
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
        // A task this device shows as active is not in its Trash: its `restore` is queued here,
        // or was applied before the pull that removes its Trash row. A later queued `delete`
        // puts it back below.
        const rows = await tables.tasks.bulkGet(
          stored.map(({ entity }) => taskKey(ownerId, entity.task.id))
        );
        const trash = new Map(
          stored.flatMap(({ entity }, index) =>
            rows[index]?.task
              ? []
              : [[entity.task.id, { task: entity.task, at: entity.trashedAt }] as const]
          )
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
    // The rebuilt row's step, for this tab's reread and for peers.
    const steps: ReplicaTaskRowsStep[] = [];
    const cancel = async () => {
      const cancelling = this.enqueueProjection(() =>
        this.db.transaction(
          "rw",
          [this.db.outbox, this.db.attachmentBlobs, this.db.tasks, this.db.meta],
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
            // The change projected the card's preview, which now follows what is left.
            const step = await rebuildRowAfterAttachmentChange(tables, ownerId, taskId);
            if (step) steps.push(step);
            return true;
          }
        )
      );
      // The row is reread right behind the cancel, with the queue, so no reread of the queue
      // alone can show the change gone while this tab's row still reflects it (with a peer
      // channel, a refresh rereads only the queue). The steps are read once the cancel has run.
      const [cancelled] = await Promise.all([cancelling, this.reloadRows([taskId], steps)]);
      return cancelled;
    };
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
    this.notifyChanged([taskId], false, steps[0]);
    return true;
  }

  /**
   * ADR 0056: Review's Discard of a refused file. It is the base's discard, but the write runs in
   * the projection queue with the task's row reread right behind it, with the queue and Review.
   * During the upload run that refused the file, a tab's row can still name it as the card's
   * preview (`rereadRowsAfter`). Once the file has left Review the card would ask the server for
   * it, so no reread of the queue alone may be published in between. Other discards, and every
   * Retry, are the base's. Pages are the only callers, so this stays out of the worker.
   */
  override async resolveConflict(
    mutationId: string,
    action: "discard" | "retry"
  ): Promise<boolean> {
    const ownerId = this.options.ownerId;
    const conflict =
      action === "discard" ? await this.db.conflicts.get(taskKey(ownerId, mutationId)) : undefined;
    if (!conflict || conflict.mutation.kind !== "add-attachment" || conflict.status === "paused") {
      return super.resolveConflict(mutationId, action);
    }
    const { attachmentId } = conflict.mutation;
    const discarding = this.enqueueProjection(() =>
      this.db.transaction(
        "rw",
        [this.db.conflicts, this.db.outbox, this.db.attachmentBlobs],
        async () => {
          // As the base: the file goes with the add unless a Retry in another tab has queued the
          // add again, checked and deleted in one transaction.
          const queued = await this.db.outbox
            .where("[ownerId+taskId]")
            .equals([ownerId, conflict.taskId])
            .toArray();
          if (
            !queued.some(
              ({ mutation }) => "attachmentId" in mutation && mutation.attachmentId === attachmentId
            )
          ) {
            await this.db.attachmentBlobs.delete([ownerId, attachmentId]);
          }
          await this.db.conflicts.delete(taskKey(ownerId, mutationId));
        }
      )
    );
    await Promise.all([discarding, this.reloadRows([conflict.taskId])]);
    // As the base, which rereads every row when no channel names other tabs' changes.
    await this.refresh();
    this.notifyChanged([conflict.taskId]);
    return true;
  }

  /**
   * The upload transfer, followed by a reread of every row when its run wrote task rows (ADR
   * 0056). A refused upload's add leaves the queue in the transfer's own write, which rebuilds the
   * task's row without that file as the card's preview (`moveRefusedAttachmentAdd`), and the
   * sync's closing refresh rereads only the queue. Other tabs are told to reread too. A refusal is
   * rare, so the whole reread costs little.
   */
  rereadRowsAfter(transfer: PlannerReplicaAttachmentTransfer): PlannerReplicaAttachmentTransfer {
    return async (context) => {
      const rowsKey = () =>
        context.read([], async (tables) => {
          const meta = await tables.meta.get(context.ownerId);
          return meta ? taskRowsKey(meta) : null;
        });
      const before = await rowsKey();
      try {
        await transfer(context);
      } finally {
        const after = await rowsKey().catch(() => before);
        if (after !== before) {
          await this.reloadAll().catch(() => undefined);
          this.notifyChanged(null);
        }
      }
    };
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
  followAttachmentUploads(replica, replica.rereadRowsAfter(createAttachmentTransfer()));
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
export function cancelUnsentDelete(
  replica: object,
  taskId: string,
  options?: { lockWaitMs?: number }
): Promise<PlannerTask | null> {
  return replica instanceof PlannerPageReplica
    ? replica.cancelUnsentDelete(taskId, options)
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

/**
 * Inside a replica write, a task in Trash as the server last sent it (ADR 0055, Track B step B4):
 * its stored `trashed-task` row and that row's revision. B4b's queued `restore` and a file added to
 * a task in Trash (ADR 0056) read it; only pages do, so it lives here, outside the worker.
 *
 * Null for a task not in Trash on the server, and while the replica cannot answer for the kind (it
 * is not advertised, the stores are stale, or its first snapshot has not completed). A task
 * trashed only by a `delete` queued here is not in it: `write.get` returns null for that task, as
 * for any task in Trash.
 */
export async function readTrashedTask(
  write: PlannerReplicaWrite,
  taskId: string
): Promise<{ task: SyncTask; revision: string } | null> {
  if (!entityKindServed(write.meta, "trashed-task")) return null;
  const stored = await write.readStoredTrashedTask(taskId);
  return stored ? { task: stored.entity.task, revision: stored.revision } : null;
}
