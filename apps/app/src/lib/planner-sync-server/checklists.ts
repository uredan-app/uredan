import { ApplicationError } from "@uredan/application";
import { createTaskRepository, type Task, TaskConflictError } from "@uredan/db";

import type { SyncMutationResult } from "../planner-sync-protocol";
import type {
  CHECKLIST_MUTATION_KINDS,
  ChecklistSyncMutation
} from "../planner-sync-protocol/checklists";
import type { LegacyReceiptMutationKind, TaskMutationContext } from "./context";
import {
  appliedResult,
  conflictResult,
  metadataConflictResult,
  rejectedResult,
  requireTaskRevision
} from "./results";

/**
 * Checklists, split, and grouping (ADR 0034, 2026-11-08 amendment). Each handler calls the
 * versioned capability that MCP also exposes (`checklists.apply_v3`, `tasks.split_duration_v2`,
 * `tasks.group_as_checklist_v4`) inside the owner-locked sync transaction, passing the versions
 * it reads under the lock and the state the client saw as `expected`.
 *
 * Settling:
 * - a rule the change can never satisfy (the 100-item bound, nesting, recurrence, or an item ID
 *   of another child) is `rejected/invalid`, as the amendment specifies for `checklist-add`;
 * - a source or child that changed since the client queued the change is a `changed-field`
 *   conflict, with the primary task as `serverTask`;
 * - a child deleted forever is a `deleted` conflict.
 */

type ChecklistKind = (typeof CHECKLIST_MUTATION_KINDS)[number];
type ChecklistMutationOf<Kind extends ChecklistKind> = Extract<
  ChecklistSyncMutation,
  { kind: Kind }
>;

/**
 * `SyncMutationHandler` for kinds that are not registered yet. These kinds join `SyncMutation`
 * when the family is registered behind the default-off mutation-kind switch; this map then
 * becomes `SyncMutationHandlers<ChecklistKind>` unchanged.
 */
type ChecklistMutationHandlers = {
  [Kind in ChecklistKind]: { legacyReceiptKind: LegacyReceiptMutationKind } & (
    | {
        target: "new-task";
        apply(
          context: TaskMutationContext,
          mutation: ChecklistMutationOf<Kind>
        ): Promise<SyncMutationResult>;
      }
    | {
        target: "active-task";
        apply(
          context: TaskMutationContext,
          mutation: ChecklistMutationOf<Kind>,
          current: Task
        ): Promise<SyncMutationResult>;
      }
  );
};

/** The rule an application error names (`details.rule`), if any. */
function ruleOf(error: unknown): string | null {
  if (!(error instanceof ApplicationError) || error.code !== "CONFLICT") return null;
  const rule = error.details?.rule;
  return typeof rule === "string" ? rule : null;
}

/** The changed fields an application conflict names (`details.fields`), if any. */
function changedFieldsOf(error: unknown): string[] | null {
  if (!(error instanceof ApplicationError) || error.code !== "CONFLICT") return null;
  const fields = error.details?.fields;
  return Array.isArray(fields) && fields.every((field) => typeof field === "string")
    ? fields.slice(0, 10)
    : null;
}

/** The fields a split refusal names; a calendar event can never be split, so it has none. */
const SPLIT_RULE_FIELDS: Readonly<Record<string, string[] | null>> = {
  "split-completed": ["completion"],
  "split-without-duration": ["plannedMinutes"],
  "split-recurring": ["recurrence"],
  "split-checklist-task": ["parentTaskId"],
  "split-calendar-event": null
};

/** Settles the mutation as applied at the addressed task's revision after the write. */
async function appliedToAddressedTask(
  context: TaskMutationContext,
  mutationId: string
): Promise<SyncMutationResult> {
  const updated = await context.currentTaskView();
  if (!updated) throw new Error("The task disappeared during synchronization.");
  return context.storeResult(appliedResult(mutationId, requireTaskRevision(updated)));
}

/** A changed checklist, with the parent and its current items as `serverTask`. */
async function checklistConflict(
  context: TaskMutationContext,
  mutationId: string,
  reason: "changed-field" | "deleted"
): Promise<SyncMutationResult> {
  return context.storeResult(
    metadataConflictResult(mutationId, reason, ["checklist"], await context.currentSyncTask())
  );
}

