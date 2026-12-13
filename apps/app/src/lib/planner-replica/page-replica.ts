import { parseCalendarEventsResponse } from "../calendar-events-client";
import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";

import { followAttachmentUploads } from "./attachment-transfer";
import {
  assertCalendarEventRange,
  calendarEventRangeKey,
  calendarProjectionEpoch,
  reconcileCalendarProjectionEpochMeta
} from "./calendar-cache";
import { retryRegisteredConflict } from "./conflict-retry";
import { PlannerReplica, type PlannerReplicaSyncOptions } from "./replica";
import {
  ACTIVE_REPLICA_META_KEY,
  CALENDAR_EVENT_RETENTION_MILLISECONDS,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  syncLockName,
  transactionTables,
  type PlannerReplicaCalendarEventRange,
  type PlannerReplicaCalendarEventRangeInput,
  type ReplicaCalendarEventRangeRecord
} from "./storage";
import { taskKey } from "./task-materialization";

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
