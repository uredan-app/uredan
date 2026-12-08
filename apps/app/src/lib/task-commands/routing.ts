import {
  SYNC_MUTATION_GATES,
  syncMutationKindAlwaysOpen,
  syncMutationKindOpen,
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
 * - `needs-connection`: the same command offline, which shows the existing "needs a
 *   connection" state.
 *
 * A kind whose gate is closed is therefore never queued; one queued while it was open stays in
 * the outbox, and the server leaves it unsettled until the gate opens again.
 */
export type TaskCommandRoute = "outbox" | "online" | "needs-connection";

export function taskCommandRoute(
  kind: string,
  state: { features: SyncFeatures | null | undefined; online: boolean },
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): TaskCommandRoute {
  if (syncMutationKindAlwaysOpen(kind, gates)) return "outbox";
  const features = state.features;
  if (features?.mutationKinds.includes(kind) && syncMutationKindOpen(kind, features, gates)) {
    return "outbox";
  }
  return state.online ? "online" : "needs-connection";
}
