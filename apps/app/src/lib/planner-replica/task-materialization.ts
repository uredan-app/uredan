import type { EntitlementView, PlannerTask } from "../planner";
import { comparePositionKeys } from "../planner-position";
import {
  syncTaskPlacementSchema,
  type SyncMutation,
  type SyncTask
} from "../planner-sync-protocol";

import type { PlannerReplicaSnapshot, ReplicaEntitlement } from "./storage";

export const emptySnapshot = (): PlannerReplicaSnapshot => ({
  initialized: false,
  tasks: [],
  syncTasks: [],
  pendingCount: 0,
  queuedChanges: [],
  syncError: null,
  pendingTaskIds: [],
  pendingCreates: [],
  conflicts: [],
  phase: "idle",
  lastSyncedAt: null,
  storageError: null,
  entitlement: null
});

export const sequenceKey = (value: string) => value.padStart(30, "0");
export const nextSequence = (value: string) => (BigInt(value) + 1n).toString();
export const taskKey = (ownerId: string, taskId: string): [string, string] => [ownerId, taskId];
export type ReplicaPlacement = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

export function assertValidPlacement({ plannedDate, backlogWeekStart }: ReplicaPlacement): void {
  const parsed = syncTaskPlacementSchema.safeParse({ plannedDate, backlogWeekStart });
  if (parsed.success) return;
  throw new Error(parsed.error.issues[0]?.message ?? "The task placement is not valid.");
}

export function placementKey({ plannedDate, backlogWeekStart }: ReplicaPlacement): string {
  if (plannedDate) return `day:${plannedDate}`;
  if (backlogWeekStart) return `backlog:${backlogWeekStart}`;
  return "braindump";
}

export function hasPlacement(task: SyncTask, placement: ReplicaPlacement): boolean {
  return (
    task.plannedDate === placement.plannedDate &&
    task.backlogWeekStart === placement.backlogWeekStart
  );
}

export function isSyncTask(task: PlannerTask | SyncTask): task is SyncTask {
  return "positionKey" in task && "revision" in task;
}

export function normalizeEntitlement(
  value: EntitlementView | ReplicaEntitlement | undefined
): ReplicaEntitlement | null {
  if (!value) return null;
  if ("writeEndsAt" in value) return value;
  return {
    state: value.state,
    canWrite: value.canWrite,
    writeEndsAt:
      value.state === "trialing" ? (value.trialEndsAt ?? null) : (value.currentPeriodEnd ?? null)
  };
}

export function compareTasks(left: SyncTask, right: SyncTask): number {
  const leftGroup = placementKey(left);
  const rightGroup = placementKey(right);
  return (
    leftGroup.localeCompare(rightGroup) ||
    comparePositionKeys(left.positionKey, right.positionKey) ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
}

export function syncTasksToPlannerTasks(tasks: SyncTask[]): PlannerTask[] {
  const groupIndexes = new Map<string, number>();
  const projected = [...tasks].sort(compareTasks).map((task) => {
    const group = placementKey(task);
    const index = groupIndexes.get(group) ?? 0;
    groupIndexes.set(group, index + 1);
    return {
      id: task.id,
      ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
      title: task.title,
      notes: task.notes ?? undefined,
      plannedMinutes: task.plannedMinutes ?? undefined,
      plannedStartMinutes: task.plannedStartMinutes ?? null,
      priority: task.priority,
      plannedDate: task.plannedDate,
      backlogWeekStart: task.backlogWeekStart,
      completed: task.completedAt !== null,
      completedAt: task.completedAt,
      rolloverCount: task.rolloverCount,
      sortKey: (index + 1) * 1024,
      createdAt: task.createdAt,
      version: task.version,
      listId: task.listId,
      organizationSortKey: task.organizationSortKey ?? (index + 1) * 1024,
      dueDate: task.dueDate,
      dueTime: task.dueTime,
      checklistProgress: task.checklistProgress,
      checklistPlannedMinutes: task.checklistPlannedMinutes,
      checklistItems: task.checklistItems,
      labels: task.labels.map(({ name }) => name),
      labelIds: task.labels.map(({ id }) => id),
      status: task.status,
      statusOptions: task.statusOptions,
      workSessions: task.workSessions,
      recurrenceStatus: task.recurrenceStatus,
      recurrenceFutureDates: task.recurrenceFutureDates ?? [],
      recurrencePreviewTemplate: task.recurrencePreviewTemplate,
      reminder: task.reminder,
      attachmentPreview: task.attachmentPreview ?? null,
      origin: task.origin ?? null
    };
  });
  const childrenByParent = new Map<string, PlannerTask[]>();
  for (const task of projected) {
    if (!task.parentTaskId) continue;
    const children = childrenByParent.get(task.parentTaskId) ?? [];
    children.push(task);
    childrenByParent.set(task.parentTaskId, children);
  }
  return projected.map((task) => {
    const children = childrenByParent.get(task.id);
    if (!children) return task;
    const childrenById = new Map(children.map((child) => [child.id, child]));
    return {
      ...task,
      checklistTasks: (task.checklistItems ?? []).flatMap(({ taskId }) => {
        const child = taskId ? childrenById.get(taskId) : undefined;
        return child ? [child] : [];
      })
    };
  });
}

export function mutationFields(mutation: SyncMutation): string[] {
  switch (mutation.kind) {
    case "create":
    case "delete":
      return ["task"];
    case "patch":
      return Object.keys(mutation.values);
    case "set-completion":
      return ["completion"];
    case "correct-completed-timeline":
      return ["plannedStartMinutes", "plannedMinutes", "completion"];
    case "place":
      return ["plannedDate", "backlogWeekStart", "position"];
    case "assign-list":
      return ["listId"];
    case "set-labels":
      return ["labels"];
  }
}

export function applyMutation(
  task: SyncTask | null,
  mutation: SyncMutation,
  at: string
): SyncTask | null {
  if (mutation.kind === "create") {
    return (
      task ?? {
        ...mutation.task,
        completedAt: null,
        rolloverCount: 0,
        version: 0,
        listId: null,
        organizationSortKey: null,
        dueDate: mutation.task.dueDate ?? null,
        dueTime: mutation.task.dueTime ?? null,
        checklistProgress: null,
        checklistPlannedMinutes: null,
        checklistItems: [],
        labels: [],
        workSessions: [],
        recurrenceStatus: null,
        reminder: null,
        origin: null,
        revision: "0",
        createdAt: at,
        updatedAt: at
      }
    );
  }
  if (!task) return null;
  switch (mutation.kind) {
    case "patch":
      return { ...task, ...mutation.values, updatedAt: at };
    case "set-completion":
      return { ...task, completedAt: mutation.completed ? at : null, updatedAt: at };
    case "correct-completed-timeline":
      return {
        ...task,
        plannedStartMinutes: mutation.plannedStartMinutes,
        plannedMinutes: mutation.plannedMinutes,
        completedAt: mutation.completedAt,
        updatedAt: at
      };
    case "place":
      return {
        ...task,
        plannedDate: mutation.plannedDate,
        backlogWeekStart: mutation.backlogWeekStart,
        plannedStartMinutes:
          mutation.plannedDate === null ? null : (task.plannedStartMinutes ?? null),
        positionKey: mutation.positionKey,
        updatedAt: at
      };
    case "assign-list":
      return { ...task, listId: mutation.listId, updatedAt: at };
    case "set-labels":
      return { ...task, labels: mutation.labels, updatedAt: at };
    case "delete":
      return null;
  }
}
