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
 * retries a conflicted change through `CONFLICT_RETRY_REBUILDERS`. The Background Sync drain
 * calls `createPlannerReplica` in `./replica` with `retryConflict: null` instead, so the worker
 * leaves the rebuilders out.
 */
export function createPlannerPageReplica(options: PlannerPageReplicaOptions): PlannerReplica {
  return createPlannerReplica({ ...options, retryConflict: retryRegisteredConflict });
}
