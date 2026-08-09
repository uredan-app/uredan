import {
  plannerRecurrencePreviewTemplate,
  type PlannerRecurrencePreviewTemplate,
  type PlannerTask
} from "./planner";
import { readTaskSystemJson } from "./task-system-request";

export type TaskSystemTaskPayload = {
  id: string;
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
  version: number;
  listId: string | null;
  organizationSortKey: number;
  dueDate: string | null;
  dueTime: string | null;
  checklistProgress?: { completed: number; total: number } | null;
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
  deletedAt?: string;
};

export function taskSystemTaskToPlannerTask(task: TaskSystemTaskPayload): PlannerTask {
  return {
    id: task.id,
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
    version: task.version,
    listId: task.listId,
    organizationSortKey: task.organizationSortKey,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    ...("checklistProgress" in task ? { checklistProgress: task.checklistProgress ?? null } : {}),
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
    ...(task.deletedAt ? { trashed: true } : {})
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

export async function transitionRecurringTask(
  task: PlannerTask,
  kind: "complete" | "trash" | "skip"
): Promise<RecurringTaskTransition> {
  const recurrencePayload = await readTaskSystemJson<{
    series: RecurrenceSeriesPayload | null;
  }>(
    await fetch(`/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`, {
      cache: "no-store"
    }),
    "The recurring task could not be loaded."
  );
  const series = recurrencePayload.series;
  if (!series) return { handled: false, closedTask: task, nextTask: null };
  if (series.currentOccurrence?.id !== task.id) {
    if (series.status === "active" || series.status === "paused") {
      throw new Error(
        "A completed recurring occurrence cannot be changed after the series moves on."
      );
    }
    return { handled: false, closedTask: task, nextTask: null };
  }
  if (series.status !== "active") {
    throw new Error("Resume or stop repeating before changing this occurrence.");
  }

  const result = await readTaskSystemJson<{
    series: RecurrenceSeriesPayload;
    futureDates: string[];
  }>(
    await fetch(`/api/task-system/recurrence/${encodeURIComponent(series.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command: {
          kind,
          expectedVersion: series.version,
          idempotencyKey: createMutationId(),
          occurrenceId: task.id,
          nextOccurrenceId: createMutationId()
        }
      })
    }),
    "The recurring task could not be changed."
  );
  const closedTask: PlannerTask = {
    ...task,
    completed: kind === "complete" ? true : task.completed,
    version: (task.version ?? 0) + 1
  };
  const nextOccurrenceId = result.series.currentOccurrence?.id;
  let nextTask: PlannerTask | null = null;
  if (nextOccurrenceId && nextOccurrenceId !== task.id) {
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
