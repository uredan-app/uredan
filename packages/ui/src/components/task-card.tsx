"use client";

import {
  BellIcon,
  CalendarClockIcon,
  CheckIcon,
  ListChecksIcon,
  Repeat2Icon,
  RotateCcwIcon
} from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { LabelColorIcon, type TaskLabelColorToken } from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TaskOriginLink, type TaskOrigin } from "./task-origin-link";
import { formatPlannedDuration, TaskPriorityIndicator } from "./task-property-controls";
import { TaskStatusIndicator, type TaskStatusOption } from "./task-status-picker";

const taskCardSurfaceClassName =
  "group relative flex min-h-0 flex-col rounded-lg border border-transparent bg-card px-2 py-0 text-card-foreground shadow-sm transition-[border-color,background-color,box-shadow,opacity] hover:border-border-strong hover:shadow-md motion-reduce:transition-none";
const taskCardUnsetControlClassName =
  "uredan-task-card-unset-control transition-opacity motion-reduce:transition-none";
const taskCardDetailsExcludedSelector =
  'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"]), [data-no-task-card-details]';

export type TaskPriority = "none" | "low" | "medium" | "high";

export type TaskCompletionOrigin = Readonly<{
  x: number;
  y: number;
}>;

export type TaskCardTask = {
  id: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  plannedStartPassed?: boolean;
  priority: TaskPriority;
  completed: boolean;
  rolloverCount: number;
  listName?: string | null;
  listIcon?: TaskListIconName | null;
  listColorToken?: TaskListColorToken | null;
  dueLabel?: string | null;
  dueState?: "overdue" | "today" | "upcoming" | null;
  checklistProgress?: { completed: number; total: number } | null;
  labels?: string[];
  labelColorTokens?: TaskLabelColorToken[];
  recurrenceStatus?: "active" | "paused" | null;
  reminderLabel?: string | null;
  reminderStatus?: "scheduled" | "suspended" | null;
  reminderTimeZone?: string | null;
  attachmentPreview?: {
    id: string;
    filename: string;
    contentType: string;
  } | null;
  origin?: TaskOrigin | null;
  status?: TaskStatusOption | null;
};

export type TaskCardProps = {
  task: TaskCardTask;
  onToggle?: (task: TaskCardTask, origin: TaskCompletionOrigin) => void | Promise<void>;
  onEdit?: (task: TaskCardTask, event: React.MouseEvent<HTMLElement>) => void;
  keyboardShortcuts?: string;
  durationControl?: React.ReactNode;
  plannedStartControl?: React.ReactNode;
  priorityControl?: React.ReactNode;
  statusControl?: React.ReactNode;
  dueControl?: React.ReactNode;
  labelControl?: React.ReactNode;
  listControl?: React.ReactNode;
  recurrenceControl?: React.ReactNode;
  checklistControl?: React.ReactNode;
  planningControl?: React.ReactNode;
  showPlannedStart?: boolean;
  deemphasized?: boolean;
  selected?: boolean;
  readOnly?: boolean;
  className?: string;
};

const priorityLabels: Record<Exclude<TaskPriority, "none">, string> = {
  low: "Low",
  medium: "Medium",
  high: "High"
};

function formatTaskStartTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(bounded / 60)).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
}

function getTaskMetadata(task: TaskCardTask): string[] {
  const values: string[] = [];
  if (task.plannedMinutes) {
    values.push(formatPlannedDuration(task.plannedMinutes, "long"));
  }
  if (task.plannedStartMinutes != null) {
    values.push(`Scheduled at ${formatTaskStartTime(task.plannedStartMinutes)}`);
  }
  if (task.priority !== "none") {
    values.push(`${priorityLabels[task.priority]} priority`);
  }
  if (task.status) values.push(`Status ${task.status.name}`);
  if (task.rolloverCount > 0) {
    values.push(`Rolled over ${task.rolloverCount} ${task.rolloverCount === 1 ? "time" : "times"}`);
  }
  if (task.listName) values.push(`List ${task.listName}`);
  if (task.dueLabel) values.push(`Due ${task.dueLabel}`);
  if (task.recurrenceStatus) {
    values.push(task.recurrenceStatus === "paused" ? "Repeating paused" : "Repeating");
  }
  if (task.reminderLabel) {
    values.push(
      task.reminderStatus === "suspended"
        ? `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}, notifications paused`
        : `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}`
    );
  }
  if (task.checklistProgress) {
    values.push(
      `${task.checklistProgress.completed} of ${task.checklistProgress.total} checklist items`
    );
  }
  if (task.labels?.length) values.push(`Labels ${task.labels.join(", ")}`);
  if (task.attachmentPreview) values.push(`Image attachment ${task.attachmentPreview.filename}`);
  if (task.origin?.kind === "google_calendar") values.push("Created from Google Calendar");
  return values;
}

