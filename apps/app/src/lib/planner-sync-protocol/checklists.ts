import { z } from "zod";

import {
  checklistAddViolation,
  checklistChildListId,
  checklistPosition,
  checklistRuleTask,
  groupParentPosition,
  groupSourceViolation,
  newChecklistAdditions,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  type ChecklistGroupPlan,
  type ChecklistRuleViolation
} from "../checklist-rules";
import type { SyncTask } from "../planner-sync-protocol";
import { entityRecordKey, taskRecordKey } from "./gates";
import { mutationBase } from "./mutation-base";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  backlogWeekStartSchema,
  dateOnlySchema,
  dueTimeSchema,
  hasExclusivePlacement,
  nullableNotesSchema,
  plannedStartMinutesSchema,
  positionKeySchema,
  revisionSchema,
  taskPrioritySchema
} from "./primitives";
import { syncTaskLabelSchemaFor } from "./task";

/**
 * Checklists, split, and grouping (ADR 0034, 2026-11-08 amendment). Each kind is one semantic
 * mutation addressed by its primary task, which the server applies in one owner-locked
 * transaction. `affectedTaskIds` lists every other task it writes, so a later mutation of any of
 * them waits behind it (ADR 0055, "Ordering and dependencies").
 *
 * Fields described as a projection are what the client saw when it queued the change. The
 * replica uses them to show the change before the server answers; the server derives the same
 * values from its current state and stays authoritative.
 */

const CHECKLIST_ITEM_LIMIT = 100;
const titleSchema = z.string().trim().min(1).max(500);
const splitMinutesSchema = z.number().int().min(1).max(1_440);

/**
 * The neighbours a checklist item goes between, with the LF-39 fallback. Both are item IDs, so a
 * legacy title-only row anchors as well as a linked child.
 */
const anchorShape = {
  /** The item it goes after, or null for the start. */
  afterId: z.uuid().nullable(),
  /** The item it goes before, or null for the end. */
  beforeId: z.uuid().nullable()
} as const;

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

const checklistAddItemSchema = z
  .object({
    itemId: z.uuid(),
    taskId: z.uuid(),
    title: titleSchema
  })
  .strict();

export const checklistAddMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("checklist-add"),
    items: z.array(checklistAddItemSchema).min(1).max(CHECKLIST_ITEM_LIMIT),
    ...anchorShape,
    /** Projection: the parent's List, which each new child inherits. */
    childListId: z.uuid().nullable(),
    /** The new children, in item order. */
    affectedTaskIds: z.array(z.uuid()).min(1).max(CHECKLIST_ITEM_LIMIT)
  })
  .strict()
  .refine(({ items }) => unique(items.map(({ itemId }) => itemId)), {
    message: "Checklist item IDs must be unique.",
    path: ["items"]
  })
  .refine(({ items }) => unique(items.map(({ taskId }) => taskId)), {
    message: "Checklist task IDs must be unique.",
    path: ["items"]
  })
  .refine(({ taskId, items }) => items.every((item) => item.taskId !== taskId), {
    message: "A checklist task cannot be its own parent.",
    path: ["items"]
  })
  .refine(
    ({ items, affectedTaskIds }) =>
      sameIds(
        affectedTaskIds,
        items.map(({ taskId }) => taskId)
      ),
    {
      message: "Affected tasks must list the new children in item order.",
      path: ["affectedTaskIds"]
    }
  );

export const checklistReorderMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("checklist-reorder"),
    childTaskId: z.uuid(),
    ...anchorShape,
    /** The neighbouring item IDs before the move, for Review and a local Undo. */
    previousAfterId: z.uuid().nullable(),
    previousBeforeId: z.uuid().nullable(),
    /** A reorder writes only the parent. */
    affectedTaskIds: z.array(z.uuid()).max(0)
  })
  .strict()
  .refine(({ taskId, childTaskId }) => taskId !== childTaskId, {
    message: "A checklist task cannot be its own parent.",
    path: ["childTaskId"]
  });

