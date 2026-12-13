"use client";

import { placementForGroup, taskGroup, type PlannerTask } from "@/lib/planner";
import { assignQuickAddLabels } from "@/lib/quick-add-labels";
import { taskListIdentityProps } from "@/lib/task-list-presentation";
import {
  assignTaskStatus,
  taskSystemTaskToPlannerTask,
  type TaskSystemTaskPayload
} from "@/lib/task-system-client";
import {
  TaskDayPicker,
  TaskDurationPicker,
  TaskLabelPickerPopover,
  TaskPriorityPicker,
  TaskScheduledTimePicker,
  TaskStatusPicker,
  type QuickAddListOption,
  type TaskCompletionOrigin,
  type TaskDayOption,
  type TaskLabelOption
} from "@uredan/ui";
import { format, parseISO } from "date-fns";
import { useMemo, type ReactNode } from "react";

import { suggestTaskDuration, suggestTaskLabels } from "./task-client-suggestions";
import { readTaskPropertyJson } from "./task-client-request";
import { TaskCard } from "../task-card";

type ChecklistTaskPersistence = {
  update: (
    task: PlannerTask,
    values: {
      plannedMinutes?: number | null;
      priority?: PlannerTask["priority"];
    }
  ) => Promise<void>;
  setDue: (task: PlannerTask, dueDate: string | null) => Promise<void>;
  move: (task: PlannerTask, destination: string | null) => Promise<void>;
  setScheduledTime: (task: PlannerTask, plannedStartMinutes: number | null) => Promise<void>;
  setStatus: (task: PlannerTask, status: NonNullable<PlannerTask["status"]>) => Promise<void>;
  /** Whether a Status choice needs a connection now; without it, whenever the page is offline. */
  statusChoiceNeedsConnection?: (task: PlannerTask) => boolean;
  /** The task as its Status controls show it; without it, its own options and Status. */
  statusPickerTask?: (task: PlannerTask) => PlannerTask;
  toggleLabel: (task: PlannerTask, label: TaskLabelOption, selected: boolean) => Promise<void>;
  toggleComplete: (task: PlannerTask, completed: boolean) => Promise<void>;
};

type ChecklistTaskCardProps = {
  task: PlannerTask;
  today: string;
  currentMinutes?: number;
  mode: "mock" | "live";
  readOnly: boolean;
  online: boolean;
  aiSuggestionsEnabled?: boolean;
  list?: QuickAddListOption | null;
  planningOptions: TaskDayOption[];
  dueOptions: TaskDayOption[];
  labelOptions: TaskLabelOption[];
  reorderControl: ReactNode;
  actionsControl: ReactNode;
  persistence?: ChecklistTaskPersistence;
  onToggleComplete: (completed: boolean, origin: TaskCompletionOrigin) => Promise<void>;
  onOpenTask?: (task: PlannerTask) => void | Promise<void>;
  onTaskChange: (task: PlannerTask) => void;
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

async function patchChecklistTask(
  task: PlannerTask,
  command: Record<string, unknown>
): Promise<PlannerTask> {
  const response = await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createMutationId(),
      expectedVersion: task.version ?? 0,
      ...command
    })
  });
  const payload = await readTaskPropertyJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(payload.task);
}

async function patchChecklistTaskStart(
  task: PlannerTask,
  plannedStartMinutes: number | null
): Promise<PlannerTask> {
  const response = await fetch("/api/task-system/planning/timeline", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createMutationId(),
      taskId: task.id,
      expectedVersion: task.version ?? 0,
      plannedStartMinutes
    })
  });
  const payload = await readTaskPropertyJson<{
    entry: { taskVersion: number; plannedStartMinutes: number | null };
  }>(response);
  return {
    ...task,
    version: payload.entry.taskVersion,
    plannedStartMinutes: payload.entry.plannedStartMinutes
  };
}

