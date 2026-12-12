import { createTaskAttachmentRepository } from "@uredan/db";

import type { SyncMutationResult } from "../planner-sync-protocol";
import type { SyncMutationHandlers, TaskMutationContext } from "./context";
import { appliedResult, rejectedResult, requireTaskRevision } from "./results";

/**
 * An applied attachment change reports its task's revision, which the device adopts as its base.
 * The attachment's own change is pulled with the `attachment` entity; the task's revision moves
 * only when its preview changed.
 */
async function appliedAtTaskRevision(
  context: TaskMutationContext,
  mutationId: string
): Promise<SyncMutationResult> {
  const updated = await context.currentTaskView();
  if (!updated) throw new Error("The task disappeared during synchronization.");
  return context.storeResult(appliedResult(mutationId, requireTaskRevision(updated)));
}

/**
 * Attachments (ADR 0056, "Upload queue"), through `attachments.add` and `attachments.remove`.
 * Both address an active task; the shared dispatch settles a removed or missing one. A refused
 * write is a `changed-field` conflict on `attachments` (for example a task already at 20
 * files), and an upload that can never finalize is `invalid`.
 */
export const attachmentMutationHandlers: SyncMutationHandlers<
  "add-attachment" | "remove-attachment"
> = {
  "add-attachment": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation) {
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
  },
  "remove-attachment": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation) {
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
  }
};
