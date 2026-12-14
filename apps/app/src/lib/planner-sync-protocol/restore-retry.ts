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

/**
 * The Lists and labels this device shows, the server's with its queued changes folded in
 * (`listRetryLists`, `labelRetryLabels`), so the copy re-applies only what is still active. Null
 * for a kind the replica does not serve: the copy cannot confirm it, so it leaves it out.
 */
export type RestoredCopyReferences = {
  lists: ReadonlyMap<string, { name: string; archived: boolean }> | null;
  labels: ReadonlyMap<string, { name: string; archived: boolean; listId: string | null }> | null;
  /** The names of the Lists this device last read, to name one it no longer shows. */
  listNames?: ReadonlyMap<string, string>;
};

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
  /** Assigned after the create, in the same write: the task's List while it is still active. */
  listId: string | null;
  /** The task's global labels that are still active; `set-labels` carries no List label. */
  labels: readonly { id: string; name: string }[];
  completed: boolean;
};

/**
 * The task's List when this device shows it active. ADR 0055 offers no archived or removed List
 * in pickers, and sending one would come back as a conflict on the copy.
 */
function keptListId(task: SyncTask, references: RestoredCopyReferences): string | null {
  if (task.listId === null) return null;
  return references.lists?.get(task.listId)?.archived === false ? task.listId : null;
}

/**
 * Whether the copy keeps one of the task's labels: a global label this device shows active. A
 * List label never travels in `set-labels`, and an archived or removed one would conflict.
 */
function keepsLabel(id: string, references: RestoredCopyReferences): boolean {
  const label = references.labels?.get(id);
  return label !== undefined && !label.archived && label.listId === null;
}

export function restoredCopy(task: SyncTask, references: RestoredCopyReferences): RestoredCopy {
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
    listId: keptListId(task, references),
    labels: task.labels
      .filter(({ id }) => keepsLabel(id, references))
      .map(({ id, name }) => ({ id, name })),
    completed: task.completedAt !== null
  };
}

/** “A”, “A” and “B”, or “A”, “B” and “C”. */
function quotedNames(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length === 1
    ? quoted[0]!
    : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}

/**
 * The List and labels the copy leaves out, named, with why when it is known: an archived List or
 * label, a List label, or one this device does not show (removed, or its kind not served).
 */
function referenceOmissions(task: SyncTask, references: RestoredCopyReferences): string[] {
  const omissions: string[] = [];
  if (task.listId !== null && keptListId(task, references) === null) {
    const list = references.lists?.get(task.listId);
    const name = list?.name ?? references.listNames?.get(task.listId);
    omissions.push(`${list?.archived ? "archived " : ""}List${name ? ` “${name}”` : ""}`);
  }
  const groups = new Map<string, string[]>([
    ["archived ", []],
    ["List ", []],
    ["", []]
  ]);
  for (const { id, name } of task.labels) {
    if (keepsLabel(id, references)) continue;
    const label = references.labels?.get(id);
    const group = label?.listId ? "List " : label?.archived ? "archived " : "";
    groups.get(group)!.push(name);
  }
  for (const [kind, names] of groups) {
    if (names.length === 0) continue;
    omissions.push(`${kind}${names.length === 1 ? "label" : "labels"} ${quotedNames(names)}`);
  }
  return omissions;
}

/**
 * What the task had that its copy cannot: files and checklist items went with the task when it
 * was deleted forever; a List or label that is archived, removed, or from a List
 * (`restoredCopy`); a reminder has no change that queues on this device; and a source link stays
 * with the task it was captured into, so the same source is never linked twice. Without
 * `references` (Review before it has read them), the List and labels are not named.
 */
export function restoredCopyOmissions(
  task: SyncTask,
  references?: RestoredCopyReferences
): string[] {
  return [
    task.attachmentPreview ? "files" : null,
    (task.checklistItems?.length ?? 0) > 0 || task.checklistProgress !== null
      ? "checklist items"
      : null,
    ...(references ? referenceOmissions(task, references) : []),
    task.reminder ? "reminder" : null,
    task.origin ? "source link" : null
  ].filter((omission): omission is string => omission !== null);
}

/** Review's sentence for the button, naming what the copy leaves out. */
export function restoreAsNewTaskCopy(task: SyncTask, references?: RestoredCopyReferences): string {
  const omissions = restoredCopyOmissions(task, references);
  if (omissions.length === 0) return "Restore as new task makes a copy of it.";
  const named =
    omissions.length === 1
      ? omissions[0]
      : `${omissions.slice(0, -1).join(", ")} or ${omissions.at(-1)}`;
  return `Restore as new task makes a copy without its ${named}.`;
}
