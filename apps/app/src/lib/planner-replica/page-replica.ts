import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";

import { followAttachmentUploads } from "./attachment-transfer";
import { retryRegisteredConflict } from "./conflict-retry";
import { PlannerReplica, type PlannerReplicaSyncOptions } from "./replica";
import { ACTIVE_REPLICA_META_KEY, syncLockName, transactionTables } from "./storage";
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
 * the engine the Background Sync worker bundles (ADR 0057 keeps the worker small).
 */
class PlannerPageReplica extends PlannerReplica {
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
