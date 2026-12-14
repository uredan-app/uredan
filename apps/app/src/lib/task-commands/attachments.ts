import { TaskAttachmentDraftError, type TaskAttachmentDraft } from "@uredan/ui";

import { waitForPlannerReplicaCreateAcknowledgement } from "../planner-mutations";
import type {
  PlannerReplica,
  PlannerReplicaQueuedChange,
  PlannerReplicaSnapshot
} from "../planner-replica";
import {
  AttachmentDeviceStorageError,
  appendAttachmentAdd,
  attachmentChangeBaseRevision,
  stageAttachmentFile,
  type AttachmentFileOptions,
  type AttachmentFileStore
} from "../planner-replica/attachment-blobs";
import { entityKindServed } from "../planner-replica/entity-projection";
import { cancelUnsentAttachmentChange } from "../planner-replica/page-replica";
import type { PlannerReplicaMutationInput } from "../planner-replica/task-operations";
import {
  ReplicaAttachmentFileMissingError,
  type ReplicaAttachmentBlobRecord,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord
} from "../planner-replica/storage";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindQueueable
} from "../planner-sync-protocol";
import {
  attachDraftsToTask,
  MAX_TASK_ATTACHMENTS,
  type TaskAttachmentBatchResult
} from "../task-attachments-client";

/**
 * Attachment commands (ADR 0056). While the server advertises `add-attachment`, a captured file is
 * saved on this device and queued behind its task's create, online or offline; the sync engine
 * uploads it. While it does not, every command keeps today's online path.
 *
 * A capture with files takes two calls around the task's create:
 *
 * 1. `saveCaptureFiles`, at submit and before the create, saves each file on this device. A file
 *    the device cannot keep is refused on its chip, and the task is not created. Saving at submit
 *    rather than when a file is picked means a composer left open never loses a file to the
 *    sweep of unqueued files.
 * 2. `queueCaptureAttachments`, once the task exists, queues every file's add in one write. A file
 *    that is no longer on this device is saved again from the composer's copy, once.
 */

/** The replica an attachment command uses. */
export type AttachmentCommandReplica = Pick<
  PlannerReplica,
  "getSnapshot" | "attachmentFiles" | "write" | "sync" | "attemptSync" | "subscribe"
>;

type FileDraft = Extract<TaskAttachmentDraft, { kind: "file" }>;

function fileDrafts(drafts: readonly TaskAttachmentDraft[]): FileDraft[] {
  return drafts.filter((draft): draft is FileDraft => draft.kind === "file");
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error("The attachment could not be saved.");
}

/**
 * Whether files are saved on this device until they upload: the server advertises
 * `add-attachment`. Composers set `attachmentsSavedOnDevice` from it, so offline they accept
 * files only when capture will keep them.
 */
export function attachmentsSaveLocally(
  replica: Pick<PlannerReplica, "getSnapshot"> | null | undefined
): boolean {
  return (
    !!replica &&
    syncMutationKindQueueable(
      "add-attachment",
      replica.getSnapshot().syncFeatures,
      SYNC_MUTATION_GATES
    )
  );
}

/**
 * Whether task details queues a saved file's removal on this device: the server advertises
 * `remove-attachment`, which has its own switch. Without it, removing a saved file needs a
 * connection.
 */
export function attachmentRemovalsSaveLocally(
  replica: Pick<PlannerReplica, "getSnapshot"> | null | undefined
): boolean {
  return (
    !!replica &&
    syncMutationKindQueueable(
      "remove-attachment",
      replica.getSnapshot().syncFeatures,
      SYNC_MUTATION_GATES
    )
  );
}

/** Deletes the files this command saved that nothing has queued yet. */
async function discardStagedFiles(store: AttachmentFileStore, attachmentIds: readonly string[]) {
  if (attachmentIds.length === 0) return;
  await store.write(["attachmentBlobs"], async (tables) => {
    for (const attachmentId of attachmentIds) {
      const row = await tables.attachmentBlobs.get([store.ownerId, attachmentId]);
      if (row?.state === "staged") {
        await tables.attachmentBlobs.delete([store.ownerId, attachmentId]);
      }
    }
  });
}

