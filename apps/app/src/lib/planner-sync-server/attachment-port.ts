import { ApplicationError, type TaskAttachmentPort } from "@uredan/application";
import {
  createTaskAttachmentRepository,
  createTaskRepository,
  type TaskRepositoryDatabase
} from "@uredan/db";
import { BlobNotFoundError } from "@vercel/blob";

import { canonicalAttachment } from "../task-application-server";
import {
  UploadedTaskAttachmentInvalidError,
  verifyUploadedTaskAttachment
} from "../task-attachment-storage";

/**
 * How long one sync `add-attachment` waits for storage to confirm its upload. The check runs
 * under the owner lock, so a slow storage request holds the owner's other writers for at most
 * this long; past it the request fails and the device retries later.
 */
export const SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS = 5_000;

/**
 * The attachments port for the canonical sync application (ADR 0056, "Upload queue"). Sync calls
 * `attachments.add` and `attachments.remove` like every adapter, but inside its owner-locked
 * transaction, so this port differs from the browser one in two ways:
 *
 * - It never deletes a stored file itself. A removal queues its file for cleanup in the same
 *   transaction, and the cleanup job deletes it after the transaction commits. The browser port
 *   deletes at once because its repository has already committed.
 * - It keeps a refused upload's file. The device keeps its own copy for Review; the object, under
 *   its own random path, is left like any other upload that was never finalized.
 *
 * Only an upload whose object is missing or does not match what its upload authorized is
 * `INVALID_INPUT`. A storage request that fails or times out is rethrown, so the request fails
 * and the device retries; it is not a verdict on the file.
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
      if (input.source.kind !== "uploaded_file") {
        throw new ApplicationError(
          "INVALID_INPUT",
          "Synchronization finalizes only files a device uploaded."
        );
      }
      const task = await tasks.getById(ownerId, input.taskId);
      if (!task) throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
      let stored: Awaited<ReturnType<typeof verifyUploadedTaskAttachment>>;
      try {
        stored = await verify(
          {
            ownerId,
            taskId: input.taskId,
            attachmentId: input.attachmentId,
            pathname: input.source.pathname,
            filename: input.source.filename,
            contentType: input.source.contentType,
            sizeBytes: input.source.sizeBytes
          },
          { abortSignal: AbortSignal.timeout(timeoutMs) }
        );
      } catch (error) {
        if (
          error instanceof UploadedTaskAttachmentInvalidError ||
          error instanceof BlobNotFoundError
        ) {
          throw new ApplicationError("INVALID_INPUT", "The uploaded file could not be finalized.");
        }
        throw error;
      }
      const created = await attachments.create(
        ownerId,
        { id: input.attachmentId, taskId: input.taskId, ...stored },
        observer ?? {}
      );
      return canonicalAttachment({
        ...created,
        taskTitle: task.title,
        taskCompletedAt: task.completedAt,
        taskDeletedAt: null
      });
    },

    async remove(requestedOwnerId, input, observer) {
      assertOwner(requestedOwnerId);
      return (await attachments.remove(ownerId, input.attachmentId, observer ?? {})) !== null;
    }
  };
}
