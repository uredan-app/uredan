import { parseCalendarEventsResponse } from "../calendar-events-client";
import type { PlannerTask } from "../planner";
import {
  SYNC_MUTATION_GATES,
  syncEntityMutationKey,
  type SyncEntityMutation,
  type SyncTask
} from "../planner-sync-protocol";
import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";
import {
  nameCollision,
  rebasedOwnRename,
  renameRefusal,
  renamedCreate,
  renamedCreateOrderKey,
  repointedLabelReferences,
  takenNameCreate,
  TakenNameResolutionError,
  type NameCollision,
  type NameCollisionEntity,
  type TakenNameCreate
} from "../planner-sync-protocol/entity-name-collision";
import { syncMutationKindQueueable } from "../planner-sync-protocol/gates";
import { labelRetryLabels } from "../planner-sync-protocol/label-retry";
import { savedViewRetryViews } from "../planner-sync-protocol/saved-view-retry";

import { rebuildRowAfterAttachmentChange } from "./attachment-blobs";
import { createAttachmentTransfer, followAttachmentUploads } from "./attachment-transfer";
import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
import { retryRegisteredConflict } from "./conflict-retry";
import { readEntities } from "./entities";
import { heldOutboxRecords } from "./entity-dependencies";
import { entityKindServed, projectEntities } from "./entity-projection";
import {
  applyQueuedToRow,
  queuedFields,
  queuedRowIds,
  storedEntityMutationTitle
} from "./queued-mutations";
import { rebuildRowsFromQueue, usesAnyRow, writtenRowIds } from "./queued-row-rebuild";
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
  outboxEntityKey,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  PlannerReplicaClosedKindError,
  replicaEntityStoreTables,
  syncLockName,
  taskRowsKey,
  transactionTables,
  type PlannerReplicaCalendarEventRange,
  type PlannerReplicaCalendarEventRangeInput,
  type PlannerReplicaConflict,
  type ReplicaCalendarEventRangeRecord,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord,
  type ReplicaTaskRecord,
  type ReplicaTransactionTables,
  withTaskRowsStamp
} from "./storage";
import {
  nextSequence,
  plannerTaskFromSyncTask,
  sequenceKey,
  syncTasksToPlannerTasks,
  taskKey
} from "./task-materialization";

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

