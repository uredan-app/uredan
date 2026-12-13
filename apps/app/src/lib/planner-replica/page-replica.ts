import { followAttachmentUploads } from "./attachment-transfer";
import { retryRegisteredConflict } from "./conflict-retry";
import {
  createPlannerReplica,
  type PlannerReplica,
  type PlannerReplicaSyncOptions
} from "./replica";

/** A page replica's options: Review's Retry is always the registered rebuilders. */
export type PlannerPageReplicaOptions = Omit<PlannerReplicaSyncOptions, "retryConflict">;

/**
 * Creates a replica for a page (Planner, Tasks, Quick Add, and the offline shells), whose Review
 * retries a conflicted change through `CONFLICT_RETRY_REBUILDERS`, and whose sync uploads the files
 * saved on this device while `add-attachment` is advertised (`followAttachmentUploads`). The
 * Background Sync drain calls `createPlannerReplica` in `./replica` with `retryConflict: null`
 * instead, so the worker leaves the rebuilders and the transfer out.
 */
export function createPlannerPageReplica(options: PlannerPageReplicaOptions): PlannerReplica {
  const replica = createPlannerReplica({ ...options, retryConflict: retryRegisteredConflict });
  followAttachmentUploads(replica);
  return replica;
}
