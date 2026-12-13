import type { PlannerTask, PlannerTaskStatus } from "../planner";
import type { PlannerReplicaMutationInput } from "../planner-replica";
import { taskRecordKey } from "../planner-sync-protocol";
import { matchingTaskStatus } from "../task-status-context";
import {
  effectiveStatusCatalog,
  queuedShownStatusChange,
  resolveStatusChoice,
  shownStatus,
  type StatusCatalogRecord
} from "../planner-sync-protocol/status";
import {
  commandRoute,
  TaskCommandNeedsConnectionError,
  type TaskCommandContext,
  type TaskCommandReplica
} from "./context";
import { taskCommandRoute, type TaskCommandRoute } from "./routing";

export {
  effectiveStatusCatalog,
  type EffectiveStatusCatalog,
  type StatusCatalogRecord,
  type SyncTaskStatus
} from "../planner-sync-protocol/status";

/**
 * Status commands (ADR 0032, 2026-11-08 amendment; Track C): choosing a task's Status as a local
 * replica write, from the status workflows the replica caches as `status-catalog` entities.
 * Planner and Tasks call these; the picker, focus, announcements, and the completion treatment
 * stay in the components.
 */

/** A choice the server would refuse, refused before anything is queued. */
export class TaskStatusChoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskStatusChoiceError";
  }
}

export type ChooseTaskStatusResult =
  /** The kind is not advertised: the caller keeps its online path. */
  | { route: "online" }
  /** Queued in the replica: the task as the replica now projects it, or null for a no-op. */
  | { route: "outbox"; task: PlannerTask | null };

/**
 * Where a status choice for this task runs now, so a caller can refuse a choice that needs a
 * connection before showing it. `chooseTaskStatus` still decides the cases the cached workflow
 * settles.
 */
export function taskStatusRoute(context: TaskCommandContext, taskId: string): TaskCommandRoute {
  return commandRoute(context, "set-status", [taskRecordKey(taskId)]);
}

/**
 * Whether choosing a Status for `task` needs a connection now, so its picker can say so before
 * it opens. It follows `chooseTaskStatus` for every case the task alone decides:
 *
 * - while `set-status` is not advertised, the device's connection decides, as before;
 * - online, a choice the outbox cannot take keeps the online path, so it never does;
 * - offline, it does when the cache holds no workflow for the task's List yet (`catalogs` is
 *   null until the replica can answer for `status-catalog`), or when only the server's row can
 *   say which status the task shows (`shownStatus` is unknown), such as after a queued List
 *   move or completion change.
 *
 * A case that depends on the status chosen, such as reopening a completed recurring occurrence,
 * still needs a connection only when that status is chosen. Read-only and a workflow with
 * Statuses off are the pickers' own states.
 */
export function statusChoiceNeedsConnection(
  context: { replica: Pick<TaskCommandReplica, "getSnapshot">; online: boolean },
  task: Pick<PlannerTask, "id" | "listId" | "completed" | "completedAt" | "status">,
  catalogs: readonly StatusCatalogRecord[] | null
): boolean {
  const snapshot = context.replica.getSnapshot();
  const route = taskCommandRoute(
    "set-status",
    { features: snapshot.syncFeatures, online: context.online },
    [taskRecordKey(task.id)]
  );
  if (route !== "outbox") return route === "needs-connection";
  if (context.online) return false;
  const effective = catalogs ? effectiveStatusCatalog(catalogs, task.listId ?? null) : null;
  if (!effective) return true;
  const shown = shownStatus(
    {
      completedAt: task.completed ? (task.completedAt ?? "") : null,
      status: task.status ?? null,
      shownStatusPending: shownStatusPending(context, task.id)
    },
    effective
  );
  return shown.kind === "unknown";
}

/**
 * The task as its Status controls show it. The server attaches a task's Status options, so a task
 * captured on this device has none until its create syncs, and shows no picker. While a choice
 * for it saves on this device (`set-status` is advertised), its options come from the cached
 * workflow for its List instead, with the Status the server will show (`shownStatus`), so a
 * capture can take a Status at once, online or offline.
 *
 * Every other task comes back unchanged: one the server already has (its row carries the
 * options when its workflow is on), and a capture whose List has Statuses off or no cached
 * workflow yet. A capture whose shown Status only the server can say keeps its row's Status;
 * `statusChoiceNeedsConnection` then says a choice needs a connection offline.
 */
export function statusPickerTask<
  Task extends Pick<
    PlannerTask,
    "id" | "listId" | "completed" | "completedAt" | "status" | "statusOptions"
  >
>(
  context: { replica: Pick<TaskCommandReplica, "getSnapshot">; online: boolean },
  task: Task,
  catalogs: readonly StatusCatalogRecord[] | null
): Task {
  if (task.statusOptions || !catalogs) return task;
  const snapshot = context.replica.getSnapshot();
  if (!snapshot.pendingCreates.some((create) => create.taskId === task.id)) return task;
  const route = taskCommandRoute(
    "set-status",
    { features: snapshot.syncFeatures, online: context.online },
    [taskRecordKey(task.id)]
  );
  if (route !== "outbox") return task;
  const effective = effectiveStatusCatalog(catalogs, task.listId ?? null);
  if (!effective?.enabled) return task;
  const shown = shownStatus(
    {
      completedAt: task.completed ? (task.completedAt ?? "") : null,
      status: task.status ?? null,
      shownStatusPending: queuedShownStatusChange(
        task.id,
        snapshot.queuedChanges,
        snapshot.pendingCreates
      )
    },
    effective
  );
  return {
    ...task,
    status: shown.kind === "unknown" ? task.status : (shown.status ?? undefined),
    statusOptions: effective.statuses.map((status) => ({ ...status }))
  };
}