/** A checklist item's queued removal, which task details' Undo cancels while it is unsent. */
export type UnsentChecklistRemove = { parentId: string; childTaskId: string; mutationId: string };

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
    const ran = await this.underSyncLock(
      cancel,
      lockWaitMs,
      // Without locks, only an offline tab with no sync running can rule out an upload.
      () => !this.isOnline() && !this.syncActive() && !this.syncPromise
    );
    // The lock was still held when the wait ran out, or it could not be ruled out without
    // locks; the `delete` stays.
    const restored = ran === null ? null : ran.value;
    if (!restored) return null;
    this.notifyChanged([taskId], false, step);
    return this.projection.task(taskId) ?? syncTaskToPlannerTask(restored);
  }

  /**
   * Runs `run` under the sync lock, which every tab and the Background Sync worker's drain sync
   * under, so it is ordered after any sync in flight and no sync reads the queue halfway through
   * it. Null when the lock was still held after `lockWaitMs`. Without Web Locks, `run` runs only
   * when `withoutLocks` says nothing else can be syncing.
   */
  private async underSyncLock<T>(
    run: () => Promise<T>,
    lockWaitMs: number,
    withoutLocks: () => boolean
  ): Promise<{ value: T } | null> {
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!lockManager) return withoutLocks() ? { value: await run() } : null;
    const waited = new AbortController();
    const timer = setTimeout(() => waited.abort(), lockWaitMs);
    try {
      return await lockManager.request(
        syncLockName(this.coordinationKey),
        { signal: waited.signal },
        async () => {
          clearTimeout(timer);
          return { value: await run() };
        }
      );
    } catch (error) {
      if (waited.signal.aborted && error instanceof DOMException && error.name === "AbortError") {
        return null;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Use existing for a label or saved-view create the server refused because its name is taken
   * (ADR 0055, Track B step B3b): the changes that wait for it name `existingId` instead, keep
   * their place in the queue, and sync in their original order; the new entity's own edits are
   * set aside, where Restore to queue keeps them; and the refused create leaves Review. The match
   * is checked again inside the write, over this device's catalog then.
   *
   * It runs under the sync lock: a sync reads the queue and the conflicts in two reads, so a
   * sync between them could upload the waiting changes before they were pointed at `existingId`.
   */
  async useExistingEntity(
    mutationId: string,
    existingId: string,
    { lockWaitMs = UNSENT_DELETE_LOCK_WAIT_MS }: { lockWaitMs?: number } = {}
  ): Promise<void> {
    await this.resolveTakenName(mutationId, lockWaitMs, async (tables, refused) => {
      const { create, collision, outbox, held, meta } = refused;
      if (collision?.kind !== "usable" || collision.existing.id !== existingId) {
        throw new TakenNameResolutionError(changedSinceReview(create));
      }
      const ownerId = this.options.ownerId;
      const ownKey = `${entityKindOf(create)}:${create.entityId}`;
      const target = { id: collision.existing.id, name: collision.existing.name };
      const setAside: ReplicaOutboxRecord[] = [];
      const rewritten = new Map<string, ReplicaOutboxRecord>();
      for (const record of outbox) {
        if (!held.get(record.mutationId)?.includes(mutationId)) continue;
        if (outboxEntityKey(record) === ownKey) {
          setAside.push(record);
          continue;
        }
        // Only labels are named by other changes; a saved view's own edits are all it holds.
        if (create.kind !== "label-create") continue;
        const next = repointedLabelReferences(
          record.mutation as unknown as Record<string, unknown>,
          create.entityId,
          target
        );
        if (next) {
          rewritten.set(record.mutationId, {
            ...record,
            mutation: next as unknown as ReplicaOutboxRecord["mutation"]
          });
        }
      }
      for (const record of setAside) {
        await tables.conflicts.put({
          ownerId,
          mutationId: record.mutationId,
          taskId: record.taskId,
          entityKey: outboxEntityKey(record),
          mutation: record.mutation,
          status: "paused",
          reason: "set-aside",
          fields: queuedFields(record.mutation),
          taskTitle: await storedEntityMutationTitle(
            tables,
            ownerId,
            record.mutation as unknown as SyncEntityMutation
          ),
          localTask: null,
          serverTask: null,
          createdAt: this.now(),
          queuedRecord: record
        });
        await tables.outbox.delete(taskKey(ownerId, record.mutationId));
      }
      for (const record of rewritten.values()) await tables.outbox.put(record);
      await tables.conflicts.delete(taskKey(ownerId, mutationId));
      const rowIds = writtenRowIds([...setAside, ...rewritten.values()]);
      if (rowIds.size === 0) return;
      const remaining = outbox
        .filter((record) => !setAside.includes(record))
        .map((record) => rewritten.get(record.mutationId) ?? record);
      await rebuildRowsFromQueue(tables, ownerId, rowIds, remaining);
      await tables.meta.put(withTaskRowsStamp(meta));
    });
  }

  /**
   * Rename for a label or saved-view create the server refused because its name is taken (ADR
   * 0055, Track B step B3b): the same create, with the same entity ID and `name`, queued again as
   * a new mutation with a new client sequence. It takes the last free queue position before the
   * first change that waits for it, so it uploads ahead of them whatever another tab queued
   * since; a queued rename of the new entity that expected the refused name expects `name`. A
   * name the server would refuse saves nothing and says why (`field` "name").
   *
   * A create refused for its identity rather than its name is never renamed, so a renamed create
   * that is refused again for its identity leaves only Discard.
   */
  async renameRefusedCreate(
    mutationId: string,
    name: string,
    { lockWaitMs = UNSENT_DELETE_LOCK_WAIT_MS }: { lockWaitMs?: number } = {}
  ): Promise<void> {
    await this.resolveTakenName(mutationId, lockWaitMs, async (tables, refused) => {
      const { create, collision, catalog, outbox, held, conflicts, meta, conflict } = refused;
      if (!collision) throw new TakenNameResolutionError(changedSinceReview(create));
      const refusal = renameRefusal(create, name, catalog);
      if (refusal) throw new TakenNameResolutionError(refusal, "name");
      if (!syncMutationKindQueueable(create.kind, meta.syncFeatures, SYNC_MUTATION_GATES)) {
        throw new PlannerReplicaClosedKindError(create.kind);
      }
      const ownerId = this.options.ownerId;
      const waiting = outbox
        .filter(({ mutationId: id }) => held.get(id)?.includes(mutationId))
        .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey));
      const taken = new Set([
        ...outbox.map(({ sequenceKey }) => sequenceKey),
        ...conflicts.flatMap(({ queuedRecord }) => (queuedRecord ? [queuedRecord.sequenceKey] : []))
      ]);
      const sequence = nextSequence(meta.clientSequence);
      const mutation = this.parseEntityMutation({
        ...renamedCreate(conflict.mutation as unknown as Record<string, unknown>, name),
        mutationId: this.newMutationId(),
        clientSequence: sequence
      });
      await tables.outbox.put({
        ownerId,
        mutationId: mutation.mutationId,
        taskId: mutation.entityId,
        entityKey: syncEntityMutationKey(mutation),
        sequenceKey: renamedCreateOrderKey(
          waiting[0]?.sequenceKey ?? null,
          taken,
          sequenceKey(sequence)
        ),
        mutation,
        createdAt: this.now(),
        attempts: 0
      });
      for (const record of waiting) {
        const rebased = rebasedOwnRename(
          record.mutation as unknown as Record<string, unknown>,
          create,
          name
        );
        if (rebased) {
          await tables.outbox.put({
            ...record,
            mutation: rebased as unknown as ReplicaOutboxRecord["mutation"]
          });
        }
      }
      await tables.conflicts.delete(taskKey(ownerId, mutationId));
      await tables.meta.put(withTaskRowsStamp({ ...meta, clientSequence: sequence }));
    });
  }

  /**
   * Reads a refused label or saved-view create and this device's catalog and queue inside one
   * write under the sync lock, and runs `apply` there. Refuses a create that is no longer refused
   * for a taken name, and a write the lock or the browser cannot make safe.
   */
  private async resolveTakenName(
    mutationId: string,
    lockWaitMs: number,
    apply: (tables: ReplicaTransactionTables, refused: RefusedCreate) => Promise<void>
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) throw new Error("Planner replica has not been initialized.");
    if (!this.projection.loaded) await this.reloadAll();
    const write = () =>
      this.enqueueProjection(async () => {
        try {
          await this.db.transaction(
            "rw",
            [
              this.db.tasks,
              this.db.outbox,
              this.db.conflicts,
              this.db.meta,
              ...replicaEntityStoreTables(this.db)
            ],
            async (transaction) => {
              const tables = transactionTables(transaction);
              const ownerId = this.options.ownerId;
              const meta = await this.boundMeta(tables);
              this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
              this.assertWritable(meta);
              const conflict = await tables.conflicts.get(taskKey(ownerId, mutationId));
              const create =
                conflict?.status === "conflict" && conflict.reason === "already-exists"
                  ? takenNameCreate(conflict.mutation)
                  : null;
              if (!conflict || !create) {
                throw new TakenNameResolutionError(
                  "This change was already resolved. Check Review again."
                );
              }
              const [outbox, conflicts] = await Promise.all([
                tables.outbox.where("ownerId").equals(ownerId).toArray(),
                tables.conflicts.where("ownerId").equals(ownerId).toArray()
              ]);
              const catalog = await this.collisionCatalog(tables, create, outbox);
              await apply(tables, {
                conflict,
                create,
                catalog,
                collision: nameCollision(create, catalog),
                outbox,
                conflicts,
                held: heldOutboxRecords(outbox, conflicts),
                meta
              });
            }
          );
        } catch (error) {
          if (error instanceof TakenNameResolutionError) throw error;
          throw this.recordStorageWriteFailure(error);
        }
        this.recordStorageWriteSuccess();
      });
    const ran = await this.underSyncLock(write, lockWaitMs, () => false);
    if (ran === null) {
      throw new TakenNameResolutionError(
        typeof navigator !== "undefined" && "locks" in navigator
          ? "Another tab is still syncing. Try again in a moment."
          : "This browser cannot safely coordinate queue recovery."
      );
    }
    // The queue and the rows changed outside the projection's incremental path.
    await this.reloadAll();
    this.notifyChanged(null);
  }

  /** The labels or saved views this device shows inside a write, as the collision rules read them. */
  private async collisionCatalog(
    tables: ReplicaTransactionTables,
    create: TakenNameCreate,
    outbox: readonly ReplicaOutboxRecord[]
  ): Promise<NameCollisionEntity[]> {
    const ownerId = this.options.ownerId;
    if (create.kind === "label-create") {
      const stored = await readEntities(tables, ownerId, "label");
      return [...labelRetryLabels(projectEntities("label", stored, outbox)).values()];
    }
    const stored = await readEntities(tables, ownerId, "saved-view");
    return [...savedViewRetryViews(projectEntities("saved-view", stored, outbox)).values()];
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
   * ADR 0034, 2026-11-08 amendment, "Remove a child (to Trash) and its Undo": Undo of a checklist
   * item's removal that never left this device. The `checklist-remove` is dropped, and the parent
   * and child rows are rebuilt from their server rows and the rest of the queue, in one
   * transaction: the item is back in its place and the child out of Trash. Nothing is uploaded.
   *
   * It cancels only the removal `mutationId` names, and only while that removal has no delivery
   * attempt and is the newest queued change of the parent and the child, with no later change
   * naming the child. Like `cancelUnsentDelete`, it runs under the sync lock and waits up to
   * `lockWaitMs` for a sync in flight, then decides from what that sync left.
   *
   * Returns the parent, or null when the removal may have reached the server, is no longer
   * queued, has a later change that depends on it, or no sync let go of the lock in time. The
   * caller then queues `checklist-restore`, as before. Pages are its only callers, so it lives
   * here, outside the engine the worker bundles.
   */
  async cancelUnsentChecklistRemove(
    removal: UnsentChecklistRemove,
    { lockWaitMs = UNSENT_DELETE_LOCK_WAIT_MS }: { lockWaitMs?: number } = {}
  ): Promise<PlannerTask | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return null;
    if (!this.projection.loaded) await this.reloadAll();
    let committed: ReplicaCommittedWrite | null = null;
    const cancel = () =>
      this.enqueueProjection(async () => {
        const ownerId = this.options.ownerId;
        let applied: ReplicaCommittedWrite | null = null;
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
              const outbox = await tables.outbox.where("ownerId").equals(ownerId).toArray();
              const cancellable = cancellableChecklistRemove(removal, outbox);
              if (!cancellable) return;
              await tables.outbox.delete(taskKey(ownerId, removal.mutationId));
              const rows = await rebuildRowsWithoutRecord(
                tables,
                ownerId,
                cancellable.rowIds,
                cancellable.remaining
              );
              const nextMeta = withTaskRowsStamp(meta);
              await tables.meta.put(nextMeta);
              applied = {
                rows,
                outboxDeleted: [removal.mutationId],
                meta: nextMeta,
                metaBefore: meta
              };
            }
          );
        } catch (error) {
          throw this.recordStorageWriteFailure(error);
        }
        this.recordStorageWriteSuccess();
        const write = applied as ReplicaCommittedWrite | null;
        if (write) this.applyCommittedWriteNow(write);
        committed = write;
      });
    const ran = await this.underSyncLock(
      cancel,
      lockWaitMs,
      // Without locks, only an offline tab with no sync running can rule out an upload.
      () => !this.isOnline() && !this.syncActive() && !this.syncPromise
    );
    const write = committed as ReplicaCommittedWrite | null;
    if (ran === null || !write) return null;
    // Peers reread the rebuilt rows through the usual channel.
    this.notifyChanged(write.rows.keys(), false, committedTaskRowsStep(write));
    const parent = write.rows.get(removal.parentId)?.task;
    return (
      this.projection.task(removal.parentId) ?? (parent ? syncTaskToPlannerTask(parent) : null)
    );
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

