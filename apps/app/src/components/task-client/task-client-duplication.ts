import type { PlannerTask } from "@/lib/planner";
import type { PlannerReplica, PlannerReplicaLabel } from "@/lib/planner-replica";
import { assignQuickAddLabels, assignQuickAddListLabels } from "@/lib/quick-add-labels";

import {
  duplicateIncompleteChecklistItems,
  duplicateTaskCreatePayload
} from "@/lib/task-duplication";
import { taskSystemTaskToPlannerTask, type TaskSystemTaskPayload } from "@/lib/task-system-client";

import {
  applyLocalTaskDetails,
  type LocalTaskDetailFailure,
  type LocalTaskDetailsResult
} from "./task-client-local-details";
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

export type DuplicateMetadataFailure =
  "labels" | "global labels" | "List labels" | "checklist" | "List";

export type DuplicateCanonicalTaskResult = {
  task: PlannerTask;
  metadataFailures: DuplicateMetadataFailure[];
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

export type DuplicateTaskLocallyInput = {
  source: PlannerTask;
  replica: Pick<PlannerReplica, "create" | "assignList" | "setLabels">;
  /** Client-generated identifier of the copy. */
  id: string;
  /** Global labels to copy. List-scoped labels are not replica fields yet. */
  globalLabels: readonly PlannerReplicaLabel[];
  /**
   * Reads the current version of the source's List. The protocol requires it for List
   * assignment, so an unknown version leaves the copy outside the List and reports it.
   */
  listVersion: () => number | null | Promise<number | null>;
};

export type DuplicateTaskLocallyResult = {
  task: PlannerTask;
  metadataFailures: DuplicateMetadataFailure[];
  /**
   * Re-applies the List or labels that did not commit, on the same copy, so a retry never
   * creates a second duplicate. Null when every local detail committed.
   */
  retryDetails: (() => Promise<LocalTaskDetailsResult>) | null;
};

export function duplicateDetailFailures(
  failures: readonly LocalTaskDetailFailure[]
): DuplicateMetadataFailure[] {
  return failures.map((failure) => (failure === "List" ? "List" : "global labels"));
}

/**
 * Duplicate a task as one local command (ADR 0025): the copy, its List, and its global labels
 * commit to the replica and its outbox before any network work. The create commits first; a
 * List or label step that fails afterwards is reported with a retry for the same copy instead of
 * failing the whole duplicate. Details the replica cannot express yet follow through
 * {@link copyDuplicateServerDetails} once the copy exists.
 */
export async function duplicateTaskLocally({
  source,
  replica,
  id,
  globalLabels,
  listVersion
}: DuplicateTaskLocallyInput): Promise<DuplicateTaskLocallyResult> {
  const created = await replica.create({
    id,
    title: source.title,
    notes: source.notes ?? null,
    plannedMinutes: source.plannedMinutes ?? null,
    priority: source.priority,
    plannedDate: source.plannedDate,
    backlogWeekStart: source.backlogWeekStart,
    dueDate: source.dueDate ?? null,
    dueTime: source.dueDate ? (source.dueTime ?? null) : null
  });
  const details = await applyLocalTaskDetails(replica, created.id, {
    listId: source.listId ?? null,
    listVersion,
    globalLabels
  });
  return {
    task: details.task ?? created,
    metadataFailures: duplicateDetailFailures(details.failures),
    retryDetails: details.retry
  };
}

/**
 * Split a source task's labels by scope. The replica's `set-labels` mutation replaces only global
 * labels, and the server rejects a List-scoped label in it, so List-scoped labels are copied
 * online instead. Replica rows hold both scopes, so scope always comes from the label catalog; a
 * label the catalog does not know is left out rather than risk a rejected mutation that would
 * hold up the outbox.
 */
export function partitionDuplicateLabels(
  source: PlannerTask,
  replicaSource: PlannerTask | null,
  labelsById: ReadonlyMap<string, { name: string; listId?: string | null }>
): { globalLabels: PlannerReplicaLabel[]; listLabelIds: string[]; unknownLabelIds: string[] } {
  const ids = [...new Set([...(source.labelIds ?? []), ...(replicaSource?.labelIds ?? [])])];
  const globalLabels: PlannerReplicaLabel[] = [];
  const listLabelIds: string[] = [];
  const unknownLabelIds: string[] = [];
  for (const id of ids) {
    const option = labelsById.get(id);
    if (!option) unknownLabelIds.push(id);
    else if (option.listId) listLabelIds.push(id);
    else globalLabels.push({ id, name: option.name });
  }
  return { globalLabels, listLabelIds, unknownLabelIds };
}

/**
 * Whether a source task has details that only the online task-system routes can copy: open
 * checklist items or List-scoped labels.
 */
export function duplicateNeedsServerDetails(
  source: PlannerTask,
  listLabelIds: readonly string[]
): boolean {
  return listLabelIds.length > 0 || duplicateChecklistMayExist(source);
}

/**
 * Whether the source may have incomplete checklist items. A `null` progress is the projection of
 * "no checklist"; an absent one is unknown and is checked online.
 */
function duplicateChecklistMayExist(source: PlannerTask): boolean {
  if (source.checklistItems?.length) return source.checklistItems.some((item) => !item.completed);
  const progress = source.checklistProgress;
  if (progress === undefined) return true;
  return progress !== null && progress.total > progress.completed;
}

export type CopyDuplicateServerDetailsInput = {
  source: PlannerTask;
  /** The List the local copy was assigned to, if any. */
  listId: string | null;
  listLabelIds: readonly string[];
  /**
   * Resolve the copy once the server has acknowledged its create, with its current canonical
   * version. Rejects when the copy cannot be acknowledged.
   */
  prepareDuplicate: () => Promise<PlannerTask>;
  createId: () => string;
  request?: typeof fetch;
};

/**
 * Copy the details a local duplicate cannot carry yet: incomplete checklist items and List-scoped
 * labels. This runs after the local copy exists and never blocks it. Returns the details that
 * could not be copied.
 */
export async function copyDuplicateServerDetails({
  source,
  listId,
  listLabelIds,
  prepareDuplicate,
  createId,
  request = fetch
}: CopyDuplicateServerDetailsInput): Promise<DuplicateMetadataFailure[]> {
  const copyListLabels = Boolean(listId) && listLabelIds.length > 0;
  const failures: DuplicateMetadataFailure[] = [];
  if (listLabelIds.length > 0 && !listId) failures.push("List labels");
  const checklistMayExist = duplicateChecklistMayExist(source);
  if (!copyListLabels && !checklistMayExist) return failures;

  let duplicated: PlannerTask;
  try {
    duplicated = await prepareDuplicate();
  } catch {
    if (copyListLabels) failures.push("List labels");
    if (checklistMayExist) failures.push("checklist");
    return failures;
  }

  if (copyListLabels && listId) {
    try {
      const assignment = await assignQuickAddListLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          listId,
          labelIds: listLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      duplicated = { ...duplicated, version: assignment.taskVersion };
    } catch {
      failures.push("List labels");
    }
  }

  if (checklistMayExist) {
    try {
      const checklist = await readTaskLibraryJson<DuplicateChecklistPayload>(
        await request(`/api/task-system/tasks/${encodeURIComponent(source.id)}/checklist`, {
          cache: "no-store"
        })
      );
      const checklistItems = duplicateIncompleteChecklistItems(checklist.items, createId);
      if (checklistItems.length > 0) {
        await readTaskLibraryJson<DuplicateChecklistPayload>(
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
      }
    } catch {
      failures.push("checklist");
    }
  }

  return failures;
}

export function duplicateFailureDescription(failures: readonly DuplicateMetadataFailure[]): string {
  return `Its ${failures.join(" and ")} could not be copied. The original task was not changed.`;
}

export function duplicateOfflineDescription(): string {
  return "Its checklist and List labels can be copied only while online. The original task was not changed.";
}
