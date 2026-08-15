import type { DayTaskSortOption } from "@uredan/ui";

import type { PlannerTask } from "./planner";

const PRIORITY_RANK: Record<PlannerTask["priority"], number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3
};

function compareKnownNumbers(
  left: number | null,
  right: number | null,
  direction: "ascending" | "descending"
): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return direction === "ascending" ? left - right : right - left;
}

function creationTimestamp(task: PlannerTask): number | null {
  if (!task.createdAt) return null;
  const timestamp = Date.parse(task.createdAt);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function compareTasks(
  left: PlannerTask,
  right: PlannerTask,
  option: DayTaskSortOption,
  listOrder: ReadonlyMap<string, number>
): number {
  switch (option) {
    case "priority":
      return PRIORITY_RANK[right.priority] - PRIORITY_RANK[left.priority];
    case "shortest":
      return compareKnownNumbers(
        left.plannedMinutes ?? null,
        right.plannedMinutes ?? null,
        "ascending"
      );
    case "longest":
      return compareKnownNumbers(
        left.plannedMinutes ?? null,
        right.plannedMinutes ?? null,
        "descending"
      );
    case "newest":
      return compareKnownNumbers(creationTimestamp(left), creationTimestamp(right), "descending");
    case "oldest":
      return compareKnownNumbers(creationTimestamp(left), creationTimestamp(right), "ascending");
    case "list":
      return (
        ((left.listId ? listOrder.get(left.listId) : undefined) ?? Number.MAX_SAFE_INTEGER) -
        ((right.listId ? listOrder.get(right.listId) : undefined) ?? Number.MAX_SAFE_INTEGER)
      );
  }
}

function sortLifecycleTasks(
  tasks: readonly PlannerTask[],
  option: DayTaskSortOption,
  listOrder: ReadonlyMap<string, number>
): PlannerTask[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort(
      (left, right) =>
        compareTasks(left.task, right.task, option, listOrder) || left.index - right.index
    )
    .map(({ task }) => task);
}

export function canSortUnscheduledDayTasks(tasks: readonly PlannerTask[]): boolean {
  let active = 0;
  let completed = 0;
  for (const task of tasks) {
    if (task.plannedStartMinutes != null) continue;
    if (task.completed) completed += 1;
    else active += 1;
  }
  return active > 1 || completed > 1;
}

export function sortUnscheduledDayTasks(
  tasks: readonly PlannerTask[],
  option: DayTaskSortOption,
  orderedListIds: readonly string[]
): PlannerTask[] {
  const listOrder = new Map(orderedListIds.map((listId, index) => [listId, index]));
  const sortedByLifecycle = new Map<boolean, PlannerTask[]>();

  for (const completed of [false, true]) {
    sortedByLifecycle.set(
      completed,
      sortLifecycleTasks(
        tasks.filter((task) => task.completed === completed && task.plannedStartMinutes == null),
        option,
        listOrder
      )
    );
  }

  const nextIndex = new Map<boolean, number>();
  return tasks.map((task) => {
    if (task.plannedStartMinutes != null) return task;
    const index = nextIndex.get(task.completed) ?? 0;
    nextIndex.set(task.completed, index + 1);
    return sortedByLifecycle.get(task.completed)?.[index] ?? task;
  });
}
