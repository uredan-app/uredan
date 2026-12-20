import {
  CHECKLIST_RULE_MESSAGES,
  checklistAddViolation,
  checklistAnchorAt,
  checklistChildListId,
  checklistPosition,
  checklistRestoreViolation,
  checklistRuleTask,
  groupSourceViolation,
  planChecklistGroup,
  removeChecklistItem,
  splitCreatedPosition,
  splitCreatedStartMinutes,
  splitSourceViolation,
  type ChecklistAnchor,
  type ChecklistRuleItem,
  type ChecklistRuleViolation
} from "../checklist-rules";
import type { PlannerTask } from "../planner";
import type { PlannerReplica } from "../planner-replica";
import { cancelUnsentChecklistRemove } from "../planner-replica/page-replica";
import {
  entityRecordKey,
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable,
  syncMutationKindsQueueable,
  taskRecordKey,
  type SyncMutation,
  type SyncTask
} from "../planner-sync-protocol";
import {
  compareInServerOrder,
  groupAsChecklistMutation
} from "../planner-sync-protocol/checklists";
import {
  commandRoute,
  TaskCommandNeedsConnectionError,
  type TaskCommandContext,
  type TaskCommandReplica
} from "./context";

/**
 * Checklist item commands (ADR 0034, 2026-11-08 amendment; ADR 0055): add, reorder, remove, and
 * restore a parent's linked checklist items. While the server advertises a kind, the command is
 * one local replica write that syncs later, checked with the rules `checklists.apply_v3` applies
 * (`checklist-rules.ts`); the replica projects it through `checklist-effects.ts`. Otherwise it
 * routes the caller to today's online command, or reports that it needs a connection.
 *
 * Renaming and completing an item edit its child task, and legacy promotion and conversion stay
 * online, so none of those is here. Focus, announcements, and the Undo control stay in the
 * component.
 */

export const CHECKLIST_ITEM_KINDS = [
  "checklist-add",
  "checklist-reorder",
  "checklist-remove",
  "checklist-restore"
] as const;

export type ChecklistItemKind = (typeof CHECKLIST_ITEM_KINDS)[number];

/** The replica a checklist command and its section use: commands, the projected parent, and its changes. */
export type ChecklistCommandReplica = TaskCommandReplica &
  Pick<PlannerReplica, "getTask" | "subscribe">;

export type ChecklistCommandContext = {
  replica: ChecklistCommandReplica;
  online: boolean;
};

/** A linked item, as Undo needs it to put the item back where it was. */
export type ChecklistLocalUndo = {
  item: ChecklistRuleItem & { taskId: string };
  anchor: ChecklistAnchor;
  /** The removal's queued change, which Undo cancels while it has not left this device. */
  removalMutationId?: string;
};

export type ChecklistCommandResult =
  /** The kind is not advertised: run today's online command. */
  | { route: "online" }
  /** Saved on this device; `parent` is its projection with the change. */
  | { route: "outbox"; parent: PlannerTask };

/** A change the checklist rules refuse, with the message the server returns for it. */
export class ChecklistRuleError extends Error {
  constructor(readonly violation: ChecklistRuleViolation) {
    super(CHECKLIST_RULE_MESSAGES[violation]);
    this.name = "ChecklistRuleError";
  }
}

/**
 * Whether checklist item changes to `parentId` save on this device now: the server advertises
 * every item kind and the replica holds the parent. While true, the checklist section reads the
 * parent's items and children from the replica, online or offline, and keeps its structural
 * controls enabled offline.
 */
export function checklistItemsSaveLocally(
  context: ChecklistCommandContext,
  parentId: string
): boolean {
  // Each kind's route is "outbox" exactly when it is queueable; the queued records only decide
  // between the other two routes, so they are not read here.
  return context.replica.getTask(parentId) !== undefined && itemKindsQueueable(context);
}

/**
 * Whether the server advertises all four item kinds, which a client queues only together: the
 * checklist panel reads its items and children from the replica while they save there, else from
 * the server, so an add queued while the panel reads the server would be fetched before it
 * syncs. With a subset, every item command keeps its online path.
 */
