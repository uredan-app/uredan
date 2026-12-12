import type { PlannerTask } from "../planner";
import type { PlannerReplicaMutationInput } from "../planner-replica";
import { taskRecordKey } from "../planner-sync-protocol";
import {
  effectiveStatusCatalog,
  resolveStatusChoice,
  type StatusCatalogRecord,
  type SyncTaskStatus
} from "../planner-sync-protocol/status";
import { commandRoute, TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";
import { syncQueuedRecordKeys, type TaskCommandRoute } from "./routing";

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

/**
 * The statuses the picker offers for a task in `listId`, or undefined while its workflow is off
 * or unknown. A task the server has not described yet, such as one captured offline, gets its
 * options from here.
 */
export function cachedStatusOptions(
  catalogs: readonly StatusCatalogRecord[] | null,
  listId: string | null
): SyncTaskStatus[] | undefined {
  const effective = catalogs ? effectiveStatusCatalog(catalogs, listId) : null;
  return effective?.enabled ? [...effective.statuses] : undefined;
}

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
  if (!catalogs) return onlineOrNeedsConnection(context, input.taskId);

  const { result, tasks } = await context.replica.write(async (write) => {
    const task = await write.get(input.taskId);
    if (!task) throw new Error("The task was not found.");
    const choice = resolveStatusChoice(task, input.statusId, catalogs);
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
  if (result === "online") return onlineOrNeedsConnection(context, input.taskId);
  return { route: "outbox", task: result === null ? null : (tasks.get(result) ?? null) };
}

/**
 * The online path for a choice the outbox cannot take. Like a closed kind, it never runs ahead of
 * the task's queued changes, so it needs a connection until they sync.
 */
function onlineOrNeedsConnection(context: TaskCommandContext, taskId: string): { route: "online" } {
  const queued = syncQueuedRecordKeys(context.replica.getSnapshot().queuedChanges);
  if (!context.online || queued.has(taskRecordKey(taskId))) {
    throw new TaskCommandNeedsConnectionError("set-status");
  }
  return { route: "online" };
}
