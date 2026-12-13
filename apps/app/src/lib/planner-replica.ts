/**
 * Compatibility facade for the offline Planner replica.
 *
 * Existing browser callers intentionally import this module while the implementation is
 * organized by storage, namespace, projection, calendar, session, and replica-controller
 * responsibilities below `./planner-replica/`.
 */
export {
  PlannerReplicaStorageError,
  type PlannerReplicaStorageFailureCode
} from "./planner-replica/durability";
export { migratePlannerReplicaNamespace } from "./planner-replica/namespace";
import { createPlannerPageReplica } from "./planner-replica/page-replica";

export {
  createPlannerPageReplica,
  type PlannerPageReplicaOptions
} from "./planner-replica/page-replica";

/**
 * `createPlannerPageReplica` under the name page callers have always imported: a replica whose
 * Review retries conflicts through the registered rebuilders. It is not `createPlannerReplica`
 * in `./planner-replica/replica`, which takes `retryConflict` from its caller and serves the
 * Background Sync drain alone, with `retryConflict: null`.
 */
export const createPlannerReplica = createPlannerPageReplica;
export {
  PlannerReplica,
  PlannerSyncLeaderError,
  type PlannerReplicaSyncAttempt,
  type PlannerReplicaSyncOptions,
  type PlannerReplicaSyncRequestOptions
} from "./planner-replica/replica";
export type {
  PlannerReplicaMutationInput,
  PlannerReplicaWrite,
  PlannerReplicaWriteResult
} from "./planner-replica/task-operations";
export {
  PLANNER_TAB_REPLICA_RELEASE_GRACE_MS,
  PlannerTabReplicaRegistry,
  plannerTabReplicas,
  type PlannerTabReplicaOptions
} from "./planner-replica/tab-registry";
export {
  PLANNER_SYNC_INTERVAL_MS,
  startPlannerSyncSchedule,
  type PlannerSyncReason
} from "./planner-replica/sync-cadence";
export {
  activatePlannerReplicaSession,
  getPlannerReplicaStatus,
  isRetryablePlannerReplicaActivationError,
  loadLatestPlannerReplicaBootstrap,
  loadPlannerReplicaTaskCreationDrafts,
  plannerReplicaActivationRetryDelay,
  preparePlannerReplicaForSessionEnd,
  purgePlannerReplica,
  purgePlannerReplicaCalendarEventRanges,
  reconcilePlannerReplicaCalendarProjectionEpoch,
  recoverPlannerReplicaSession,
  PlannerReplicaSessionVerificationError,
  savePlannerReplicaTaskCreationDraft,
  type PlannerReplicaStatus
} from "./planner-replica/session";
export { syncTasksToPlannerTasks } from "./planner-replica/task-materialization";
export {
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  PlannerReplicaClosedKindError
} from "./planner-replica/storage";
export type {
  PlannerReplicaBootstrap,
  PlannerReplicaBootstrapOptions,
  PlannerReplicaBootstrapSnapshot,
  PlannerReplicaCalendarEventPurgeOptions,
  PlannerReplicaCalendarEventRange,
  PlannerReplicaCalendarEventRangeInput,
  PlannerReplicaCompletedTimelineCorrection,
  PlannerReplicaConflict,
  PlannerReplicaCreateInput,
  PlannerReplicaLabel,
  PlannerReplicaOptions,
  PlannerReplicaPatch,
  PlannerReplicaPendingCreate,
  PlannerReplicaQueuedChange,
  PlannerReplicaSessionActivationOptions,
  PlannerReplicaSessionEndOptions,
  PlannerReplicaSessionEndResult,
  PlannerReplicaSnapshot,
  PlannerReplicaStorageDiagnostics,
  PlannerReplicaTaskCreationDraftRecord,
  PlannerReplicaTaskMetadataCatalog,
  PlannerReplicaTaskMetadataCatalogUpdate,
  PlannerReplicaTaskMetadataLabel,
  PlannerReplicaTaskMetadataList,
  ReplicaEntityRecord
} from "./planner-replica/storage";