function itemKindsQueueable(context: TaskCommandContext): boolean {
  return syncMutationKindsQueueable(
    CHECKLIST_ITEM_KINDS,
    context.replica.getSnapshot().syncFeatures,
    SYNC_MUTATION_GATES
  );
}

type Planned = { mutation: Record<string, unknown> & { kind: ChecklistItemKind } };

/**
 * Whether a command saves on this device. Only an advertised kind does ("outbox"). Otherwise,
 * online, the caller keeps its online command exactly as before, including how that command
 * waits for the task's queued changes; offline it needs a connection.
 */
function savesLocally(
  context: TaskCommandContext,
  kind: string,
  records: readonly string[]
): boolean {
  if (commandRoute(context, kind, records) === "outbox") return true;
  if (context.online) return false;
  throw new TaskCommandNeedsConnectionError(kind);
}

/**
 * Runs one item command. The parent comes from this write's own read, so the rules see the
 * replica's state including earlier queued changes. A parent the replica does not hold is never
 * written: online the caller takes the online command, offline it needs a connection.
 */
async function run<Extra extends object>(
  context: ChecklistCommandContext,
  kind: ChecklistItemKind,
  input: { parentId: string; records: readonly string[] },
  plan: (parent: SyncTask) => Planned & Extra
): Promise<
  { route: "online" } | ({ route: "outbox"; parent: PlannerTask; mutationId: string } & Extra)
> {
  const records = [taskRecordKey(input.parentId), ...input.records];
  if (!itemKindsQueueable(context)) {
    if (context.online) return { route: "online" };
    throw new TaskCommandNeedsConnectionError(kind);
  }
  if (!savesLocally(context, kind, records)) return { route: "online" };
  const { result, tasks } = await context.replica.write(async (write) => {
    const parent = await write.get(input.parentId);
    if (!parent) return null;
    const { mutation, ...extra } = plan(parent);
    const { mutationId } = await write.append({
      schemaVersion: 1,
      taskId: input.parentId,
      baseRevision: parent.revision,
      ...mutation
    } as Parameters<typeof write.append>[0]);
    return { extra: extra as Extra, mutationId };
  });
  const parent = tasks.get(input.parentId);
  if (result === null || !parent) {
    if (context.online) return { route: "online" };
    throw new TaskCommandNeedsConnectionError(kind);
  }
  return { route: "outbox", parent, mutationId: result.mutationId, ...result.extra };
}

function itemsOf(parent: SyncTask): ChecklistRuleItem[] {
  return parent.checklistItems ?? [];
}

function refuse(violation: ChecklistRuleViolation | null): void {
  if (violation) throw new ChecklistRuleError(violation);
}

/** Adds one linked item per title at `index` (the end by default), each a new child task. */
export async function addChecklistItemsCommand(
  context: ChecklistCommandContext,
  input: {
    parentId: string;
    titles: readonly string[];
    createId: () => string;
    index?: number;
  }
): Promise<ChecklistCommandResult> {
  const additions = input.titles.map((title) => ({
    itemId: input.createId(),
    taskId: input.createId(),
    title
  }));
  return run(
    context,
    "checklist-add",
    {
      parentId: input.parentId,
      records: additions.map(({ taskId }) => taskRecordKey(taskId))
    },
    (parent) => {
      const items = itemsOf(parent);
      refuse(checklistAddViolation(checklistRuleTask(parent), items, additions));
      const anchor = checklistAnchorAt(items, input.index ?? items.length);
      return {
        mutation: {
          kind: "checklist-add",
          items: additions,
          afterId: anchor.afterItemId,
          beforeId: anchor.beforeItemId,
          childListId: checklistChildListId(checklistRuleTask(parent)),
          affectedTaskIds: additions.map(({ taskId }) => taskId)
        }
      };
    }
  );
}

