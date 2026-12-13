import { TaskAttachmentDraftError, type TaskAttachmentDraft } from "@uredan/ui";

import { waitForPlannerReplicaCreateAcknowledgement } from "../planner-mutations";
import type { PlannerReplica } from "../planner-replica";
import {
  AttachmentDeviceStorageError,
  appendAttachmentAdd,
  stageAttachmentFile,
  type AttachmentFileOptions,
  type AttachmentFileStore
} from "../planner-replica/attachment-blobs";
import {
  ReplicaAttachmentFileMissingError,
  type ReplicaAttachmentBlobRecord
} from "../planner-replica/storage";
import { SYNC_MUTATION_GATES, syncMutationKindQueueable } from "../planner-sync-protocol";
import { attachDraftsToTask, type TaskAttachmentBatchResult } from "../task-attachments-client";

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
