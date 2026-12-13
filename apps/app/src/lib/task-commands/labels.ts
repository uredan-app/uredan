import type { PlannerTask } from "../planner";
import type { PlannerReplicaMutationInput, PlannerReplicaWrite } from "../planner-replica";
import { entityRecordKey, taskRecordKey } from "../planner-sync-protocol";
import {
  rebuildListLabelAssignment,
  type ListLabelRecord
} from "../planner-sync-protocol/list-labels";
import {
  commandRoute,
  TaskCommandNeedsConnectionError,
  type TaskCommandContext,
  type TaskCommandReplica
} from "./context";
import { taskCommandRoute, type TaskCommandRoute } from "./routing";

/**
 * List-label commands (ADR 0026, 2026-11-08 amendment; Track C): replacing a task's labels from
 * its List as a local replica write (`set-list-labels`), from the labels the replica caches as
 * `label` entities. Global labels keep `set-labels` (`setTaskGlobalLabels` in `fields.ts`), and
 * the online PUT stays `assignTaskListLabelsOnline`, which the caller runs while this command
 * answers `online`. Focus, announcements, and the optimistic label names stay in the components.
 */

/** A choice the server would refuse, refused before anything is queued. */
export class TaskListLabelsChoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskListLabelsChoiceError";
  }
}

/** A List-label change that needs a connection, in the pages' existing words for it. */
export class TaskListLabelsNeedConnectionError extends TaskCommandNeedsConnectionError {
  constructor() {
    super("set-list-labels");
    this.message = "Connect to the internet to change List labels.";
    this.name = "TaskListLabelsNeedConnectionError";
  }
}

export type AssignTaskListLabelsResult =
  /** The kind is not advertised: the caller keeps its online path. */
  | { route: "online" }
  /** Queued in the replica: the task as the replica now projects it, or null for a no-op. */
  | { route: "outbox"; task: PlannerTask | null };

/** Where a List-label change for this task runs now. */
export function taskListLabelsRoute(
  context: TaskCommandContext,
  input: { taskId: string; listId: string; labelIds: readonly string[] }
): TaskCommandRoute {
  return commandRoute(context, "set-list-labels", [
    taskRecordKey(input.taskId),
    entityRecordKey("list", input.listId),
    ...input.labelIds.map((labelId) => entityRecordKey("label", labelId))
  ]);
}

/**
 * The command's context while a List-label change for this task would be queued now, or null,
 * where the caller keeps its online PUT exactly as it is. It only reads the replica's snapshot,
 * so while `set-list-labels` is not advertised nothing is awaited or written before that PUT. A
 * task the replica does not hold, such as a checklist child, keeps the online path too.
 */
export function listLabelsOutbox(
  replica: TaskCommandReplica | null | undefined,
  online: boolean,
  input: { taskId: string; listId: string; labelIds: readonly string[] }
): TaskCommandContext | null {
  if (!replica) return null;
  const context = { replica, online };
  if (taskListLabelsRoute(context, input) !== "outbox") return null;
  return replica.getSnapshot().tasks.some(({ id }) => id === input.taskId) ? context : null;
}

/**
 * Whether a List-label choice for this task needs a connection now, for the Labels pickers'
 * offline state (`listLabelsOffline`), so a picker disables the List's labels only when
 * `assignTaskListLabels` would need one. It reads the snapshot only, with whether the replica
 * serves the label cache (`useLabelCacheServed`).
 *
 * Before `set-list-labels` is advertised that is the connection itself, as it always was. While
 * it is advertised, an offline choice needs a connection until the labels are cached, and for a
 * task the replica does not hold, which keeps the online request (`listLabelsOutbox`). `taskId`
 * is the id the command would use, so the Planner resolves a capture's id first.
 */
export function listLabelsNeedConnection(
  context: { replica: Pick<TaskCommandReplica, "getSnapshot">; online: boolean },
  taskId: string,
  labelCacheServed: boolean
): boolean {
  const snapshot = context.replica.getSnapshot();
  const route = taskCommandRoute(
    "set-list-labels",
    { features: snapshot.syncFeatures, online: context.online },
    [taskRecordKey(taskId)]
  );
  if (route !== "outbox") return route === "needs-connection";
  if (context.online) return false;
  return !labelCacheServed || !snapshot.tasks.some(({ id }) => id === taskId);
}

/**
 * Replace the task's labels from `listId` with `labels`. While `set-list-labels` is advertised,
 * the change is queued in one replica write; otherwise the caller's online path runs, or the
 * command needs a connection (`commandRoute`).
 *
 * The queued change names the assignments it replaces (`previousLabelIds`): the task's labels
 * from that List on the replica row at queue time, so a change queued behind another unsynced
 * one expects that change's result, as the server checks when it applies them in order. The
 * cached labels say which of the row's labels come from the List, and give the chosen labels
 * their current names (`rebuildListLabelAssignment`, which conflict Retry also uses).
 *
 * Refused before anything is queued, with the message and in the order `list_labels.assign_v2`
 * uses (`LIST_LABEL_REFUSALS`):
 *
 * - the task is not in that List on this device, such as after a queued List move;
 * - a chosen label the cache holds from another List, which that List does not have;
 * - a newly chosen label the cache holds as archived. One the task already has may stay.
 *
 * A chosen label the cache does not hold, and an archived List, are queued; the server settles
 * them, and Review shows its conflict.
 */
