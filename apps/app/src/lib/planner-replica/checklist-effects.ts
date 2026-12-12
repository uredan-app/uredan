import {
  addChecklistItems,
  checklistItemTitle,
  checklistProgressOf,
  groupChecklistItems,
  groupedSourceFields,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  type ChecklistAnchor,
  type ChecklistRuleItem
} from "../checklist-rules";
import type { SyncMutation, SyncTask } from "../planner-sync-protocol";
import type { MultiRowMutationEffects } from "./task-materialization";

/**
 * How Track D's kinds (ADR 0034, 2026-11-08 amendment) project onto the replica's task rows,
 * through `MULTI_ROW_MUTATION_EFFECTS`. Each effect sees one row at a time, so it uses only that
 * row and the mutation, whose projection fields carry what the client saw when it queued the
 * change. The rules are `checklist-rules.ts`, which `checklists.apply_v3`,
 * `tasks.split_duration_v2`, and `tasks.group_as_checklist_v4` apply on the server.
 *
 * The projection shows the change until the server's result arrives, and the pull stays
 * authoritative:
 *
 * - A row the replica already holds is kept as the pull left it, apart from the fields the kind
 *   writes. A created row is created only while the replica does not hold it, so a replay over
 *   the server's result changes nothing.
 * - Server-allocated values come from the pull: versions, revisions, a new child's position, the
 *   List sort keys the List cascade assigns, and the parent's `checklistPlannedMinutes`.
 * - A command checks the rules before it queues a change. The effects do not check them again,
 *   because a row cannot see the others; a change the server then refuses is settled in conflict
 *   Review, and the replica returns to the server's state.
 */

/** Where an item goes, from a mutation's item-ID anchors. */
function anchorOf(mutation: { afterId: string | null; beforeId: string | null }): ChecklistAnchor {
  return { afterItemId: mutation.afterId, beforeItemId: mutation.beforeId };
}

function itemsOf(task: SyncTask): ChecklistRuleItem[] {
  return task.checklistItems ?? [];
}

/** The parent with these items and the progress the server projects from them. */
function withItems(task: SyncTask, items: ChecklistRuleItem[], at: string): SyncTask {
  return {
    ...task,
    checklistItems: items,
    checklistProgress: checklistProgressOf(items),
    updatedAt: at
  };
}

/**
 * A key past every real one, for a task the replica creates without placement. The server gives
 * such a task its own key, which the pull brings; until then, an unplaced checklist child is not
 * listed in any planner group (`taskProjectionGroups`), and this key keeps it after every
 * unplaced task, so the others keep their order.
 */
const UNPLACED_PROJECTION_POSITION_KEY = "9".repeat(40);

/** A task row the replica creates for a change, with server-owned values at their defaults. */
function createdRow(
  fields: Pick<SyncTask, "id" | "title" | "positionKey"> & Partial<SyncTask>,
  at: string
): SyncTask {
  return {
    notes: null,
    plannedMinutes: null,
    plannedStartMinutes: null,
    priority: "none",
    plannedDate: null,
    backlogWeekStart: null,
    completedAt: null,
    rolloverCount: 0,
    version: 0,
    listId: null,
    organizationSortKey: null,
    dueDate: null,
    dueTime: null,
    checklistProgress: null,
    checklistPlannedMinutes: null,
    checklistItems: [],
    labels: [],
    workSessions: [],
    recurrenceStatus: null,
    reminder: null,
    origin: null,
    revision: "0",
    createdAt: at,
    updatedAt: at,
    ...fields
  };
}

type Mutation<Kind extends SyncMutation["kind"]> = Extract<SyncMutation, { kind: Kind }>;

/** The effects of one kind, typed to its mutation. */
function effects<Kind extends SyncMutation["kind"]>(definition: {
  rows(mutation: Mutation<Kind>): readonly string[];
  apply(
    task: SyncTask | null,
    mutation: Mutation<Kind>,
    at: string,
    rowId: string
  ): SyncTask | null;
}): MultiRowMutationEffects {
  return definition as unknown as MultiRowMutationEffects;
}

/**
 * `checklist-add`: the new items go into the parent at their anchor, and each new child is
 * created in the parent's List as the client saw it (`childListId`).
 */
const checklistAdd = effects<"checklist-add">({
  rows: (mutation) => [mutation.taskId, ...mutation.affectedTaskIds],
  apply(task, mutation, at, rowId) {
    if (rowId === mutation.taskId) {
      if (!task) return null;
      return withItems(
        task,
        addChecklistItems(itemsOf(task), mutation.items, anchorOf(mutation)),
        at
      );
    }
    if (task) return task;
    const item = mutation.items.find(({ taskId }) => taskId === rowId);
    if (!item) return null;
    return createdRow(
      {
        id: item.taskId,
        title: checklistItemTitle(item.title),
        parentTaskId: mutation.taskId,
        listId: mutation.childListId,
        positionKey: UNPLACED_PROJECTION_POSITION_KEY
      },
      at
    );
  }
});

