import type { PlannerTask } from "../planner";
import { cancelUnsentDelete, readTrashOnDevice } from "../planner-replica/page-replica";

/**
 * Trash on this device (ADR 0055, "Task restore"; Track B step B4). Planner and Tasks call these
 * from their Undo and Restore, and Tasks' Trash view reads `trashOnDevice`. Both stay out of the
 * Background Sync worker, which never restores or lists Trash.
 */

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
 * The tasks in Trash as this device shows them, newest first: the server's, and those whose Move
 * to Trash is queued here. Null while the replica cannot answer for `trashed-task` (not advertised,
 * stale after a rollback, or before its first snapshot completes); the Trash view then keeps its
 * server read.
 */
export function trashOnDevice(replica: object): Promise<PlannerTask[] | null> {
  return readTrashOnDevice(replica);
}