/**
 * Step 1 of a capture with files, at submit and before the task is created: saves each staged file
 * on this device. Does nothing while `add-attachment` is not advertised.
 *
 * - A file over the pending budget, or one the device has no room for, throws
 *   `TaskAttachmentDraftError` naming every such file, after deleting the files this call saved.
 *   The composer shows the message on those chips and keeps the task text, so nothing is created.
 * - Any other failure saves nothing here. The files are then saved when they are queued, and a
 *   failure there is the capture's existing partial outcome; the task itself is unaffected, so a
 *   surface that falls back to the server still can.
 */
export async function saveCaptureFiles(
  replica: Pick<PlannerReplica, "getSnapshot" | "attachmentFiles">,
  drafts: readonly TaskAttachmentDraft[],
  options: AttachmentFileOptions = {}
): Promise<void> {
  const files = fileDrafts(drafts);
  if (files.length === 0 || !attachmentsSaveLocally(replica)) return;
  const store = replica.attachmentFiles();
  const saved: string[] = [];
  const refused: string[] = [];
  for (const draft of files) {
    try {
      await stageAttachmentFile(
        store,
        { taskId: "", attachmentId: draft.id, file: draft.file },
        options
      );
      saved.push(draft.id);
    } catch (error) {
      if (!(error instanceof AttachmentDeviceStorageError)) {
        await discardStagedFiles(store, saved).catch(() => undefined);
        return;
      }
      refused.push(draft.id);
    }
  }
  if (refused.length === 0) return;
  await discardStagedFiles(store, saved).catch(() => undefined);
  throw new TaskAttachmentDraftError(
    new AttachmentDeviceStorageError(refused[0]!).message,
    refused
  );
}

/**
 * The files to queue for `drafts`: each one saved on this device and not yet queued. A file that
 * is missing is saved now from the draft; one that is already queued is left out.
 */
async function stagedFiles(
  store: AttachmentFileStore,
  taskId: string,
  files: readonly FileDraft[],
  options: AttachmentFileOptions
): Promise<ReplicaAttachmentBlobRecord[]> {
  const rows = await store.read(["attachmentBlobs"], (tables) =>
    tables.attachmentBlobs.bulkGet(files.map(({ id }) => [store.ownerId, id]))
  );
  const staged: ReplicaAttachmentBlobRecord[] = [];
  for (const [index, draft] of files.entries()) {
    const row = rows[index];
    if (row && row.state !== "staged") continue;
    staged.push(
      row ??
        (await stageAttachmentFile(
          store,
          { taskId, attachmentId: draft.id, file: draft.file },
          options
        ))
    );
  }
  return staged;
}

/**
 * Step 2 of a capture, once its task exists: queues an `add-attachment` for each file in one
 * replica write, behind the task's create. The write binds each file to the task and holds the add
 * until the file uploads. If a file is gone by then, such as one swept by another tab, every
 * missing file is saved again from its draft and the write runs once more.
 */
export async function queueCaptureFiles(
  replica: Pick<AttachmentCommandReplica, "attachmentFiles" | "write">,
  taskId: string,
  drafts: readonly TaskAttachmentDraft[],
  options: AttachmentFileOptions = {}
): Promise<void> {
  const files = fileDrafts(drafts);
  if (files.length === 0) return;
  const store = replica.attachmentFiles();
  for (let attempt = 0; ; attempt += 1) {
    const staged = await stagedFiles(store, taskId, files, options);
    if (staged.length === 0) return;
    try {
      await replica.write(async (write) => {
        for (const file of staged) await appendAttachmentAdd(write, { ...file, taskId });
      });
      return;
    } catch (error) {
      if (attempt > 0 || !(error instanceof ReplicaAttachmentFileMissingError)) throw error;
    }
  }
}