/**
 * {@link PlannerPageReplica.cancelUnsentChecklistRemove} for a page's replica; null for any other
 * replica, which never queues a checklist change.
 */
export function cancelUnsentChecklistRemove(
  replica: object,
  removal: UnsentChecklistRemove,
  options?: { lockWaitMs?: number }
): Promise<PlannerTask | null> {
  return replica instanceof PlannerPageReplica
    ? replica.cancelUnsentChecklistRemove(removal, options)
    : Promise.resolve(null);
}

/**
 * {@link PlannerPageReplica.useExistingEntity} for a page's replica. Any other replica never
 * reaches Review, so it refuses.
 */
export function useExistingEntity(
  replica: object,
  mutationId: string,
  existingId: string,
  options?: { lockWaitMs?: number }
): Promise<void> {
  return replica instanceof PlannerPageReplica
    ? replica.useExistingEntity(mutationId, existingId, options)
    : Promise.reject(new Error("Only a page's replica resolves a taken name."));
}

/**
 * {@link PlannerPageReplica.renameRefusedCreate} for a page's replica. Any other replica never
 * reaches Review, so it refuses.
 */
export function renameRefusedCreate(
  replica: object,
  mutationId: string,
  name: string,
  options?: { lockWaitMs?: number }
): Promise<void> {
  return replica instanceof PlannerPageReplica
    ? replica.renameRefusedCreate(mutationId, name, options)
    : Promise.reject(new Error("Only a page's replica resolves a taken name."));
}

