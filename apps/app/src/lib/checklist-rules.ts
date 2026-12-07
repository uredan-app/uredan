/**
 * The pure checklist, split, and grouping rules of ADR 0034 and its 2026-11-08 amendment.
 *
 * The server port (`advanced-task-persistence.ts`) applies them inside its owner-locked
 * transaction, and the offline replica applies the same functions to its projection rows, so a
 * command that succeeds locally succeeds on the server unless something changed meanwhile. The
 * server result stays authoritative. This module is client-safe: it imports nothing from the
 * server, the database, or the browser.
 *
 * `checklist-rules.characterization.integration.test.ts` pins these rules to the behavior of the
 * capabilities that existed before them (`checklists.apply_v2`, `tasks.split_duration`,
 * `tasks.group_as_checklist_v3`, and the List cascade of `tasks.assign_organization`).
 */

import type { SyncTask } from "./planner-sync-protocol";

/** At most this many items in one checklist, legacy rows included. */
export const CHECKLIST_ITEM_LIMIT = 100;
/** Group as checklist takes between two and one hundred sources. */
export const GROUP_SOURCE_MIN = 2;
export const GROUP_SOURCE_MAX = 100;
export const MINUTES_PER_DAY = 1440;

/** One checklist row: a canonical child (`taskId` set) or a legacy title-only item. */
export type ChecklistRuleItem = {
  id: string;
  taskId: string | null;
  title: string;
  completed: boolean;
  version: number;
};

/**
 * Where an item goes: after `afterTaskId` (its predecessor) or before `beforeTaskId` (its
 * successor). Both null appends.
 */
export type ChecklistAnchor = {
  afterTaskId: string | null;
  beforeTaskId: string | null;
};

/** The task facts these rules read. */
export type ChecklistRuleTask = {
  id: string;
  title: string;
  listId: string | null;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  plannedStartMinutes: number | null;
  plannedMinutes: number | null;
  completed: boolean;
  /** The checklist parent this task is linked under, or null. */
  parentTaskId: string | null;
  /** Whether the task owns checklist rows, legacy or linked. */
  hasChecklist: boolean;
  recurring: boolean;
  /** A task created from an external calendar event. */
  calendarEvent: boolean;
};

/**
 * The rule facts of a synchronized task, as the replica and a pull hold it.
 *
 * One fact is narrower than the server's: a pull reports recurrence only for an active or paused
 * series, while the server also refuses a former occurrence of a stopped series, because
 * `undo_stop` could make it recur again. The replica then accepts a command the server refuses,
 * and the owner sees the refusal in conflict Review.
 */
export function checklistRuleTask(task: SyncTask): ChecklistRuleTask {
  return {
    id: task.id,
    title: task.title,
    listId: task.listId,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    plannedStartMinutes: task.plannedStartMinutes ?? null,
    plannedMinutes: task.plannedMinutes,
    completed: task.completedAt !== null,
    parentTaskId: task.parentTaskId ?? null,
    hasChecklist: (task.checklistItems?.length ?? 0) > 0,
    recurring: (task.recurrenceStatus ?? null) !== null,
    calendarEvent: task.origin?.kind === "google_calendar"
  };
}

/**
 * Why a rule refuses. Each one maps to the message the server has always returned for it, so the
 * browser, MCP, and the replica describe a refusal the same way.
 */
export type ChecklistRuleViolation =
  | "nested-parent"
  | "recurring-parent"
  | "item-limit"
  | "nested-source"
  | "source-has-checklist"
  | "recurring-source"
  | "split-completed"
  | "split-without-duration"
  | "split-calendar-event"
  | "split-recurring"
  | "split-checklist-task";

export const CHECKLIST_RULE_MESSAGES: Readonly<Record<ChecklistRuleViolation, string>> = {
  "nested-parent": "A checklist task cannot contain another checklist.",
  "recurring-parent": "A recurring task cannot contain checklist tasks.",
  "item-limit": "A task can contain at most 100 checklist items.",
  "nested-source": "A checklist task cannot be grouped into another checklist.",
  "source-has-checklist": "A task with checklist items cannot become a checklist task.",
  "recurring-source": "Recurring tasks cannot be converted into checklist tasks.",
  "split-completed": "A completed task cannot be split.",
  "split-without-duration": "Set a duration before splitting this task.",
  "split-calendar-event": "Calendar events cannot be split into tasks.",
  "split-recurring": "Recurring tasks cannot be split.",
  "split-checklist-task": "Checklist tasks cannot be split."
};

// Anchors

/**
 * The index an anchored item takes in `items` (LF-39, ADR 0055 "Moves"): right after its
 * predecessor if that is still linked, else right before its successor, else the original edge
 * (the start when it had no predecessor), else the end.
 */
