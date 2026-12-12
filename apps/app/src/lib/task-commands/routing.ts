import {
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable,
  syncMutationRecordKeys,
  type SyncFeatures,
  type SyncMutationGates
} from "../planner-sync-protocol";

/**
 * Where a task command runs now (ADR 0055, "Feature advertisement"):
 *
 * - `outbox`: a local replica write that syncs later. Every revision-2 kind
 *   (`BASELINE_SYNC_MUTATION_KINDS`) qualifies; a later kind only while the server advertises it
 *   and its gate is open under that advertisement.
 * - `online`: today's online path, for any other kind while the browser is online, whatever is
 *   queued. The online command keeps its own behaviour, including how it treats the task's
 *   queued changes, so a kind that is not advertised changes nothing in production.
 * - `needs-connection`: the existing "needs a connection" state, offline.
 *
 * A kind whose gate is closed is therefore never queued; one queued while it was open stays in
 * the outbox, and the server holds it until the gate opens again.
 */
export type TaskCommandRoute = "outbox" | "online" | "needs-connection";

export type TaskCommandRouteState = {
  features: SyncFeatures | null | undefined;
  online: boolean;
};

export function taskCommandRoute(
  kind: string,
  state: TaskCommandRouteState,
  /**
   * Every record the command writes or references, such as `task:<id>` and `list:<id>`. The
   * route does not depend on them: the outbox keeps each record's changes in order, and an
   * online command treats queued changes as it always has.
   */
  _records: readonly string[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  if (syncMutationKindQueueable(kind, state.features, gates)) return "outbox";
  return state.online ? "online" : "needs-connection";
}

/** The records the queued changes write, including those their kinds' gates declare. */
export function syncQueuedRecordKeys(
  queued: readonly { mutation: object }[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): Set<string> {
  const keys = new Set<string>();
  for (const { mutation } of queued) {
    for (const key of syncMutationRecordKeys(mutation as Record<string, unknown>, gates)) {
      keys.add(key);
    }
  }
  return keys;
}
