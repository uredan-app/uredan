import { ApplicationError } from "@uredan/application";
import { AdvancedEntityConflictError, AdvancedEntityNotFoundError } from "@uredan/db";

import type { ConflictMutationResult } from "./results";
import type { SyncMutationHandlers } from "./context";
import {
  appliedResult,
  metadataConflictResult,
  rejectedResult,
  requireTaskRevision
} from "./results";

type ListLabelConflict = { reason: ConflictMutationResult["reason"]; field: string };

/**
 * How `list_labels.assign_v2` failures settle (ADR 0026, 2026-11-08
 * amendment): a task that left the List conflicts on `listId`, a removed
 * label is `deleted`, and a newly added archived label, an archived List, or
 * assignments that changed since the client read them conflict on
 * `listLabels`. An archived label the task already has may stay.
 */
function listLabelConflict(error: unknown): ListLabelConflict | null {
  if (error instanceof ApplicationError) {
    switch (error.details?.reason) {
      case "list_changed":
        return { reason: "changed-field", field: "listId" };
      case "label_missing":
        return { reason: "deleted", field: "listLabels" };
      case "list_archived":
      case "list_labels_changed":
      case "label_archived":
        return { reason: "changed-field", field: "listLabels" };
      default:
        return null;
    }
  }
  // The checks run before the repository does, so these only follow a change that raced them.
  if (error instanceof AdvancedEntityNotFoundError) {
    return { reason: "deleted", field: "listLabels" };
  }
  if (error instanceof AdvancedEntityConflictError) {
    return { reason: "changed-field", field: "listLabels" };
  }
  return null;
}

/** List labels: the task's current-List partition, through `list_labels.assign_v2`. */
export const listLabelMutationHandlers: SyncMutationHandlers<"set-list-labels"> = {
  "set-list-labels": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, currentTaskView, currentSyncTask, canonicalConflict, storeResult } =
        context;
      try {
        await advanced.application.assignListLabelsV2(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          listId: mutation.listId,
          // The current version, read under the owner lock: the base decides.
          expectedTaskVersion: current.version ?? 0,
          labelIds: mutation.labels.map(({ id }) => id),
          previousLabelIds: mutation.previousLabelIds
        });
      } catch (error) {
        const conflict = listLabelConflict(error);
        if (conflict) {
          // The task itself still exists, so the conflict always carries it:
          // a `deleted` conflict without a server task would remove the row.
          const serverTask = await currentSyncTask();
          if (!serverTask) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
          return storeResult(
            metadataConflictResult(
              mutation.mutationId,
              conflict.reason,
              [conflict.field],
              serverTask
            )
          );
        }
        const result = await canonicalConflict(error, ["listLabels"], true);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  }
};