/**
 * A captured task's attachments, once the task is in the replica. While `add-attachment` is
 * advertised, files are queued on this device at once (`queueCaptureFiles`) and the next sync
 * uploads them; image links keep their online ingestion after the create is acknowledged, because
 * the server fetches them. The result reports queued files as neither saved nor failed: they
 * arrive with the server's attachment rows. A file that could not be queued is a failure, which
 * each surface reports as today's partial outcome.
 */
export async function queueCaptureAttachments(
  replica: AttachmentCommandReplica,
  ownerId: string,
  taskId: string,
  drafts: readonly TaskAttachmentDraft[],
  options: AttachmentFileOptions = {}
): Promise<TaskAttachmentBatchResult> {
  const files = fileDrafts(drafts);
  const links = drafts.filter(({ kind }) => kind !== "file");
  const failures: TaskAttachmentBatchResult["failures"] = [];
  try {
    await queueCaptureFiles(replica, taskId, files, options);
    if (files.length > 0) void replica.sync().catch(() => undefined);
  } catch (error) {
    failures.push(...files.map((draft) => ({ draft, error: asError(error) })));
  }
  if (links.length === 0) return { attachments: [], failures, adoptTaskVersion: () => null };
  await waitForPlannerReplicaCreateAcknowledgement(replica, taskId);
  const online = await attachDraftsToTask(ownerId, taskId, links);
  return { ...online, failures: [...failures, ...online.failures] };
}

// Task details (ADR 0056, "Removal"): while `add-attachment` is advertised, details queues its
// files and removals through the replica, online or offline, and folds the queue over the
// server's list.

/** A file queued on this device for a task: the descriptor its `add-attachment` carries. */
export type QueuedTaskAttachment = {
  id: string;
  taskId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
};

/** A task's queued attachment changes, oldest first. */
export type QueuedTaskAttachments = {
  /** Files waiting to upload, without the ones a later queued removal cancels out. */
  files: QueuedTaskAttachment[];
  /** Attachments whose removal is queued, which details hides. */
  removed: ReadonlySet<string>;
};

/**
 * The queued attachment changes of one task, or of every task without `taskId`, read from the
 * replica's queue.
 */
export function queuedTaskAttachments(
  queuedChanges: readonly Pick<PlannerReplicaQueuedChange, "taskId" | "mutation">[],
  taskId?: string
): QueuedTaskAttachments {
  const files = new Map<string, QueuedTaskAttachment>();
  const removed = new Set<string>();
  for (const { taskId: queuedTaskId, mutation } of queuedChanges) {
    if (taskId !== undefined && queuedTaskId !== taskId) continue;
    if (mutation.kind === "add-attachment") {
      removed.delete(mutation.attachmentId);
      files.set(mutation.attachmentId, {
        id: mutation.attachmentId,
        taskId: queuedTaskId,
        filename: mutation.filename,
        contentType: mutation.contentType,
        sizeBytes: mutation.sizeBytes
      });
    } else if (mutation.kind === "remove-attachment") {
      files.delete(mutation.attachmentId);
      removed.add(mutation.attachmentId);
    }
  }
  return { files: [...files.values()], removed };
}

/**
 * The queued files and removals in `before` that `after` no longer holds (sent, refused,
 * cancelled, or discarded), keeping only those `keep` accepts.
 */
export function departedTaskAttachments(
  before: QueuedTaskAttachments,
  after: QueuedTaskAttachments,
  keep: (id: string) => boolean = () => true
): QueuedTaskAttachments {
  const queued = new Set([...after.files.map(({ id }) => id), ...after.removed]);
  const departed = (id: string) => !queued.has(id) && keep(id);
  return {
    files: before.files.filter(({ id }) => departed(id)),
    removed: new Set([...before.removed].filter(departed))
  };
}

/** Thrown when files would take a task over {@link MAX_TASK_ATTACHMENTS}. */
export class TaskAttachmentLimitError extends Error {
  constructor() {
    super(`A task can have at most ${MAX_TASK_ATTACHMENTS} attachments.`);
    this.name = "TaskAttachmentLimitError";
  }
}

