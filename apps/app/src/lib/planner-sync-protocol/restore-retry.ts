import type { SyncTask } from "../planner-sync-protocol";

/**
 * Restore as new task (ADR 0055, "Task restore"; Track B step B4b2). A queued `restore` whose
 * task was deleted forever on another device conflicts as `deleted`, and Review offers to
 * re-create the task from the snapshot the conflict keeps. The replica's rebuilder
 * (`CONFLICT_RETRY_REBUILDERS`) and Review both read the copy from here, so the button's copy
 * names exactly what the copy leaves out. Page-only: the Background Sync worker never resolves a
 * conflict.
 */

/** Names the copy's ID, so it never equals an ID derived for anything else. */
const RESTORED_COPY_ID_NAME = "uredan:restore-as-new-task:";

/**
 * The copy's task ID: a version 8 UUID (RFC 9562, section 5.8) from SHA-256 of the restore's
 * mutation ID, as RFC 9562's name-based SHA-256 example builds one. The same restore always gives
 * the same ID, so pressing Restore as new task again, in another tab, or after a page stopped
 * between the queued copy and the conflict's removal finds the copy instead of making a second.
 */
export async function restoredCopyTaskId(restoreMutationId: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${RESTORED_COPY_ID_NAME}${restoreMutationId}`)
  );
  const bytes = new Uint8Array(digest).slice(0, 16);
  // Version 8 in the high nibble of byte 6, and the RFC 9562 variant (0b10) in byte 8.
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20)
  ].join("-");
}

/** What the copy keeps of the task as this device last saw it in Trash. */
export type RestoredCopy = {
  /** The fields a create carries, on the day or backlog week the task had. */
  create: {
    title: string;
    notes: string | null;
    plannedMinutes: number | null;
    plannedStartMinutes: number | null;
    priority: SyncTask["priority"];
    plannedDate: string | null;
    backlogWeekStart: string | null;
    dueDate: string | null;
    dueTime: string | null;
  };
  /** Assigned after the create, in the same write; the server checks the List is still there. */
  listId: string | null;
  labels: readonly { id: string; name: string }[];
  completed: boolean;
};

export function restoredCopy(task: SyncTask): RestoredCopy {
  return {
    create: {
      title: task.title,
      notes: task.notes,
      plannedMinutes: task.plannedMinutes,
      // A timeline start needs a planned day.
      plannedStartMinutes: task.plannedDate === null ? null : (task.plannedStartMinutes ?? null),
      priority: task.priority,
      plannedDate: task.plannedDate,
      backlogWeekStart: task.backlogWeekStart,
      dueDate: task.dueDate,
      dueTime: task.dueTime
    },
    listId: task.listId,
    labels: task.labels.map(({ id, name }) => ({ id, name })),
    completed: task.completedAt !== null
  };
}

/**
 * What the task had that its copy cannot: files and checklist items went with the task when it
 * was deleted forever; a reminder has no change that queues on this device; and a source link
 * stays with the task it was captured into, so the same source is never linked twice.
 */
export function restoredCopyOmissions(task: SyncTask): string[] {
  return [
    task.attachmentPreview ? "files" : null,
    (task.checklistItems?.length ?? 0) > 0 || task.checklistProgress !== null
      ? "checklist items"
      : null,
    task.reminder ? "reminder" : null,
    task.origin ? "source link" : null
  ].filter((omission): omission is string => omission !== null);
}

/** Review's sentence for the button, naming what the copy leaves out. */
export function restoreAsNewTaskCopy(task: SyncTask): string {
  const omissions = restoredCopyOmissions(task);
  if (omissions.length === 0) return "Restore as new task makes a copy of it.";
  const named =
    omissions.length === 1
      ? omissions[0]
      : `${omissions.slice(0, -1).join(", ")} or ${omissions.at(-1)}`;
  return `Restore as new task makes a copy without its ${named}.`;
}
