import { renameRefusedCreate, useExistingEntity } from "../planner-replica/page-replica";
import type { TakenNameDecision } from "../planner-sync-protocol/entity-name-collision";

/**
 * Review's Use existing and Rename for a label or saved-view create the server refused because
 * its name is taken (ADR 0055; Track B step B3b). Both save on this device only, then the caller
 * syncs. A refusal is a `TakenNameResolutionError` whose message Review shows.
 */
export async function resolveTakenName(
  replica: object,
  conflict: { mutationId: string },
  decision: TakenNameDecision
): Promise<void> {
  if (decision.action === "use-existing") {
    await useExistingEntity(replica, conflict.mutationId, decision.existingId);
  } else {
    await renameRefusedCreate(replica, conflict.mutationId, decision.name);
  }
}
