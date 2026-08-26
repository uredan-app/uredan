import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  groupTasks,
  isWeeklyBacklogGroup,
  orderScheduledTasksChronologically,
  placementForGroup,
  taskGroup,
  taskProjectionGroups,
  weeklyBacklogGroup,
  type PlannerTask
} from "./planner";

export type PlannerTaskGroups = Record<string, PlannerTask[]>;

export type PlannerReorderList = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
  taskIds: string[];
};

export type PlannerOrganizationReorder = {
  taskIds: string[];
};

export type PlannerOptimisticChange =
  | { kind: "create"; task: PlannerTask }
  | { kind: "update"; taskId: string; values: Partial<PlannerTask> }
  | { kind: "delete"; taskId: string }
  | { kind: "reorder"; lists: PlannerReorderList[] }
  | { kind: "reorder-organization"; order: PlannerOrganizationReorder };

export type PlannerMutationLayer = {
  id: number;
  keys: string[];
  change: PlannerOptimisticChange;
};

export type PlannerMutationState = {
  authoritative: PlannerTaskGroups;
  pending: PlannerMutationLayer[];
};

function groupForPlacement(plannedDate: string | null, backlogWeekStart: string | null): string {
  if (plannedDate) return plannedDate;
  if (backlogWeekStart) return weeklyBacklogGroup(backlogWeekStart);
  return BRAINDUMP_GROUP;
}

function normalizeGroups(groups: PlannerTaskGroups): PlannerTaskGroups {
  return Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => {
      const placedTasks = tasks.map((task) => ({
        ...task,
        ...placementForGroup(group)
      }));
      const orderedTasks =
        group === BRAINDUMP_GROUP || isWeeklyBacklogGroup(group)
          ? placedTasks
          : orderScheduledTasksChronologically(placedTasks);
      return [
        group,
        orderedTasks.map((task, index) => ({
          ...task,
          sortKey: (index + 1) * 1024
        }))
      ];
    })
  );
}

function replaceTask(
  groups: PlannerTaskGroups,
  taskId: string,
  task: PlannerTask
): PlannerTaskGroups {
  const previous = Object.values(groups)
    .flat()
    .find((candidate) => candidate.id === taskId || candidate.id === task.id);
  const mergedTask: PlannerTask = {
    ...task,
    createdAt: task.createdAt ?? previous?.createdAt,
    checklistProgress:
      task.checklistProgress === undefined ? previous?.checklistProgress : task.checklistProgress,
    checklistPlannedMinutes:
      task.checklistPlannedMinutes === undefined
        ? previous?.checklistPlannedMinutes
        : task.checklistPlannedMinutes,
    labels: task.labels === undefined ? previous?.labels : task.labels,
    labelIds: task.labelIds === undefined ? previous?.labelIds : task.labelIds,
    recurrenceStatus:
      task.recurrenceStatus === undefined ? previous?.recurrenceStatus : task.recurrenceStatus,
    reminder: task.reminder === undefined ? previous?.reminder : task.reminder,
    ...(!Object.hasOwn(task, "status") ? { status: previous?.status } : {}),
    ...(!Object.hasOwn(task, "statusOptions") ? { statusOptions: previous?.statusOptions } : {}),
    ...(!Object.hasOwn(task, "workSessions") ? { workSessions: previous?.workSessions } : {})
  };
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId && candidate.id !== task.id)
    ])
  ) as PlannerTaskGroups;
  for (const destination of taskProjectionGroups(mergedTask)) {
    next[destination] = [...(next[destination] ?? []), mergedTask].sort((left, right) => {
      return left.sortKey - right.sortKey;
    });
  }
  return normalizeGroups(next);
}

