import type { PlannerTask } from "../planner";
import { comparePositionKeys } from "../planner-position";
import {
  PlannerReplicaClosedKindError,
  type PlannerReplicaMutationInput
} from "../planner-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable,
  type SyncFeatures,
  type SyncTask
} from "../planner-sync-protocol";
import { anchoredIndex, provisionalListSortKey } from "../planner-sync-protocol/anchored-order";
import { SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS } from "../planner-sync-protocol/organization-order";
import type { TaskCommandReplica } from "./context";

/**
 * Task order inside a List on this device (ADR 0055, "Ordering keys"; Track B step B5; offline
 * catalog UX amendment of 2026-12-14). Tasks' Move up in List, Move down in List, and drag save
 * one `set-organization-order` move while the server advertises it; otherwise they keep today's
 * whole-set request. The view keeps its order, focus, and status message.
 */

/** One task of a List view, in the order shown. */
export type ListOrderEntry = Pick<PlannerTask, "id" | "completed">;

/** A move of one task between its neighbours in its lane, before and after. */
export type TaskListMove = {
  taskId: string;
  listId: string;
  /** The task it now follows in its lane, or null at the start. */
  afterId: string | null;
  /** The task it now precedes in its lane, or null at the end. */
  beforeId: string | null;
  previousAfterId: string | null;
  previousBeforeId: string | null;
};

/**
 * The move a lane reorder makes: the task's neighbours in its lane (open or completed tasks)
 * before and after. Null when the task is in neither order, or keeps its neighbours.
 */
export function listLaneMove(
  before: readonly ListOrderEntry[],
  after: readonly ListOrderEntry[],
  taskId: string,
  listId: string
): TaskListMove | null {
  const neighbours = (order: readonly ListOrderEntry[]) => {
    const task = order.find(({ id }) => id === taskId);
    if (!task) return null;
    const lane = order.filter(({ completed }) => completed === task.completed);
    const index = lane.findIndex(({ id }) => id === taskId);
    return { afterId: lane[index - 1]?.id ?? null, beforeId: lane[index + 1]?.id ?? null };
  };
  const previous = neighbours(before);
  const next = neighbours(after);
  if (!previous || !next) return null;
  if (previous.afterId === next.afterId && previous.beforeId === next.beforeId) return null;
  return {
    taskId,
    listId,
    ...next,
    previousAfterId: previous.afterId,
    previousBeforeId: previous.beforeId
  };
}

/** Whether this device can queue a move inside a List now: the server advertises it. */
export function organizationOrderQueueable(features: SyncFeatures | null | undefined): boolean {
  return syncMutationKindQueueable("set-organization-order", features, SYNC_MUTATION_GATES);
}

/**
 * How a move ended: saved on this device with the moved task's provisional List key, or `online`
 * for today's whole-set request (which keeps its offline message).
 */
export type MoveInListResult =
  { route: "outbox"; organizationSortKey: number } | { route: "online" };

/**
 * Moves one task inside its List on this device, as the server will place it: after `afterId`
 * while that task is in the List, else before `beforeId`. The task takes a provisional List key
 * between its new neighbours, and the List's tasks on its planned day trade the Planner positions
 * they hold, in the List's new order, each `position_key` whole (`listMovePlannerSlots`). The
 * server computes its own keys and mirror; its answer replaces these.
 *
 * Returns `online`, writing nothing, while the kind is not advertised, when the replica does not
 * hold the task in this List, and when the advertisement closed the kind before the write. A
 * failed write throws, as the replica reports storage failures.
 */
export async function moveTaskInListCommand(
  replica: Pick<TaskCommandReplica, "write" | "getSnapshot">,
  move: TaskListMove
): Promise<MoveInListResult> {
  const snapshot = replica.getSnapshot();
  if (!organizationOrderQueueable(snapshot.syncFeatures)) return { route: "online" };
  const listTasks = snapshot.tasks
    .filter(({ listId }) => listId === move.listId)
    .toSorted(listTaskOrder);
  const moved = listTasks.find(({ id }) => id === move.taskId);
  if (!moved) return { route: "online" };
  const siblings = listTasks.filter(({ id }) => id !== move.taskId);
  const index = anchoredIndex(siblings, move);
  const organizationSortKey = provisionalListSortKey(
    siblings[index - 1]?.organizationSortKey,
    siblings[index]?.organizationSortKey
  );
  const newOrder = [...siblings.slice(0, index), moved, ...siblings.slice(index)];
  try {
    const { result } = await replica.write(async (write) => {
      const current = await write.get(move.taskId);
      if (!current || current.listId !== move.listId) return false;
      const plannerSlots =
        current.plannedDate === null
          ? []
          : listMovePlannerSlots(
              await rowsOn(write, newOrder, move.listId, current.plannedDate),
              SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS
            );
      await write.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "set-organization-order",
        taskId: move.taskId,
        baseRevision: current.revision,
        listId: move.listId,
        afterId: move.afterId,
        beforeId: move.beforeId,
        organizationSortKey,
        previousOrganizationSortKey:
          current.organizationSortKey ?? moved.organizationSortKey ?? organizationSortKey,
        previousAfterId: move.previousAfterId,
        previousBeforeId: move.previousBeforeId,
        plannerSlots
      } as PlannerReplicaMutationInput);
      return true;
    });
    return result ? { route: "outbox", organizationSortKey } : { route: "online" };
  } catch (error) {
    if (error instanceof PlannerReplicaClosedKindError) return { route: "online" };
    throw error;
  }
}

/**
 * The Planner positions after a move inside a List (ADR 0055, "The Planner mirror is
 * preserved"), as the server's `plannerSlotsForListMove` trades them: the List's tasks on one day,
 * in the List's new order, trade the `position_key`s they hold, each whole. The device orders a day
 * by `position_key` alone, so the keys sort as strings. Returns only the tasks whose key changes,
 * or none when more change than one move may carry; the server's answer then brings them.
 */
export function listMovePlannerSlots(
  dayInListOrder: readonly Pick<SyncTask, "id" | "positionKey">[],
  limit: number
): { taskId: string; positionKey: string }[] {
  const keys = dayInListOrder.map(({ positionKey }) => positionKey).sort(comparePositionKeys);
  const slots = dayInListOrder.flatMap((task, index) =>
    keys[index] === task.positionKey ? [] : [{ taskId: task.id, positionKey: keys[index]! }]
  );
  return slots.length > limit ? [] : slots;
}

/** The server's order of a List's tasks: by List key, then creation, then ID. */
function listTaskOrder(
  left: Pick<PlannerTask, "id" | "organizationSortKey" | "createdAt">,
  right: Pick<PlannerTask, "id" | "organizationSortKey" | "createdAt">
): number {
  return (
    // A task the projection gives no List key sorts last, as the server never leaves one without.
    (left.organizationSortKey ?? Number.POSITIVE_INFINITY) -
      (right.organizationSortKey ?? Number.POSITIVE_INFINITY) ||
    (left.createdAt ?? "").localeCompare(right.createdAt ?? "") ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

/** The replica rows of `order`'s tasks still in the List on `plannedDate`, in that order. */
async function rowsOn(
  write: { get(taskId: string): Promise<SyncTask | null> },
  order: readonly { id: string }[],
  listId: string,
  plannedDate: string
): Promise<SyncTask[]> {
  const rows: SyncTask[] = [];
  for (const { id } of order) {
    const row = await write.get(id);
    if (row && row.listId === listId && row.plannedDate === plannedDate) rows.push(row);
  }
  return rows;
}
