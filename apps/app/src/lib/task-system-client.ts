import {
  plannerRecurrencePreviewTemplate,
  type PlannerRecurrencePreviewTemplate,
  type PlannerTask,
  type PlannerTaskStatus,
  type PlannerTaskWorkSession
} from "./planner";
import { readTaskSystemJson } from "./task-system-request";

export type TaskSystemTaskPayload = {
  id: string;
  parentTaskId?: string | null;
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  plannedStartMinutes: number | null;
  priority: PlannerTask["priority"];
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completedAt: string | null;
  rolloverCount: number;
  sortKey: number;
  createdAt?: string;
  version: number;
  listId: string | null;
  organizationSortKey: number;
  dueDate: string | null;
  dueTime: string | null;
  checklistProgress?: { completed: number; total: number } | null;
  checklistPlannedMinutes?: number | null;
  checklistItems?: Array<{
    id: string;
    taskId: string | null;
    title: string;
    completed: boolean;
    version: number;
  }>;
  labels?: { id: string; name: string }[];
  recurrenceStatus?: "active" | "paused" | null;
  recurrenceFutureDates?: string[];
  recurrencePreviewTemplate?: PlannerRecurrencePreviewTemplate;
  reminder?: {
    localDate: string;
    localTime: string;
    timezone: string;
    status: "scheduled" | "suspended";
  } | null;
  attachmentPreview?: {
    id: string;
    filename: string;
    contentType: string;
  } | null;
  origin?: PlannerTask["origin"];
  status?: PlannerTaskStatus | null;
  statusOptions?: PlannerTaskStatus[];
  workSessions?: PlannerTaskWorkSession[];
  deletedAt?: string;
};

export function taskSystemTaskToPlannerTask(task: TaskSystemTaskPayload): PlannerTask {
  return {
    id: task.id,
    ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
    title: task.title,
    notes: task.notes ?? undefined,
    plannedMinutes: task.plannedMinutes ?? undefined,
    plannedStartMinutes: task.plannedStartMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    completed: task.completedAt !== null,
    completedAt: task.completedAt,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey,
    ...(task.createdAt ? { createdAt: task.createdAt } : {}),
    version: task.version,
    listId: task.listId,
    organizationSortKey: task.organizationSortKey,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    ...("checklistProgress" in task ? { checklistProgress: task.checklistProgress ?? null } : {}),
    ...("checklistPlannedMinutes" in task
      ? { checklistPlannedMinutes: task.checklistPlannedMinutes ?? null }
      : {}),
    ...(task.checklistItems === undefined ? {} : { checklistItems: task.checklistItems }),
    ...("labels" in task
      ? {
          labels: task.labels?.map(({ name }) => name) ?? [],
          labelIds: task.labels?.map(({ id }) => id) ?? []
        }
      : {}),
    ...("recurrenceStatus" in task ? { recurrenceStatus: task.recurrenceStatus } : {}),
    ...(task.recurrenceFutureDates === undefined
      ? {}
      : { recurrenceFutureDates: task.recurrenceFutureDates }),
    ...(task.recurrencePreviewTemplate === undefined
      ? {}
      : { recurrencePreviewTemplate: task.recurrencePreviewTemplate }),
    ...("reminder" in task ? { reminder: task.reminder } : {}),
    ...("attachmentPreview" in task ? { attachmentPreview: task.attachmentPreview ?? null } : {}),
    ...("origin" in task ? { origin: task.origin ?? null } : {}),
    ...("status" in task
      ? { status: task.status ?? undefined, statusOptions: task.statusOptions }
      : {}),
    ...(task.workSessions === undefined ? {} : { workSessions: task.workSessions }),
    ...(task.deletedAt ? { trashed: true } : {})
  };
}

type TaskStatusSelectionPayload = {
  taskId: string;
  taskVersion: number;
  status: PlannerTaskStatus | null;
  catalog: { statuses: PlannerTaskStatus[] };
};

export async function loadTaskStatuses(
  taskIds: readonly string[],
  request: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetch
): Promise<TaskStatusSelectionPayload[]> {
  if (taskIds.length === 0) return [];
  const payload = await readTaskSystemJson<{ selections: TaskStatusSelectionPayload[] }>(
    await request("/api/task-system/statuses/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskIds })
    }),
    "Task statuses could not be loaded."
  );
  return payload.selections ?? [];
}

export async function enrichPlannerTasksWithStatuses(
  tasks: readonly PlannerTask[],
  request: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetch
): Promise<PlannerTask[]> {
  if (tasks.length === 0) return [];
  let selections: TaskStatusSelectionPayload[];
  try {
    selections = await loadTaskStatuses(
      tasks.map(({ id }) => id),
      request
    );
  } catch {
    return tasks.map((task) => ({ ...task, status: undefined, statusOptions: undefined }));
  }
  const byTask = new Map(selections.map((selection) => [selection.taskId, selection]));
  return tasks.map((task) => {
    const selection = byTask.get(task.id);
    return selection
      ? {
          ...task,
          version: Math.max(task.version ?? 0, selection.taskVersion),
          status: selection.status ?? undefined,
          statusOptions: selection.catalog.statuses
        }
      : { ...task, status: undefined, statusOptions: undefined };
  });
}