export const checklistRemoveMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("checklist-remove"),
    childTaskId: z.uuid(),
    /** The child, which moves to Trash. */
    affectedTaskIds: z.array(z.uuid()).length(1)
  })
  .strict()
  .refine(({ taskId, childTaskId }) => taskId !== childTaskId, {
    message: "A checklist task cannot be its own parent.",
    path: ["childTaskId"]
  })
  .refine(({ childTaskId, affectedTaskIds }) => affectedTaskIds[0] === childTaskId, {
    message: "Affected tasks must list the removed child.",
    path: ["affectedTaskIds"]
  });

export const checklistRestoreMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("checklist-restore"),
    childTaskId: z.uuid(),
    itemId: z.uuid(),
    /** The item's version when it was removed; the restore advances it. */
    itemVersion: z.number().int().positive(),
    /** Projection: the restored item as it was removed. */
    title: titleSchema,
    completed: z.boolean(),
    ...anchorShape,
    /** The child, which returns from Trash. */
    affectedTaskIds: z.array(z.uuid()).length(1)
  })
  .strict()
  .refine(({ taskId, childTaskId }) => taskId !== childTaskId, {
    message: "A checklist task cannot be its own parent.",
    path: ["childTaskId"]
  })
  .refine(({ childTaskId, affectedTaskIds }) => affectedTaskIds[0] === childTaskId, {
    message: "Affected tasks must list the restored child.",
    path: ["affectedTaskIds"]
  });

/** Projection: the new task a split creates, copied from the source as the client saw it. */
const splitCreatedTaskSchema = z
  .object({
    title: titleSchema,
    notes: nullableNotesSchema,
    priority: taskPrioritySchema,
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable(),
    plannedStartMinutes: plannedStartMinutesSchema.nullable(),
    positionKey: positionKeySchema,
    organizationSortKey: z.number().finite(),
    listId: z.uuid().nullable(),
    dueDate: dateOnlySchema.nullable(),
    dueTime: dueTimeSchema.nullable(),
    labels: z.array(syncTaskLabelSchemaFor("strict")).max(100)
  })
  .strict()
  .refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

export const splitDurationMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("split-duration"),
    createdTaskId: z.uuid(),
    /** The source's estimate after the split. */
    originalPlannedMinutes: splitMinutesSchema,
    createdPlannedMinutes: splitMinutesSchema,
    /** The source's estimate the client split; a different one is a conflict. */
    expectedPlannedMinutes: splitMinutesSchema,
    created: splitCreatedTaskSchema,
    /** The created task. */
    affectedTaskIds: z.array(z.uuid()).length(1)
  })
  .strict()
  .refine(({ taskId, createdTaskId }) => taskId !== createdTaskId, {
    message: "The split task must use a new task ID.",
    path: ["createdTaskId"]
  })
  .refine(({ createdTaskId, affectedTaskIds }) => affectedTaskIds[0] === createdTaskId, {
    message: "Affected tasks must list the created task.",
    path: ["affectedTaskIds"]
  });

/**
 * One source of a group, with the state the client grouped. A source must also still be a
 * top-level task without checklist items or recurrence, which grouping already required.
 */
const groupSourceSchema = z
  .object({
    taskId: z.uuid(),
    baseRevision: revisionSchema,
    itemId: z.uuid(),
    /** Projection: the checklist item the source becomes. */
    title: titleSchema,
    completed: z.boolean(),
    listId: z.uuid().nullable(),
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable()
  })
  .strict()
  .refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

/** Projection: the parent's List and placement, which the server plans again from the sources. */
const groupParentSchema = z
  .object({
    listId: z.uuid().nullable(),
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable(),
    positionKey: positionKeySchema,
    organizationSortKey: z.number().finite()
  })
  .strict()
  .refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

/** Creates the parent under `taskId`; the sources are its affected tasks, all or nothing. */
export const groupAsChecklistMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("group-as-checklist"),
    baseRevision: z.null(),
    title: titleSchema,
    parent: groupParentSchema,
    sources: z.array(groupSourceSchema).min(2).max(CHECKLIST_ITEM_LIMIT),
    /** The sources, in visible order. */
    affectedTaskIds: z.array(z.uuid()).min(2).max(CHECKLIST_ITEM_LIMIT)
  })
  .strict()
  .refine(({ sources }) => unique(sources.map(({ taskId }) => taskId)), {
    message: "Source task IDs must be unique.",
    path: ["sources"]
  })
  .refine(({ sources }) => unique(sources.map(({ itemId }) => itemId)), {
    message: "Checklist item IDs must be unique.",
    path: ["sources"]
  })
  .refine(({ taskId, sources }) => sources.every((source) => source.taskId !== taskId), {
    message: "The parent task ID cannot also be a source task ID.",
    path: ["sources"]
  })
  .refine(
    ({ sources, affectedTaskIds }) =>
      sameIds(
        affectedTaskIds,
        sources.map(({ taskId }) => taskId)
      ),
    { message: "Affected tasks must list the sources in order.", path: ["affectedTaskIds"] }
  );