/**
 * Adds files to an existing task from task details: checks the 20-file limit against the files
 * details knows (`knownCount`: the server's, the queued ones, and the ones uploading), saves the
 * files on this device, queues their adds in one write, and starts a sync. Nothing is saved when
 * the limit or the device refuses a file; the refusal is `TaskAttachmentLimitError` or
 * `TaskAttachmentDraftError`. Image links are the caller's, through the online path.
 */
export async function addTaskFiles(
  replica: AttachmentCommandReplica,
  taskId: string,
  drafts: readonly TaskAttachmentDraft[],
  knownCount: number,
  options: AttachmentFileOptions = {}
): Promise<void> {
  const files = fileDrafts(drafts);
  if (files.length === 0) return;
  if (knownCount + files.length > MAX_TASK_ATTACHMENTS) throw new TaskAttachmentLimitError();
  await saveCaptureFiles(replica, files, options);
  await queueCaptureFiles(replica, taskId, files, options);
  void replica.sync().catch(() => undefined);
}

/**
 * Removes an attachment from task details. A file still queued on this device is cancelled
 * locally, with nothing sent; if its add may already have reached the server, or a sync holds the
 * lock, a removal is queued after it instead. A saved attachment's removal is queued, and
 * {@link undoTaskAttachmentRemoval} cancels it while it is unsent. A task in Trash's removal is
 * based on its stored Trash row while `trashed-task` is served (`attachmentChangeBaseRevision`);
 * otherwise a task with no row refuses with "Task not found.".
 *
 * Returns `"cancelled"` or `"queued"`.
 */
export async function removeTaskAttachmentOnDevice(
  replica: AttachmentCommandReplica,
  taskId: string,
  attachmentId: string,
  queued: boolean
): Promise<"cancelled" | "queued"> {
  if (
    queued &&
    (await cancelUnsentAttachmentChange(replica, taskId, attachmentId, "add-attachment"))
  ) {
    return "cancelled";
  }
  await replica.write(async (write) => {
    const baseRevision = await attachmentChangeBaseRevision(write, taskId);
    if (baseRevision === undefined) throw new Error("Task not found.");
    await write.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      kind: "remove-attachment",
      taskId,
      baseRevision,
      attachmentId
    } as PlannerReplicaMutationInput);
  });
  void replica.sync().catch(() => undefined);
  return "queued";
}

/**
 * Undo of a queued removal: cancels it locally while it has not left this device. Returns false
 * once it may have reached the server, where a removal is permanent (ADR 0024).
 */
export function undoTaskAttachmentRemoval(
  replica: object,
  taskId: string,
  attachmentId: string
): Promise<boolean> {
  return cancelUnsentAttachmentChange(replica, taskId, attachmentId, "remove-attachment");
}

// Files on this device (ADR 0056, "Descriptors"): the server's rows the replica stores, read
// offline by task details and the Files view, with this device's queued files folded over them.

/** A file's task as this device holds it. */
export type TaskFileTask = { title: string; completed: boolean; trashed: boolean };

/** A file this device lists: a stored server row, or a file queued on this device. */
export type TaskFileOnDevice = QueuedTaskAttachment & {
  createdAt: string;
  /** Saved on this device and waiting to upload, so the server does not have it yet. */
  queued: boolean;
  /**
   * The file's task. Null when this device does not hold it: the server lists a file with its
   * task, and a task leaves the replica only for Trash, so the task is in Trash and the
   * `trashed-task` kind is not served.
   */
  task: TaskFileTask | null;
};

/** Newest first, as the server orders its list. */
function newestFirst(left: TaskFileOnDevice, right: TaskFileOnDevice): number {
  return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
}

/**
 * The files this device lists, newest first: the stored rows of the `attachment` kind for one task,
 * or for every task without `taskId`. With `queued`, while `add-attachment` is advertised, this
 * device's queued files are added and files whose removal is queued are left out, as task details
 * folds them. Stored rows and the queue are read in one transaction, so a file whose add the
 * server acknowledged moves from queued to stored with no read in between.
 *
 * Null while the replica cannot answer for the kind: the server does not advertise it, the stores
 * are stale after a rollback, or its first snapshot has not completed. The surface then keeps its
 * online read.
 */
