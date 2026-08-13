/**
 * Browser transport boundary for task routes.
 *
 * Keep request validation, authenticated route context, mutation receipts, and
 * HTTP error serialization behind this module. Route handlers should call the
 * application adapter for use cases and use this layer only for transport work.
 */
export {
  assignOrganizationMutationSchema,
  createListMutationSchema,
  executeTaskSystemMutation,
  getReadableTaskSystemContext,
  getTaskSystemTask,
  listMutationSchema,
  loadTrashTaskScope,
  prepareTaskSystemMutation,
  quickAddTaskMutationSchema,
  removeListMutationSchema,
  reorderListsMutationSchema,
  reorderOrganizationMutationSchema,
  reorderPlanningMutationSchema,
  setDueMutationSchema,
  taskActionMutationSchema,
  taskLibraryQuerySchema,
  taskSystemRequestHash,
  taskSystemRouteError,
  taskVersionMutationSchema,
  type AssignOrganizationMutation,
  type CreateListMutation,
  type ListMutation,
  type QuickAddTaskMutation,
  type RemoveListMutation,
  type ReorderListsMutation,
  type ReorderOrganizationMutation,
  type ReorderPlanningMutation,
  type SetDueMutation,
  type TaskActionMutation,
  type TaskLibraryQuery,
  type TaskMutation,
  type TaskSystemContext
} from "../task-system-server";