/** What `resolveTakenName` reads for Use existing and Rename, inside their write. */
type RefusedCreate = {
  conflict: PlannerReplicaConflict;
  create: TakenNameCreate;
  catalog: NameCollisionEntity[];
  collision: NameCollision | null;
  outbox: ReplicaOutboxRecord[];
  conflicts: PlannerReplicaConflict[];
  held: Map<string, readonly string[]>;
  meta: ReplicaMetaRecord;
};

function entityKindOf(create: TakenNameCreate): "label" | "saved-view" {
  return create.kind === "label-create" ? "label" : "saved-view";
}

function changedSinceReview(create: TakenNameCreate): string {
  return `Your ${create.kind === "label-create" ? "labels" : "saved views"} changed since Review opened. Check this change again.`;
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
 * The removal {@link PlannerPageReplica.cancelUnsentChecklistRemove} may cancel, with the rows it
 * wrote and the queue without it: queued, never sent, the newest change of every row it wrote, and
 * named by no later change. A later change of the parent or the child was made over the removal,
 * and a later change naming the child, such as its restore from Trash, depends on it.
 */
function cancellableChecklistRemove(
  removal: UnsentChecklistRemove,
  outbox: readonly ReplicaOutboxRecord[]
): { rowIds: Set<string>; remaining: ReplicaOutboxRecord[] } | null {
  const record = outbox.find(({ mutationId }) => mutationId === removal.mutationId);
  // A delivery attempt may have reached the server.
  if (!record || (record.attempts ?? 0) > 0) return null;
  const { mutation } = record;
  if (
    mutation.kind !== "checklist-remove" ||
    record.taskId !== removal.parentId ||
    mutation.childTaskId !== removal.childTaskId
  ) {
    return null;
  }
  const rowIds = writtenRowIds([record]);
  rowIds.add(removal.parentId);
  rowIds.add(removal.childTaskId);
  const dependent = outbox.some(
    (pending) =>
      pending.sequenceKey.localeCompare(record.sequenceKey) > 0 &&
      (usesAnyRow(pending, rowIds) ||
        JSON.stringify(pending.mutation).includes(mutation.childTaskId))
  );
  if (dependent) return null;
  return { rowIds, remaining: outbox.filter((pending) => pending !== record) };
}

/**
 * Rebuilds rows from their server rows and the queued records that still write them, in queue
 * order, as `rebuildRowsFromQueue` does, and also a row with no stored record: a child created on
 * this device and then removed exists only through its queue. A row left with neither a server
 * nor a local task is deleted. Returns every row it wrote, null for a deleted one.
 */
async function rebuildRowsWithoutRecord(
  tables: ReplicaTransactionTables,
  ownerId: string,
  rowIds: ReadonlySet<string>,
  outbox: readonly ReplicaOutboxRecord[]
): Promise<Map<string, ReplicaTaskRecord | null>> {
  const ids = [...rowIds];
  const stored = await tables.tasks.bulkGet(ids.map((id) => taskKey(ownerId, id)));
  const queued = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  const rows = new Map<string, ReplicaTaskRecord | null>();
  for (const [index, id] of ids.entries()) {
    const record = stored[index] ?? { ownerId, id, serverTask: null, task: null };
    let task = record.serverTask;
    for (const pending of queued) {
      if (queuedRowIds(pending.mutation).includes(id)) {
        task = applyQueuedToRow(task, pending.mutation, pending.createdAt, id);
      }
    }
    const next: ReplicaTaskRecord = { ...record, task };
    if (next.task || next.serverTask) {
      await tables.tasks.put(next);
      rows.set(id, next);
    } else if (stored[index]) {
      await tables.tasks.delete(taskKey(ownerId, id));
      rows.set(id, null);
    }
  }
  return rows;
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
