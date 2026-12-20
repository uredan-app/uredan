import type { PlannerTask } from "../planner";
import {
  PlannerReplicaClosedKindError,
  type PlannerReplica,
  type PlannerReplicaMutationInput
} from "../planner-replica";
import {
  cancelUnsentDelete,
  readTrashedTask,
  readTrashOnDevice
} from "../planner-replica/page-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable,
  type SyncFeatures
} from "../planner-sync-protocol";
import type { TaskCommandReplica } from "./context";

/**
 * Trash on this device (ADR 0055, "Task restore"; Track B step B4). Planner and Tasks call these
 * from Move to Trash, Undo, and Restore, and Tasks' Trash view reads `trashOnDevice`. They stay
 * out of the Background Sync worker, which never moves to, restores, or lists Trash.
 */

/**
 * Move to Trash on this device (ADR 0055, LF-38): queues the task's `delete`, and the task leaves
 * its place at once; the next sync uploads it. `delete` predates the entity kinds, so this needs
 * no switch. The replica must hold the task: the caller keeps the server's route for one it does
 * not, such as a task a page read from the server before this device pulled it, and for a
 * recurring task, whose next occurrence the server creates.
 */
export async function moveToTrashOnDevice(
  context: { replica: Pick<PlannerReplica, "delete"> },
  taskId: string
): Promise<void> {
  await context.replica.delete(taskId);
}

/**
 * Restores a task on this device when its Move to Trash never left it: the queued `delete` is
 * removed and the task is back in its place, rebuilt with the rest of its queue. Nothing reaches
 * the server, so this needs no switch.
 *
 * While a sync holds the sync lock, in any tab or in the Background Sync worker, it waits for that
 * sync, up to `UNSENT_DELETE_LOCK_WAIT_MS`, and decides once it has finished. So it never races an
 * upload of the `delete`.
 *
 * Returns null, leaving the `delete` queued, when it may have reached the server (it has a
 * delivery attempt), when the sync lock was not free in time, when none is queued, and when the
 * write fails, which the replica reports as a storage failure. The caller then restores through
 * the server, as before.
 */
export async function restoreUnsentTrash(
  replica: object,
  taskId: string
): Promise<PlannerTask | null> {
  try {
    return await cancelUnsentDelete(replica, taskId);
  } catch {
    return null;
  }
}

/**
 * Whether this device can queue `restore` now: the server advertises it, which needs
 * `trashed-task` too, because the change is built from the task's stored Trash row.
 */
export function restoreQueueable(features: SyncFeatures | null | undefined): boolean {
  return syncMutationKindQueueable("restore", features, SYNC_MUTATION_GATES);
}

/**
 * Step 2 of Undo and Restore (ADR 0055, "Task restore"): queues `restore` for a task the server
 * holds in Trash, from its stored `trashed-task` row. The task is back in its place at once, and
 * the change uploads with the queue.
 *
 * Returns null, queueing nothing, while `restore` is not queueable; for a task this device shows
 * as active, or does not hold in Trash, such as one whose Trash change has not been pulled yet;
 * and for a recurring task, whose Trash path stays online. The caller then restores through the
 * server. A failed write throws, as the replica reports storage failures.
 */
export async function queueRestore(
  replica: Pick<TaskCommandReplica, "write" | "getSnapshot">,
  taskId: string
): Promise<PlannerTask | null> {
  if (!restoreQueueable(replica.getSnapshot().syncFeatures)) return null;
  const { result, tasks } = await replica.write(async (write) => {
    if (await write.get(taskId)) return null;
    const trashed = await readTrashedTask(write, taskId);
    if (!trashed || trashed.task.recurrenceStatus) return null;
    await write.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      kind: "restore",
      taskId,
      baseRevision: trashed.revision,
      task: trashed.task
    } as PlannerReplicaMutationInput);
    return taskId;
  });
  return result === null ? null : (tasks.get(result) ?? null);
}

/**
 * How Undo or Restore ended on this device:
 *
 * - `restored`: the task is back, by the local cancel (step 1) or a queued `restore` (step 2);
 * - `server`: neither applies, so the caller restores through the server as before (step 3);
 * - `failed`: queueing the `restore` failed to save. The task stays in Trash, and the replica
 *   shows its storage notice; the caller reports the failure instead of trying the server.
 */
export type DeviceRestore =
  { kind: "restored"; task: PlannerTask } | { kind: "server" } | { kind: "failed" };

/** Undo and Restore on this device: the local cancel, then a queued `restore`. */
export async function restoreOnDevice(
  replica: Pick<TaskCommandReplica, "write" | "getSnapshot">,
  taskId: string
): Promise<DeviceRestore> {
  const cancelled = await restoreUnsentTrash(replica, taskId);
  if (cancelled) return { kind: "restored", task: cancelled };
  try {
    const queued = await queueRestore(replica, taskId);
    return queued ? { kind: "restored", task: queued } : { kind: "server" };
  } catch (error) {
    // The advertisement closed the kind before the write: today's online path, as for any
    // closed kind.
    return error instanceof PlannerReplicaClosedKindError ? { kind: "server" } : { kind: "failed" };
  }
}

/**
 * The tasks in Trash as this device shows them, newest first: the server's, less those whose
 * `restore` is queued here, and those whose Move to Trash is queued here. Null while the replica
 * cannot answer for `trashed-task` (not advertised, stale after a rollback, or before its first
 * snapshot completes); the Trash view then keeps its server read.
 */
export function trashOnDevice(replica: object): Promise<PlannerTask[] | null> {
  return readTrashOnDevice(replica);
}

/**
 * How long Undo or Restore runs before its page shows that it is still working. Most finish well
 * within it, so a fast one never flashes a progress notice; one that waits for a sync in flight
 * (up to `UNSENT_DELETE_LOCK_WAIT_MS`) shows and announces it.
 */
export const RESTORE_PROGRESS_DELAY_MS = 300;

/**
 * Runs an Undo or Restore. `onSlow` runs once if it is still running after
 * `RESTORE_PROGRESS_DELAY_MS`, to show and announce its progress, and `onSettled` runs when it
 * ends either way, to clear that progress.
 */
export async function withRestoreProgress<T>(
  restore: () => Promise<T>,
  { onSlow, onSettled }: { onSlow: () => void; onSettled: () => void }
): Promise<T> {
  const slow = setTimeout(onSlow, RESTORE_PROGRESS_DELAY_MS);
  try {
    return await restore();
  } finally {
    clearTimeout(slow);
    onSettled();
  }
}