/** Moves the child's item to `targetIndex`, read as its index after the move. */
export async function reorderChecklistItemCommand(
  context: ChecklistCommandContext,
  input: { parentId: string; childTaskId: string; targetIndex: number }
): Promise<ChecklistCommandResult> {
  return run(context, "checklist-reorder", { parentId: input.parentId, records: [] }, (parent) => {
    const removal = removeChecklistItem(itemsOf(parent), input.childTaskId);
    if (!removal) throw new Error("This checklist item is no longer in the checklist.");
    const target = checklistAnchorAt(removal.items, input.targetIndex);
    return {
      mutation: {
        kind: "checklist-reorder",
        childTaskId: input.childTaskId,
        afterId: target.afterItemId,
        beforeId: target.beforeItemId,
        previousAfterId: removal.anchor.afterItemId,
        previousBeforeId: removal.anchor.beforeItemId,
        affectedTaskIds: []
      }
    };
  });
}

/** Removes the child's item and moves the child to Trash; the result carries its Undo. */
export async function removeChecklistItemCommand(
  context: ChecklistCommandContext,
  input: { parentId: string; childTaskId: string }
): Promise<
  { route: "online" } | { route: "outbox"; parent: PlannerTask; undo: ChecklistLocalUndo }
> {
  const removal = await run(
    context,
    "checklist-remove",
    {
      parentId: input.parentId,
      records: [
        taskRecordKey(input.childTaskId),
        entityRecordKey("trashed-task", input.childTaskId)
      ]
    },
    (parent) => {
      const removal = removeChecklistItem(itemsOf(parent), input.childTaskId);
      if (!removal) throw new Error("This checklist item is no longer in the checklist.");
      return {
        mutation: {
          kind: "checklist-remove",
          childTaskId: input.childTaskId,
          affectedTaskIds: [input.childTaskId]
        },
        undo: {
          item: { ...removal.removed, taskId: input.childTaskId },
          anchor: removal.anchor
        }
      };
    }
  );
  if (removal.route !== "outbox") return removal;
  const { mutationId, undo, parent } = removal;
  return { route: "outbox", parent, undo: { ...undo, removalMutationId: mutationId } };
}

/**
 * Undo of a removal saved on this device (ADR 0034 amendment): while the removal has not left the
 * device, it is cancelled there and nothing is uploaded (`cancelUnsentChecklistRemove`). Otherwise,
 * including when the cancel fails, the item comes back through a queued `checklist-restore`, as
 * before.
 */
export async function undoChecklistRemoveCommand(
  context: ChecklistCommandContext,
  input: { parentId: string; undo: ChecklistLocalUndo }
): Promise<ChecklistCommandResult> {
  const mutationId = input.undo.removalMutationId;
  if (mutationId) {
    const parent = await cancelUnsentChecklistRemove(context.replica, {
      parentId: input.parentId,
      childTaskId: input.undo.item.taskId,
      mutationId
    }).catch(() => null);
    if (parent) return { route: "outbox", parent };
  }
  return restoreChecklistItemCommand(context, input);
}

/** Puts a removed item back between its former neighbours and returns its child from Trash. */
export async function restoreChecklistItemCommand(
  context: ChecklistCommandContext,
  input: { parentId: string; undo: ChecklistLocalUndo }
): Promise<ChecklistCommandResult> {
  const { item, anchor } = input.undo;
  return run(
    context,
    "checklist-restore",
    {
      parentId: input.parentId,
      records: [taskRecordKey(item.taskId), entityRecordKey("trashed-task", item.taskId)]
    },
    (parent) => {
      refuse(checklistRestoreViolation(checklistRuleTask(parent), itemsOf(parent)));
      return {
        mutation: {
          kind: "checklist-restore",
          childTaskId: item.taskId,
          itemId: item.id,
          itemVersion: item.version,
          title: item.title,
          completed: item.completed,
          afterId: anchor.afterItemId,
          beforeId: anchor.beforeItemId,
          affectedTaskIds: [item.taskId]
        }
      };
    }
  );
}

// Split duration

/** The replica a split reads: the commands' replica plus its placement and List orders. */
export type SplitCommandReplica = ChecklistCommandReplica &
  Pick<PlannerReplica, "getGroupTasks" | "getListTasks">;

export type SplitCommandContext = { replica: SplitCommandReplica; online: boolean };

/**
 * Whether a split of this task saves on this device: the server advertises `split-duration` and
 * the replica holds the task. Task details keep Split enabled offline only then.
 */
