import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  groupTasks,
  isWeeklyBacklogGroup,
  placementForGroup,
  taskGroup,
  weeklyBacklogGroup,
  type PlannerTask
} from "./planner";

export type PlannerTaskGroups = Record<string, PlannerTask[]>;

export type PlannerReorderList = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
  taskIds: string[];
};

export type PlannerOptimisticChange =
  | { kind: "create"; task: PlannerTask }
  | { kind: "update"; taskId: string; values: Partial<PlannerTask> }
  | { kind: "delete"; taskId: string }
  | { kind: "reorder"; lists: PlannerReorderList[] };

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
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.map((task, index) => {
        const placement = placementForGroup(group);
        return {
          ...task,
          ...placement,
          sortKey: (index + 1) * 1024
        };
      })
    ])
  );
}

function replaceTask(
  groups: PlannerTaskGroups,
  taskId: string,
  task: PlannerTask
): PlannerTaskGroups {
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId && candidate.id !== task.id)
    ])
  ) as PlannerTaskGroups;
  const destination = taskGroup(task);
  next[destination] = [...(next[destination] ?? []), task].sort(
    (left, right) => left.sortKey - right.sortKey || left.id.localeCompare(right.id)
  );
  return normalizeGroups(next);
}

function updateTask(
  groups: PlannerTaskGroups,
  taskId: string,
  values: Partial<PlannerTask>
): PlannerTaskGroups {
  let existing: PlannerTask | undefined;
  let existingGroup: string | undefined;
  let existingIndex = -1;

  for (const [group, tasks] of Object.entries(groups)) {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index >= 0) {
      existing = tasks[index];
      existingGroup = group;
      existingIndex = index;
      break;
    }
  }

  if (!existing || existingGroup === undefined) return groups;

  const task = { ...existing, ...values };
  const destination = taskGroup(task);
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId)
    ])
  ) as PlannerTaskGroups;
  const destinationTasks = [...(next[destination] ?? [])];
  const insertionIndex =
    destination === existingGroup
      ? Math.min(existingIndex, destinationTasks.length)
      : destinationTasks.length;
  destinationTasks.splice(insertionIndex, 0, task);
  next[destination] = destinationTasks;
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
  const taskById = new Map(
    Object.values(groups)
      .flat()
      .map((task) => [task.id, task])
  );
  const listedIds = new Set(lists.flatMap((list) => list.taskIds));
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((task) => !listedIds.has(task.id))
    ])
  ) as PlannerTaskGroups;

  for (const list of lists) {
    const group = groupForPlacement(list.plannedDate, list.backlogWeekStart);
    const ordered = list.taskIds.flatMap((taskId) => {
      const task = taskById.get(taskId);
      return task ? [task] : [];
    });
    const unlisted = (next[group] ?? []).filter((task) => !listedIds.has(task.id));

    // An older failed deletion can make an item reappear while a newer reorder
    // is still pending. Keep that item at its prior index instead of dropping it.
    for (const task of unlisted) {
      const priorIndex = groups[group]?.findIndex((candidate) => candidate.id === task.id) ?? -1;
      ordered.splice(Math.max(0, Math.min(priorIndex, ordered.length)), 0, task);
    }

    next[group] = ordered;
  }

  return normalizeGroups(next);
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
    (task) => !replacedGroups.has(taskGroup(task))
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
    authoritative: groupTasks([...outsideRange, ...tasks], allDates)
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