function ChecklistTaskCard({
  task,
  today,
  currentMinutes,
  mode,
  readOnly,
  online,
  aiSuggestionsEnabled = false,
  list,
  planningOptions,
  dueOptions,
  labelOptions,
  reorderControl,
  actionsControl,
  persistence,
  onToggleComplete,
  onOpenTask,
  onTaskChange
}: ChecklistTaskCardProps) {
  const mutationsDisabled = readOnly || (!online && !persistence);
  const labelsById = useMemo(
    () => new Map(labelOptions.map((label) => [label.id, label])),
    [labelOptions]
  );
  const dueState = task.dueDate
    ? task.dueDate < today
      ? ("overdue" as const)
      : task.dueDate === today
        ? ("today" as const)
        : ("upcoming" as const)
    : null;
  const dueLabel = task.dueDate ? format(parseISO(task.dueDate), "MMM d") : null;
  const plannedValue = taskGroup(task) === "braindump" ? null : taskGroup(task);

  async function updateTask(values: {
    plannedMinutes?: number | null;
    priority?: PlannerTask["priority"];
  }) {
    if (persistence) {
      await persistence.update(task, values);
      onTaskChange({
        ...task,
        ...(values.plannedMinutes === undefined
          ? {}
          : { plannedMinutes: values.plannedMinutes ?? undefined }),
        ...(values.priority === undefined ? {} : { priority: values.priority }),
        version: (task.version ?? 0) + 1
      });
      return;
    }
    const next =
      mode === "mock"
        ? {
            ...task,
            ...(values.plannedMinutes === undefined
              ? {}
              : { plannedMinutes: values.plannedMinutes ?? undefined }),
            ...(values.priority === undefined ? {} : { priority: values.priority }),
            version: (task.version ?? 0) + 1
          }
        : await patchChecklistTask(task, { action: "update", values });
    onTaskChange(next);
  }

  async function setDue(dueDate: string | null) {
    const dueTime = dueDate ? (task.dueTime ?? null) : null;
    if (persistence) {
      await persistence.setDue(task, dueDate);
      onTaskChange({ ...task, dueDate, dueTime, version: (task.version ?? 0) + 1 });
      return;
    }
    const next =
      mode === "mock"
        ? { ...task, dueDate, dueTime, version: (task.version ?? 0) + 1 }
        : await patchChecklistTask(
            task,
            dueDate ? { action: "set_due", dueDate, dueTime } : { action: "clear_due" }
          );
    onTaskChange(next);
  }

  async function moveTask(destination: string | null) {
    const placement = placementForGroup(destination ?? "braindump");
    if (persistence) {
      await persistence.move(task, destination);
      onTaskChange({ ...task, ...placement, version: (task.version ?? 0) + 1 });
      return;
    }
    const next =
      mode === "mock"
        ? { ...task, ...placement, version: (task.version ?? 0) + 1 }
        : await patchChecklistTask(task, { action: "move", values: placement });
    onTaskChange(next);
  }

  async function setScheduledTime(plannedStartMinutes: number | null) {
    if (persistence) {
      await persistence.setScheduledTime(task, plannedStartMinutes);
      onTaskChange({ ...task, plannedStartMinutes, version: (task.version ?? 0) + 1 });
      return;
    }
    const next =
      mode === "mock"
        ? { ...task, plannedStartMinutes, version: (task.version ?? 0) + 1 }
        : await patchChecklistTaskStart(task, plannedStartMinutes);
    onTaskChange(next);
  }

  async function setStatus(status: NonNullable<PlannerTask["status"]>) {
    const completed = status.category === "complete";
    if (persistence) {
      await persistence.setStatus(task, status);
      onTaskChange({
        ...task,
        status,
        completed,
        completedAt: completed ? (task.completedAt ?? new Date().toISOString()) : null,
        version: (task.version ?? 0) + 1
      });
      if (completed !== task.completed) {
        await onToggleComplete(completed, { x: 0, y: 0 });
      }
      return;
    }
    const next =
      mode === "mock"
        ? {
            ...task,
            status,
            completed,
            completedAt: completed ? (task.completedAt ?? new Date().toISOString()) : null,
            version: (task.version ?? 0) + 1
          }
        : await assignTaskStatus(task, status);
    onTaskChange(next);
    if (completed !== task.completed) {
      await onToggleComplete(completed, { x: 0, y: 0 });
    }
  }

  async function toggleLabel(label: TaskLabelOption, selected: boolean) {
    const currentIds = task.labelIds ?? [];
    const nextIds = selected
      ? [...new Set([...currentIds, label.id])]
      : currentIds.filter((labelId) => labelId !== label.id);
    if (persistence) {
      await persistence.toggleLabel(task, label, selected);
      const nextLabels = nextIds.flatMap((labelId) => {
        const option = labelsById.get(labelId);
        return option ? [option.name] : [];
      });
      onTaskChange({
        ...task,
        labelIds: nextIds,
        labels: nextLabels,
        version: (task.version ?? 0) + 1
      });
      return;
    }
    if (mode === "mock") {
      const nextLabels = nextIds.flatMap((labelId) => {
        const option = labelsById.get(labelId);
        return option ? [option.name] : [];
      });
      onTaskChange({
        ...task,
        labelIds: nextIds,
        labels: nextLabels,
        version: (task.version ?? 0) + 1
      });
      return;
    }
    const result = await assignQuickAddLabels({
      taskId: task.id,
      expectedTaskVersion: task.version ?? 0,
      labelIds: nextIds,
      idempotencyKey: createMutationId()
    });
    onTaskChange({
      ...task,
      version: result.taskVersion,
      labelIds: result.labels.map(({ id }) => id),
      labels: result.labels.map(({ name }) => name)
    });
  }

  // The Status its picker offers, which for a capture comes from the cached workflow.
  const statusTask = persistence?.statusPickerTask?.(task) ?? task;

  return (
    <TaskCard
      task={{
        ...task,
        ...taskListIdentityProps(list),
        dueLabel,
        dueState,
        labelColorTokens: task.labelIds?.map(
          (labelId) => labelsById.get(labelId)?.colorToken ?? "stone"
        ),
        labelIcons: task.labelIds?.map((labelId) => labelsById.get(labelId)?.icon ?? null),
        labelCustomIconUrls: task.labelIds?.map(
          (labelId) => labelsById.get(labelId)?.customIconUrl ?? null
        ),
        plannedStartPassed:
          !task.completed &&
          task.plannedDate === today &&
          task.plannedStartMinutes != null &&
          currentMinutes != null &&
          task.plannedStartMinutes < currentMinutes,
        reminderLabel: task.reminder
          ? `${format(parseISO(task.reminder.localDate), "MMM d")} · ${task.reminder.localTime}`
          : null,
        reminderStatus: task.reminder?.status ?? null,
        reminderTimeZone: task.reminder?.timezone ?? null
      }}
      showPlannedStart
      readOnly={mutationsDisabled}
      className="border-border bg-card shadow-none"
      onEdit={onOpenTask ? () => onOpenTask(task) : undefined}
      onToggle={(_, origin) => onToggleComplete(!task.completed, origin)}
      plannedStartControl={
        mutationsDisabled || task.plannedStartMinutes == null ? undefined : (
          <TaskScheduledTimePicker
            value={task.plannedStartMinutes}
            taskTitle={task.title}
            state={
              task.plannedDate === today &&
              currentMinutes != null &&
              task.plannedStartMinutes < currentMinutes &&
              !task.completed
                ? "past"
                : "scheduled"
            }
            onSelect={setScheduledTime}
          />
        )
      }
      durationControl={
        mutationsDisabled ? undefined : (
          <TaskDurationPicker
            value={task.plannedMinutes ?? null}
            taskTitle={task.title}
            showIcon={task.plannedMinutes == null}
            onSuggest={aiSuggestionsEnabled ? () => suggestTaskDuration(task) : undefined}
            onSelect={(plannedMinutes) => updateTask({ plannedMinutes })}
          />
        )
      }
      priorityControl={
        mutationsDisabled ? undefined : (
          <TaskPriorityPicker
            value={task.priority}
            taskTitle={task.title}
            onSelect={(priority) => updateTask({ priority })}
          />
        )
      }
      statusControl={
        mutationsDisabled || !statusTask.statusOptions ? undefined : (
          <TaskStatusPicker
            taskTitle={task.title}
            value={statusTask.status ?? null}
            options={statusTask.statusOptions}
            offline={persistence?.statusChoiceNeedsConnection?.(task) ?? !online}
            onSelect={setStatus}
          />
        )
      }
      dueControl={
        mutationsDisabled ? undefined : (
          <TaskDayPicker
            value={task.dueDate ?? null}
            options={dueOptions}
            trigger="icon"
            triggerText={dueLabel}
            triggerLabel={`Due date for ${task.title}: ${task.dueDate ? `${dueState === "overdue" ? "Overdue" : dueState === "today" ? "Due today" : "Due"}, ${format(parseISO(task.dueDate), "EEEE, MMMM d, yyyy")}` : "Not set"}`}
            title="Due date"
            customDateLabel="Choose a due date"
            selectionErrorMessage="Due date could not be changed. Try again."
            onSelect={setDue}
          />
        )
      }
      labelControl={
        mutationsDisabled ? undefined : (
          <TaskLabelPickerPopover
            taskTitle={task.title}
            labels={labelOptions}
            list={list ? { id: list.id, name: list.name } : null}
            selectedIds={task.labelIds ?? []}
            offline={!online}
            listLabelsOffline={!online}
            allowCreate={false}
            onSuggest={aiSuggestionsEnabled ? () => suggestTaskLabels(task) : undefined}
            onToggle={toggleLabel}
          />
        )
      }
      planningControl={
        <div className="flex items-center gap-0.5">
          <TaskDayPicker
            value={plannedValue}
            options={planningOptions}
            trigger="icon"
            triggerLabel={`Plan ${task.title}`}
            title="Plan task"
            disabled={mutationsDisabled}
            onSelect={moveTask}
          />
          {reorderControl}
          {actionsControl}
        </div>
      }
    />
  );
}

export { ChecklistTaskCard };
export type { ChecklistTaskCardProps, ChecklistTaskPersistence };
