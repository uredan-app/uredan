import type { PlannerTask } from "@/lib/planner";
import type { PlannerReplica, PlannerReplicaLabel } from "@/lib/planner-replica";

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
 * Apply a just-created task's List and global labels as local replica commands. The create, the
 * List assignment, and the label assignment are separate replica transactions, so a later step
 * can fail after the task already exists. This reports which details are missing and returns a
 * retry for exactly those steps on the same task ID.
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