/** The checklist family, in registry order. */
export const checklistMutationSchemas = [
  checklistAddMutationSchema,
  checklistReorderMutationSchema,
  checklistRemoveMutationSchema,
  checklistRestoreMutationSchema,
  splitDurationMutationSchema,
  groupAsChecklistMutationSchema
] as const;

/** The kinds this family adds, each advertised on its own (ADR 0034 amendment, "Rollout"). */
export const CHECKLIST_MUTATION_KINDS = [
  "checklist-add",
  "checklist-reorder",
  "checklist-remove",
  "checklist-restore",
  "split-duration",
  "group-as-checklist"
] as const;

/** A mutation of this family. Once registered, these kinds are part of `SyncMutation`. */
export type ChecklistSyncMutation = z.infer<(typeof checklistMutationSchemas)[number]>;

/**
 * The other records a checklist mutation writes, as record keys, for its gate's `recordKeys`: new
 * checklist children, the child a removal or restore changes, the split copy, or the grouped
 * sources; and for a removal or restore, the child's Trash entry (`trashed-task`), which the
 * removal creates and the restore deletes. The gate reads raw input before parsing, so this never
 * throws and keeps only string IDs; the address (`taskId`) is added by `syncMutationRecordKeys`.
 */
export function checklistRecordKeys(rawMutation: Readonly<Record<string, unknown>>): string[] {
  const ids = rawMutation.affectedTaskIds;
  const keys = Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string" && id.length > 0).map(taskRecordKey)
    : [];
  const { kind, childTaskId } = rawMutation;
  if (
    (kind === "checklist-remove" || kind === "checklist-restore") &&
    typeof childTaskId === "string" &&
    childTaskId.length > 0
  ) {
    keys.push(entityRecordKey("trashed-task", childTaskId));
  }
  return keys;
}

type ChecklistAddMutation = z.output<typeof checklistAddMutationSchema>;

/** What Review's Retry does with a conflicted `checklist-add` (`planChecklistAddRetry`). */
export type ChecklistAddRetryPlan =
  | {
      kind: "queue";
      mutation: Omit<ChecklistAddMutation, "mutationId" | "clientId" | "clientSequence">;
      /**
       * True when neither item the change was added between is on the checklist any longer, so
       * the items go at the end, as a first sync of the change would also place them (LF-39).
       */
      atEnd: boolean;
    }
  /** The checklist already holds every item, so Retry resolves with nothing to queue. */
  | { kind: "unchanged" }
  /** The parent now breaks a rule for the whole change, which stays for Discard. */
  | { kind: "refused"; violation: ChecklistRuleViolation };

/**
 * Conflict Retry for `checklist-add` (ADR 0034, 2026-11-08 amendment), against the parent as the
 * device or the server shows it now. The replica's rebuilder and Review both run it, so Review
 * offers Retry exactly where the rebuild queues.
 *
 * It sends the same items, with their item and task IDs, between the same neighbours. The anchors
 * fall back as on every sync (`checklistAnchorIndex`), so Retry places the items exactly where a
 * first sync of the change would. It never narrows the change: a rule the parent now breaks
 * refuses all of it. The new children take the parent's current List.
 */
export function planChecklistAddRetry(
  parent: SyncTask,
  change: Pick<ChecklistAddMutation, "items" | "afterId" | "beforeId">
): ChecklistAddRetryPlan {
  const items = parent.checklistItems ?? [];
  const rule = checklistRuleTask(parent);
  const violation = checklistAddViolation(rule, items, change.items);
  if (violation) return { kind: "refused", violation };
  if (newChecklistAdditions(items, change.items).length === 0) return { kind: "unchanged" };
  const held = (id: string | null) => id !== null && items.some((item) => item.id === id);
  return {
    kind: "queue",
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId: parent.id,
      baseRevision: parent.revision,
      kind: "checklist-add",
      items: change.items.map(({ itemId, taskId, title }) => ({ itemId, taskId, title })),
      afterId: change.afterId,
      beforeId: change.beforeId,
      childListId: checklistChildListId(rule),
      affectedTaskIds: change.items.map(({ taskId }) => taskId)
    },
    atEnd: change.afterId !== null && !held(change.afterId) && !held(change.beforeId)
  };
}

