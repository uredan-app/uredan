import type { PlannerTask } from "@/lib/planner";
import { assignQuickAddLabels, assignQuickAddListLabels } from "@/lib/quick-add-labels";
import {
  duplicateIncompleteChecklistItems,
  duplicateTaskCreatePayload
} from "@/lib/task-duplication";
import { taskSystemTaskToPlannerTask, type TaskSystemTaskPayload } from "@/lib/task-system-client";

import { readTaskLibraryJson } from "./task-client-request";

type DuplicateChecklistPayload = {
  taskVersion: number;
  items: Array<{ id: string; title: string; completed: boolean; version: number }>;
};

export type DuplicateCanonicalTaskInput = {
  source: PlannerTask;
  globalLabelIds: readonly string[];
  listLabelIds: readonly string[];
  createId: () => string;
  request?: typeof fetch;
};

export type DuplicateCanonicalTaskResult = {
  task: PlannerTask;
  metadataFailures: Array<"global labels" | "List labels" | "checklist">;
};

export function duplicateTaskProjection(source: PlannerTask, createId: () => string): PlannerTask {
  const checklistItems = duplicateIncompleteChecklistItems(
    source.checklistItems ?? [],
    createId
  ).map((item) => ({ ...item, completed: false, version: 1 }));
  return {
    ...source,
    id: createId(),
    completed: false,
    completedAt: null,
    rolloverCount: 0,
    plannedStartMinutes: null,
    recurrenceStatus: null,
    recurrenceFutureDates: [],
    recurrencePreviewTemplate: undefined,
    reminder: null,
    attachmentPreview: null,
    origin: null,
    trashed: false,
    version: 1,
    checklistItems,
    checklistProgress:
      checklistItems.length > 0 ? { completed: 0, total: checklistItems.length } : null
  };
}

export async function duplicateCanonicalTask({
  source,
  globalLabelIds,
  listLabelIds,
  createId,
  request = fetch
}: DuplicateCanonicalTaskInput): Promise<DuplicateCanonicalTaskResult> {
  const checklist = await readTaskLibraryJson<DuplicateChecklistPayload>(
    await request(`/api/task-system/tasks/${encodeURIComponent(source.id)}/checklist`, {
      cache: "no-store"
    })
  );
  let duplicated = taskSystemTaskToPlannerTask(
    (
      await readTaskLibraryJson<{ task: TaskSystemTaskPayload }>(
        await request("/api/task-system/tasks", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(duplicateTaskCreatePayload(source, createId()))
        })
      )
    ).task
  );

  const metadataFailures: DuplicateCanonicalTaskResult["metadataFailures"] = [];
  if (globalLabelIds.length > 0) {
    try {
      const assignment = await assignQuickAddLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          labelIds: globalLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      duplicated = {
        ...duplicated,
        version: assignment.taskVersion,
        labelIds: assignment.labels.map(({ id }) => id),
        labels: assignment.labels.map(({ name }) => name)
      };
    } catch {
      metadataFailures.push("global labels");
    }
  }

  if (source.listId && listLabelIds.length > 0) {
    try {
      const assignment = await assignQuickAddListLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          listId: source.listId,
          labelIds: listLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      const globalNamesById = new Map(
        (duplicated.labelIds ?? []).map((id, index) => [id, duplicated.labels?.[index] ?? id])
      );
      const assignedNamesById = new Map(assignment.labels.map(({ id, name }) => [id, name]));
      const labelIds = [...new Set([...(duplicated.labelIds ?? []), ...listLabelIds])];
      duplicated = {
        ...duplicated,
        version: assignment.taskVersion,
        labelIds,
        labels: labelIds.map((id) => assignedNamesById.get(id) ?? globalNamesById.get(id) ?? id)
      };
    } catch {
      metadataFailures.push("List labels");
    }
  }

  const checklistItems = duplicateIncompleteChecklistItems(checklist.items, createId);
  if (checklistItems.length > 0) {
    try {
      const duplicatedChecklist = await readTaskLibraryJson<DuplicateChecklistPayload>(
        await request(`/api/task-system/tasks/${encodeURIComponent(duplicated.id)}/checklist`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedTaskVersion: duplicated.version ?? 0,
            command: {
              kind: "add_many",
              expectedItemCount: 0,
              idempotencyKey: createId(),
              items: checklistItems
            }
          })
        })
      );
      duplicated = {
        ...duplicated,
        version: duplicatedChecklist.taskVersion,
        checklistItems: duplicatedChecklist.items,
        checklistProgress: { completed: 0, total: duplicatedChecklist.items.length }
      };
    } catch {
      metadataFailures.push("checklist");
    }
  }

  return { task: duplicated, metadataFailures };
}