export async function assignTaskStatus(
  task: PlannerTask,
  status: PlannerTaskStatus
): Promise<PlannerTask> {
  const payload = await readTaskSystemJson<{ selection: TaskStatusSelectionPayload }>(
    await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/status`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: createMutationId(),
        expectedTaskVersion: task.version ?? 0,
        statusId: status.id
      })
    }),
    "Status could not be changed."
  );
  if (!payload.selection.status) throw new Error("The assigned status was not returned.");
  return {
    ...task,
    version: payload.selection.taskVersion,
    completed: payload.selection.status.category === "complete",
    completedAt:
      payload.selection.status.category === "complete"
        ? (task.completedAt ?? new Date().toISOString())
        : null,
    status: payload.selection.status,
    statusOptions: payload.selection.catalog.statuses
  };
}

type RecurrenceSeriesPayload = {
  id: string;
  version: number;
  status: "active" | "paused" | "stopped";
  timezone: string;
  template: {
    title: string;
    notes: string | null;
    plannedMinutes: number | null;
    plannedStartMinutes?: number | null;
    priority: PlannerTask["priority"];
    organization: { kind: "braindump" } | { kind: "list"; listId: string };
    labelIds: string[];
    checklistTitles: string[];
    reminder: { dayOffsetFromAnchor: number; localTime: string } | null;
  };
  currentOccurrence: {
    id: string;
    sequence: number;
    anchorDate: string;
  } | null;
};

export type RecurringTaskTransition = {
  handled: boolean;
  closedTask: PlannerTask;
  nextTask: PlannerTask | null;
};

export class RecurringTaskTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecurringTaskTransitionError";
  }
}

function createMutationId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const value = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(
    16,
    20
  )}-${value.slice(20)}`;
}

async function fetchTask(taskId: string): Promise<PlannerTask> {
  const payload = await readTaskSystemJson<{ task: TaskSystemTaskPayload }>(
    await fetch(`/api/task-system/tasks/${encodeURIComponent(taskId)}`, {
      cache: "no-store"
    }),
    "The recurring task could not be loaded."
  );
  return taskSystemTaskToPlannerTask(payload.task);
}

export const loadTaskSystemTask = fetchTask;

export async function setRecurrencePreviewVisibility(
  taskId: string,
  date: string,
  visible: boolean
): Promise<{ futureDates: string[] }> {
  return readTaskSystemJson<{ futureDates: string[] }>(
    await fetch("/api/task-system/recurrence/preview", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskId,
        date,
        visible,
        idempotencyKey: createMutationId()
      })
    }),
    visible
      ? "The planned repeat could not be restored."
      : "The planned repeat could not be dismissed."
  );
}

export async function transitionRecurringTask(
  task: PlannerTask,
  kind: "complete" | "trash" | "skip",
  options: {
    prepareTask?: (task: PlannerTask) => Promise<PlannerTask>;
  } = {}
): Promise<RecurringTaskTransition> {
  const preparedTask = options.prepareTask ? await options.prepareTask(task) : task;
  const recurrencePayload = await readTaskSystemJson<{
    series: RecurrenceSeriesPayload | null;
  }>(
    await fetch(`/api/task-system/recurrence?taskId=${encodeURIComponent(preparedTask.id)}`, {
      cache: "no-store"
    }),
    "The recurring task could not be loaded."
  );
  const series = recurrencePayload.series;
  if (!series) return { handled: false, closedTask: preparedTask, nextTask: null };
  if (series.currentOccurrence?.id !== preparedTask.id) {
    if (series.status === "active" || series.status === "paused") {
      throw new RecurringTaskTransitionError(
        kind === "trash"
          ? "This is a past occurrence of a repeating task. It cannot be moved to Trash after the series has moved on."
          : "A completed recurring occurrence cannot be changed after the series moves on."
      );
    }
    return { handled: false, closedTask: preparedTask, nextTask: null };
  }
  if (series.status !== "active") {
    throw new RecurringTaskTransitionError(
      kind === "trash"
        ? "This repeating task is paused and cannot be moved to Trash. Open Edit repeat and choose Stop repeating, or Resume if you want the next occurrence to be created."
        : "Resume or stop repeating before changing this occurrence."
    );
  }

  const result = await readTaskSystemJson<{
    series: RecurrenceSeriesPayload;
    futureDates: string[];
    /** The version each task the transition touched committed at (ADR 0057 A.3). */
    taskVersions?: Record<string, number>;
  }>(
    await fetch(`/api/task-system/recurrence/${encodeURIComponent(series.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command: {
          kind,
          expectedVersion: series.version,
          idempotencyKey: createMutationId(),
          occurrenceId: preparedTask.id,
          nextOccurrenceId: createMutationId()
        }
      })
    }),
    "The recurring task could not be changed."
  );
  const closedTask: PlannerTask = {
    ...preparedTask,
    completed: kind === "complete" ? true : preparedTask.completed,
    // The server's committed version. Only a result stored before the field existed, replayed by
    // its idempotency key, lacks it; then the closed task's version is estimated as before.
    version: result.taskVersions?.[preparedTask.id] ?? (preparedTask.version ?? 0) + 1
  };
  const nextOccurrenceId = result.series.currentOccurrence?.id;
  let nextTask: PlannerTask | null = null;
  if (nextOccurrenceId && nextOccurrenceId !== preparedTask.id) {
    nextTask = await fetchTask(nextOccurrenceId).catch(() => null);
    if (nextTask && (result.series.status === "active" || result.series.status === "paused")) {
      nextTask = {
        ...nextTask,
        recurrenceStatus: result.series.status,
        recurrenceFutureDates: result.futureDates,
        recurrencePreviewTemplate: plannerRecurrencePreviewTemplate(result.series)
      };
    }
  }
  return { handled: true, closedTask, nextTask };
}