/** `checklist-reorder`: only the parent changes. A child no longer linked there changes nothing. */
const checklistReorder = effects<"checklist-reorder">({
  rows: (mutation) => [mutation.taskId],
  apply(task, mutation, at, rowId) {
    if (!task || rowId !== mutation.taskId) return task;
    const items = reorderChecklistItem(itemsOf(task), mutation.childTaskId, anchorOf(mutation));
    return items ? withItems(task, items, at) : task;
  }
});

/**
 * `checklist-remove`: the item leaves the parent and the child moves to Trash, so its row leaves
 * the replica. A child that is no longer linked there stays, as the server leaves it.
 */
const checklistRemove = effects<"checklist-remove">({
  rows: (mutation) => [mutation.taskId, mutation.childTaskId],
  apply(task, mutation, at, rowId) {
    if (!task) return null;
    if (rowId === mutation.taskId) {
      const removal = removeChecklistItem(itemsOf(task), mutation.childTaskId);
      return removal ? withItems(task, removal.items, at) : task;
    }
    return task.parentTaskId === mutation.taskId ? null : task;
  }
});

/**
 * `checklist-restore`: the item returns between its former neighbours at the next version, and
 * the child returns from Trash under the parent. A child that joined another checklist or gained
 * its own items stays as it is, because the server answers that restore with a conflict. The
 * replica holds no row for a child in Trash, so until the pull brings it back the child is shown
 * from the item's projection: its title and completion, in no List. The server moves it to the
 * parent's List, which neither the child's row nor the mutation carries.
 */
const checklistRestore = effects<"checklist-restore">({
  rows: (mutation) => [mutation.taskId, mutation.childTaskId],
  apply(task, mutation, at, rowId) {
    if (rowId === mutation.taskId) {
      if (!task) return null;
      const removed: ChecklistRuleItem = {
        id: mutation.itemId,
        taskId: mutation.childTaskId,
        title: mutation.title,
        completed: mutation.completed,
        version: mutation.itemVersion
      };
      return withItems(task, restoreChecklistItem(itemsOf(task), removed, anchorOf(mutation)), at);
    }
    if (task) {
      const parentTaskId = task.parentTaskId ?? null;
      if (parentTaskId !== null && parentTaskId !== mutation.taskId) return task;
      if ((task.checklistItems?.length ?? 0) > 0) return task;
      return { ...task, parentTaskId: mutation.taskId, updatedAt: at };
    }
    return createdRow(
      {
        id: mutation.childTaskId,
        title: mutation.title,
        completedAt: mutation.completed ? at : null,
        parentTaskId: mutation.taskId,
        positionKey: UNPLACED_PROJECTION_POSITION_KEY
      },
      at
    );
  }
});

/**
 * `split-duration`: the source keeps `originalPlannedMinutes`, and the copy is created from the
 * source as the client saw it, directly after it (`created`, from `splitCreatedPosition`).
 */
const splitDuration = effects<"split-duration">({
  rows: (mutation) => [mutation.taskId, mutation.createdTaskId],
  apply(task, mutation, at, rowId) {
    if (rowId === mutation.taskId) {
      return task
        ? { ...task, plannedMinutes: mutation.originalPlannedMinutes, updatedAt: at }
        : null;
    }
    if (task) return task;
    return createdRow(
      {
        ...mutation.created,
        id: mutation.createdTaskId,
        plannedMinutes: mutation.createdPlannedMinutes
      },
      at
    );
  }
});

/**
 * `group-as-checklist`: the parent is created where the client planned it (`parent`, from
 * `planChecklistGroup` and `groupParentPosition`) with one item per source, and each source moves
 * inside it, unplaced and in the parent's List.
 */
const groupAsChecklist = effects<"group-as-checklist">({
  rows: (mutation) => [mutation.taskId, ...mutation.affectedTaskIds],
  apply(task, mutation, at, rowId) {
    if (rowId === mutation.taskId) {
      if (task) return task;
      const items = groupChecklistItems(
        mutation.sources.map(({ taskId, title, completed }) => ({ id: taskId, title, completed })),
        mutation.sources.map(({ itemId }) => itemId)
      );
      return withItems(
        createdRow(
          {
            id: mutation.taskId,
            title: checklistItemTitle(mutation.title),
            ...mutation.parent
          },
          at
        ),
        items,
        at
      );
    }
    if (!task) return null;
    return {
      ...task,
      ...groupedSourceFields(mutation.taskId, planChecklistGroup(mutation.sources)),
      updatedAt: at
    };
  }
});

/** Track D's entries in `MULTI_ROW_MUTATION_EFFECTS`. */
export const CHECKLIST_MUTATION_EFFECTS: Readonly<
  Record<
    Extract<
      SyncMutation["kind"],
      | "checklist-add"
      | "checklist-reorder"
      | "checklist-remove"
      | "checklist-restore"
      | "split-duration"
      | "group-as-checklist"
    >,
    MultiRowMutationEffects
  >
> = {
  "checklist-add": checklistAdd,
  "checklist-reorder": checklistReorder,
  "checklist-remove": checklistRemove,
  "checklist-restore": checklistRestore,
  "split-duration": splitDuration,
  "group-as-checklist": groupAsChecklist
};
