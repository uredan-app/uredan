import type { PlannerTask } from "./planner";
import { instantForLocalDateMinutes } from "./zoned-date";

const DAY_MINUTES = 1440;
const DEFAULT_DURATION_MINUTES = 30;

export type CompletedPlanTimingCorrection = {
  taskId: string;
  plannedStartMinutes: number;
  plannedMinutes: number;
  completedAt: string;
};

function completedDuration(task: PlannerTask): number {
  return task.plannedMinutes ?? DEFAULT_DURATION_MINUTES;
}

export function completedTaskIds(tasks: readonly PlannerTask[]): string[] {
  return tasks.filter((task) => task.completed).map((task) => task.id);
}

export function restackCompletedPlanTiming(
  tasks: readonly PlannerTask[],
  timeZone: string
): CompletedPlanTimingCorrection[] {
  const completed = tasks.filter((task) => task.completed && task.plannedDate);
  if (completed.length === 0) return [];

  const starts = completed.map((task) => {
    if (task.plannedStartMinutes != null) return task.plannedStartMinutes;
    return 0;
  });
  let cursor = Math.min(...starts);

  return completed.map((task) => {
    const plannedMinutes = completedDuration(task);
    const plannedStartMinutes = Math.max(0, Math.min(DAY_MINUTES - plannedMinutes, cursor));
    cursor = plannedStartMinutes + plannedMinutes;
    return {
      taskId: task.id,
      plannedStartMinutes,
      plannedMinutes,
      completedAt: instantForLocalDateMinutes(
        task.plannedDate!,
        plannedStartMinutes + plannedMinutes,
        timeZone
      ).toISOString()
    };
  });
}
