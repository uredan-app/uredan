import type { PlannerTask } from "@/lib/planner";
import type {
  PlannerReplica,
  PlannerReplicaCreateInput,
  PlannerReplicaLabel
} from "@/lib/planner-replica";

/** A detail of a just-created task that its own replica transaction did not commit. */
export type LocalTaskDetailFailure = "List" | "labels";

export type LocalTaskDetails = {
  /** The List to assign, or null for none. */
  listId: string | null;
  /**
   * Reads the List's current version, which the protocol requires to assign it. Read again on a
   * retry, so a refreshed catalog can unblock it. Null leaves the List unassigned.
   */
  listVersion: () => number | null | Promise<number | null>;
  /** Global labels to set. List-scoped labels are not replica fields. */
  globalLabels: readonly PlannerReplicaLabel[];
};

export type LocalTaskDetailsResult = {
  /** The latest local projection, or null when no detail step committed. */
  task: PlannerTask | null;
  failures: LocalTaskDetailFailure[];
  /**
   * Re-applies only the failed steps to the same task, so retrying never creates another task.
   * Null when nothing failed.
   */
  retry: (() => Promise<LocalTaskDetailsResult>) | null;
};

/**
 * Apply an existing task's List and global labels as local replica commands, each in its own
 * replica transaction. A new task gets its details atomically through
 * {@link createTaskWithLocalDetails}; this remains the retry for a detail that could not be
 * included then (a List whose version this device did not know).
 */
export async function applyLocalTaskDetails(
  replica: Pick<PlannerReplica, "assignList" | "setLabels">,
  taskId: string,
  details: LocalTaskDetails
): Promise<LocalTaskDetailsResult> {
  let task: PlannerTask | null = null;
  const failures: LocalTaskDetailFailure[] = [];
  if (details.listId) {
    const version = await details.listVersion();
    if (version === null) failures.push("List");
    else {
      try {
        task = await replica.assignList(taskId, details.listId, version);
      } catch {
        failures.push("List");
      }
    }
  }
  if (details.globalLabels.length > 0) {
    try {
      task = await replica.setLabels(
        taskId,
        details.globalLabels.map(({ id, name }) => ({ id, name }))
      );
    } catch {
      failures.push("labels");
    }
  }
  if (failures.length === 0) return { task, failures, retry: null };
  return {
    task,
    failures,
    retry: () =>
      applyLocalTaskDetails(replica, taskId, {
        listId: failures.includes("List") ? details.listId : null,
        listVersion: details.listVersion,
        globalLabels: failures.includes("labels") ? details.globalLabels : []
      })
  };
}

export type CreateTaskWithLocalDetailsResult = Omit<LocalTaskDetailsResult, "task"> & {
  task: PlannerTask;
};

/**
 * Create a task with its List and global labels as one atomic replica write (ADR 0010, Wave 2):
 * the task, its `create`, `assign-list`, and `set-labels` outbox records, and its projection
 * commit together, or none of them does. A List whose version this device does not know cannot be
 * assigned by the protocol, so it is left out and reported with a retry for the same task.
 */
export async function createTaskWithLocalDetails(
  replica: Pick<PlannerReplica, "write" | "assignList" | "setLabels">,
  input: PlannerReplicaCreateInput,
  details: LocalTaskDetails
): Promise<CreateTaskWithLocalDetailsResult> {
  const listVersion = details.listId ? await details.listVersion() : null;
  const listId = details.listId && listVersion !== null ? details.listId : null;
  const { result: taskId, tasks } = await replica.write(async (write) => {
    const created = await write.create(input);
    if (listId) await write.assignList(created.id, listId, listVersion ?? undefined);
    if (details.globalLabels.length > 0) {
      await write.setLabels(
        created.id,
        details.globalLabels.map(({ id, name }) => ({ id, name }))
      );
    }
    return created.id;
  });
  const task = tasks.get(taskId);
  if (!task) throw new Error("The task could not be saved on this device.");
  if (!details.listId || listId) return { task, failures: [], retry: null };
  const failures: LocalTaskDetailFailure[] = ["List"];
  return {
    task,
    failures,
    retry: () =>
      applyLocalTaskDetails(replica, task.id, {
        listId: details.listId,
        listVersion: details.listVersion,
        globalLabels: []
      })
  };
}

export function localTaskDetailFailureMessage(
  title: string,
  failures: readonly LocalTaskDetailFailure[],
  action: "created" | "duplicated" = "created"
): string {
  const missing =
    failures.includes("List") && failures.includes("labels")
      ? "its List and labels still need"
      : failures.includes("List")
        ? "its List still needs"
        : "its labels still need";
  return `${title} was ${action}, but ${missing} to be applied.`;
}

/**
 * The replica could not create the task at all (no IndexedDB, a quarantined or changed session,
 * a storage failure), so nothing was written locally.
 */
export class LocalTaskCreateUnavailableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "This device could not save the task locally.", {
      cause
    });
    this.name = "LocalTaskCreateUnavailableError";
  }
}

/**
 * Create locally first (ADR 0025). When the replica cannot create the task and the browser is
 * online, fall back to the server route so capture still works; offline, or after a local create
 * committed, the failure is reported instead so a task is never created twice.
 */
export async function createLocallyOrOnServer<Result>({
  createLocally,
  createOnServer,
  online
}: {
  createLocally: () => Promise<Result>;
  createOnServer: () => Promise<Result>;
  online: () => boolean;
}): Promise<Result> {
  try {
    return await createLocally();
  } catch (error) {
    if (error instanceof LocalTaskCreateUnavailableError && online()) return createOnServer();
    throw error;
  }
}
