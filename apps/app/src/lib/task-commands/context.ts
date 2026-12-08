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

/** The route of a command kind under the replica's last feature advertisement. */
export function commandRoute(
  context: TaskCommandContext,
  kind: string,
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  return taskCommandRoute(
    kind,
    {
      features: context.replica.getSnapshot().syncFeatures,
      online: context.online
    },
    gates
  );
}

/** Thrown by a command that cannot run offline because its kind is not advertised. */
export class TaskCommandNeedsConnectionError extends Error {
  constructor(readonly kind: string) {
    super("This change needs a connection.");
    this.name = "TaskCommandNeedsConnectionError";
  }
}