export function splitSavesLocally(
  context: { replica: Pick<ChecklistCommandReplica, "getSnapshot" | "getTask"> },
  taskId: string
): boolean {
  return (
    context.replica.getTask(taskId) !== undefined &&
    syncMutationKindQueueable(
      "split-duration",
      context.replica.getSnapshot().syncFeatures,
      SYNC_MUTATION_GATES
    )
  );
}

type SplitDurationInput = Omit<
  Extract<SyncMutation, { kind: "split-duration" }>,
  "mutationId" | "clientId" | "clientSequence"
>;

/** The rows of `tasks`, read in this write, ordered as the server orders them. */
async function rowsInOrder(
  write: { get(taskId: string): Promise<SyncTask | null> },
  tasks: readonly Pick<PlannerTask, "id">[],
  key: (task: SyncTask) => string | number
): Promise<SyncTask[]> {
  const rows = await Promise.all(tasks.map(({ id }) => write.get(id)));
  return rows
    .filter((row): row is SyncTask => row !== null)
    .sort((left, right) => compareInServerOrder(left, right, key));
}

/**
 * Splits a task's estimate between it and a new copy directly after it (ADR 0036;
 * `split-duration`, which `tasks.split_duration_v2` applies). The copy takes the source's
 * details and labels, the source's place in Planner and List order plus one, and the fixed start
 * right after the source's remaining time. The server orders placements by position key and
 * Lists by List sort key, each then by creation time and ID; this reads the replica's rows in
 * the same orders.
 */
export async function splitTaskDurationCommand(
  context: SplitCommandContext,
  input: {
    taskId: string;
    originalPlannedMinutes: number;
    createdPlannedMinutes: number;
    createId: () => string;
  }
): Promise<{ route: "online" } | { route: "outbox"; source: PlannerTask; created: PlannerTask }> {
  const createdTaskId = input.createId();
  const records = [taskRecordKey(input.taskId), taskRecordKey(createdTaskId)];
  if (!savesLocally(context, "split-duration", records)) return { route: "online" };
  const { result, tasks } = await context.replica.write(async (write) => {
    const source = await write.get(input.taskId);
    if (!source) return null;
    refuse(splitSourceViolation(checklistRuleTask(source)));
    const placementOrder = await rowsInOrder(
      write,
      context.replica.getGroupTasks({
        plannedDate: source.plannedDate,
        backlogWeekStart: source.backlogWeekStart
      }),
      (row) => row.positionKey
    );
    const listOrder = await rowsInOrder(
      write,
      context.replica.getListTasks(source.listId),
      (row) => checklistPosition(row).organizationSortKey
    );
    const position = splitCreatedPosition(
      checklistPosition(source),
      placementOrder.map(checklistPosition),
      listOrder.map(checklistPosition)
    );
    const mutation: SplitDurationInput = {
      schemaVersion: 1,
      taskId: source.id,
      baseRevision: source.revision,
      kind: "split-duration",
      createdTaskId,
      originalPlannedMinutes: input.originalPlannedMinutes,
      createdPlannedMinutes: input.createdPlannedMinutes,
      // `split-without-duration` refused a source without an estimate.
      expectedPlannedMinutes: source.plannedMinutes!,
      created: {
        title: source.title,
        notes: source.notes,
        priority: source.priority,
        plannedDate: source.plannedDate,
        backlogWeekStart: source.backlogWeekStart,
        plannedStartMinutes: splitCreatedStartMinutes(
          source.plannedStartMinutes ?? null,
          input.originalPlannedMinutes
        ),
        positionKey: position.positionKey,
        organizationSortKey: position.organizationSortKey,
        listId: source.listId,
        dueDate: source.dueDate,
        dueTime: source.dueTime,
        labels: source.labels
      },
      affectedTaskIds: [createdTaskId]
    };
    // `PlannerReplicaMutationInput` omits identity from the whole union, so it names no kind.
    await write.append(mutation as Parameters<typeof write.append>[0]);
    return true;
  });
  const source = tasks.get(input.taskId);
  const created = tasks.get(createdTaskId);
  if (result === null || !source || !created) {
    if (context.online) return { route: "online" };
    throw new TaskCommandNeedsConnectionError("split-duration");
  }
  return { route: "outbox", source, created };
}