function updateTask(
  groups: PlannerTaskGroups,
  taskId: string,
  values: Partial<PlannerTask>
): PlannerTaskGroups {
  let existing: PlannerTask | undefined;
  const existingIndices = new Map<string, number>();

  for (const [group, tasks] of Object.entries(groups)) {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index >= 0) {
      existing ??= tasks[index];
      existingIndices.set(group, index);
    }
  }

  if (!existing) return groups;

  const task = { ...existing, ...values };
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId)
    ])
  ) as PlannerTaskGroups;
  for (const destination of taskProjectionGroups(task)) {
    const destinationTasks = [...(next[destination] ?? [])];
    const existingIndex = existingIndices.get(destination);
    const insertionIndex =
      existingIndex === undefined
        ? destinationTasks.length
        : Math.min(existingIndex, destinationTasks.length);
    destinationTasks.splice(insertionIndex, 0, task);
    next[destination] = destinationTasks;
  }
  return normalizeGroups(next);
}

function removeTask(groups: PlannerTaskGroups, taskId: string): PlannerTaskGroups {
  return normalizeGroups(
    Object.fromEntries(
      Object.entries(groups).map(([group, tasks]) => [
        group,
        tasks.filter((task) => task.id !== taskId)
      ])
    )
  );
}

function reorderLists(groups: PlannerTaskGroups, lists: PlannerReorderList[]): PlannerTaskGroups {
  const taskById = new Map(flattenTaskGroups(groups).map((task) => [task.id, task]));
  const listedIds = new Set(lists.flatMap((list) => list.taskIds));

  for (const list of lists) {
    const group = groupForPlacement(list.plannedDate, list.backlogWeekStart);
    const ordered = list.taskIds.flatMap((taskId) => {
      const task = taskById.get(taskId);
      return task ? [task] : [];
    });
    const unlisted = (groups[group] ?? []).filter(
      (task) => taskGroup(task) === group && !listedIds.has(task.id)
    );

    // An older failed deletion can make an item reappear while a newer reorder
    // is still pending. Keep that item at its prior index instead of dropping it.
    for (const task of unlisted) {
      const priorIndex = groups[group]?.findIndex((candidate) => candidate.id === task.id) ?? -1;
      ordered.splice(Math.max(0, Math.min(priorIndex, ordered.length)), 0, task);
    }

    const placement = placementForGroup(group);
    for (const [index, task] of ordered.entries()) {
      taskById.set(task.id, {
        ...task,
        ...placement,
        sortKey: (index + 1) * 1024
      });
    }
  }

  const dates = Object.keys(groups).filter(
    (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
  );
  const projected = normalizeGroups(groupTasks([...taskById.values()], dates));

  for (const group of Object.keys(groups)) {
    projected[group] ??= [];
  }

  return projected;
}

function reorderOrganization(
  groups: PlannerTaskGroups,
  order: PlannerOrganizationReorder
): PlannerTaskGroups {
  const braindump = groups[BRAINDUMP_GROUP] ?? [];
  const taskById = new Map(braindump.map((task) => [task.id, task]));
  const orderedIds = new Set(order.taskIds);
  const ordered = order.taskIds.flatMap((taskId) => {
    const task = taskById.get(taskId);
    return task ? [task] : [];
  });

  // Keep tasks restored by an older failed mutation at their prior relative
  // position instead of letting a newer organization reorder drop them.
  for (const task of braindump) {
    if (orderedIds.has(task.id)) continue;
    const priorIndex = braindump.findIndex((candidate) => candidate.id === task.id);
    ordered.splice(Math.max(0, Math.min(priorIndex, ordered.length)), 0, task);
  }

  return normalizeGroups({
    ...groups,
    [BRAINDUMP_GROUP]: ordered
  });
}

export function applyPlannerChange(
  groups: PlannerTaskGroups,
  change: PlannerOptimisticChange
): PlannerTaskGroups {
  switch (change.kind) {
    case "create":
      return replaceTask(groups, change.task.id, change.task);
    case "update":
      return updateTask(groups, change.taskId, change.values);
    case "delete":
      return removeTask(groups, change.taskId);
    case "reorder":
      return reorderLists(groups, change.lists);
    case "reorder-organization":
      return reorderOrganization(groups, change.order);
  }
}

export function createPlannerMutationState(
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  return {
    authoritative: groupTasks(tasks, dates),
    pending: []
  };
}

export function beginPlannerMutation(
  state: PlannerMutationState,
  layer: PlannerMutationLayer
): PlannerMutationState {
  return { ...state, pending: [...state.pending, layer] };
}

export function materializePlannerMutations(state: PlannerMutationState): PlannerTaskGroups {
  return state.pending.reduce(
    (groups, layer) => applyPlannerChange(groups, layer.change),
    state.authoritative
  );
}

export function confirmPlannerMutation(
  state: PlannerMutationState,
  mutationId: number,
  authoritativeTasks: PlannerTask[] = []
): PlannerMutationState {
  const layer = state.pending.find((candidate) => candidate.id === mutationId);
  if (!layer) return state;

  let authoritative = applyPlannerChange(state.authoritative, layer.change);
  let pending = state.pending.filter((candidate) => candidate.id !== mutationId);

  if (layer.change.kind === "create") {
    const temporaryId = layer.change.task.id;
    const persistedTask = authoritativeTasks.find((task) => task.id !== temporaryId);
    if (persistedTask) {
      authoritative = removeTask(authoritative, temporaryId);
      const persistedId = persistedTask.id;
      pending = pending.map((candidate) => ({
        ...candidate,
        keys: candidate.keys.map((key) =>
          key === plannerTaskKey(temporaryId) ? plannerTaskKey(persistedId) : key
        ),
        change:
          candidate.change.kind === "update" || candidate.change.kind === "delete"
            ? candidate.change.taskId === temporaryId
              ? { ...candidate.change, taskId: persistedId }
              : candidate.change
            : candidate.change.kind === "reorder"
              ? {
                  ...candidate.change,
                  lists: candidate.change.lists.map((list) => ({
                    ...list,
                    taskIds: list.taskIds.map((taskId) =>
                      taskId === temporaryId ? persistedId : taskId
                    )
                  }))
                }
              : candidate.change.kind === "reorder-organization"
                ? {
                    ...candidate.change,
                    order: {
                      taskIds: candidate.change.order.taskIds.map((taskId) =>
                        taskId === temporaryId ? persistedId : taskId
                      )
                    }
                  }
                : candidate.change
      }));
    }
  }

  for (const task of authoritativeTasks) {
    authoritative = replaceTask(authoritative, task.id, task);
  }

  return {
    authoritative,
    pending
  };
}

export function failPlannerMutation(
  state: PlannerMutationState,
  mutationId: number
): PlannerMutationState {
  return {
    ...state,
    pending: state.pending.filter((candidate) => candidate.id !== mutationId)
  };
}

export function mergePlannerRange(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  const replacedGroups = new Set([BRAINDUMP_GROUP, ...dates]);
  for (const date of dates) replacedGroups.add(weeklyBacklogGroup(date));
  const outsideRange = flattenTaskGroups(state.authoritative).filter(
    (task) => task.listId != null && !replacedGroups.has(taskGroup(task))
  );
  const allDates = Array.from(
    new Set([
      ...Object.keys(state.authoritative).filter(
        (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
      ),
      ...dates
    ])
  );

  return {
    ...state,
    authoritative: groupTasks(
      Array.from(new Map([...outsideRange, ...tasks].map((task) => [task.id, task])).values()),
      allDates
    )
  };
}

export function appendPlannerRangePage(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  const allDates = Array.from(
    new Set([
      ...Object.keys(state.authoritative).filter(
        (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
      ),
      ...dates
    ])
  );
  const mergedTasks = new Map(
    flattenTaskGroups(state.authoritative).map((task) => [task.id, task])
  );
  for (const task of tasks) mergedTasks.set(task.id, task);
  return {
    ...state,
    authoritative: groupTasks([...mergedTasks.values()], allDates)
  };
}

export function mergePlannerDestinationRange(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  destinationGroups: string[]
): PlannerMutationState {
  const planningDates = destinationGroups.filter(
    (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
  );
  const refreshed = groupTasks(tasks, planningDates);
  const authoritative = { ...state.authoritative };
  for (const group of destinationGroups) {
    authoritative[group] = refreshed[group] ?? [];
  }
  return {
    ...state,
    authoritative
  };
}

export function mergePlannerTaskMetadata(
  state: PlannerMutationState,
  taskId: string,
  values: Partial<
    Pick<
      PlannerTask,
      | "version"
      | "checklistProgress"
      | "labels"
      | "labelIds"
      | "recurrenceStatus"
      | "recurrenceFutureDates"
      | "recurrencePreviewTemplate"
      | "reminder"
      | "attachmentPreview"
      | "status"
      | "statusOptions"
      | "workSessions"
    >
  >
): PlannerMutationState {
  return {
    ...state,
    authoritative: updateTask(state.authoritative, taskId, values)
  };
}

export function plannerTaskKey(taskId: string): string {
  return `task:${taskId}`;
}

export function plannerListKey(
  plannedDate: string | null,
  backlogWeekStart: string | null = null
): string {
  return `list:${groupForPlacement(plannedDate, backlogWeekStart)}`;
}

export function plannerOrganizationKey(): string {
  return "organization:braindump";
}

export function resolvePlannerTaskId(
  taskId: string,
  resolvedTaskIds: ReadonlyMap<string, string>
): string {
  let resolved = taskId;
  const visited = new Set<string>();

  while (resolvedTaskIds.has(resolved) && !visited.has(resolved)) {
    visited.add(resolved);
    resolved = resolvedTaskIds.get(resolved)!;
  }

  return resolved;
}

export function resolvePlannerTaskReference(
  groups: PlannerTaskGroups,
  task: PlannerTask,
  resolvedTaskIds: ReadonlyMap<string, string>
): PlannerTask {
  const resolvedId = resolvePlannerTaskId(task.id, resolvedTaskIds);
  const currentTask =
    flattenTaskGroups(groups).find((candidate) => candidate.id === resolvedId) ??
    flattenTaskGroups(groups).find((candidate) => candidate.id === task.id) ??
    task;

  return currentTask.id === resolvedId ? currentTask : { ...currentTask, id: resolvedId };
}

export function preparePlannerTaskFromReplicaSnapshot(
  task: PlannerTask,
  snapshot: {
    tasks: readonly PlannerTask[];
    pendingCreates: readonly { taskId: string }[];
  },
  missingMessage = "This task could not be prepared for the property change."
): PlannerTask {
  if (snapshot.pendingCreates.some(({ taskId }) => taskId === task.id)) {
    throw new Error("This task is still being saved. Try again when synchronization finishes.");
  }
  const syncedTask = snapshot.tasks.find(({ id }) => id === task.id);
  if (!syncedTask) {
    throw new Error(missingMessage);
  }
  return mergePlannerReplicaSnapshotTask(syncedTask, task);
}

export function mergePlannerReplicaSnapshotTask(
  replicaTask: PlannerTask,
  currentTask?: PlannerTask
): PlannerTask {
  if (!currentTask) return replicaTask;

  const replicaVersion = replicaTask.version ?? 0;
  const currentVersion = currentTask.version ?? 0;
  if (replicaVersion >= currentVersion) return replicaTask;

  return {
    ...replicaTask,
    version: currentTask.version,
    listId: currentTask.listId,
    organizationSortKey: currentTask.organizationSortKey,
    dueDate: currentTask.dueDate,
    dueTime: currentTask.dueTime,
    checklistProgress: currentTask.checklistProgress,
    labels: currentTask.labels,
    labelIds: currentTask.labelIds,
    recurrenceStatus: currentTask.recurrenceStatus,
    recurrenceFutureDates: currentTask.recurrenceFutureDates,
    recurrencePreviewTemplate: currentTask.recurrencePreviewTemplate,
    reminder: currentTask.reminder
  };
}

export function createPlannerMutationQueue() {
  const tails = new Map<string, Promise<unknown>>();

  return function enqueue<T>(keys: string[], operation: () => Promise<T>): Promise<T> {
    const uniqueKeys = Array.from(new Set(keys));
    const blockers = Array.from(
      new Set(uniqueKeys.flatMap((key) => (tails.get(key) ? [tails.get(key)!] : [])))
    );
    const queued = Promise.allSettled(blockers).then(operation);

    for (const key of uniqueKeys) tails.set(key, queued);
    const cleanup = () => {
      for (const key of uniqueKeys) {
        if (tails.get(key) === queued) tails.delete(key);
      }
    };
    void queued.then(cleanup, cleanup);

    return queued;
  };
}
