/**
 * The pure checklist, split, and grouping rules of ADR 0034's 2026-11-08 amendment.
 *
 * One implementation serves both sides. The versioned server capabilities the amendment adds
 * (`checklists.apply_v3`, `tasks.split_duration_v2`, and `tasks.group_as_checklist_v4`) call
 * these functions inside their owner-locked transaction, and every rule they apply lives here.
 * The offline replica will apply the same functions to its projection rows for the six checklist
 * sync kinds, which the server settles through those same capabilities. A command that succeeds
 * locally then succeeds on the server unless its inputs changed meanwhile, and the server result
 * stays authoritative. This module is client-safe: it imports nothing from the server, the
 * database, or the browser.
 *
 * **No replica path may use this module to predict the live earlier versions.** It intentionally
 * differs from `checklists.apply_v2`, `tasks.split_duration` v1, and `tasks.group_as_checklist_v3`,
 * which keep their own code and behavior and still serve the online browser paths. A replica that
 * applied these rules to them would predict results they do not produce: for example, it would
 * refuse a recurring parent (`recurring-parent`) that v2 accepts, and place a split copy
 * (`splitCreatedPosition`) where v1 does not.
 * `checklist-rules.characterization.integration.test.ts` pins every rule here that equals the
 * live versions, with edge cases, and each intended difference:
 *
 * - add refuses a recurring parent (`recurring-parent`), as the amendment specifies; v2 accepts
 *   one;
 * - add and restore are idempotent by item ID, so a replayed command changes nothing; v2 refuses
 *   an item ID that is already in use;
 * - restore puts the child in its parent's current List; v2 leaves the List the child had when
 *   it was removed;
 * - split puts the copy directly after the source in Planner and List order; v1 adds 0.5 to the
 *   source's sort keys, so a second split of one source lands after the first copy;
 * - group gives the parent the first source's exact position key when the placement is shared,
 *   and otherwise the top of the unplaced tasks, as the replica's create does; v3 derives both
 *   from the legacy numeric sort key.
 */

import type { SyncTask } from "./planner-sync-protocol";
import { comparePositionKeys, positionKeyBetween } from "./planner-position";

/** At most this many items in one checklist, legacy rows included. */
export const CHECKLIST_ITEM_LIMIT = 100;
/** Group as checklist takes between two and one hundred sources. */
export const GROUP_SOURCE_MIN = 2;
export const GROUP_SOURCE_MAX = 100;
export const MINUTES_PER_DAY = 1440;
/** The gap between List (organization) sort keys, as the server allocates them. */
export const ORGANIZATION_SORT_KEY_STEP = 1024;

const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000;

/** One checklist row: a canonical child (`taskId` set) or a legacy title-only item. */
export type ChecklistRuleItem = {
  id: string;
  taskId: string | null;
  title: string;
  completed: boolean;
  version: number;
};

/**
 * Where an item goes: after the item `afterItemId` (its predecessor) or before the item
 * `beforeItemId` (its successor). Anchors name item IDs, so a legacy title-only row anchors as
 * well as a linked child. Both null appends.
 */