// Group as checklist

/**
 * Whether grouping saves on this device: the server advertises `group-as-checklist`. The
 * sources are read when the command runs; one the replica does not hold needs a connection.
 */
export function groupSavesLocally(context: {
  replica: Pick<ChecklistCommandReplica, "getSnapshot">;
}): boolean {
  return syncMutationKindQueueable(
    "group-as-checklist",
    context.replica.getSnapshot().syncFeatures,
    SYNC_MUTATION_GATES
  );
}

/** Why Group as checklist is disabled when the connection is all that stops it. */
export const GROUP_NEEDS_CONNECTION = "Connect to the internet to group these tasks.";

/**
 * The Group as checklist menu item's state in Planner and Tasks, for the tasks the menu acts on.
 * A checklist task cannot be grouped (ADR 0034). The item says why only when the connection is
 * all that stops grouping (offline, without `group-as-checklist` advertised), as Split task does;
 * read-only, a checklist task in the selection, and the like stay plainly disabled, since
 * connecting would not enable them.
 */
export function groupMenuState(input: {
  tasks: readonly { parentTaskId?: string | null }[];
  unavailable: boolean;
  needsConnection: boolean;
}): {
  disabled: boolean;
  disabledReason: string | undefined;
} {
  const unavailable =
    input.unavailable || input.tasks.some(({ parentTaskId }) => Boolean(parentTaskId));
  return {
    disabled: unavailable || input.needsConnection,
    disabledReason: input.needsConnection && !unavailable ? GROUP_NEEDS_CONNECTION : undefined
  };
}

/**
 * Groups tasks, in visible order, as the checklist of a new parent (ADR 0034;
 * `group-as-checklist`, which `tasks.group_as_checklist_v4` applies), all or nothing. The parent
 * takes the sources' shared placement and the first source's place in it, else the top of the
 * unplaced tasks; and their shared List and the first source's List sort key, else the top of
 * the tasks in no List. Each source becomes an item and moves inside the parent.
 */
export async function groupAsChecklistCommand(
  context: SplitCommandContext,
  input: { sourceIds: readonly string[]; title: string; createId: () => string }
): Promise<{ route: "online" } | { route: "outbox"; parent: PlannerTask; sources: PlannerTask[] }> {
  const parentId = input.createId();
  const itemIds = input.sourceIds.map(() => input.createId());
  const records = [parentId, ...input.sourceIds].map(taskRecordKey);
  if (!savesLocally(context, "group-as-checklist", records)) return { route: "online" };
  const { result, tasks } = await context.replica.write(async (write) => {
    const rows = await Promise.all(input.sourceIds.map((taskId) => write.get(taskId)));
    if (rows.some((row) => row === null)) return null;
    const sources = rows as SyncTask[];
    for (const source of sources) refuse(groupSourceViolation(checklistRuleTask(source)));
    const plan = planChecklistGroup(sources);
    const unplacedOrder = plan.placement
      ? []
      : await rowsInOrder(
          write,
          context.replica.getGroupTasks({ plannedDate: null, backlogWeekStart: null }),
          (row) => row.positionKey
        );
    const braindumpOrder = plan.sharesList
      ? []
      : await rowsInOrder(
          write,
          context.replica.getListTasks(null),
          (row) => checklistPosition(row).organizationSortKey
        );
    const mutation = groupAsChecklistMutation({
      parentId,
      title: input.title,
      sources,
      itemIds,
      plan,
      unplacedOrder,
      braindumpOrder
    });
    // `PlannerReplicaMutationInput` omits identity from the whole union, so it names no kind.
    await write.append(mutation as Parameters<typeof write.append>[0]);
    return true;
  });
  const parent = tasks.get(parentId);
  const sources = input.sourceIds.map((taskId) => tasks.get(taskId));
  if (result === null || !parent || sources.some((source) => !source)) {
    if (context.online) return { route: "online" };
    throw new TaskCommandNeedsConnectionError("group-as-checklist");
  }
  return { route: "outbox", parent, sources: sources as PlannerTask[] };
}
