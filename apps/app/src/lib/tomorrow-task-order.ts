import type { PlannerTask } from "./planner";

export type TomorrowTaskOrderOptions = {
  workdayStartMinutes: number;
  planningIncrementMinutes: 5 | 10 | 15 | 30 | 60;
};

function roundedDuration(task: Pick<PlannerTask, "plannedMinutes">, increment: number): number {
  const duration = task.plannedMinutes ?? 30;
  return Math.ceil(duration / increment) * increment;
}

/**
 * Chooses the earliest canonical insertion point that respects tomorrow's first
 * deliberate scheduled boundary. Flexible tasks keep their relative order and
 * no inferred start is persisted.
 */
export function tomorrowTaskInsertionIndex(
  existingTasks: readonly PlannerTask[],
  movingTasks: readonly PlannerTask[],
  options: TomorrowTaskOrderOptions
): number {
  if (movingTasks.length === 0) return existingTasks.length;
  const movingIds = new Set(movingTasks.map(({ id }) => id));
  const destination = existingTasks.filter(({ id }) => !movingIds.has(id));
  const movingDuration = movingTasks
    .filter(({ completed }) => !completed)
    .reduce((total, task) => total + roundedDuration(task, options.planningIncrementMinutes), 0);
  let cursor = options.workdayStartMinutes;

  for (const [index, task] of destination.entries()) {
    if (task.completed) continue;
    if (task.plannedStartMinutes !== null && task.plannedStartMinutes !== undefined) {
      if (cursor + movingDuration <= task.plannedStartMinutes) return index;
      return index + 1;
    }
    cursor += roundedDuration(task, options.planningIncrementMinutes);
  }

  return destination.length;
}