export async function readTaskFilesOnDevice(
  replica: Pick<PlannerReplica, "attachmentFiles">,
  options: { taskId?: string; queued: boolean }
): Promise<TaskFileOnDevice[] | null> {
  const store = replica.attachmentFiles();
  const { ownerId } = store;
  const { taskId } = options;
  return store.read(["attachments", "outbox", "tasks", "trashedTasks"], async (tables) => {
    const meta: ReplicaMetaRecord | undefined = await tables.meta.get(ownerId);
    if (!meta || !entityKindServed(meta, "attachment")) return null;
    const folds =
      options.queued &&
      syncMutationKindQueueable("add-attachment", meta.syncFeatures, SYNC_MUTATION_GATES);
    const [stored, outbox] = await Promise.all([
      taskId === undefined
        ? tables.attachments.where("ownerId").equals(ownerId).toArray()
        : tables.attachments.where("[ownerId+taskId]").equals([ownerId, taskId]).toArray(),
      folds
        ? (taskId === undefined
            ? tables.outbox.where("ownerId").equals(ownerId)
            : tables.outbox.where("[ownerId+taskId]").equals([ownerId, taskId])
          ).toArray()
        : Promise.resolve([] as ReplicaOutboxRecord[])
    ]);
    const files = new Map<string, Omit<TaskFileOnDevice, "task">>();
    for (const { entity } of stored) {
      files.set(entity.id, {
        id: entity.id,
        taskId: entity.taskId,
        filename: entity.filename,
        contentType: entity.contentType,
        sizeBytes: entity.sizeBytes,
        createdAt: entity.createdAt,
        queued: false
      });
    }
    const queue = outbox.toSorted((left, right) =>
      left.sequenceKey.localeCompare(right.sequenceKey)
    );
    for (const { taskId: queuedTaskId, mutation, createdAt } of queue) {
      if (mutation.kind === "add-attachment") {
        files.set(mutation.attachmentId, {
          id: mutation.attachmentId,
          taskId: queuedTaskId,
          filename: mutation.filename,
          contentType: mutation.contentType,
          sizeBytes: mutation.sizeBytes,
          createdAt,
          queued: true
        });
      } else if (mutation.kind === "remove-attachment") {
        files.delete(mutation.attachmentId);
      }
    }
    const taskIds = [...new Set([...files.values()].map((file) => file.taskId))];
    const keys = taskIds.map((id): [string, string] => [ownerId, id]);
    const [records, trashed] = await Promise.all([
      tables.tasks.bulkGet(keys),
      entityKindServed(meta, "trashed-task")
        ? tables.trashedTasks.bulkGet(keys)
        : Promise.resolve([])
    ]);
    const tasks = new Map<string, TaskFileTask>();
    for (const [index, id] of taskIds.entries()) {
      const record = records[index];
      const inTrash = trashed[index]?.entity.task ?? record?.serverTask ?? null;
      if (record?.task) {
        tasks.set(id, {
          title: record.task.title,
          completed: record.task.completedAt !== null,
          trashed: false
        });
      } else if (inTrash) {
        // In Trash on the server, or moved there on this device.
        tasks.set(id, {
          title: inTrash.title,
          completed: inTrash.completedAt !== null,
          trashed: true
        });
      }
    }
    return [...files.values()]
      .map((file) => ({ ...file, task: tasks.get(file.taskId) ?? null }))
      .sort(newestFirst);
  });
}

/**
 * Files not yet on the server (ADR 0056, "Sign-out"), for the offline notice and the sign-out
 * question: `pending` counts the queued `add-attachment` records, each of which is also one
 * pending change; `unsynced` adds the refused adds waiting in Review, whose files are still on
 * this device.
 */
