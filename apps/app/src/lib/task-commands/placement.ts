import { addDays, format, parseISO } from "date-fns";

import {
  BRAINDUMP_GROUP,
  placementForGroup,
  weeklyBacklogGroup,
  type PlannerTask
} from "../planner";
import type { PlannerReorderList } from "../planner-mutations";
import type { PlannerReplica } from "../planner-replica";
import { tomorrowTaskInsertionIndex, type TomorrowTaskOrderOptions } from "../tomorrow-task-order";

/**
 * Placement commands (ADR 0055, LF-38): moving tasks to a planner group (a day, a week's backlog,
 * or Braindump) and reordering them, as local replica writes. Planner and Tasks call these; drag
 * state, optimistic layout, the placement lock, announcements, and notifications stay in the
 * components.
 */

/** The planner group a reorder list describes. */
export function reorderListGroup(
  list: Pick<PlannerReorderList, "plannedDate" | "backlogWeekStart">
): string {
  return (
    list.plannedDate ??
    (list.backlogWeekStart ? weeklyBacklogGroup(list.backlogWeekStart) : BRAINDUMP_GROUP)
  );
}

/**
 * Where tasks moved into a group are inserted. Tomorrow keeps its first deliberately scheduled
 * start reachable; every other group appends.
 */
export function placementInsertionIndex(input: {
  destinationGroup: string;
  today: string;
  /** The destination group's tasks, without the moving ones. */
  destinationTasks: readonly PlannerTask[];
  movingTasks: readonly PlannerTask[];
  tomorrowOrder: TomorrowTaskOrderOptions;
}): number {
  const tomorrow = format(addDays(parseISO(input.today), 1), "yyyy-MM-dd");
  if (input.destinationGroup !== tomorrow) return input.destinationTasks.length;
  return tomorrowTaskInsertionIndex(input.destinationTasks, input.movingTasks, input.tomorrowOrder);
}

/**
 * Place moved tasks at their positions in the reorder list that holds all of them. Every moved
 * task commits in one replica write: one transaction, one snapshot, and one sync request, however
 * many tasks moved.
 */
export async function placeTasks(
  context: { replica: Pick<PlannerReplica, "write"> },
  input: { lists: readonly PlannerReorderList[]; taskIds: readonly string[] }
): Promise<void> {
  const { lists, taskIds } = input;
  const destination = taskIds.length
    ? lists.find((list) => taskIds.every((id) => list.taskIds.includes(id)))
    : undefined;
  if (taskIds.length === 0 || !destination) {
    throw new Error("The moved tasks could not be placed.");
  }
  const placement = placementForGroup(reorderListGroup(destination));
  await context.replica.write(async (write) => {
    for (const taskId of taskIds) {
      await write.place(taskId, { ...placement, index: destination.taskIds.indexOf(taskId) });
    }
  });
}

/** Place one task in a planner group at an index among the group's other tasks. */
export function placeTask(
  context: { replica: Pick<PlannerReplica, "place"> },
  input: { taskId: string; group: string; index: number }
): Promise<PlannerTask> {
  return context.replica.place(input.taskId, {
    ...placementForGroup(input.group),
    index: input.index
  });
}

/** One planned day's order after a same-day reorder. */
export type PlannedDayOrder = { plannedDate: string; backlogWeekStart: null; taskIds: string[] };

/** Whether a same-day reorder changes a persisted planned-day order. */
export function sameDayReorderPersists(
  dayLists: readonly PlannedDayOrder[],
  taskId: string
): boolean {
  return dayLists.some((list) => list.taskIds.includes(taskId));
}

/**
 * The replica placement for one task reordered within its planned day. The replica orders a day
 * by position keys, and `place` inserts at an index among the day's other replica rows. A day
 * list can also contain visible tasks the replica does not hold (checklist children), so the
 * index counts only replica rows before the moved task.
 */
export function sameDayReplicaPlacement(
  dayLists: readonly PlannedDayOrder[],
  taskId: string,
  replicaTaskIds: ReadonlySet<string>
): { plannedDate: string; backlogWeekStart: null; index: number } | null {
  const dayList = dayLists.find((list) => list.taskIds.includes(taskId));
  if (!dayList) return null;
  return {
    plannedDate: dayList.plannedDate,
    backlogWeekStart: null,
    index: dayList.taskIds.filter((id) => id === taskId || replicaTaskIds.has(id)).indexOf(taskId)
  };
}

/**
 * Reorder one replica task within its planned day. Only the moved task changes: its neighbors
 * keep their position keys.
 */
export function reorderTaskWithinDay(
  context: { replica: Pick<PlannerReplica, "place" | "getSnapshot"> },
  input: { dayLists: readonly PlannedDayOrder[]; taskId: string }
): Promise<PlannerTask> {
  const placement = sameDayReplicaPlacement(
    input.dayLists,
    input.taskId,
    new Set(context.replica.getSnapshot().tasks.map(({ id }) => id))
  );
  if (!placement) return Promise.reject(new Error("The task is not in a planned day."));
  return context.replica.place(input.taskId, placement);
}
