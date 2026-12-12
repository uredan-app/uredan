import type { PlannerTask } from "../planner";
import type { PlannerReplica } from "../planner-replica";

/**
 * Field commands (ADR 0055, LF-38): changes to an existing task's fields as local replica writes,
 * starting with its List. Planner and Tasks call these; checking that a List is still offered,
 * optimistic rows, announcements, status refreshes, and the canonical route for tasks the replica
 * does not hold (checklist children) stay in the components.
 */

/** The List to assign, or null for none, with the List version the protocol expects. */
export type ListAssignment = {
  listId: string | null;
  /** The List's version as this device knows it. Absent when the task leaves its List. */
  listVersion?: number;
};

/**
 * The task as a List change leaves it locally. Its status belonged to the old List, so it is
 * cleared; the new List's statuses arrive with the next sync.
 */
function withoutListStatus(task: PlannerTask): PlannerTask {
  return { ...task, status: undefined, statusOptions: undefined };
}

/** Assign one replica task to a List, or to none, as one local replica write. */
export async function assignTaskList(
  context: { replica: Pick<PlannerReplica, "assignList"> },
  { taskId, listId, listVersion }: ListAssignment & { taskId: string }
): Promise<PlannerTask> {
  return withoutListStatus(await context.replica.assignList(taskId, listId, listVersion));
}

/**
 * Assign several replica tasks to a List, or to none, in one replica write: all of them, or none.
 * A task already in the List is skipped. Resolves with the tasks it assigned, in the given order.
 */
export async function assignTasksToList(
  context: { replica: Pick<PlannerReplica, "write"> },
  { tasks, listId, listVersion }: ListAssignment & { tasks: readonly PlannerTask[] }
): Promise<PlannerTask[]> {
  const local = await context.replica.write(async (write) => {
    const assignedIds: string[] = [];
    for (const task of tasks) {
      if ((task.listId ?? null) === listId) continue;
      await write.assignList(task.id, listId, listVersion);
      assignedIds.push(task.id);
    }
    return assignedIds;
  });
  return local.result.flatMap((id) => {
    const assigned = local.tasks.get(id);
    return assigned ? [withoutListStatus(assigned)] : [];
  });
}