export function unsyncedFileCounts(
  snapshot: Pick<PlannerReplicaSnapshot, "queuedChanges" | "conflicts"> | null | undefined
): { pending: number; unsynced: number } {
  if (!snapshot) return { pending: 0, unsynced: 0 };
  const pending = snapshot.queuedChanges.filter(
    ({ mutation }) => mutation.kind === "add-attachment"
  ).length;
  const refused = snapshot.conflicts.filter(
    ({ mutation }) => mutation.kind === "add-attachment"
  ).length;
  return { pending, unsynced: pending + refused };
}

/**
 * The IDs of the files `unsyncedFileCounts` counts as unsynced: queued adds and refused adds in
 * Review, in that order. The server has no thumbnail for any of them. A refused add moves from the
 * queue to Review in one transaction, and a snapshot reads both together, so the refusal never
 * drops a file out of this list while its task's row may still show it as the card's preview.
 */
export function unsyncedFileIds(
  snapshot: Pick<PlannerReplicaSnapshot, "queuedChanges" | "conflicts">
): string[] {
  return [...snapshot.queuedChanges, ...snapshot.conflicts].flatMap(({ mutation }) =>
    mutation.kind === "add-attachment" ? [mutation.attachmentId] : []
  );
}

/** This device's copy of a file whose add is in Review (ADR 0056, "Conflicts and recovery"). */
export type DeviceAttachmentFile = { blob: Blob; filename: string };

/**
 * What Review shows for files (ADR 0056, "Conflicts and recovery"): `files` holds this device's
 * copy of each file asked for that it still keeps, and `taskFileCounts` how many files the
 * server's rows show on each task while the `attachment` kind is served (null otherwise).
 */
export type AttachmentReviewState = {
  files: ReadonlyMap<string, DeviceAttachmentFile>;
  taskFileCounts: ReadonlyMap<string, number> | null;
};

/** Reads `AttachmentReviewState` for these attachments in one transaction. */
export async function readAttachmentReview(
  replica: Pick<PlannerReplica, "attachmentFiles">,
  attachmentIds: readonly string[]
): Promise<AttachmentReviewState> {
  const store = replica.attachmentFiles();
  const { ownerId } = store;
  return store.read(["attachmentBlobs", "attachments"], async (tables) => {
    const meta: ReplicaMetaRecord | undefined = await tables.meta.get(ownerId);
    const [blobs, stored] = await Promise.all([
      tables.attachmentBlobs.bulkGet(attachmentIds.map((id): [string, string] => [ownerId, id])),
      meta && entityKindServed(meta, "attachment")
        ? tables.attachments.where("ownerId").equals(ownerId).toArray()
        : Promise.resolve(null)
    ]);
    const files = new Map<string, DeviceAttachmentFile>();
    for (const row of blobs) {
      if (row) files.set(row.attachmentId, { blob: row.blob, filename: row.filename });
    }
    let taskFileCounts: Map<string, number> | null = null;
    if (stored) {
      taskFileCounts = new Map();
      for (const { entity } of stored) {
        taskFileCounts.set(entity.taskId, (taskFileCounts.get(entity.taskId) ?? 0) + 1);
      }
    }
    return { files, taskFileCounts };
  });
}

/**
 * How long a saved file's object URL lives: long enough for every browser to start the download
 * (some read the URL after the click returns), then it is revoked.
 */
export const SAVED_FILE_URL_LIFETIME_MS = 40_000;

/**
 * Save file (ADR 0056, "Conflicts and recovery"): downloads this device's copy under its name
 * through an object URL that is revoked afterwards. The copy is typed as a download, so even a
 * browser that ignored the link's `download` would not render an SVG or HTML file in the app's
 * origin. Call it from the click, so the download keeps the click's user activation.
 */
export function saveDeviceAttachmentFile(
  file: DeviceAttachmentFile,
  target: Document = document
): void {
  const url = URL.createObjectURL(new Blob([file.blob], { type: "application/octet-stream" }));
  const link = target.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.rel = "noopener";
  link.hidden = true;
  target.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), SAVED_FILE_URL_LIFETIME_MS);
  }
}
