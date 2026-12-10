import { ApplicationError } from "@uredan/application";
import { TaskConflictError, tasks } from "@uredan/db";
import { and, eq } from "drizzle-orm";

import { canonicalSyncCreateInput, legacySortKey } from "./canonical";
import type { SyncMutationHandlers } from "./context";
import { appliedResult, conflictResult, rejectedResult } from "./results";

/** Capture: creating a task under its client-generated ID. */
export const captureMutationHandlers: SyncMutationHandlers<"create"> = {
  create: {
    legacyReceiptKind: "create",
    target: "new-task",
    async apply(context, mutation) {
      const {
        transaction,
        ownerId,
        canonical,
        loadTask,
        latestTaskChange,
        currentTaskView,
        currentSyncTask,
        storeResult
      } = context;
      if (mutation.task.id !== mutation.taskId) {
        return storeResult(rejectedResult(mutation.mutationId, "invalid"));
      }
      const canonicalInput = canonicalSyncCreateInput(mutation);
      if (!canonicalInput) {
        return storeResult(rejectedResult(mutation.mutationId, "invalid"));
      }

      const current = await loadTask(true);
      if (current || (await latestTaskChange())?.changeKind === "delete") {
        return storeResult(
          conflictResult(
            mutation.mutationId,
            "already-exists",
            [],
            current ? await currentSyncTask() : null
          )
        );
      }

      try {
        await canonical.application.create(canonical.principal, canonicalInput);
      } catch (error) {
        if (error instanceof TaskConflictError || error instanceof ApplicationError) {
          if (error instanceof ApplicationError && error.code !== "CONFLICT") {
            if (error.code === "INVALID_INPUT") {
              return storeResult(rejectedResult(mutation.mutationId, "invalid"));
            }
            if (error.code !== "NOT_FOUND") throw error;
          }
          return storeResult(conflictResult(mutation.mutationId, "already-exists", [], null));
        }
        throw error;
      }
      const created = await currentTaskView();
      if (!created || created.revision === null) {
        throw new Error("Canonical task creation did not allocate a sync revision.");
      }
      const sortKey = legacySortKey(mutation.task.positionKey);
      if (created.positionKey !== mutation.task.positionKey || created.sortKey !== sortKey) {
        await transaction
          .update(tasks)
          .set({ positionKey: mutation.task.positionKey, sortKey })
          .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, created.id)));
      }
      return storeResult(appliedResult(mutation.mutationId, created.revision));
    }
  }
};