type ChecklistReorderMutation = z.output<typeof checklistReorderMutationSchema>;

/** What Review's Retry does with a conflicted `checklist-reorder` (`planChecklistReorderRetry`). */
export type ChecklistReorderRetryPlan =
  | {
      kind: "queue";
      mutation: Omit<ChecklistReorderMutation, "mutationId" | "clientId" | "clientSequence">;
      /**
       * True when neither item the move went between is on the checklist any longer, so the item
       * goes to the end, as a first sync of the move would also place it (LF-39).
       */
      atEnd: boolean;
    }
  /**
   * Retry resolves with nothing to queue: the item left the checklist, which the server also
   * treats as nothing to move.
   */
  | { kind: "unchanged"; reason: "gone" }
  /** The item is already where the move puts it, by the anchor in `placement`. */
  | { kind: "unchanged"; reason: "in-place"; placement: ChecklistAnchorPlacement };

/**
 * What placed an anchored item, by the LF-39 fallback (`checklistAnchorIndex`): the item it
 * follows, else the item it comes before, else its original edge, else the end.
 */
export type ChecklistAnchorPlacement =
  | { kind: "after"; title: string }
  | { kind: "before"; title: string }
  | { kind: "start" }
  | { kind: "end" };

function anchorPlacement(
  items: readonly { id: string; title: string }[],
  afterId: string | null,
  beforeId: string | null
): ChecklistAnchorPlacement {
  const after = afterId === null ? undefined : items.find(({ id }) => id === afterId);
  if (after) return { kind: "after", title: after.title };
  const before = beforeId === null ? undefined : items.find(({ id }) => id === beforeId);
  if (before) return { kind: "before", title: before.title };
  return afterId === null && beforeId !== null ? { kind: "start" } : { kind: "end" };
}

/**
 * Conflict Retry for `checklist-reorder` (ADR 0034, 2026-11-08 amendment), against the parent as
 * the device or the server shows it now. The replica's rebuilder and Review both run it, so Review
 * says what Retry does.
 *
 * It moves the same item between the same neighbours. The anchors fall back as on every sync
 * (`checklistAnchorIndex`), so Retry places the item exactly where a first sync of the move
 * would. The server checks no rule for a move, so nothing refuses it. The previous neighbours are
 * read again from the parent now, since that is the order this move changes.
 */
export function planChecklistReorderRetry(
  parent: SyncTask,
  change: Pick<ChecklistReorderMutation, "childTaskId" | "afterId" | "beforeId">
): ChecklistReorderRetryPlan {
  const items = parent.checklistItems ?? [];
  const removal = removeChecklistItem(items, change.childTaskId);
  if (!removal) return { kind: "unchanged", reason: "gone" };
  const moved = reorderChecklistItem(items, change.childTaskId, {
    afterItemId: change.afterId,
    beforeItemId: change.beforeId
  })!;
  if (
    sameIds(
      moved.map(({ id }) => id),
      items.map(({ id }) => id)
    )
  ) {
    return {
      kind: "unchanged",
      reason: "in-place",
      placement: anchorPlacement(removal.items, change.afterId, change.beforeId)
    };
  }
  const held = (id: string | null) => id !== null && removal.items.some((item) => item.id === id);
  return {
    kind: "queue",
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId: parent.id,
      baseRevision: parent.revision,
      kind: "checklist-reorder",
      childTaskId: change.childTaskId,
      afterId: change.afterId,
      beforeId: change.beforeId,
      previousAfterId: removal.anchor.afterItemId,
      previousBeforeId: removal.anchor.beforeItemId,
      affectedTaskIds: []
    },
    atEnd: change.afterId !== null && !held(change.afterId) && !held(change.beforeId)
  };
}

type ChecklistRemoveMutation = z.output<typeof checklistRemoveMutationSchema>;

