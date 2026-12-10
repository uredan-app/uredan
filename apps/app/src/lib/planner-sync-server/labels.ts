import { TaskLabelReferenceArchivedError, TaskLabelReferenceNotFoundError } from "@uredan/db";

import type { SyncMutationHandlers } from "./context";
import {
  appliedResult,
  rejectedResult,
  metadataConflictResult,
  requireTaskRevision
} from "./results";

/** Labels: the task's global label set. List-scoped labels have their own module. */
export const labelMutationHandlers: SyncMutationHandlers<"set-labels"> = {
  "set-labels": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, currentTaskView, currentSyncTask, canonicalConflict, storeResult } =
        context;
      const currentView = await currentSyncTask();
      if (!currentView) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
      const currentLabelIds = currentView.labels.map(({ id }) => id).sort();
      const previousLabelIds = [...mutation.previousLabelIds].sort();
      const nextLabelIds = mutation.labels.map(({ id }) => id).sort();
      if (JSON.stringify(currentLabelIds) === JSON.stringify(nextLabelIds)) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }
      if (JSON.stringify(currentLabelIds) !== JSON.stringify(previousLabelIds)) {
        return storeResult(
          metadataConflictResult(mutation.mutationId, "changed-field", ["labels"], currentView)
        );
      }
      try {
        await advanced.application.assignLabels(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          expectedTaskVersion: current.version ?? 0,
          labelIds: mutation.labels.map(({ id }) => id)
        });
      } catch (error) {
        // ADR 0055: a label removed elsewhere is a `deleted` conflict on `labels`, and one
        // archived elsewhere is a `changed-field` conflict; the task itself is still active.
        if (error instanceof TaskLabelReferenceNotFoundError) {
          return storeResult(
            metadataConflictResult(mutation.mutationId, "deleted", ["labels"], currentView)
          );
        }
        if (error instanceof TaskLabelReferenceArchivedError) {
          return storeResult(
            metadataConflictResult(mutation.mutationId, "changed-field", ["labels"], currentView)
          );
        }
        const result = await canonicalConflict(error, ["labels"], true);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  }
};
