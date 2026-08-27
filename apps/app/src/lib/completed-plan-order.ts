import type { PlannerTask } from "./planner";
import { dateInTimeZone, instantForLocalDateMinutes } from "./zoned-date";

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

function localMinutesOnPlannedDate(
  instantIso: string,
  plannedDate: string,
  timeZone: string
): number | null {
  const instant = new Date(instantIso);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const minutes = hour * 60 + minute;
  const localDate = dateInTimeZone(instant, timeZone);
  if (localDate === plannedDate) return minutes;
  const following = instantForLocalDateMinutes(plannedDate, DAY_MINUTES, timeZone);
  if (instant.getTime() === following.getTime() && minutes === 0) return DAY_MINUTES;
  return null;
}

function existingCompletedStart(task: PlannerTask, timeZone: string): number {
  if (task.plannedStartMinutes != null) return task.plannedStartMinutes;
  if (!task.completedAt || !task.plannedDate) return 0;
  const completedAtMinutes = localMinutesOnPlannedDate(
    task.completedAt,
    task.plannedDate,
    timeZone
  );
  if (completedAtMinutes == null) return 0;
  return Math.max(0, completedAtMinutes - completedDuration(task));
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

  const starts = completed.map((task) => existingCompletedStart(task, timeZone));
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

export function completedTimelineDropCorrection(
  task: PlannerTask,
  startMinutes: number
): { plannedStartMinutes: number; plannedMinutes: number } {
  const plannedMinutes = completedDuration(task);
  return {
    plannedMinutes,
    plannedStartMinutes: Math.max(0, Math.min(DAY_MINUTES - plannedMinutes, startMinutes))
  };
}