export type ChecklistAnchor = {
  afterItemId: string | null;
  beforeItemId: string | null;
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

/** A task's place in Planner order (`positionKey`) and List order (`organizationSortKey`). */
export type ChecklistPosition = {
  id: string;
  positionKey: string;
  /** The effective List sort key: the task's own, else its legacy Planner sort key. */
  organizationSortKey: number;
};

/**
 * The rule facts of a synchronized task, as the replica and a pull hold it. The server reads the
 * same facts from its rows.
 *
 * Two facts can be narrower than the server's, and then the replica accepts a command the server
 * refuses, which the owner sees in conflict Review:
 *
 * - recurrence: a pull reports `recurrenceStatus` only for an active or paused series, while the
 *   server also refuses a former occurrence of a stopped series, because `undo_stop` could make
 *   it recur again;
 * - calendar origin: a pull serializes one origin and prefers Gmail and then GitHub over a
 *   calendar event (`serializedTaskOrigin` in `planner-server.ts`), while the server checks the
 *   task's own `originKind`. Each origin is set only when its capture creates the task, so a
 *   calendar task never has another origin and the two agree. Only a calendar origin that fails
 *   lenient parsing (and degrades to none) differs.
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

/** The legacy numeric sort key a position key stands for, as the server stores it. */
export function legacySortKeyOf(positionKey: string): number {
  return Number(BigInt(positionKey)) / LEGACY_SORT_KEY_SCALE;
}

/** A synchronized task's position facts. */
export function checklistPosition(task: SyncTask): ChecklistPosition {
  return {
    id: task.id,
    positionKey: task.positionKey,
    organizationSortKey: task.organizationSortKey ?? legacySortKeyOf(task.positionKey)
  };
}

/**
 * Why a rule refuses, and the message the server returns for it, so the browser, MCP, and the
 * replica describe a refusal the same way. The earlier versions return the same message for
 * every refusal they share, which the characterization pins. Two are new with
 * `checklists.apply_v3`: `recurring-parent`, which the amendment adds, and `item-id-in-use`,
 * whose message v2 returns for any repeated item ID, while v3 refuses only an ID that names a
 * different child.
 */
export type ChecklistRuleViolation =
  | "empty-title"
  | "nested-parent"
  | "recurring-parent"
  | "item-id-in-use"
  | "item-limit"
  | "child-list-change"
  | "nested-source"
  | "source-has-checklist"
  | "recurring-source"
  | "split-completed"
  | "split-without-duration"
  | "split-calendar-event"
  | "split-recurring"
  | "split-checklist-task";

export const CHECKLIST_RULE_MESSAGES: Readonly<Record<ChecklistRuleViolation, string>> = {
  "empty-title": "Enter a task title.",
  "nested-parent": "A checklist task cannot contain another checklist.",
  "recurring-parent": "A recurring task cannot contain checklist tasks.",
  "item-id-in-use": "A checklist item ID already exists.",
  "item-limit": "A task can contain at most 100 checklist items.",
  "child-list-change": "A checklist task inherits its parent List and cannot move independently.",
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
 * predecessor if that item is still there, else right before its successor, else the original
 * edge (the start when it had no predecessor), else the end.
 */
export function checklistAnchorIndex(
  items: readonly Pick<ChecklistRuleItem, "id">[],
  anchor: ChecklistAnchor
): number {
  const afterIndex =
    anchor.afterItemId === null ? -1 : items.findIndex(({ id }) => id === anchor.afterItemId);
  if (afterIndex >= 0) return afterIndex + 1;
  const beforeIndex =
    anchor.beforeItemId === null ? -1 : items.findIndex(({ id }) => id === anchor.beforeItemId);
  if (beforeIndex >= 0) return beforeIndex;
  if (anchor.afterItemId === null && anchor.beforeItemId !== null) return 0;
  return items.length;
}

/** The anchor that puts an item at `index` of `items`, read from its neighbours there. */
export function checklistAnchorAt(
  items: readonly Pick<ChecklistRuleItem, "id">[],
  index: number
): ChecklistAnchor {
  return {
    afterItemId: index > 0 ? (items[index - 1]?.id ?? null) : null,
    beforeItemId: items[index]?.id ?? null
  };
}

// Checklist commands

/** A checklist title as the server stores it. */
export function checklistItemTitle(title: string): string {
  return title.trim();
}

/**
 * A parent may own children unless it is itself a child or recurs. `recurring-parent` is a v3 rule
 * from the amendment: the live `checklists.apply_v2` accepts a recurring parent.
 */
export function checklistParentViolation(
  parent: Pick<ChecklistRuleTask, "parentTaskId" | "recurring">
): ChecklistRuleViolation | null {
  if (parent.parentTaskId !== null) return "nested-parent";
  if (parent.recurring) return "recurring-parent";
  return null;
}

export type ChecklistAddition = { itemId: string; taskId: string; title: string };

/** Whether `items` already holds `addition` exactly: the same item ID for the same child. */
function holdsAddition(items: readonly ChecklistRuleItem[], addition: ChecklistAddition): boolean {
  return items.some(({ id, taskId }) => id === addition.itemId && taskId === addition.taskId);
}

/** The additions `items` does not hold yet: the children an add still has to create. */
export function newChecklistAdditions(
  items: readonly ChecklistRuleItem[],
  additions: readonly ChecklistAddition[]
): ChecklistAddition[] {
  return additions.filter((addition) => !holdsAddition(items, addition));
}

/**
 * Adding `additions` to `items` under `parent`. A title that is empty after trimming is
 * `empty-title`, checked first because the server's input schema refuses it before reading any
 * state, replays included. An addition `items` already holds is a replay and costs nothing; an
 * item ID or child already linked otherwise is `item-id-in-use`. The limit counts only the
 * additions still to make.
 */
export function checklistAddViolation(
  parent: Pick<ChecklistRuleTask, "parentTaskId" | "recurring">,
  items: readonly ChecklistRuleItem[],
  additions: readonly ChecklistAddition[]
): ChecklistRuleViolation | null {
  if (additions.some(({ title }) => checklistItemTitle(title) === "")) return "empty-title";
  const parentViolation = checklistParentViolation(parent);
  if (parentViolation) return parentViolation;
  const pending = newChecklistAdditions(items, additions);
  const itemIds = new Set(pending.map(({ itemId }) => itemId));
  const taskIds = new Set(pending.map(({ taskId }) => taskId));
  if (
    itemIds.size !== pending.length ||
    taskIds.size !== pending.length ||
    items.some(({ id, taskId }) => itemIds.has(id) || (taskId !== null && taskIds.has(taskId)))
  ) {
    return "item-id-in-use";
  }
  return items.length + pending.length > CHECKLIST_ITEM_LIMIT ? "item-limit" : null;
}

/**
 * New linked items at the anchor, in the order given, each open, at version 1, and with its
 * title trimmed. Additions `items` already holds are skipped, so a replay changes nothing.
 */
export function addChecklistItems(
  items: readonly ChecklistRuleItem[],
  additions: readonly ChecklistAddition[],
  anchor: ChecklistAnchor
): ChecklistRuleItem[] {
  const added = newChecklistAdditions(items, additions).map(({ itemId, taskId, title }) => ({
    id: itemId,
    taskId,
    title: checklistItemTitle(title),
    completed: false,
    version: 1
  }));
  if (added.length === 0) return [...items];
  const index = checklistAnchorIndex(items, anchor);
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

/** Whether a restore of `removed` already happened: `items` holds its item ID or its child. */
export function checklistRestoreApplied(
  items: readonly Pick<ChecklistRuleItem, "id" | "taskId">[],
  removed: Pick<ChecklistRuleItem, "id" | "taskId">
): boolean {
  return items.some(
    ({ id, taskId }) => id === removed.id || (removed.taskId !== null && taskId === removed.taskId)
  );
}

/**
 * Whether a removed child can no longer rejoin its parent: since it was removed it joined another
 * checklist or gained checklist rows of its own. Its state changed after the client saw it, so the
 * server reports a conflict about the checklist rather than a rule refusal.
 */
export function checklistRestoreChildChanged(
  child: Pick<ChecklistRuleTask, "parentTaskId" | "hasChecklist">
): boolean {
  return child.parentTaskId !== null || child.hasChecklist;
}

/** Restoring one item under `parent`: the parent rules and the item limit, as for an add. */
export function checklistRestoreViolation(
  parent: Pick<ChecklistRuleTask, "parentTaskId" | "recurring">,
  items: readonly unknown[]
): ChecklistRuleViolation | null {
  return (
    checklistParentViolation(parent) ??
    (items.length + 1 > CHECKLIST_ITEM_LIMIT ? "item-limit" : null)
  );
}

/**
 * Relinks a removed item at its former neighbours with its version advanced, as v2's `restore`
 * does. `removed` is the item as it was when removed. When the restore already happened
 * (`checklistRestoreApplied`), nothing changes.
 */
export function restoreChecklistItem(
  items: readonly ChecklistRuleItem[],
  removed: ChecklistRuleItem,
  anchor: ChecklistAnchor
): ChecklistRuleItem[] {
  if (checklistRestoreApplied(items, removed)) return [...items];
  const index = checklistAnchorIndex(items, anchor);
  return [
    ...items.slice(0, index),
    { ...removed, version: removed.version + 1 },
    ...items.slice(index)
  ];
}

/**
 * The List of a linked child: always its parent's current List. Add creates children there,
 * restore moves a child back there, and the List cascade keeps them there.
 */
export function checklistChildListId(parent: Pick<ChecklistRuleTask, "listId">): string | null {
  return parent.listId;
}

/** A new child's fields: the parent's List and otherwise empty or default values. */
export function checklistChildFields(parent: Pick<ChecklistRuleTask, "listId">) {
  return {
    listId: checklistChildListId(parent),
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

/** A linked child cannot change List by itself; it follows its parent's. */
export function checklistChildListChangeViolation(
  task: Pick<ChecklistRuleTask, "parentTaskId">
): ChecklistRuleViolation | null {
  return task.parentTaskId === null ? null : "child-list-change";
}

/** Parent progress as the server projects it: null without items. */
export function checklistProgressOf(
  items: readonly Pick<ChecklistRuleItem, "completed">[]
): { completed: number; total: number } | null {
  if (items.length === 0) return null;
  return { completed: items.filter(({ completed }) => completed).length, total: items.length };
}

/**
 * The List cascade: when a parent is assigned a List, every active linked child is assigned the
 * same List, in checklist order, including children that were already in it. Pass the children
 * in checklist order. The server also gives each one a new List sort key and version in that
 * assignment; both are server-allocated, so the replica takes them from the pull, as it already
 * does for the parent's own `assign-list`.
 */
export function checklistListCascade<Child extends Pick<ChecklistRuleTask, "id" | "listId">>(
  parentListId: string | null,
  children: readonly Child[]
): Child[] {
  return children.map((child) => ({ ...child, listId: parentListId }));
}

// Positions

/** A position key directly after `previous` and before `next`, or `previous` without a gap. */
function positionKeyAfter(previous: string, next: string | null): string {
  if (next !== null && comparePositionKeys(next, previous) <= 0) return previous;
  return positionKeyBetween(previous, next) ?? previous;
}

/** The position key at the top of `order`, as the replica's create chooses it. */
export function topPositionKey(order: readonly Pick<ChecklistPosition, "positionKey">[]): string {
  const first = order[0]?.positionKey ?? null;
  // Nothing sorts before the lowest key; share it.
  if (first !== null && BigInt(first) === 0n) return first;
  return positionKeyBetween(null, first) ?? first!;
}

/** The List sort key at the top of `order`, as the server allocates it for a new task. */
export function topOrganizationSortKey(
  order: readonly Pick<ChecklistPosition, "organizationSortKey">[]
): number {
  const first = order[0];
  return first
    ? first.organizationSortKey - ORGANIZATION_SORT_KEY_STEP
    : ORGANIZATION_SORT_KEY_STEP;
}

/** The task after `id` in `order`, or null when it is last or absent. */
function successorOf<Item extends { id: string }>(order: readonly Item[], id: string): Item | null {
  const index = order.findIndex((item) => item.id === id);
  return index < 0 ? null : (order[index + 1] ?? null);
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
 * first one also lends the parent its position (`groupParentPosition`).
 */
export function planChecklistGroup(
  sources: readonly Pick<ChecklistRuleTask, "listId" | "plannedDate" | "backlogWeekStart">[]
): ChecklistGroupPlan {
  if (sources.length < GROUP_SOURCE_MIN || sources.length > GROUP_SOURCE_MAX) {
    throw new RangeError(
      `Group as checklist takes ${GROUP_SOURCE_MIN} to ${GROUP_SOURCE_MAX} sources.`
    );
  }
  const first = sources[0]!;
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

/**
 * The new parent's position. With a shared placement it takes the first source's exact place
 * in Planner order, which that source leaves; otherwise it goes to the top of `unplacedOrder`.
 * With a shared List it takes the first source's List sort key; otherwise it goes to the top of
 * `braindumpOrder`.
 *
 * @param unplacedOrder the tasks with no placement, in Planner order, before grouping
 * @param braindumpOrder the tasks in no List, in List order, before grouping
 */
export function groupParentPosition(
  first: Pick<ChecklistPosition, "positionKey" | "organizationSortKey">,
  plan: ChecklistGroupPlan,
  unplacedOrder: readonly Pick<ChecklistPosition, "positionKey">[],
  braindumpOrder: readonly Pick<ChecklistPosition, "organizationSortKey">[]
): { positionKey: string; organizationSortKey: number } {
  return {
    positionKey: plan.placement ? first.positionKey : topPositionKey(unplacedOrder),
    organizationSortKey: plan.sharesList
      ? first.organizationSortKey
      : topOrganizationSortKey(braindumpOrder)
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

/**
 * The new parent's items: one per source in visible order, each carrying the source's title and
 * completion, at version 1.
 */
export function groupChecklistItems(
  sources: readonly Pick<ChecklistRuleTask, "id" | "title" | "completed">[],
  itemIds: readonly string[]
): ChecklistRuleItem[] {
  if (itemIds.length !== sources.length) {
    throw new RangeError("Group as checklist needs one item ID for each source.");
  }
  return sources.map((source, index) => ({
    id: itemIds[index]!,
    taskId: source.id,
    title: checklistItemTitle(source.title),
    completed: source.completed,
    version: 1
  }));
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

/**
 * The copy's position: directly after the source and before the task that followed it, both in
 * Planner order among the tasks of the source's placement and in List order among the tasks of
 * its List (ADR 0036, "one active adjacent task"). Without a gap between the two, the copy
 * shares the source's key and follows it as the newer task.
 *
 * This is `tasks.split_duration_v2`'s position. The live v1 adds 0.5 to the source's sort keys
 * instead, so its copy lands elsewhere, notably after an earlier copy of the same source.
 *
 * @param placementOrder the tasks of the source's placement, in Planner order, source included
 * @param listOrder the tasks of the source's List, in List order, source included
 */
export function splitCreatedPosition(
  source: ChecklistPosition,
  placementOrder: readonly Pick<ChecklistPosition, "id" | "positionKey">[],
  listOrder: readonly Pick<ChecklistPosition, "id" | "organizationSortKey">[]
): { positionKey: string; organizationSortKey: number } {
  const nextInPlacement = successorOf(placementOrder, source.id);
  const nextInList = successorOf(listOrder, source.id);
  const organizationSortKey =
    nextInList === null
      ? source.organizationSortKey + ORGANIZATION_SORT_KEY_STEP
      : nextInList.organizationSortKey > source.organizationSortKey
        ? (source.organizationSortKey + nextInList.organizationSortKey) / 2
        : source.organizationSortKey;
  return {
    positionKey: positionKeyAfter(source.positionKey, nextInPlacement?.positionKey ?? null),
    organizationSortKey
  };
}