/** Why a selection cannot take a Status choice. */
export type SelectionStatusRefusal = "unavailable" | "needs-connection";

export type SelectionStatusChanges<Task> =
  /** The Status each task takes, in selection order; a task already holding it is left out. */
  | { kind: "changes"; changes: Array<{ task: Task; status: PlannerTaskStatus }> }
  | { kind: "refused"; reason: SelectionStatusRefusal; message: string };

/**
 * A Status choice for a selection, checked for every task before anything changes, so a choice
 * one task cannot take changes none. Each task takes the Status that matches the chosen one in
 * the workflow its controls show (`statusPickerTask`, so a capture uses the cached workflow), by
 * ID or by name and category, as the selection's menu offers it (`sharedTaskStatusOptions`).
 * It is refused when a task has no such Status, or when choosing one needs a connection
 * (`statusChoiceNeedsConnection`).
 *
 * A task whose row already holds the Status is left out, as before; a capture showing a default
 * it has not stored still takes it, which the server stores, as `chooseTaskStatus` does. The
 * command can still refuse a choice this check cannot see, such as a Complete status for an
 * open recurring occurrence, once earlier tasks have changed.
 */
export function selectionStatusChanges<Task extends Pick<PlannerTask, "status" | "statusOptions">>(
  tasks: readonly Task[],
  status: PlannerTaskStatus,
  controls: { shown: (task: Task) => Task; needsConnection: (task: Task) => boolean }
): SelectionStatusChanges<Task> {
  const changes: Array<{ task: Task; status: PlannerTaskStatus }> = [];
  for (const task of tasks) {
    const matched = matchingTaskStatus(controls.shown(task), status);
    if (!matched) {
      return {
        kind: "refused",
        reason: "unavailable",
        message: "That status is not available for every selected task, so nothing was changed."
      };
    }
    if (controls.needsConnection(task)) {
      return {
        kind: "refused",
        reason: "needs-connection",
        message: "Connect to the internet to change status for every selected task."
      };
    }
    if (task.status?.id !== matched.id) changes.push({ task, status: matched });
  }
  return { kind: "changes", changes };
}

/**
 * Choose a task's Status (`set-status`). While the server advertises the kind, the choice is
 * resolved against the cached workflow and queued in one replica write; otherwise the caller's
 * online path runs, or the command needs a connection (`commandRoute`).
 *
 * Two recurring cases keep today's behaviour instead of being queued:
 *
 * - a Complete status on an open recurring occurrence is refused, as online, because completing
 *   it generates the next occurrence through its Complete action;
 * - a non-Complete status on a completed recurring occurrence reopens it, which trashes the
 *   generated next occurrence and rewrites the series. Sync refuses that, so it takes the online
 *   path, and needs a connection offline.
 */
export async function chooseTaskStatus(
  context: TaskCommandContext,
  input: { taskId: string; statusId: string }
): Promise<ChooseTaskStatusResult> {
  const route = taskStatusRoute(context, input.taskId);
  if (route === "needs-connection") throw new TaskCommandNeedsConnectionError("set-status");
  if (route === "online") return { route: "online" };

  const catalogs = await context.replica.readProjectedEntities("status-catalog");
  // The mutation kind is advertised, but the workflows are not cached yet.
  if (!catalogs) return onlineOrNeedsConnection(context);

  const { result, tasks } = await context.replica.write(async (write) => {
    const task = await write.get(input.taskId);
    if (!task) throw new Error("The task was not found.");
    const choice = resolveStatusChoice(
      { ...task, shownStatusPending: shownStatusPending(context, task.id) },
      input.statusId,
      catalogs
    );
    switch (choice.kind) {
      case "refused":
        throw new TaskStatusChoiceError(choice.message);
      case "unresolved":
      case "online-only":
        return "online" as const;
      case "unchanged":
        return null;
      case "queue":
        await write.append(choice.mutation as PlannerReplicaMutationInput);
        return task.id;
    }
  });
  if (result === "online") return onlineOrNeedsConnection(context);
  return { route: "outbox", task: result === null ? null : (tasks.get(result) ?? null) };
}

/**
 * Whether the outbox holds a change after which only the server's row can say which status the
 * task shows (`queuedShownStatusChange`): a queued List move or completion change.
 */
function shownStatusPending(
  context: { replica: Pick<TaskCommandReplica, "getSnapshot"> },
  taskId: string
): boolean {
  const { queuedChanges, pendingCreates } = context.replica.getSnapshot();
  return queuedShownStatusChange(taskId, queuedChanges, pendingCreates);
}

/**
 * The online path for a choice the outbox cannot take, as for a closed kind: online whatever is
 * queued, where the caller's online command behaves as it always has, and otherwise needs a
 * connection.
 */
function onlineOrNeedsConnection(context: TaskCommandContext): { route: "online" } {
  if (!context.online) throw new TaskCommandNeedsConnectionError("set-status");
  return { route: "online" };
}
