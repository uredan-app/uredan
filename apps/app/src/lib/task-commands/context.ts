import type { PlannerReplica } from "../planner-replica";
import { SYNC_MUTATION_GATES, type SyncMutationGates } from "../planner-sync-protocol";
import { taskCommandRoute, type TaskCommandRoute } from "./routing";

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
 * record the command writes or references (`taskRecordKey`, `entityRecordKey`). A kind that is
 * not queued runs online while the browser is online, whatever is queued (`taskCommandRoute`).
 */
export function commandRoute(
  context: TaskCommandContext,
  kind: string,
  records: readonly string[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  return taskCommandRoute(
    kind,
    { features: context.replica.getSnapshot().syncFeatures, online: context.online },
    records,
    gates
  );
}

/** Thrown by a command whose kind is not advertised, while the browser is offline. */
export class TaskCommandNeedsConnectionError extends Error {
  constructor(readonly kind: string) {
    super("This change needs a connection.");
    this.name = "TaskCommandNeedsConnectionError";
  }
}
