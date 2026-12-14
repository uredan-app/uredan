import type { EntitlementView, PlannerTask } from "../planner";
import { comparePositionKeys, positionKeyFromLegacySortKey } from "../planner-position";
import {
  syncTaskPlacementSchema,
  type SyncMutation,
  type SyncTask
} from "../planner-sync-protocol";

import { CHECKLIST_MUTATION_EFFECTS } from "./checklist-effects";
import { ORGANIZATION_ORDER_MUTATION_EFFECTS } from "./organization-order-effects";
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

/**
 * One task's `PlannerTask`, without `checklistTasks`. `index` is the task's position in its
 * placement group, which the legacy `sortKey` (and a missing organization order) reflects.
 */
export function plannerTaskFromSyncTask(task: SyncTask, index: number): PlannerTask {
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
}

export function syncTasksToPlannerTasks(tasks: SyncTask[]): PlannerTask[] {
  const groupIndexes = new Map<string, number>();
  const projected = [...tasks].sort(compareTasks).map((task) => {
    const group = placementKey(task);
    const index = groupIndexes.get(group) ?? 0;
    groupIndexes.set(group, index + 1);
    return plannerTaskFromSyncTask(task, index);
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

/**
 * The server state a canonical online endpoint returned, as a replica row (LF-37). Fields the
 * response leaves undefined keep the previous row's value, as the Planner's in-memory merge did.
 * The revision stays the one last pulled; the next pull supplies the record's own revision.
 */
export function canonicalSyncTask(
  task: PlannerTask,
  previous: SyncTask | null,
  at: string
): SyncTask {
  const samePlacement =
    previous !== null &&
    previous.plannedDate === task.plannedDate &&
    previous.backlogWeekStart === task.backlogWeekStart;
  const labels =
    task.labelIds === undefined
      ? (previous?.labels ?? [])
      : task.labelIds.map((id, index) => ({
          id,
          name:
            task.labels?.[index] ?? previous?.labels.find((label) => label.id === id)?.name ?? id
        }));
  return {
    ...previous,
    id: task.id,
    parentTaskId: task.parentTaskId ?? null,
    title: task.title,
    notes: task.notes ?? null,
    plannedMinutes: task.plannedMinutes ?? null,
    plannedStartMinutes: task.plannedStartMinutes ?? null,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    positionKey: samePlacement ? previous.positionKey : positionKeyFromLegacySortKey(task.sortKey),
    completedAt: task.completed ? (task.completedAt ?? previous?.completedAt ?? at) : null,
    rolloverCount: task.rolloverCount,
    version: task.version ?? previous?.version ?? 0,
    listId: task.listId === undefined ? (previous?.listId ?? null) : task.listId,
    organizationSortKey:
      task.organizationSortKey === undefined
        ? (previous?.organizationSortKey ?? null)
        : task.organizationSortKey,
    dueDate: task.dueDate === undefined ? (previous?.dueDate ?? null) : task.dueDate,
    dueTime: task.dueTime === undefined ? (previous?.dueTime ?? null) : task.dueTime,
    checklistProgress:
      task.checklistProgress === undefined
        ? (previous?.checklistProgress ?? null)
        : task.checklistProgress,
    checklistPlannedMinutes:
      task.checklistPlannedMinutes === undefined
        ? (previous?.checklistPlannedMinutes ?? null)
        : task.checklistPlannedMinutes,
    checklistItems:
      task.checklistItems === undefined
        ? (previous?.checklistItems ?? [])
        : task.checklistItems.map((item) => ({ ...item, taskId: item.taskId ?? null })),
    labels,
    status: Object.hasOwn(task, "status") ? task.status : previous?.status,
    statusOptions: Object.hasOwn(task, "statusOptions")
      ? task.statusOptions
      : previous?.statusOptions,
    workSessions: Object.hasOwn(task, "workSessions")
      ? (task.workSessions ?? [])
      : (previous?.workSessions ?? []),
    recurrenceStatus:
      task.recurrenceStatus === undefined
        ? (previous?.recurrenceStatus ?? null)
        : task.recurrenceStatus,
    recurrenceFutureDates:
      task.recurrenceFutureDates === undefined
        ? previous?.recurrenceFutureDates
        : task.recurrenceFutureDates,
    recurrencePreviewTemplate:
      task.recurrencePreviewTemplate === undefined
        ? previous?.recurrencePreviewTemplate
        : task.recurrencePreviewTemplate,
    reminder: task.reminder === undefined ? (previous?.reminder ?? null) : task.reminder,
    attachmentPreview:
      task.attachmentPreview === undefined ? previous?.attachmentPreview : task.attachmentPreview,
    origin: task.origin === undefined ? (previous?.origin ?? null) : task.origin,
    revision: previous?.revision ?? "0",
    createdAt: task.createdAt ?? previous?.createdAt ?? at,
    updatedAt: at
  } as SyncTask;
}

/** Structural equality of two JSON-shaped values, such as projected task rows. */
export function syncTasksEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!syncTasksEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (Array.isArray(right)) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  let leftKeys = 0;
  for (const key in leftRecord) {
    if (!Object.hasOwn(leftRecord, key)) continue;
    if (leftRecord[key] === undefined) continue;
    leftKeys += 1;
    if (!syncTasksEqual(leftRecord[key], rightRecord[key])) return false;
  }
  let rightKeys = 0;
  for (const key in rightRecord) {
    if (Object.hasOwn(rightRecord, key) && rightRecord[key] !== undefined) rightKeys += 1;
  }
  return leftKeys === rightKeys;
}

/**
 * How a mutation kind that writes more than one task row projects onto each of them. A queued
 * record is keyed by its primary `taskId`; these effects let one record also write other rows
 * (for example a split that creates a second task), both when it is appended and when the
 * replica replays the outbox over newer server state. Kinds without an entry write only their
 * own `taskId` through `applyMutation`.
 *
 * Later protocol tracks register their kinds here (append-only).
 */
export type MultiRowMutationEffects = {
  /** Every row the mutation writes, including its own `taskId`. */
  rows(mutation: SyncMutation): readonly string[];
  /** The row after the mutation; `null` removes it. */
  apply(task: SyncTask | null, mutation: SyncMutation, at: string, rowId: string): SyncTask | null;
};

export const MULTI_ROW_MUTATION_EFFECTS: Partial<Record<string, MultiRowMutationEffects>> = {
  // Track D (ADR 0034, 2026-11-08 amendment).
  ...CHECKLIST_MUTATION_EFFECTS,
  // Track B step B5 (ADR 0055, "Ordering keys").
  ...ORGANIZATION_ORDER_MUTATION_EFFECTS
};

/** Task rows a queued mutation writes. */
export function mutationRowIds(mutation: SyncMutation): readonly string[] {
  const effects = MULTI_ROW_MUTATION_EFFECTS[mutation.kind];
  if (effects) return effects.rows(mutation);
  // An entity-addressed mutation (ADR 0055), which a newer tab may queue on this database,
  // writes no task row.
  const taskId: unknown = (mutation as { taskId?: unknown }).taskId;
  return typeof taskId === "string" ? [taskId] : [];
}

/** Applies a mutation to one of the rows it writes; other rows are returned unchanged. */
export function applyMutationToRow(
  task: SyncTask | null,
  mutation: SyncMutation,
  at: string,
  rowId: string
): SyncTask | null {
  const effects = MULTI_ROW_MUTATION_EFFECTS[mutation.kind];
  if (effects) return effects.apply(task, mutation, at, rowId);
  return rowId === mutation.taskId ? applyMutation(task, mutation, at) : task;
}

export function mutationFields(mutation: SyncMutation): string[] {
  switch (mutation.kind) {
    case "create":
    case "delete":
    case "restore":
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
    case "set-organization-order":
      return ["organizationSortKey"];
    case "set-labels":
      return ["labels"];
    case "set-status":
      return ["status"];
    case "set-list-labels":
      return ["listLabels"];
    case "checklist-add":
    case "checklist-reorder":
    case "checklist-remove":
    case "checklist-restore":
    case "group-as-checklist":
      return ["checklist"];
    case "split-duration":
      return ["plannedMinutes"];
    case "add-attachment":
    case "remove-attachment":
      return ["attachments"];
    default:
      // A kind a newer build queued on this database.
      return [];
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
  if (mutation.kind === "restore") return task ?? restoredFromTrash(mutation, at);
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
      // The server keeps one selection per task and effective catalog, so what the task shows in
      // another List depends on that List's workflow, its Statuses setting, and any selection the
      // task kept there. The replica learns it only from the server's row, so until that arrives
      // a move to another List clears the status, as the online command does
      // (`withoutListStatus`).
      return (task.listId ?? null) === mutation.listId
        ? { ...task, updatedAt: at }
        : {
            ...task,
            listId: mutation.listId,
            status: undefined,
            statusOptions: undefined,
            updatedAt: at
          };
    case "set-labels":
      return { ...task, labels: mutation.labels, updatedAt: at };
    case "delete":
      return null;
    case "set-status":
      return applyStatusAssignment(task, mutation, at);
    case "set-list-labels":
      return applyListLabelAssignment(task, mutation, at);
    case "checklist-add":
    case "checklist-reorder":
    case "checklist-remove":
    case "checklist-restore":
    case "split-duration":
    case "group-as-checklist":
      // Track D (ADR 0034 amendment): these write more than one row, so they project through
      // `MULTI_ROW_MUTATION_EFFECTS` (`checklist-effects.ts`), which `applyMutationToRow`
      // consults first.
      return task;
    case "set-organization-order":
      // Track B step B5: the moved task and its day's Planner mirror project through
      // `MULTI_ROW_MUTATION_EFFECTS` (`organization-order-effects.ts`).
      return task;
    // Track E (ADR 0056): the card's preview, as the server picks it, the task's oldest image. A
    // queued image is newer than every stored one, so it shows only when the task has none. The
    // descriptors themselves fold in the Files view and details.
    case "add-attachment":
      return task.attachmentPreview || !mutation.contentType.startsWith("image/")
        ? task
        : {
            ...task,
            attachmentPreview: {
              id: mutation.attachmentId,
              filename: mutation.filename,
              contentType: mutation.contentType
            },
            updatedAt: at
          };
    // Removing the preview clears it; which image is next is the server's to say.
    case "remove-attachment":
      return task.attachmentPreview?.id === mutation.attachmentId
        ? { ...task, attachmentPreview: null, updatedAt: at }
        : task;
  }
}

/**
 * `restore` on the replica (ADR 0055, "Task restore"): the task as this device last synced it in
 * Trash, active again. A task the row already shows is left as it is, as the server applies a
 * restore of an active task as a no-op. The server restores its own row; the next pull replaces
 * this one.
 */
export function restoredFromTrash(
  mutation: Extract<SyncMutation, { kind: "restore" }>,
  at: string
): SyncTask {
  return { ...mutation.task, updatedAt: at };
}

/**
 * `set-status` on the replica (ADR 0032, 2026-11-08 amendment): the status the client resolved
 * from its cached catalog, and the completion change `set-completion` would make locally. A
 * Complete-category choice completes an open task and keeps an existing completion time; any
 * other category reopens a completed task. The server still runs the canonical transition.
 */
export function applyStatusAssignment(
  task: SyncTask,
  mutation: Extract<SyncMutation, { kind: "set-status" }>,
  at: string
): SyncTask {
  const completedAt = mutation.status.category === "complete" ? (task.completedAt ?? at) : null;
  return { ...task, status: mutation.status, completedAt, updatedAt: at };
}

/**
 * `set-list-labels` on the replica (ADR 0026, 2026-11-08 amendment): it replaces only the task's
 * partition for its List. The row's label array carries no scope, so the partition is the
 * assignment the client last saw (`previousLabelIds`); every other label, global ones included,
 * stays in place. A task that left the List keeps its row unchanged, because the server answers
 * that mutation with a conflict on `listId`.
 */
export function applyListLabelAssignment(
  task: SyncTask,
  mutation: Extract<SyncMutation, { kind: "set-list-labels" }>,
  at: string
): SyncTask {
  if (task.listId !== mutation.listId) return task;
  const replaced = new Set([...mutation.previousLabelIds, ...mutation.labels.map(({ id }) => id)]);
  return {
    ...task,
    labels: [...task.labels.filter(({ id }) => !replaced.has(id)), ...mutation.labels],
    updatedAt: at
  };
}
