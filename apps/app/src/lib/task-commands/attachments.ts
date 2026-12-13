import { TaskAttachmentDraftError, type TaskAttachmentDraft } from "@uredan/ui";

import { waitForPlannerReplicaCreateAcknowledgement } from "../planner-mutations";
import type { PlannerReplica, PlannerReplicaQueuedChange } from "../planner-replica";
import {
  AttachmentDeviceStorageError,
  appendAttachmentAdd,
  stageAttachmentFile,
  type AttachmentFileOptions,
  type AttachmentFileStore
} from "../planner-replica/attachment-blobs";
import { cancelUnsentAttachmentChange } from "../planner-replica/page-replica";
import type { PlannerReplicaMutationInput } from "../planner-replica/task-operations";
import {
  ReplicaAttachmentFileMissingError,
  type ReplicaAttachmentBlobRecord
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

/** The queued attachment changes of one task, read from the replica's queue. */
export function queuedTaskAttachments(
  queuedChanges: readonly PlannerReplicaQueuedChange[],
  taskId: string
): QueuedTaskAttachments {
  const files = new Map<string, QueuedTaskAttachment>();
  const removed = new Set<string>();
  for (const { taskId: queuedTaskId, mutation } of queuedChanges) {
    if (queuedTaskId !== taskId) continue;
    if (mutation.kind === "add-attachment") {
      removed.delete(mutation.attachmentId);
      files.set(mutation.attachmentId, {
        id: mutation.attachmentId,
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
 * {@link undoTaskAttachmentRemoval} cancels it while it is unsent.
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
    const task = await write.get(taskId);
    if (!task) throw new Error("Task not found.");
    await write.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      kind: "remove-attachment",
      taskId,
      baseRevision: task.revision,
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
