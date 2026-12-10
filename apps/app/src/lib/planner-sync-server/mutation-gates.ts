import {
  openSyncMutationKinds,
  SYNC_MUTATION_GATES,
  switchedSyncMutationKinds,
  type SyncEntityKind,
  type SyncMutationGates
} from "../planner-sync-protocol";
import { enabledSyncEntityKinds } from "./entity-reads";

/**
 * The deployment switch for mutation kinds added after revision 2 (ADR 0055, "Rollout"). Each
 * is off until listed. A `mutation-switch` kind is on while listed; an `entity` kind also needs
 * its entity kind in `UREDAN_SYNC_ENTITY_KINDS`, so reads turn on before writes and each write
 * kind's turn-on is its own change. The revision-2 kinds are always on, so leaving this unset
 * changes nothing. Unknown tokens and revision-2 kinds are ignored here; the environment
 * contract rejects them before a deployment.
 */
export const SYNC_MUTATION_KINDS_VARIABLE = "UREDAN_SYNC_MUTATION_KINDS";

type Environment = Readonly<Record<string, string | undefined>>;

export function enabledSyncMutationKinds(
  environment: Environment = process.env,
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): string[] {
  const listed = new Set(
    (environment[SYNC_MUTATION_KINDS_VARIABLE] ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  );
  return switchedSyncMutationKinds(gates).filter((kind) => listed.has(kind));
}

/**
 * The mutation kinds this server advertises: every registered kind whose gate is open under its
 * own switches. The same switches decide which kinds `syncPlanner` leaves unsettled.
 */
export function advertisedSyncMutationKinds(
  switches: { mutationKinds: readonly string[]; entityKinds: readonly SyncEntityKind[] } = {
    mutationKinds: enabledSyncMutationKinds(),
    entityKinds: enabledSyncEntityKinds()
  },
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): string[] {
  return openSyncMutationKinds(switches, gates);
}
