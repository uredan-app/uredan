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
 * - `online`: today's online path, for a kind the server does not advertise.
 * - `needs-connection`: the existing "needs a connection" state. It is the route offline, and
 *   also online while changes of a record the command touches are still queued: a closed kind
 *   never takes the online path ahead of them, so a record's changes keep their order.
 *
 * A kind whose gate is closed is therefore never queued; one queued while it was open stays in
 * the outbox, and the server holds it until the gate opens again.
 */
export type TaskCommandRoute = "outbox" | "online" | "needs-connection";

export type TaskCommandRouteState = {
  features: SyncFeatures | null | undefined;
  online: boolean;
  /** The records queued changes write, as `syncQueuedRecordKeys` derives them. */
  queuedRecordKeys: ReadonlySet<string>;
};

export function taskCommandRoute(
  kind: string,
  state: TaskCommandRouteState,
  /** Every record the command writes or references, such as `task:<id>` and `list:<id>`. */
  records: readonly string[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  if (syncMutationKindQueueable(kind, state.features, gates)) return "outbox";
  if (records.some((key) => state.queuedRecordKeys.has(key))) return "needs-connection";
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
