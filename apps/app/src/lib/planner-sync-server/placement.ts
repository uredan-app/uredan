import { tasks } from "@uredan/db";
import { and, eq } from "drizzle-orm";

import { legacySortKey } from "./canonical";
import type { SyncMutationHandlers } from "./context";
import { appliedResult, requireTaskRevision } from "./results";

/** Placement: a planned day, a weekly backlog, or neither, with the client position key. */
export const placementMutationHandlers: SyncMutationHandlers<"place"> = {
  place: {
    legacyReceiptKind: "place",
    target: "active-task",
    async apply(context, mutation, current) {
      const { transaction, ownerId, canonical, currentTaskView, canonicalConflict, storeResult } =
        context;
      if (
        current.plannedDate === mutation.plannedDate &&
        current.backlogWeekStart === mutation.backlogWeekStart &&
        current.positionKey === mutation.positionKey
      ) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }

      const placement =
        mutation.plannedDate !== null
          ? { kind: "planned_day" as const, date: mutation.plannedDate }
          : mutation.backlogWeekStart !== null
            ? {
                kind: "weekly_backlog" as const,
                weekStart: mutation.backlogWeekStart
              }
            : { kind: "none" as const };
      try {
        await canonical.application.move(canonical.principal, {
          mutationId: mutation.mutationId,
          taskId: mutation.taskId,
          expectedVersion: current.version ?? 0,
          placement
        });
      } catch (error) {
        const result = await canonicalConflict(error, ["placement"]);
        if (result) return result;
        throw error;
      }
      const moved = await currentTaskView();
      if (!moved) throw new Error("The task disappeared during synchronization.");
      const sortKey = legacySortKey(mutation.positionKey);
      if (moved.positionKey !== mutation.positionKey || moved.sortKey !== sortKey) {
        await transaction
          .update(tasks)
          .set({ positionKey: mutation.positionKey, sortKey })
          .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, mutation.taskId)));
      }
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(moved)));
    }
  }
};
