import { ApplicationError } from "@uredan/application";
import { TaskListNotFoundError } from "@uredan/db";

import type { SyncMutationHandlers } from "./context";
import {
  appliedResult,
  metadataConflictResult,
  rejectedResult,
  requireTaskRevision
} from "./results";

/**
 * Task order inside a List (ADR 0055, "Ordering keys"; Track B step B5), through the canonical
 * `tasks.move_in_list`: anchors, a midpoint or a renumbered List, and the Planner mirror of the
 * task's day, all under the owner lock. The client's provisional key, its `previous` fields, and
 * its `plannerSlots` are never read here: the server computes the order and the mirror from its
 * own rows.
 */
export const organizationOrderMutationHandlers: SyncMutationHandlers<"set-organization-order"> = {
  "set-organization-order": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, canonicalConflict, currentSyncTask, currentTaskView, storeResult } =
        context;
      const currentView = await currentSyncTask();
      if (!currentView) return storeResult(rejectedResult(mutation.mutationId, "not-found"));
      // A task that left the List since the client ordered it: an order in a List it is no longer
      // in means nothing, so Review offers only Discard.
      if (currentView.listId !== mutation.listId) {
        return storeResult(
          metadataConflictResult(mutation.mutationId, "changed-field", ["listId"], currentView)
        );
      }
      try {
        await advanced.application.moveTaskInList(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          listId: mutation.listId,
          beforeId: mutation.beforeId,
          afterId: mutation.afterId,
          expectedVersion: current.version ?? 0
        });
      } catch (error) {
        // ADR 0055, "Delete wins": a List archived or removed elsewhere settles the order as a
        // `deleted` conflict on `listId`; the task itself is still active. The capability reports
        // it as `NOT_FOUND` with the repository error as its cause.
        const cause = error instanceof ApplicationError ? error.cause : error;
        if (cause instanceof TaskListNotFoundError) {
          return storeResult(
            metadataConflictResult(mutation.mutationId, "deleted", ["listId"], currentView)
          );
        }
        const result = await canonicalConflict(error, ["listId"]);
        if (result) return result;
        throw error;
      }
      const moved = await currentTaskView();
      if (!moved) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(moved)));
    }
  }
};
