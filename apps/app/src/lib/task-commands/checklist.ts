import {
  CHECKLIST_RULE_MESSAGES,
  checklistAddViolation,
  checklistAnchorAt,
  checklistChildListId,
  checklistRestoreViolation,
  checklistRuleTask,
  removeChecklistItem,
  type ChecklistAnchor,
  type ChecklistRuleItem,
  type ChecklistRuleViolation
} from "../checklist-rules";
import type { PlannerTask } from "../planner";
import type { PlannerReplica } from "../planner-replica";
import {
  entityRecordKey,
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable,
  taskRecordKey,
  type SyncTask
} from "../planner-sync-protocol";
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
  const features = context.replica.getSnapshot().syncFeatures;
  return (
    context.replica.getTask(parentId) !== undefined &&
    CHECKLIST_ITEM_KINDS.every((kind) =>
      syncMutationKindQueueable(kind, features, SYNC_MUTATION_GATES)
    )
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
): Promise<{ route: "online" } | ({ route: "outbox"; parent: PlannerTask } & Extra)> {
  const records = [taskRecordKey(input.parentId), ...input.records];
  if (!savesLocally(context, kind, records)) return { route: "online" };
  const { result, tasks } = await context.replica.write(async (write) => {
    const parent = await write.get(input.parentId);
    if (!parent) return null;
    const { mutation, ...extra } = plan(parent);
    await write.append({
      schemaVersion: 1,
      taskId: input.parentId,
      baseRevision: parent.revision,
      ...mutation
    } as Parameters<typeof write.append>[0]);
    return extra as Extra;
  });
  const parent = tasks.get(input.parentId);
  if (result === null || !parent) {
    if (context.online) return { route: "online" };
    throw new TaskCommandNeedsConnectionError(kind);
  }
  return { route: "outbox", parent, ...result };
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
  return run(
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