export function checklistAnchorIndex(
  items: readonly Pick<ChecklistRuleItem, "taskId">[],
  anchor: ChecklistAnchor
): number {
  const afterIndex =
    anchor.afterTaskId === null
      ? -1
      : items.findIndex(({ taskId }) => taskId === anchor.afterTaskId);
  if (afterIndex >= 0) return afterIndex + 1;
  const beforeIndex =
    anchor.beforeTaskId === null
      ? -1
      : items.findIndex(({ taskId }) => taskId === anchor.beforeTaskId);
  if (beforeIndex >= 0) return beforeIndex;
  if (anchor.afterTaskId === null && anchor.beforeTaskId !== null) return 0;
  return items.length;
}

/** The anchor that puts an item back at `index` of `items`, read from its neighbours. */
export function checklistAnchorAt(
  items: readonly Pick<ChecklistRuleItem, "taskId">[],
  index: number
): ChecklistAnchor {
  return {
    afterTaskId: index > 0 ? (items[index - 1]?.taskId ?? null) : null,
    beforeTaskId: items[index]?.taskId ?? null
  };
}

// Checklist commands

/** A parent may own children unless it is itself a child or recurs. */
export function checklistParentViolation(
  parent: Pick<ChecklistRuleTask, "parentTaskId" | "recurring">
): ChecklistRuleViolation | null {
  if (parent.parentTaskId !== null) return "nested-parent";
  if (parent.recurring) return "recurring-parent";
  return null;
}

/** Adding `count` items, checked against the parent and the current item count. */
export function checklistAddViolation(
  parent: Pick<ChecklistRuleTask, "parentTaskId" | "recurring">,
  currentCount: number,
  count: number
): ChecklistRuleViolation | null {
  return (
    checklistParentViolation(parent) ??
    (currentCount + count > CHECKLIST_ITEM_LIMIT ? "item-limit" : null)
  );
}

export type ChecklistAddition = { itemId: string; taskId: string; title: string };

/** New linked items at the anchor, each at version 1, in the order given. */
export function addChecklistItems(
  items: readonly ChecklistRuleItem[],
  additions: readonly ChecklistAddition[],
  anchor: ChecklistAnchor
): ChecklistRuleItem[] {
  const index = checklistAnchorIndex(items, anchor);
  const added = additions.map(({ itemId, taskId, title }) => ({
    id: itemId,
    taskId,
    title,
    completed: false,
    version: 1
  }));
  return [...items.slice(0, index), ...added, ...items.slice(index)];
}

/**
 * Moves the child's item to the anchor and advances its version. Null when the child is not
 * linked here. Moving to where it already is still advances the version, as `reorder` always did.
 */
export function reorderChecklistItem(
  items: readonly ChecklistRuleItem[],
  childTaskId: string,
  anchor: ChecklistAnchor
): ChecklistRuleItem[] | null {
  const index = items.findIndex(({ taskId }) => taskId === childTaskId);
  if (index < 0) return null;
  const moving = items[index]!;
  const rest = [...items.slice(0, index), ...items.slice(index + 1)];
  const target = checklistAnchorIndex(rest, anchor);
  return [
    ...rest.slice(0, target),
    { ...moving, version: moving.version + 1 },
    ...rest.slice(target)
  ];
}

export type ChecklistRemoval = {
  items: ChecklistRuleItem[];
  removed: ChecklistRuleItem;
  /** The neighbours it had, so Undo can put it back between them. */
  anchor: ChecklistAnchor;
};

/** Unlinks the child's item. Null when the child is not linked here. */
export function removeChecklistItem(
  items: readonly ChecklistRuleItem[],
  childTaskId: string
): ChecklistRemoval | null {
  const index = items.findIndex(({ taskId }) => taskId === childTaskId);
  if (index < 0) return null;
  const rest = [...items.slice(0, index), ...items.slice(index + 1)];
  return { items: rest, removed: items[index]!, anchor: checklistAnchorAt(rest, index) };
}

/** Relinks a restored child at its former neighbours. */
export function restoreChecklistItem(
  items: readonly ChecklistRuleItem[],
  restored: ChecklistRuleItem,
  anchor: ChecklistAnchor
): ChecklistRuleItem[] {
  const index = checklistAnchorIndex(items, anchor);
  return [...items.slice(0, index), restored, ...items.slice(index)];
}

/** A new child's fields: the parent's List and otherwise empty or default values. */
export function checklistChildFields(parent: Pick<ChecklistRuleTask, "listId">) {
  return {
    listId: parent.listId,
    notes: null,
    plannedMinutes: null,
    plannedStartMinutes: null,
    priority: "none" as const,
    plannedDate: null,
    backlogWeekStart: null,
    dueDate: null,
    dueTime: null
  };
}

