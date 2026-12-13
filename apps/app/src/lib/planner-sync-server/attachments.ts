import { createTaskAttachmentRepository } from "@uredan/db";

import type { SyncMutationResult } from "../planner-sync-protocol";
import { queueUnfinalizedSyncUpload } from "./attachment-port";
import type { SyncMutationHandlers, SyncMutationOf, TaskMutationContext } from "./context";
import { appliedResult, mutationBaseIsValid, rejectedResult, requireTaskRevision } from "./results";

/**
 * An applied attachment change reports its task's revision, which the device adopts as its base.
 * The attachment's own change is pulled with the `attachment` entity; the task's revision moves
 * only when its preview changed. The task may be in Trash.
 */
async function appliedAtTaskRevision(
  context: TaskMutationContext,
  mutationId: string
): Promise<SyncMutationResult> {
  const updated = await context.currentTaskView(true);
  if (!updated) throw new Error("The task disappeared during synchronization.");
  return context.storeResult(appliedResult(mutationId, requireTaskRevision(updated)));
}

async function addAttachment(
  context: TaskMutationContext,
  mutation: SyncMutationOf<"add-attachment">
): Promise<SyncMutationResult> {
  // The device holds a file back until it has uploaded, so it never sends one without a path.
  if (mutation.pathname === null) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }
  try {
    await context.canonical.application.addAttachmentV2(context.canonical.principal, {
      attachmentId: mutation.attachmentId,
      taskId: mutation.taskId,
      source: {
        kind: "uploaded_file",
        pathname: mutation.pathname,
        filename: mutation.filename,
        contentType: mutation.contentType,
        sizeBytes: mutation.sizeBytes
      }
    });
  } catch (error) {
    const result = await context.canonicalConflict(error, ["attachments"]);
    if (result) return result;
    throw error;
  }
  return appliedAtTaskRevision(context, mutation.mutationId);
}

async function removeAttachment(
  context: TaskMutationContext,
  mutation: SyncMutationOf<"remove-attachment">
): Promise<SyncMutationResult> {
  const attachment = await createTaskAttachmentRepository(context.transaction).get(
    context.ownerId,
    mutation.attachmentId
  );
  // Removal is idempotent: a file another device already removed is gone either way.
  if (!attachment) return appliedAtTaskRevision(context, mutation.mutationId);
  // The gate ordered this removal behind its own task only, so it may not touch another's.
  if (attachment.taskId !== mutation.taskId) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }
  try {
    await context.canonical.application.removeAttachmentV2(context.canonical.principal, {
      attachmentId: mutation.attachmentId
    });
  } catch (error) {
    const result = await context.canonicalConflict(error, ["attachments"]);
    if (result) return result;
    throw error;
  }
  return appliedAtTaskRevision(context, mutation.mutationId);
}

/**
 * A task in Trash keeps its attachments and can take more (ADR 0056, "Task in Trash"), so it is
 * edited like an active one, after the same base check. Null for a task deleted forever.
 */
async function applyInTrash<
  Mutation extends SyncMutationOf<"add-attachment" | "remove-attachment">
>(
  context: TaskMutationContext,
  mutation: Mutation,
  apply: (context: TaskMutationContext, mutation: Mutation) => Promise<SyncMutationResult>
): Promise<SyncMutationResult | null> {
  const trashed = await context.currentTaskView(true);
  if (!trashed) return null;
  if (!mutationBaseIsValid(mutation, trashed)) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }
  return apply(context, mutation);
}

/**
 * Attachments (ADR 0056, "Upload queue"), through `attachments.add` and `attachments.remove`.
 * Both address their task, active or in Trash, and settle as ADR 0056's "Conflicts and recovery"
 * table decides:
 *
 * - An upload that can never finalize, or a task already at 20 files, is `rejected/invalid`.
 * - An attachment ID used with other values, or whose file is queued for cleanup, is a
 *   `changed-field` conflict on `attachments`.
 * - Adding to a task deleted forever is `rejected/not-found`; removing from one is a no-op,
 *   because deleting the task forever removed its attachments.
 *
 * A refused upload's file is queued for cleanup in the same transaction (see the sync port).
 */
export const attachmentMutationHandlers: SyncMutationHandlers<
  "add-attachment" | "remove-attachment"
> = {
  "add-attachment": {
    legacyReceiptKind: "patch",
    target: "active-task",
    apply: addAttachment,
    async whenMissing(context, mutation) {
      const inTrash = await applyInTrash(context, mutation, addAttachment);
      if (inTrash) return inTrash;
      // Nothing will ever finalize this upload, so its file is cleaned up too.
      if (mutation.pathname !== null) {
        await queueUnfinalizedSyncUpload(context.transaction, context.ownerId, {
          taskId: mutation.taskId,
          attachmentId: mutation.attachmentId,
          pathname: mutation.pathname
        });
      }
      return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
    }
  },
  "remove-attachment": {
    legacyReceiptKind: "patch",
    target: "active-task",
    apply: removeAttachment,
    async whenMissing(context, mutation, latestChange) {
      const inTrash = await applyInTrash(context, mutation, removeAttachment);
      if (inTrash) return inTrash;
      // A task that never reached the server keeps the shared `not-found` answer.
      if (latestChange?.changeKind !== "delete") return null;
      const attachment = await createTaskAttachmentRepository(context.transaction).get(
        context.ownerId,
        mutation.attachmentId
      );
      // A live attachment belongs to another task, which this removal was never ordered behind.
      if (attachment) return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
      return context.storeResult(appliedResult(mutation.mutationId, latestChange.revision));
    }
  }
};
