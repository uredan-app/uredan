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
export { createPlannerReplica, PlannerReplica } from "./planner-replica/replica";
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
export { PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT } from "./planner-replica/storage";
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
  PlannerReplicaTaskMetadataList
} from "./planner-replica/storage";
