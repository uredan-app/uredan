import { syncEntityMutationSchema } from "../planner-sync-protocol/entity-schemas";

import { followAttachmentUploads } from "./attachment-transfer";
import { retryRegisteredConflict } from "./conflict-retry";
import {
  createPlannerReplica,
  type PlannerReplica,
  type PlannerReplicaSyncOptions
} from "./replica";

/**
 * A page replica's options: Review's Retry is always the registered rebuilders, and entity
 * changes are always parsed with the registered schemas.
 */
export type PlannerPageReplicaOptions = Omit<
  PlannerReplicaSyncOptions,
  "retryConflict" | "parseEntityMutation"
>;

/**
 * Creates a replica for a page (Planner, Tasks, Quick Add, and the offline shells), whose Review
 * retries a conflicted change through `CONFLICT_RETRY_REBUILDERS`, and whose sync uploads the files
 * saved on this device while `add-attachment` is advertised (`followAttachmentUploads`), and
 * which queues entity changes parsed with `syncEntityMutationSchema`. The Background Sync drain
 * calls `createPlannerReplica` in `./replica` with `retryConflict: null` and
 * `parseEntityMutation: null` instead, so the worker leaves the rebuilders, the transfer, and the
 * entity mutation schemas out.
 */
export function createPlannerPageReplica(options: PlannerPageReplicaOptions): PlannerReplica {
  const replica = createPlannerReplica({
    ...options,
    retryConflict: retryRegisteredConflict,
    parseEntityMutation: (input) => syncEntityMutationSchema.parse(input)
  });
  followAttachmentUploads(replica);
  return replica;
}
