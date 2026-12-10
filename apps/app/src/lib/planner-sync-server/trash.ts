import type { SyncMutationHandlers } from "./context";
import { appliedResult, requireTaskRevision } from "./results";

/** Trash: moving a task to Trash. */
export const trashMutationHandlers: SyncMutationHandlers<"delete"> = {
  delete: {
    legacyReceiptKind: "delete",
    target: "active-task",
    async apply(context, mutation, current) {
      const { canonical, currentTaskView, canonicalConflict, storeResult } = context;
      try {
        await canonical.application.trash(canonical.principal, {
          mutationId: mutation.mutationId,
          taskId: mutation.taskId,
          expectedVersion: current.version ?? 0
        });
      } catch (error) {
        const result = await canonicalConflict(error, ["lifecycle"]);
        if (result) return result;
        throw error;
      }
      const deleted = await currentTaskView(true);
      if (!deleted) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(deleted)));
    },
    async whenMissing(context, mutation, latestChange) {
      // Trashing a task that is already gone is the earlier deletion.
      return latestChange?.changeKind === "delete"
        ? context.storeResult(appliedResult(mutation.mutationId, latestChange.revision))
        : null;
    }
  }
};
