import { SYNC_MUTATION_KINDS, type SyncFeatures } from "../planner-sync-protocol";

/**
 * Where a task command runs now (ADR 0055, "Feature advertisement"):
 *
 * - `outbox`: a local replica write that syncs later. Every kind this build has always uploaded
 *   (`SYNC_MUTATION_KINDS`) qualifies; a newer kind only while the server advertises it.
 * - `online`: today's online path, for a kind the server does not advertise.
 * - `needs-connection`: the same command offline, which shows the existing "needs a
 *   connection" state.
 */
export type TaskCommandRoute = "outbox" | "online" | "needs-connection";

const ALWAYS_QUEUED = new Set<string>(SYNC_MUTATION_KINDS);

export function taskCommandRoute(
  kind: string,
  state: { features: SyncFeatures | null | undefined; online: boolean }
): TaskCommandRoute {
  if (ALWAYS_QUEUED.has(kind)) return "outbox";
  if (state.features?.mutationKinds.includes(kind)) return "outbox";
  return state.online ? "online" : "needs-connection";
}