/** Parent progress as the server projects it: null without items. */
export function checklistProgressOf(
  items: readonly Pick<ChecklistRuleItem, "completed">[]
): { completed: number; total: number } | null {
  if (items.length === 0) return null;
  return { completed: items.filter(({ completed }) => completed).length, total: items.length };
}

/**
 * The List cascade: when a parent's List changes, every active linked child follows it. Returns
 * the children whose List changes.
 */
export function checklistListCascade<Child extends Pick<ChecklistRuleTask, "id" | "listId">>(
  parentListId: string | null,
  children: readonly Child[]
): Child[] {
  return children.filter(({ listId }) => listId !== parentListId);
}

// Group as checklist

/** A source that cannot be grouped, checked in the server's order. */
export function groupSourceViolation(
  source: Pick<ChecklistRuleTask, "parentTaskId" | "hasChecklist" | "recurring">
): ChecklistRuleViolation | null {
  if (source.parentTaskId !== null) return "nested-source";
  if (source.hasChecklist) return "source-has-checklist";
  if (source.recurring) return "recurring-source";
  return null;
}

export type ChecklistGroupPlan = {
  /** The shared execution placement, which moves to the parent, or null when sources differ. */
  placement: { plannedDate: string | null; backlogWeekStart: string | null } | null;
  /** The parent's List: the shared one, or null when sources differ. */
  listId: string | null;
  /** Whether the sources share one List; when they do not, each moves to the null List. */
  sharesList: boolean;
};

/**
 * How grouping places the new parent (ADR 0034): a placement shared by every source moves to
 * the parent, and a List shared by every source becomes the parent's; otherwise the parent is
 * unplaced and every source moves to the parent's null List. Sources are in visible order; the
 * first one also lends the parent its position.
 */
export function planChecklistGroup(
  sources: readonly Pick<ChecklistRuleTask, "listId" | "plannedDate" | "backlogWeekStart">[]
): ChecklistGroupPlan {
  const first = sources[0];
  if (!first) throw new RangeError("Group as checklist needs at least one source.");
  const sharesPlacement = sources.every(
    (source) =>
      source.plannedDate === first.plannedDate && source.backlogWeekStart === first.backlogWeekStart
  );
  const sharesList = sources.every((source) => source.listId === first.listId);
  return {
    placement: sharesPlacement
      ? { plannedDate: first.plannedDate, backlogWeekStart: first.backlogWeekStart }
      : null,
    listId: sharesList ? first.listId : null,
    sharesList
  };
}

/** A grouped source's fields: linked under the parent, in its List, and no longer placed. */
export function groupedSourceFields(parentTaskId: string, plan: ChecklistGroupPlan) {
  return {
    parentTaskId,
    listId: plan.listId,
    plannedDate: null,
    backlogWeekStart: null,
    plannedStartMinutes: null
  };
}

/** What `tasks.group_as_checklist_v4` and the sync mutation expect of each source. */
export type ChecklistGroupSourceExpectation = {
  listId: string | null;
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

/**
 * The fields of a source that no longer match what the caller saw. A source that became a
 * child, gained a checklist, or started recurring reports that state as changed as well.
 */
export function groupSourceChanges(
  source: Pick<
    ChecklistRuleTask,
    "listId" | "plannedDate" | "backlogWeekStart" | "parentTaskId" | "hasChecklist" | "recurring"
  >,
  expected: ChecklistGroupSourceExpectation
): string[] {
  const changes: string[] = [];
  if (source.listId !== expected.listId) changes.push("listId");
  if (
    source.plannedDate !== expected.plannedDate ||
    source.backlogWeekStart !== expected.backlogWeekStart
  ) {
    changes.push("placement");
  }
  if (source.parentTaskId !== null) changes.push("parentTaskId");
  if (source.hasChecklist) changes.push("checklist");
  if (source.recurring) changes.push("recurrence");
  return changes;
}

// Split duration

/** A source that cannot be split, checked in the server's order. */
export function splitSourceViolation(
  source: Pick<
    ChecklistRuleTask,
    "completed" | "plannedMinutes" | "calendarEvent" | "recurring" | "parentTaskId"
  >
): ChecklistRuleViolation | null {
  if (source.completed) return "split-completed";
  if (source.plannedMinutes === null) return "split-without-duration";
  if (source.calendarEvent) return "split-calendar-event";
  if (source.recurring) return "split-recurring";
  if (source.parentTaskId !== null) return "split-checklist-task";
  return null;
}

/**
 * The new task's fixed start: right after the source's remaining time when the source has a
 * fixed start and that end stays inside the day, else no fixed start.
 */
export function splitCreatedStartMinutes(
  sourceStartMinutes: number | null,
  remainingMinutes: number
): number | null {
  if (sourceStartMinutes === null) return null;
  const start = sourceStartMinutes + remainingMinutes;
  return start < MINUTES_PER_DAY ? start : null;
}
