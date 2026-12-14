import type { SyncMutationHandlers } from "./context";
import { appliedResult, mutationBaseIsValid, rejectedResult, requireTaskRevision } from "./results";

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

/** The restore family (Track B step B4): restoring a task from Trash. */
export const restoreMutationHandlers: SyncMutationHandlers<"restore"> = {
  /**
   * ADR 0055, "Task restore", through `tasks.restore`. The task in Trash is restored at its
   * current version, read under the owner lock, so no client sends one. A task already active,
   * restored here or on another device, is a no-op at its revision. A task deleted forever keeps
   * the shared answer: the `deleted` conflict after its recorded deletion, which Review offers
   * to discard.
   */
  restore: {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      return context.storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
    },
    async whenMissing(context, mutation) {
      const { canonical, currentTaskView, canonicalConflict, storeResult } = context;
      const trashed = await currentTaskView(true);
      if (!trashed) return null;
      // A base above the Trash change came from a restored history.
      if (!mutationBaseIsValid(mutation, trashed)) {
        return storeResult(rejectedResult(mutation.mutationId, "invalid"));
      }
      try {
        await canonical.application.restore(canonical.principal, {
          mutationId: mutation.mutationId,
          taskId: mutation.taskId,
          expectedVersion: trashed.version ?? 0
        });
      } catch (error) {
        const result = await canonicalConflict(error, ["lifecycle"]);
        if (result) return result;
        throw error;
      }
      const restored = await currentTaskView();
      if (!restored) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(restored)));
    }
  }
};
