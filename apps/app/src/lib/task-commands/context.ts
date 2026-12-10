import type { PlannerReplica } from "../planner-replica";
import { SYNC_MUTATION_GATES, type SyncMutationGates } from "../planner-sync-protocol";
import { syncQueuedRecordKeys, taskCommandRoute, type TaskCommandRoute } from "./routing";

/**
 * What every shared task command receives (ADR 0055, LF-38): the tab's replica and whether the
 * browser is online. A command reads the catalog through `readProjectedEntities` (the server's
 * rows with this device's queued changes, or null while the kind is not served), validates
 * against local state, and commits through one `replica.write`. Focus, announcements, Undo
 * toasts, and layout stay in the components that call it.
 *
 * One module per command family lives beside this one; each track owns its files (see the
 * offline coverage plan): `capture`, `fields`, and `placement` (Track G), `catalog`, `trash`, and
 * `organization` (Track B), `status` and `labels` (Track C), `checklist` (Track D), and
 * `attachments` (Track E).
 */
export type TaskCommandReplica = Pick<
  PlannerReplica,
  "write" | "getSnapshot" | "readProjectedEntities"
>;

export type TaskCommandContext = {
  replica: TaskCommandReplica;
  online: boolean;
};

/**
 * The route of a command under the replica's last feature advertisement. `records` lists every
 * record the command writes or references (`taskRecordKey`, `entityRecordKey`): a closed kind
 * waits for their queued changes instead of overtaking them online.
 */
export function commandRoute(
  context: TaskCommandContext,
  kind: string,
  records: readonly string[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  const snapshot = context.replica.getSnapshot();
  return taskCommandRoute(
    kind,
    {
      features: snapshot.syncFeatures,
      online: context.online,
      queuedRecordKeys: syncQueuedRecordKeys(snapshot.queuedChanges, gates)
    },
    records,
    gates
  );
}

/**
 * Thrown by a command whose kind is not advertised, while it is offline or while queued changes
 * of a record it touches still wait to sync.
 */
export class TaskCommandNeedsConnectionError extends Error {
  constructor(readonly kind: string) {
    super("This change needs a connection.");
    this.name = "TaskCommandNeedsConnectionError";
  }
}