export async function assignTaskListLabels(
  context: TaskCommandContext,
  input: { taskId: string; listId: string; labels: readonly { id: string; name: string }[] }
): Promise<AssignTaskListLabelsResult> {
  const route = taskListLabelsRoute(context, {
    taskId: input.taskId,
    listId: input.listId,
    labelIds: input.labels.map(({ id }) => id)
  });
  if (route === "needs-connection") throw new TaskListLabelsNeedConnectionError();
  if (route === "online") return { route: "online" };

  const cached = await context.replica.readProjectedEntities("label");
  // The mutation kind is advertised, but the labels are not cached yet.
  if (!cached) return onlineOrNeedsConnection(context);

  const { result, tasks } = await context.replica.write(async (write) =>
    (await queueTaskListLabels(write, input, cached)) ? input.taskId : null
  );
  return { route: "outbox", task: result === null ? null : (tasks.get(result) ?? null) };
}

/**
 * Queue a List-label change in a replica write that is already open: the command's own, or a
 * capture's, which queues the labels with the create and its List (`createTaskWithLocalDetails`).
 * The checks and the queued change are {@link assignTaskListLabels}'s. A refusal throws
 * {@link TaskListLabelsChoiceError}, which rolls the whole write back. Returns whether a change was
 * queued; a choice equal to the task's labels from that List queues nothing.
 */
export async function queueTaskListLabels(
  write: Pick<PlannerReplicaWrite, "get" | "append">,
  input: { taskId: string; listId: string; labels: readonly { id: string; name: string }[] },
  cached: readonly ListLabelRecord[]
): Promise<boolean> {
  const task = await write.get(input.taskId);
  if (!task) throw new Error("The task was not found.");
  const refusal = listLabelsRefusal(task, input, cached);
  if (refusal) throw new TaskListLabelsChoiceError(refusal);
  const assignment = rebuildListLabelAssignment(
    task,
    { listId: input.listId, labels: input.labels.map(({ id, name }) => ({ id, name })) },
    cached
  );
  switch (assignment.kind) {
    case "unavailable":
      throw new TaskListLabelsChoiceError(LIST_LABEL_REFUSALS.listChanged);
    case "unchanged":
      return false;
    case "queue":
      await write.append(assignment.mutation as PlannerReplicaMutationInput);
      return true;
  }
}

/**
 * Whether a copy can queue its source's List labels without a refusal: the cache holds each one,
 * unarchived, in `listId`. A Duplicate that cannot keeps its request after the create, so a label
 * the source kept after it was archived or moved never fails the copy.
 */
export function listLabelsCopyable(
  listId: string,
  labelIds: readonly string[],
  cached: readonly ListLabelRecord[]
): boolean {
  const byId = new Map(cached.map(({ id, entity }) => [id, entity]));
  return labelIds.every((labelId) => {
    const label = byId.get(labelId);
    return label?.listId === listId && label.archivedAt === null;
  });
}

/**
 * Whether the creation composers (both Quick Add panels and the Tasks view composer) disable a
 * List's labels now, for their `listLabelsOffline`: only when a capture could not save them.
 * Online the labels follow the create either way. Offline a capture queues them with its create
 * while `set-list-labels` is queueable and the label cache is served (`captureTask`), and
 * otherwise they need a connection, as before. It reads only the snapshot, with whether the cache
 * is served (`useLabelCacheServed`).
 */
export function captureListLabelsNeedConnection(
  context: { replica: Pick<TaskCommandReplica, "getSnapshot">; online: boolean },
  labelCacheServed: boolean
): boolean {
  if (context.online) return false;
  return !(labelCacheServed && captureQueuesListLabels(context.replica));
}

/**
 * Whether a capture can queue its List labels with its create: while `set-list-labels` is
 * queueable. It reads only the replica's snapshot, so a capture awaits nothing more while the kind
 * is not advertised. The capture still needs the label cache (`readProjectedEntities("label")`),
 * and keeps its request after the create's acknowledgement (`assignCaptureListLabels`) without it.
 */
export function captureQueuesListLabels(replica: Pick<TaskCommandReplica, "getSnapshot">): boolean {
  return (
    taskCommandRoute(
      "set-list-labels",
      { features: replica.getSnapshot().syncFeatures, online: true },
      []
    ) === "outbox"
  );
}

/** `list_labels.assign_v2`'s messages, so a refusal reads the same offline as online. */
export const LIST_LABEL_REFUSALS = {
  listChanged: "The task belongs to another List.",
  labelMissing: "A label was removed from the List.",
  labelArchived: "Restore the archived label before assigning it."
} as const;

function listLabelsRefusal(
  task: { listId: string | null; labels: readonly { id: string }[] },
  input: { listId: string; labels: readonly { id: string }[] },
  cached: readonly ListLabelRecord[]
): string | null {
  if (task.listId !== input.listId) return LIST_LABEL_REFUSALS.listChanged;
  const byId = new Map(cached.map(({ id, entity }) => [id, entity]));
  const chosen = input.labels.flatMap(({ id }) => {
    const label = byId.get(id);
    return label ? [label] : [];
  });
  if (chosen.some(({ listId }) => listId !== input.listId)) return LIST_LABEL_REFUSALS.labelMissing;
  const assigned = new Set(task.labels.map(({ id }) => id));
  if (chosen.some(({ id, archivedAt }) => archivedAt !== null && !assigned.has(id))) {
    return LIST_LABEL_REFUSALS.labelArchived;
  }
  return null;
}

/**
 * The online path for a change the outbox cannot take yet: online, where the caller's online
 * command behaves as it always has, and otherwise needs a connection.
 */
function onlineOrNeedsConnection(context: TaskCommandContext): { route: "online" } {
  if (!context.online) throw new TaskListLabelsNeedConnectionError();
  return { route: "online" };
}
