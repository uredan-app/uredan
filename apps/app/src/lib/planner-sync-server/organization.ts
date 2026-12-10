import { TaskListNotFoundError } from "@uredan/db";

import type { SyncMutationHandlers } from "./context";
import {
  appliedResult,
  rejectedResult,
  metadataConflictResult,
  requireTaskRevision
} from "./results";

/** Organization: List assignment. */
export const organizationMutationHandlers: SyncMutationHandlers<"assign-list"> = {
  "assign-list": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { canonical, currentTaskView, currentSyncTask, canonicalConflict, storeResult } =
        context;
      const currentView = await currentSyncTask();
      if (!currentView) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
      if (currentView.listId === mutation.listId) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }
      if (currentView.listId !== mutation.previousListId) {
        return storeResult(
          metadataConflictResult(mutation.mutationId, "changed-field", ["listId"], currentView)
        );
      }
      try {
        await canonical.application.assignOrganization(canonical.principal, {
          mutationId: mutation.mutationId,
          taskIds: [mutation.taskId],
          organization:
            mutation.listId === null
              ? { kind: "braindump" }
              : { kind: "list", listId: mutation.listId },
          expectedVersions: { [mutation.taskId]: current.version ?? 0 },
          ...(mutation.listId === null ? {} : { expectedListVersion: mutation.expectedListVersion })
        });
      } catch (error) {
        // ADR 0055, "Delete wins": a List removed elsewhere settles the assignment as a
        // `deleted` conflict on `listId`; the task itself is still active.
        if (error instanceof TaskListNotFoundError) {
          return storeResult(
            metadataConflictResult(mutation.mutationId, "deleted", ["listId"], currentView)
          );
        }
        const result = await canonicalConflict(error, ["listId"], true);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  }
};