/** What Review's Retry does with a conflicted `checklist-remove` (`planChecklistRemoveRetry`). */
export type ChecklistRemoveRetryPlan =
  | {
      kind: "queue";
      mutation: Omit<ChecklistRemoveMutation, "mutationId" | "clientId" | "clientSequence">;
    }
  /**
   * The item is no longer on the checklist, which the server also treats as a removal that
   * already happened, so Retry resolves with nothing to queue.
   */
  | { kind: "unchanged" };

/**
 * Conflict Retry for `checklist-remove` (ADR 0034, 2026-11-08 amendment), against the parent as
 * the device or the server shows it now. The replica's rebuilder and Review both run it, so Review
 * says what Retry does.
 *
 * It removes the same item again, which moves its child to Trash, where it stays recoverable. The
 * server checks no rule for a removal, so nothing keeps it for Discard.
 */
export function planChecklistRemoveRetry(
  parent: SyncTask,
  change: Pick<ChecklistRemoveMutation, "childTaskId">
): ChecklistRemoveRetryPlan {
  if (!removeChecklistItem(parent.checklistItems ?? [], change.childTaskId)) {
    return { kind: "unchanged" };
  }
  return {
    kind: "queue",
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId: parent.id,
      baseRevision: parent.revision,
      kind: "checklist-remove",
      childTaskId: change.childTaskId,
      affectedTaskIds: [change.childTaskId]
    }
  };
}

type GroupAsChecklistMutation = z.output<typeof groupAsChecklistMutationSchema>;

/** A `group-as-checklist` as the command or Group again queues it, before it has an identity. */
export type GroupAsChecklistInput = Omit<
  GroupAsChecklistMutation,
  "mutationId" | "clientId" | "clientSequence"
>;

/** Orders two rows as the server orders tasks: by `key`, then creation, then ID. */
export function compareInServerOrder(
  left: SyncTask,
  right: SyncTask,
  key: (task: SyncTask) => string | number
): number {
  const [a, b] = [key(left), key(right)];
  if (a !== b) return a < b ? -1 : 1;
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/**
 * The `group-as-checklist` that groups `sources`, in visible order, as the checklist of a new
 * parent (ADR 0034), planned by `plan` (`planChecklistGroup`). The parent takes the sources'
 * shared placement and the first source's place in it, else the top of `unplacedOrder`; and their
 * shared List and the first source's List sort key, else the top of `braindumpOrder`. Each order
 * is in server order and read only when the plan needs it. The command and Group again both
 * build their change here.
 */
export function groupAsChecklistMutation(input: {
  parentId: string;
  title: string;
  sources: readonly SyncTask[];
  itemIds: readonly string[];
  plan: ChecklistGroupPlan;
  unplacedOrder: readonly SyncTask[];
  braindumpOrder: readonly SyncTask[];
}): GroupAsChecklistInput {
  const { parentId, title, sources, itemIds, plan } = input;
  const position = groupParentPosition(
    checklistPosition(sources[0]!),
    plan,
    input.unplacedOrder.map(checklistPosition),
    input.braindumpOrder.map(checklistPosition)
  );
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    taskId: parentId,
    baseRevision: null,
    kind: "group-as-checklist",
    title,
    parent: {
      listId: plan.listId,
      plannedDate: plan.placement?.plannedDate ?? null,
      backlogWeekStart: plan.placement?.backlogWeekStart ?? null,
      positionKey: position.positionKey,
      organizationSortKey: position.organizationSortKey
    },
    sources: sources.map((source, index) => ({
      taskId: source.id,
      baseRevision: source.revision,
      itemId: itemIds[index]!,
      title: source.title,
      completed: source.completedAt !== null,
      listId: source.listId,
      plannedDate: source.plannedDate,
      backlogWeekStart: source.backlogWeekStart
    })),
    affectedTaskIds: sources.map(({ id }) => id)
  };
}

/**
 * The conflict fields Group again regroups over (ADR 0034, 2026-11-08 amendment): a source moved
 * to another List or placement, which grouping takes as it is now. Any other field means a source
 * is gone (`task`), or a grouping rule now refuses it (`parentTaskId`, `checklist`, `recurrence`),
 * so the group stays for Discard: Group again never groups fewer tasks than the owner chose.
 */