export const checklistMutationHandlers: ChecklistMutationHandlers = {
  "checklist-add": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation) {
      const { advanced, canonicalConflict, storeResult } = context;
      try {
        await advanced.application.applyChecklistTasksV3(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          command: {
            kind: "add",
            items: mutation.items,
            afterItemId: mutation.afterId,
            beforeItemId: mutation.beforeId
          }
        });
      } catch (error) {
        if (ruleOf(error) !== null) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }
        const result = await canonicalConflict(error, ["checklist"], true);
        if (result) return result;
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  },

  "checklist-reorder": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, canonicalConflict, storeResult } = context;
      try {
        await advanced.application.applyChecklistTasksV3(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          command: {
            kind: "reorder",
            childTaskId: mutation.childTaskId,
            afterItemId: mutation.afterId,
            beforeItemId: mutation.beforeId
          }
        });
      } catch (error) {
        // The latest accepted order wins. A child that left the checklist meanwhile has no
        // position to keep, so there is nothing to apply and nothing to review.
        if (error instanceof ApplicationError && error.code === "NOT_FOUND") {
          return storeResult(appliedResult(mutation.mutationId, requireTaskRevision(current)));
        }
        const result = await canonicalConflict(error, ["checklist"], true);
        if (result) return result;
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  },

  "checklist-remove": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation) {
      const { advanced, canonicalConflict } = context;
      try {
        // Removing a child that is no longer linked here already happened.
        await advanced.application.applyChecklistTasksV3(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          command: { kind: "remove", childTaskId: mutation.childTaskId }
        });
      } catch (error) {
        const result = await canonicalConflict(error, ["checklist"], true);
        if (result) return result;
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  },

  "checklist-restore": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation) {
      const { advanced, canonicalConflict, storeResult } = context;
      try {
        // Restoring a child that is linked here again already happened.
        await advanced.application.applyChecklistTasksV3(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          taskId: mutation.taskId,
          command: {
            kind: "restore",
            childTaskId: mutation.childTaskId,
            itemId: mutation.itemId,
            itemVersion: mutation.itemVersion,
            afterItemId: mutation.afterId,
            beforeItemId: mutation.beforeId
          }
        });
      } catch (error) {
        if (error instanceof ApplicationError && error.code === "NOT_FOUND") {
          // The child was deleted forever.
          return checklistConflict(context, mutation.mutationId, "deleted");
        }
        if (ruleOf(error) !== null) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }
        if (error instanceof ApplicationError && error.code === "CONFLICT") {
          // The child joined another checklist or gained its own items meanwhile.
          return checklistConflict(context, mutation.mutationId, "changed-field");
        }
        const result = await canonicalConflict(error, ["checklist"], true);
        if (result) return result;
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  },

  "split-duration": {
    legacyReceiptKind: "patch",
    target: "active-task",
    async apply(context, mutation, current) {
      const { advanced, canonicalConflict, currentSyncTask, storeResult } = context;
      try {
        await advanced.application.splitTaskDurationV2(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          sourceTaskId: mutation.taskId,
          createdTaskId: mutation.createdTaskId,
          expectedVersion: current.version ?? 0,
          originalPlannedMinutes: mutation.originalPlannedMinutes,
          createdPlannedMinutes: mutation.createdPlannedMinutes,
          expected: { plannedMinutes: mutation.expectedPlannedMinutes }
        });
      } catch (error) {
        const fields = changedFieldsOf(error);
        if (fields) {
          return storeResult(
            metadataConflictResult(
              mutation.mutationId,
              "changed-field",
              fields,
              await currentSyncTask()
            )
          );
        }
        const rule = ruleOf(error);
        if (rule !== null) {
          const ruleFields = SPLIT_RULE_FIELDS[rule] ?? null;
          return storeResult(
            ruleFields
              ? metadataConflictResult(
                  mutation.mutationId,
                  "changed-field",
                  ruleFields,
                  await currentSyncTask()
                )
              : rejectedResult(mutation.mutationId, "invalid")
          );
        }
        const result = await canonicalConflict(error, ["plannedMinutes"], true);
        if (result) return result;
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  },

  "group-as-checklist": {
    legacyReceiptKind: "patch",
    target: "new-task",
    async apply(context, mutation) {
      const { transaction, ownerId, advanced, loadTask, latestTaskChange, storeResult } = context;
      const existing = await loadTask(true);
      if (existing || (await latestTaskChange())?.changeKind === "delete") {
        return storeResult(conflictResult(mutation.mutationId, "already-exists", [], existing));
      }

      // Versions are read under the owner lock; the comparison that matters is `expected`.
      const repository = createTaskRepository(transaction);
      const sources = await Promise.all(
        mutation.sources.map(({ taskId }) => repository.getById(ownerId, taskId))
      );
      for (const [index, source] of sources.entries()) {
        const base = BigInt(mutation.sources[index]!.baseRevision);
        // A base above the source's revision was queued against a restored history.
        if (source && source.revision !== null && base > source.revision) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }
      }

      try {
        await advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
          idempotencyKey: mutation.mutationId,
          parentTaskId: mutation.taskId,
          title: mutation.title,
          sourceTaskIds: mutation.sources.map(({ taskId }) => taskId),
          expectedVersions: Object.fromEntries(
            mutation.sources.map(({ taskId }, index) => [taskId, sources[index]?.version ?? 0])
          ),
          itemIds: mutation.sources.map(({ itemId }) => itemId),
          expected: Object.fromEntries(
            mutation.sources.map(({ taskId, listId, plannedDate, backlogWeekStart }) => [
              taskId,
              { listId, plannedDate, backlogWeekStart }
            ])
          )
        });
      } catch (error) {
        // All or nothing: any changed source refuses the whole group. The parent was never
        // created, so there is no server task; the sources arrive through the pull.
        const fields = changedFieldsOf(error);
        if (fields) {
          return storeResult(conflictResult(mutation.mutationId, "changed-field", fields, null));
        }
        if (
          ruleOf(error) !== null ||
          (error instanceof ApplicationError && error.code === "INVALID_INPUT")
        ) {
          return storeResult(rejectedResult(mutation.mutationId, "invalid"));
        }
        if (
          error instanceof TaskConflictError ||
          (error instanceof ApplicationError &&
            (error.code === "CONFLICT" || error.code === "NOT_FOUND"))
        ) {
          return storeResult(conflictResult(mutation.mutationId, "changed-field", ["task"], null));
        }
        throw error;
      }
      return appliedToAddressedTask(context, mutation.mutationId);
    }
  }
};
