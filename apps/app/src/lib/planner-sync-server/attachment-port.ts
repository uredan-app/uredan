import { ApplicationError, type TaskAttachmentPort } from "@uredan/application";
import {
  createTaskAttachmentRepository,
  createTaskRepository,
  enqueueTaskAttachmentCleanup,
  TaskAttachmentLimitError,
  TASK_ATTACHMENT_FILE_QUEUED_MESSAGE,
  TaskConflictError,
  taskAttachmentFileState,
  type TaskRepositoryDatabase
} from "@uredan/db";
import { BlobNotFoundError } from "@vercel/blob";

import { canonicalAttachment } from "../task-application-server";
import {
  taskAttachmentPathPrefix,
  UploadedTaskAttachmentInvalidError,
  verifyUploadedTaskAttachment
} from "../task-attachment-storage";

/**
 * How long one sync `add-attachment` waits for storage to confirm its upload. The check runs
 * under the owner lock, so a slow storage request holds the owner's other writers for at most
 * this long; past it the request fails and the device retries later.
 */
export const SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS = 5_000;

/** Storage did not confirm an upload in time. The request fails, and the device sends it again. */
export class SyncAttachmentVerifyTimeoutError extends Error {
  constructor() {
    super("Storage did not confirm the upload in time.");
    this.name = "SyncAttachmentVerifyTimeoutError";
  }
}

/**
 * Runs one storage request with an abort signal, and settles within `timeoutMs`.
 *
 * `@vercel/blob` retries a failed request up to ten times with a growing backoff, and stops early
 * only on an `AbortError`. `AbortSignal.timeout` raises a `TimeoutError` instead, which it keeps
 * retrying for many minutes, so the deadline aborts a plain controller. An abort does not cut short
 * a backoff that has already started, so the deadline also races the request. Past it, the request
 * ends at its next attempt and nothing waits for it.
 */
