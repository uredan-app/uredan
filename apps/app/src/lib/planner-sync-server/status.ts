import { ApplicationError } from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  createTaskRecurrenceRepository
} from "@uredan/db";

import type { SyncMutationHandlers } from "./context";
import {
  appliedResult,
  metadataConflictResult,
  rejectedResult,
  requireTaskRevision
} from "./results";

/**
 * The reasons `statuses.assign_v4` gives when the owner's choice no longer
 * means what it meant (ADR 0032, 2026-11-08 amendment). Each is a
 * `changed-field` conflict on `status`, and Review keeps the attempted status.
 */
const STATUS_EXPECTATION_REASONS = new Set([
  "status_scope_disabled",
  "status_catalog_changed",
  "status_changed",
  "status_missing",
  "status_category_changed"
]);

function statusExpectationFailed(error: unknown): boolean {
  if (error instanceof ApplicationError) {
    return STATUS_EXPECTATION_REASONS.has(String(error.details?.reason));
  }
  // The checks run before the repository does, so these only follow a change
  // that raced them; they still mean the workflow moved, not a missing task.
  return (
    error instanceof AdvancedEntityConflictError || error instanceof AdvancedEntityNotFoundError
  );
}

/** Status: the task's Status in its effective workflow, through `statuses.assign_v4`. */
export const statusMutationHandlers: SyncMutationHandlers<"set-status"> = {
  "set-status": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, currentTaskView, currentSyncTask, canonicalConflict, storeResult } =
        context;
      // A non-complete status on a completed recurring occurrence would reopen it, which trashes
      // the generated next occurrence and rewrites the series. The mutation cannot name those
      // records, so a closed gate could not hold their later changes behind it. Sync refuses
      // that path: the conflict on `completion` (not `status`), the field every completion
      // conflict uses, tells Review to reopen through `set-completion`, which owns recurrence.
      //
      // The refusal never pre-empts v4's no-op: a completed task shows a complete-category status
      // or none (`projectTaskStatuses`), so a non-complete choice is never the status it shows.
      if (
        current.completedAt !== null &&
        mutation.expectedCategory !== "complete" &&
        (await createTaskRecurrenceRepository(context.transaction).getByTask(
          context.ownerId,
          mutation.taskId
        ))
      ) {
        const serverTask = await currentSyncTask();
        if (!serverTask) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
        return storeResult(
          metadataConflictResult(mutation.mutationId, "changed-field", ["completion"], serverTask)
        );
      }
      try {
        await advanced.application.assignTaskStatusV4(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          // The current version, read under the owner lock: the expected values decide.
          expectedTaskVersion: current.version ?? 0,
          statusId: mutation.statusId,
          expectedCatalogId: mutation.catalogId,
          previousStatusId: mutation.previousStatusId,
          expectedCategory: mutation.expectedCategory
        });
      } catch (error) {
        if (statusExpectationFailed(error)) {
          const serverTask = await currentSyncTask();
          if (!serverTask) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
          return storeResult(
            metadataConflictResult(mutation.mutationId, "changed-field", ["status"], serverTask)
          );
        }
        const result = await canonicalConflict(error, ["status"]);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  }
};