function TaskCard({
  task,
  onToggle,
  onEdit,
  keyboardShortcuts,
  durationControl,
  plannedStartControl,
  priorityControl,
  statusControl,
  dueControl,
  labelControl,
  listControl,
  recurrenceControl,
  checklistControl,
  planningControl,
  showPlannedStart = false,
  deemphasized = false,
  selected = false,
  readOnly = false,
  className
}: TaskCardProps) {
  const recurrenceLabel =
    task.recurrenceStatus === "paused"
      ? "Repeating task, paused"
      : task.recurrenceStatus === "active"
        ? "Repeating task"
        : null;
  const plannedStartLabel =
    !showPlannedStart || task.plannedStartMinutes == null
      ? null
      : formatTaskStartTime(task.plannedStartMinutes);
  const plannedStartPassed = Boolean(
    plannedStartLabel && task.plannedStartPassed && !task.completed
  );
  const hasTimingMetadata = Boolean(plannedStartLabel || task.plannedMinutes);
  const rolloverLabel = `Rolled over ${task.rolloverCount} ${task.rolloverCount === 1 ? "time" : "times"}`;
  const rolloverValueClassName =
    task.rolloverCount < 10
      ? "text-[0.5625rem]"
      : task.rolloverCount < 100
        ? "text-[0.5rem]"
        : "text-[0.4375rem] tracking-[-0.04em]";
  const taskText = (
    <>
      <span
        data-slot="task-card-title"
        className="block w-full whitespace-normal break-words text-[0.9375rem] font-semibold leading-5"
      >
        {task.title}
      </span>
      {task.notes ? (
        <span className="mt-0.5 block w-full truncate text-xs leading-4 text-muted-foreground">
          {task.notes}
        </span>
      ) : null}
    </>
  );

  return (
    <article
      data-slot="task-card"
      data-completed={task.completed || undefined}
      data-deemphasized={(!task.completed && deemphasized) || undefined}
      data-selected={selected || undefined}
      onClick={(event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (
          !onEdit ||
          event.defaultPrevented ||
          event.button !== 0 ||
          (target !== null && !event.currentTarget.contains(target)) ||
          target?.closest(taskCardDetailsExcludedSelector)
        ) {
          return;
        }

        onEdit(task, event);
      }}
      className={cn(
        taskCardSurfaceClassName,
        "data-[completed]:bg-muted/35 data-[completed]:hover:bg-card data-[completed]:focus-within:bg-card data-[deemphasized]:opacity-70 data-[deemphasized]:[&_.text-muted-foreground]:text-foreground data-[deemphasized]:hover:opacity-100 data-[deemphasized]:focus-within:opacity-100 data-[selected]:border-selection-border data-[selected]:bg-selection-surface data-[selected]:opacity-100 data-[selected]:shadow-[0_0_0_1px_var(--ring)] data-[selected]:hover:bg-selection-surface data-[selected]:focus-within:bg-selection-surface data-[selected]:[&_.text-muted-foreground]:text-foreground",
        className
      )}
    >
      <div data-slot="task-card-header" className="flex w-full min-w-0 flex-col">
        {hasTimingMetadata ? (
          <div
            data-slot="task-card-time-row"
            className="flex min-h-11 min-w-0 items-end px-1 [&_[data-task-duration-trigger]]:items-end [&_[data-task-duration-trigger]]:pb-1 [&_[data-task-scheduled-time-trigger]]:items-end [&_[data-task-scheduled-time-trigger]]:pb-1 sm:min-h-8 sm:[&_[data-task-duration-trigger]]:pb-0.5 sm:[&_[data-task-scheduled-time-trigger]]:pb-0.5"
          >
            {plannedStartLabel ? (
              <span
                data-slot="task-card-start-time"
                data-task-card-start-time={plannedStartLabel}
                data-state={plannedStartPassed ? "past" : "scheduled"}
                className={cn(
                  "inline-flex shrink-0 items-end bg-transparent text-[0.6875rem] font-semibold tabular-nums",
                  plannedStartPassed
                    ? "text-warning-foreground"
                    : "text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))]"
                )}
              >
                {plannedStartControl ?? (
                  <span className="px-1.5 pb-1 sm:pb-0.5">{plannedStartLabel}</span>
                )}
              </span>
            ) : null}
            {plannedStartLabel && task.plannedMinutes ? (
              <span
                data-slot="task-card-time-separator"
                aria-hidden="true"
                className="pb-1 text-[0.6875rem] text-muted-foreground sm:pb-0.5"
              >
                ·
              </span>
            ) : null}
            {task.plannedMinutes ? (
              <span
                data-task-card-optional-control="duration"
                data-assigned="true"
                className="inline-flex min-h-11 shrink-0 items-end sm:min-h-8"
              >
                {durationControl ?? (
                  <span className="inline-flex px-1.5 pb-1 text-[0.6875rem] tabular-nums text-muted-foreground sm:pb-0.5">
                    {formatPlannedDuration(task.plannedMinutes)}
                  </span>
                )}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="flex w-full min-w-0 items-start gap-0.5">
          <button
            type="button"
            data-task-card-details
            disabled={!onEdit}
            aria-keyshortcuts={keyboardShortcuts}
            aria-label={`View details for ${task.title}${recurrenceLabel ? `. ${recurrenceLabel}` : ""}`}
            aria-description={
              plannedStartLabel
                ? `Scheduled at ${plannedStartLabel}${plannedStartPassed ? ", passed" : ""}`
                : undefined
            }
            aria-pressed={onEdit ? selected : undefined}
            onClick={(event) => onEdit?.(task, event)}
            className={cn(
              "flex min-w-0 flex-1 rounded-md px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
              hasTimingMetadata ? "pb-2 pt-0.5 sm:pb-1" : "py-3 sm:py-2",
              task.attachmentPreview ? "items-center gap-2" : "flex-col"
            )}
          >
            {task.attachmentPreview ? (
              <img
                data-slot="task-card-attachment-preview"
                src={`/api/task-attachments/${encodeURIComponent(task.attachmentPreview.id)}/content`}
                alt=""
                className="size-11 shrink-0 rounded-md border border-border object-cover sm:size-9"
              />
            ) : null}
            {task.attachmentPreview ? (
              <span className="flex min-w-0 flex-1 flex-col">{taskText}</span>
            ) : (
              taskText
            )}
          </button>
        </div>
      </div>

      <div
        data-slot="task-card-action-row"
        className="flex min-h-11 w-full min-w-0 items-start gap-0.5 sm:min-h-9"
      >
        <span
          data-slot="task-card-actions"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-0"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={readOnly || !onToggle}
            data-task-completion
            aria-label={`${task.completed ? "Reopen" : "Complete"}: ${task.title}`}
            className={cn("text-muted-foreground", task.completed && "hover:text-success")}
            onClick={
              onToggle
                ? (event) => {
                    const bounds = event.currentTarget.getBoundingClientRect();
                    void onToggle(task, {
                      x: bounds.left + bounds.width / 2,
                      y: bounds.top + bounds.height / 2
                    });
                  }
                : undefined
            }
          >
            <span
              data-task-completion-state={task.completed ? "completed" : "active"}
              className={cn(
                "grid size-5 place-items-center rounded-full",
                task.completed && "bg-success text-background"
              )}
            >
              <CheckIcon className={cn(task.completed && "!size-3.5 stroke-[3]")} />
            </span>
          </Button>
          {statusControl ? (
            <span data-task-card-property-control="status" className="inline-flex min-w-0">
              {statusControl}
            </span>
          ) : task.status ? (
            <span className="inline-flex items-center gap-1.5 px-2 text-[0.6875rem] text-muted-foreground">
              <TaskStatusIndicator colorToken={task.status.colorToken} />
              {task.status.name}
            </span>
          ) : null}
          {priorityControl || task.priority !== "none" ? (
            <span
              data-task-card-optional-control="priority"
              data-assigned={task.priority !== "none"}
              className={cn(
                "inline-flex items-center",
                task.priority === "none" && taskCardUnsetControlClassName
              )}
            >
              {priorityControl ?? (
                <TaskPriorityIndicator priority={task.priority} className="text-muted-foreground" />
              )}
            </span>
          ) : null}
          {!task.plannedMinutes ? (
            <span
              data-task-card-optional-control="duration"
              data-assigned="false"
              className={cn("inline-flex items-center", taskCardUnsetControlClassName)}
            >
              {durationControl}
            </span>
          ) : null}
          {listControl ? (
            <span
              data-task-card-optional-control="list"
              data-assigned={Boolean(task.listName)}
              className={cn("inline-flex min-w-0", !task.listName && taskCardUnsetControlClassName)}
            >
              {listControl}
            </span>
          ) : task.listName ? (
            <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
              <TaskListIcon
                icon={task.listIcon}
                colorToken={task.listColorToken}
                className="size-3"
              />
              {task.listName}
            </span>
          ) : null}
          <span
            data-task-card-optional-control="due"
            data-assigned={Boolean(task.dueLabel)}
            className={cn(
              "inline-flex items-center",
              !task.dueLabel && taskCardUnsetControlClassName
            )}
          >
            {dueControl ??
              (task.dueLabel ? (
                <span
                  role="img"
                  aria-label={`${task.dueState === "overdue" ? "Overdue" : task.dueState === "today" ? "Due today" : "Due"}: ${task.dueLabel}`}
                  className={cn(
                    "inline-flex items-center gap-1 text-[0.6875rem]",
                    task.dueState === "overdue"
                      ? "text-error-foreground"
                      : task.dueState === "today"
                        ? "text-warning-foreground"
                        : "text-muted-foreground"
                  )}
                >
                  <CalendarClockIcon className="size-3" aria-hidden="true" />
                  <span aria-hidden="true">{task.dueLabel}</span>
                </span>
              ) : null)}
          </span>
          {labelControl ? (
            <span
              data-task-card-optional-control="labels"
              data-assigned={Boolean(task.labels?.length)}
              className={cn(
                "inline-flex min-w-0",
                !task.labels?.length && taskCardUnsetControlClassName
              )}
            >
              {labelControl}
            </span>
          ) : null}
          {task.recurrenceStatus && recurrenceControl ? (
            <span data-task-card-property-control="recurrence" className="inline-flex">
              {recurrenceControl}
            </span>
          ) : task.recurrenceStatus ? (
            <span
              role="img"
              aria-label={recurrenceLabel ?? undefined}
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
            >
              <Repeat2Icon className="size-4" aria-hidden="true" />
              {task.recurrenceStatus === "paused" ? <span aria-hidden="true">Paused</span> : null}
            </span>
          ) : null}
          {task.reminderLabel ? (
            <span
              role="img"
              aria-label={
                task.reminderStatus === "suspended"
                  ? `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}. Notifications paused`
                  : `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}`
              }
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
            >
              <BellIcon className="size-3" aria-hidden="true" />
              <span aria-hidden="true">
                {task.reminderLabel}
                {task.reminderStatus === "suspended" ? " · Paused" : ""}
              </span>
            </span>
          ) : null}
          {task.checklistProgress && checklistControl ? (
            <span data-task-card-property-control="checklist" className="inline-flex">
              {checklistControl}
            </span>
          ) : task.checklistProgress ? (
            <span
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.checklistProgress.completed} of ${task.checklistProgress.total} checklist items complete`}
            >
              <ListChecksIcon className="size-3" aria-hidden="true" />
              {task.checklistProgress.completed}/{task.checklistProgress.total}
            </span>
          ) : null}
          {task.origin ? <TaskOriginLink origin={task.origin} taskTitle={task.title} /> : null}
          {!labelControl
            ? task.labels?.slice(0, 2).map((label, index) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
                >
                  <LabelColorIcon colorToken={task.labelColorTokens?.[index] ?? "stone"} />
                  {label}
                </span>
              ))
            : null}
          {!labelControl && (task.labels?.length ?? 0) > 2 ? (
            <span
              className="text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.labels!.length - 2} more labels`}
            >
              +{task.labels!.length - 2}
            </span>
          ) : null}
          {task.rolloverCount > 0 ? (
            <span
              data-slot="task-card-rollover-count"
              role="img"
              aria-label={rolloverLabel}
              className="relative inline-grid size-5 shrink-0 place-items-center self-center opacity-100 text-muted-foreground"
            >
              <RotateCcwIcon className="absolute inset-0 size-5 stroke-[1.5]" aria-hidden="true" />
              <span
                data-slot="task-card-rollover-value"
                aria-hidden="true"
                className={cn(
                  "relative z-10 pt-px font-semibold leading-none tabular-nums",
                  rolloverValueClassName
                )}
              >
                {task.rolloverCount}
              </span>
            </span>
          ) : null}
        </span>

        {planningControl ? (
          <div data-slot="task-card-planning-control" data-no-day-swipe className="shrink-0">
            {planningControl}
          </div>
        ) : null}
      </div>
    </article>
  );
}

export { formatTaskStartTime, TaskCard, getTaskMetadata, taskCardSurfaceClassName };
