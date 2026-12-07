import type { Task } from "@uredan/db";

import { canonicalSyncSetDueInput } from "./canonical";
import type { SyncMutationHandlers, SyncMutationOf } from "./context";
import {
  appliedResult,
  conflictResult,
  metadataConflictResult,
  requireTaskRevision
} from "./results";

const PATCH_FIELDS = [
  "title",
  "notes",
  "plannedMinutes",
  "plannedStartMinutes",
  "priority"
] as const;

function conflictingPatchFields(task: Task, mutation: SyncMutationOf<"patch">): string[] {
  return PATCH_FIELDS.filter((field) => {
    if (!Object.prototype.hasOwnProperty.call(mutation.values, field)) return false;
    const current = task[field];
    const expected = mutation.expected[field];
    const desired = mutation.values[field];
    return current !== expected && current !== desired;
  });
}

/** Field edits: task fields, completion, and completed Timeline corrections. */
export const fieldMutationHandlers: SyncMutationHandlers<
  "patch" | "set-completion" | "correct-completed-timeline"
> = {
  patch: {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { canonical, currentTaskView, currentSyncTask, canonicalConflict, storeResult } =
        context;
      const currentView = mutation.values.dueDate === undefined ? null : await currentSyncTask();
      const fields =
        mutation.values.dueDate === undefined
          ? conflictingPatchFields(current, mutation)
          : currentView &&
              (currentView.dueDate !== mutation.expected.dueDate ||
                currentView.dueTime !== mutation.expected.dueTime) &&
              (currentView.dueDate !== mutation.values.dueDate ||
                currentView.dueTime !== mutation.values.dueTime)
            ? ["dueDate", "dueTime"]
            : [];
      if (fields.length > 0) {
        return storeResult(
          currentView
            ? metadataConflictResult(mutation.mutationId, "changed-field", fields, currentView)
            : conflictResult(mutation.mutationId, "changed-field", fields, current)
        );
      }

      const alreadyApplied =
        mutation.values.dueDate === undefined
          ? PATCH_FIELDS.every(
              (field) =>
                !Object.prototype.hasOwnProperty.call(mutation.values, field) ||
                current[field] === mutation.values[field]
            )
          : currentView?.dueDate === mutation.values.dueDate &&
            currentView.dueTime === mutation.values.dueTime;
      if (alreadyApplied) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }

      try {
        if (mutation.values.dueDate !== undefined) {
          if (mutation.values.dueDate === null) {
            await canonical.application.clearDue(canonical.principal, {
              mutationId: mutation.mutationId,
              taskId: mutation.taskId,
              expectedVersion: current.version ?? 0
            });
          } else {
            await canonical.application.setDue(
              canonical.principal,
              canonicalSyncSetDueInput({
                mutationId: mutation.mutationId,
                taskId: mutation.taskId,
                expectedVersion: current.version ?? 0,
                dueDate: mutation.values.dueDate,
                dueTime: mutation.values.dueTime ?? null
              })
            );
          }
        } else if (mutation.values.plannedStartMinutes !== undefined) {
          await canonical.application.setTimeline(canonical.principal, {
            mutationId: mutation.mutationId,
            taskId: mutation.taskId,
            expectedVersion: current.version ?? 0,
            plannedStartMinutes: mutation.values.plannedStartMinutes
          });
        } else {
          const { dueDate: _dueDate, dueTime: _dueTime, ...updateValues } = mutation.values;
          await canonical.application.update(canonical.principal, {
            mutationId: mutation.mutationId,
            taskId: mutation.taskId,
            expectedVersion: current.version ?? 0,
            changes: updateValues
          });
        }
      } catch (error) {
        const result = await canonicalConflict(
          error,
          fields.length > 0 ? fields : ["task"],
          mutation.values.dueDate !== undefined
        );
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  },

  "set-completion": {
    legacyReceiptKind: "set-completion",
    target: "active-task",
    async apply(context, mutation, current) {
      const { canonical, currentTaskView, canonicalConflict, storeResult } = context;
      const currentCompleted = current.completedAt !== null;
      if (currentCompleted === mutation.completed) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }

      try {
        await canonical.application.setCompleted(canonical.principal, {
          mutationId: mutation.mutationId,
          taskId: mutation.taskId,
          expectedVersion: current.version ?? 0,
          completed: mutation.completed
        });
      } catch (error) {
        const result = await canonicalConflict(error, ["completion"]);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  },

  "correct-completed-timeline": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { canonical, currentTaskView, canonicalConflict, storeResult } = context;
      const currentCompletedAt = current.completedAt?.toISOString() ?? null;
      const alreadyApplied =
        current.plannedStartMinutes === mutation.plannedStartMinutes &&
        current.plannedMinutes === mutation.plannedMinutes &&
        currentCompletedAt === mutation.completedAt;
      if (alreadyApplied) {
        return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
      }
      const changedFields = [
        current.plannedStartMinutes !== mutation.previousPlannedStartMinutes
          ? "plannedStartMinutes"
          : null,
        current.plannedMinutes !== mutation.previousPlannedMinutes ? "plannedMinutes" : null,
        currentCompletedAt !== mutation.previousCompletedAt ? "completion" : null
      ].filter((field): field is string => field !== null);
      if (changedFields.length > 0) {
        return storeResult(
          conflictResult(mutation.mutationId, "changed-field", changedFields, current)
        );
      }

      try {
        await canonical.application.correctCompletedTimeline(canonical.principal, {
          mutationId: mutation.mutationId,
          taskId: mutation.taskId,
          expectedVersion: current.version ?? 0,
          plannedStartMinutes: mutation.plannedStartMinutes,
          plannedMinutes: mutation.plannedMinutes
        });
      } catch (error) {
        const result = await canonicalConflict(error, [
          "plannedStartMinutes",
          "plannedMinutes",
          "completion"
        ]);
        if (result) return result;
        throw error;
      }
      const updated = await currentTaskView();
      if (!updated) throw new Error("The task disappeared during synchronization.");
      return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(updated)));
    }
  }
};