export async function withSyncAttachmentDeadline<T>(
  timeoutMs: number,
  request: (abortSignal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new SyncAttachmentVerifyTimeoutError());
    }, timeoutMs);
  });
  const pending = request(controller.signal);
  // After the deadline the request's own failure has no reader.
  pending.catch(() => undefined);
  try {
    return await Promise.race([pending, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Queues an upload that will never be finalized for cleanup, in the sync transaction, so the
 * cleanup commits with the result that refused it. Only a path in this attachment's own prefix is
 * ever queued: anything else is not this owner's upload. A file that an attachment records, or
 * that is already queued, is left alone.
 */
export async function queueUnfinalizedSyncUpload(
  database: TaskRepositoryDatabase,
  ownerId: string,
  upload: { taskId: string; attachmentId: string; pathname: string }
): Promise<void> {
  if (!upload.pathname.startsWith(taskAttachmentPathPrefix({ ownerId, ...upload }))) return;
  if ((await taskAttachmentFileState(database, ownerId, upload.pathname)) !== null) return;
  await enqueueTaskAttachmentCleanup(database, [upload.pathname], { ownerId });
}

/**
 * How a failed add settles, or null for a failure that is not a verdict on the upload (storage
 * failing or timing out, or the database), which fails the request so the device retries.
 */
function addRefusal(error: unknown): { error: unknown; fileExists: boolean } | null {
  // The object is missing, so there is nothing to clean up.
  if (error instanceof BlobNotFoundError) {
    return {
      error: new ApplicationError("INVALID_INPUT", "The uploaded file could not be finalized."),
      fileExists: false
    };
  }
  if (error instanceof UploadedTaskAttachmentInvalidError) {
    return {
      error: new ApplicationError("INVALID_INPUT", "The uploaded file could not be finalized."),
      fileExists: true
    };
  }
  // ADR 0056 settles a task already at 20 files as `rejected/invalid`.
  if (error instanceof TaskAttachmentLimitError) {
    return {
      error: new ApplicationError("INVALID_INPUT", "The task already has 20 attachments."),
      fileExists: true
    };
  }
  // An attachment ID used with other values stays a `changed-field` conflict.
  if (error instanceof TaskConflictError) return { error, fileExists: true };
  return null;
}

/**
 * The attachments port for the canonical sync application (ADR 0056, "Upload queue"). Sync calls
 * `attachments.add` and `attachments.remove` like every adapter, but inside its owner-locked
 * transaction, so this port differs from the browser one:
 *
 * - It never deletes a stored file itself. A removal queues its file for cleanup in the same
 *   transaction, and so does an add that refuses its upload; the cleanup job deletes the file
 *   after the transaction commits. The browser port deletes at once because its repository has
 *   already committed.
 * - It refuses a file that is already queued for cleanup, from a removal or an earlier refused
 *   add, before asking storage. The repository's `create` refuses one for every adapter; this
 *   only saves the storage call. Either way the add is a conflict, like a reused ID.
 * - Its storage check has a deadline (`withSyncAttachmentDeadline`), because the owner lock is held.
 *
 * Only an upload whose object is missing or does not match what its upload authorized, or a task
 * already at 20 files, is `INVALID_INPUT`. A storage request that fails or times out is rethrown,
 * so the request fails and the device retries; it is not a verdict on the file.
 */
export function createSyncAttachmentPort(
  database: TaskRepositoryDatabase,
  ownerId: string,
  options: { verify?: typeof verifyUploadedTaskAttachment; timeoutMs?: number } = {}
): TaskAttachmentPort {
  const verify = options.verify ?? verifyUploadedTaskAttachment;
  const timeoutMs = options.timeoutMs ?? SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS;
  const attachments = createTaskAttachmentRepository(database);
  const tasks = createTaskRepository(database);
  const assertOwner = (requestedOwnerId: string) => {
    if (requestedOwnerId !== ownerId) {
      throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
    }
  };

  return {
    async list() {
      throw new ApplicationError("UNAVAILABLE", "Synchronization does not list attachments.");
    },

    async add(requestedOwnerId, input, observer) {
      assertOwner(requestedOwnerId);
      const { source } = input;
      if (source.kind !== "uploaded_file") {
        throw new ApplicationError(
          "INVALID_INPUT",
          "Synchronization finalizes only files a device uploaded."
        );
      }
      // A task in Trash keeps its attachments and can take more (ADR 0056, "Task in Trash").
      const task = await tasks.getByIdIncludingTrash(ownerId, input.taskId);
      if (!task) throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
      const upload = {
        taskId: input.taskId,
        attachmentId: input.attachmentId,
        pathname: source.pathname
      };
      // Only this attachment's own prefix is looked up; the storage check refuses any other path.
      if (
        upload.pathname.startsWith(taskAttachmentPathPrefix({ ownerId, ...upload })) &&
        (await taskAttachmentFileState(database, ownerId, upload.pathname)) === "queued"
      ) {
        throw new TaskConflictError(TASK_ATTACHMENT_FILE_QUEUED_MESSAGE);
      }
      try {
        const stored = await withSyncAttachmentDeadline(timeoutMs, (abortSignal) =>
          verify(
            {
              ownerId,
              ...upload,
              filename: source.filename,
              contentType: source.contentType,
              sizeBytes: source.sizeBytes
            },
            { abortSignal }
          )
        );
        const created = await attachments.create(
          ownerId,
          { id: input.attachmentId, taskId: input.taskId, ...stored },
          observer ?? {}
        );
        return canonicalAttachment({
          ...created,
          taskTitle: task.title,
          taskCompletedAt: task.completedAt,
          taskDeletedAt: "deletedAt" in task ? task.deletedAt : null
        });
      } catch (error) {
        const refusal = addRefusal(error);
        if (!refusal) throw error;
        if (refusal.fileExists) await queueUnfinalizedSyncUpload(database, ownerId, upload);
        throw refusal.error;
      }
    },

    async remove(requestedOwnerId, input, observer) {
      assertOwner(requestedOwnerId);
      return (await attachments.remove(ownerId, input.attachmentId, observer ?? {})) !== null;
    }
  };
}
