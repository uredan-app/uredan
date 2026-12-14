import type { SyncMutation, SyncTask } from "../planner-sync-protocol";
import type { MultiRowMutationEffects } from "./task-materialization";

type OrganizationOrder = Extract<SyncMutation, { kind: "set-organization-order" }>;

/**
 * How a move inside a List (ADR 0055, "Ordering keys"; Track B step B5) projects onto the
 * replica's task rows, through `MULTI_ROW_MUTATION_EFFECTS`: the moved task takes its provisional
 * List key, and each task in `plannerSlots` takes the Planner position the client traded it, so
 * the moved task's day shows the List's new order. Each effect sees one row at a time, so it uses
 * only that row and the mutation.
 *
 * The pull stays authoritative. A row whose task is no longer in the List keeps what the pull
 * left, and so does an unplanned one, which has no day to order. The server computes its own
 * mirror, and its answer replaces these values.
 */
const setOrganizationOrder = {
  rows(mutation: OrganizationOrder): readonly string[] {
    const rows = [mutation.taskId];
    for (const { taskId } of mutation.plannerSlots) {
      if (taskId !== mutation.taskId) rows.push(taskId);
    }
    return rows;
  },
  apply(
    task: SyncTask | null,
    mutation: OrganizationOrder,
    at: string,
    rowId: string
  ): SyncTask | null {
    if (!task || task.listId !== mutation.listId) return task;
    let next = task;
    if (rowId === mutation.taskId) {
      next = { ...next, organizationSortKey: mutation.organizationSortKey, updatedAt: at };
    }
    const slot = mutation.plannerSlots.find(({ taskId }) => taskId === rowId);
    if (slot && next.plannedDate !== null && slot.positionKey !== next.positionKey) {
      next = { ...next, positionKey: slot.positionKey, updatedAt: at };
    }
    return next;
  }
};

/** Track B's entry in `MULTI_ROW_MUTATION_EFFECTS`. */
export const ORGANIZATION_ORDER_MUTATION_EFFECTS: Readonly<
  Record<OrganizationOrder["kind"], MultiRowMutationEffects>
> = {
  "set-organization-order": setOrganizationOrder as unknown as MultiRowMutationEffects
};