export const GROUP_RETRY_FIELDS: readonly string[] = ["listId", "placement"];

/** Whether Review offers Group again for a group's conflict fields (`GROUP_RETRY_FIELDS`). */
export function groupConflictRegroups(fields: readonly string[]): boolean {
  return fields.length > 0 && fields.every((field) => GROUP_RETRY_FIELDS.includes(field));
}

/**
 * Why Group again cannot group every source as this device shows it: `task` for a source the
 * replica no longer holds, else the first grouping rule a source breaks, in source order. Null
 * when every source can be grouped. Group again checks this on the device before it queues.
 */
export function groupRetryRefusal(
  sources: readonly (SyncTask | null)[]
): "task" | ChecklistRuleViolation | null {
  if (sources.some((source) => source === null)) return "task";
  for (const source of sources) {
    const violation = groupSourceViolation(checklistRuleTask(source!));
    if (violation) return violation;
  }
  return null;
}

/** Where a group's source is, which the parent's placement and List follow. */
export type GroupSourcePlacement = Pick<SyncTask, "listId" | "plannedDate" | "backlogWeekStart">;

/**
 * A source Group again takes out of a List, or off a day or weekly backlog, that it was not in
 * when the owner grouped it: another device moved it there since. Grouping takes every source
 * off its own day (the parent carries a shared one), and out of its List unless they all share
 * one, so the owner chose that for where the sources were, not for where they are now.
 */
export type GroupSourceLeave = {
  /** The source's index in the group. */
  index: number;
  /** The List it leaves, or null when it keeps its List or had none. */
  listId: string | null;
  /** The day or weekly backlog it leaves, or null when it leaves none. */
  placement: { plannedDate: string | null; backlogWeekStart: string | null } | null;
};

/**
 * Where Group again would put the checklist, against where the owner grouped it (ADR 0034,
 * 2026-11-08 amendment), from the sources as the owner grouped them and as they are now:
 *
 * - `apart`: the sources no longer share the day (`placement`) or List (`list`) they shared when
 *   grouped. Grouping them now would pull them out of where another device put them, so Group
 *   again is not offered and its rebuilder keeps the conflict for Discard.
 * - `moved`: they still share what they shared, but another day or List, or now share one they
 *   did not; or Group again takes a source out of where another device moved it (`leaves`).
 *   Group again puts the checklist there, and Review names it and every source it moves.
 * - `same`: the checklist goes where the owner saw it go, and no source leaves anything new.
 */
export type GroupRetryDestination =
  | { kind: "same" | "moved"; plan: ChecklistGroupPlan; leaves: GroupSourceLeave[] }
  | { kind: "apart"; placement: boolean; list: boolean };

export function groupRetryDestination(
  grouped: readonly GroupSourcePlacement[],
  current: readonly GroupSourcePlacement[]
): GroupRetryDestination {
  const before = planChecklistGroup(grouped);
  const now = planChecklistGroup(current);
  const placementApart = before.placement !== null && now.placement === null;
  const listApart = before.sharesList && !now.sharesList;
  if (placementApart || listApart) {
    return { kind: "apart", placement: placementApart, list: listApart };
  }
  const leaves: GroupSourceLeave[] = [];
  current.forEach((source, index) => {
    const was = grouped[index]!;
    // A source keeps its List only when they all share one; its own day always goes (to the
    // parent, when shared).
    const listId =
      !now.sharesList && source.listId !== null && source.listId !== was.listId
        ? source.listId
        : null;
    const placed = source.plannedDate !== null || source.backlogWeekStart !== null;
    const placement =
      now.placement === null &&
      placed &&
      (source.plannedDate !== was.plannedDate || source.backlogWeekStart !== was.backlogWeekStart)
        ? { plannedDate: source.plannedDate, backlogWeekStart: source.backlogWeekStart }
        : null;
    if (listId !== null || placement !== null) leaves.push({ index, listId, placement });
  });
  const placementKey = ({ placement }: ChecklistGroupPlan) =>
    placement === null ? null : `${placement.plannedDate}|${placement.backlogWeekStart}`;
  const same =
    leaves.length === 0 &&
    placementKey(before) === placementKey(now) &&
    before.sharesList === now.sharesList &&
    before.listId === now.listId;
  return { kind: same ? "same" : "moved", plan: now, leaves };
}
