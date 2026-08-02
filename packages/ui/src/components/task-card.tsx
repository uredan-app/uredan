"use client";

import {
  BellIcon,
  CalendarClockIcon,
  CheckIcon,
  Clock3Icon,
  GripVerticalIcon,
  ListChecksIcon,
  ListIcon,
  Repeat2Icon,
  RotateCcwIcon,
  TagIcon
} from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { TaskPriorityIndicator } from "./task-property-controls";

const taskCardSurfaceClassName =
  "group relative flex min-h-0 flex-col rounded-lg border border-transparent bg-card px-2 pb-0 pt-2 text-card-foreground shadow-sm transition-[border-color,background-color,box-shadow] hover:border-border-strong hover:shadow-md motion-reduce:transition-none";

export type TaskPriority = "none" | "low" | "medium" | "high";

export type TaskCardTask = {
  id: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  priority: TaskPriority;
  completed: boolean;
  rolloverCount: number;
  listName?: string | null;
  dueLabel?: string | null;
  dueState?: "overdue" | "today" | "upcoming" | null;
  checklistProgress?: { completed: number; total: number } | null;
  labels?: string[];
  recurrenceStatus?: "active" | "paused" | null;
  reminderLabel?: string | null;
  reminderStatus?: "scheduled" | "suspended" | null;
  reminderTimeZone?: string | null;
};

export type TaskCardProps = {
  task: TaskCardTask;
  onToggle?: (task: TaskCardTask) => void | Promise<void>;
  onEdit?: (task: TaskCardTask) => void;
  durationControl?: React.ReactNode;
  priorityControl?: React.ReactNode;
  dueControl?: React.ReactNode;
  planningControl?: React.ReactNode;
  dragHandleProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  dragHandleRef?: React.Ref<HTMLButtonElement>;
  selected?: boolean;
  readOnly?: boolean;
  className?: string;
};

const priorityLabels: Record<Exclude<TaskPriority, "none">, string> = {
  low: "Low",
  medium: "Medium",
  high: "High"
};

function getTaskMetadata(task: TaskCardTask): string[] {
  const values: string[] = [];
  if (task.plannedMinutes) {
    values.push(`${task.plannedMinutes} min`);
  }
  if (task.priority !== "none") {
    values.push(`${priorityLabels[task.priority]} priority`);
  }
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
  return values;
}

function TaskCard({
  task,
  onToggle,
  onEdit,
  durationControl,
  priorityControl,
  dueControl,
  planningControl,
  dragHandleProps,
  dragHandleRef,
  selected = false,
  readOnly = false,
  className
}: TaskCardProps) {
  const { className: dragHandleClassName, ...handleProps } = dragHandleProps ?? {};
  const hasDragHandle = dragHandleProps !== undefined;
  const recurrenceLabel =
    task.recurrenceStatus === "paused"
      ? "Repeating task, paused"
      : task.recurrenceStatus === "active"
        ? "Repeating task"
        : null;

  return (
    <article
      data-slot="task-card"
      data-completed={task.completed || undefined}
      data-selected={selected || undefined}
      className={cn(
        taskCardSurfaceClassName,
        "data-[completed]:bg-muted/50 data-[selected]:border-border-strong data-[selected]:bg-accent data-[selected]:shadow-[0_0_0_1px_var(--ring)]",
        className
      )}
    >
      <button
        type="button"
        disabled={!onEdit}
        aria-label={`View details for ${task.title}${recurrenceLabel ? `. ${recurrenceLabel}` : ""}`}
        aria-pressed={onEdit ? selected : undefined}
        onClick={() => onEdit?.(task)}
        className="flex min-h-11 w-full min-w-0 flex-col justify-end rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:min-h-9"
      >
        <span
          className={cn(
            "block truncate text-[0.9375rem] font-semibold leading-5",
            task.completed && "text-muted-foreground line-through"
          )}
        >
          {task.title}
        </span>
        {task.notes ? (
          <span className="mt-0.5 block truncate text-xs leading-4 text-muted-foreground">
            {task.notes}
          </span>
        ) : null}
      </button>

      <div className="flex min-h-11 w-full min-w-0 items-center gap-0.5 sm:min-h-9">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={readOnly || !onToggle}
          data-task-completion
          aria-label={`${task.completed ? "Reopen" : "Complete"}: ${task.title}`}
          className="gap-1 px-1 text-xs text-muted-foreground"
          onClick={
            onToggle
              ? () => {
                  void onToggle(task);
                }
              : undefined
          }
        >
          {task.completed ? <RotateCcwIcon /> : <CheckIcon />}
          {task.completed ? "Reopen" : "Complete"}
        </Button>

        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-0">
          {priorityControl ?? <TaskPriorityIndicator priority={task.priority} />}
          <span
            data-task-card-optional-control="duration"
            data-assigned={Boolean(task.plannedMinutes) || undefined}
            className={cn(
              "inline-flex items-center transition-opacity motion-reduce:transition-none",
              !task.plannedMinutes &&
                "md:pointer-events-none md:opacity-0 md:focus-within:pointer-events-auto md:focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
            )}
          >
            {durationControl ??
              (task.plannedMinutes ? (
                <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                  <Clock3Icon className="size-3" aria-hidden="true" />
                  {task.plannedMinutes}m
                </span>
              ) : null)}
          </span>
          {task.rolloverCount > 0 ? (
            <span
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.rolloverCount} rollovers`}
            >
              <RotateCcwIcon className="size-3" aria-hidden="true" />
              {task.rolloverCount}
            </span>
          ) : null}
          {task.listName ? (
            <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
              <ListIcon className="size-3" aria-hidden="true" />
              {task.listName}
            </span>
          ) : null}
          <span
            data-task-card-optional-control="due"
            data-assigned={Boolean(task.dueLabel) || undefined}
            className={cn(
              "inline-flex items-center transition-opacity motion-reduce:transition-none",
              !task.dueLabel &&
                "md:pointer-events-none md:opacity-0 md:focus-within:pointer-events-auto md:focus-within:opacity-100 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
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
          {task.recurrenceStatus ? (
            <span
              role="img"
              aria-label={recurrenceLabel ?? undefined}
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
            >
              <Repeat2Icon className="size-3" aria-hidden="true" />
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
          {task.checklistProgress ? (
            <span
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.checklistProgress.completed} of ${task.checklistProgress.total} checklist items complete`}
            >
              <ListChecksIcon className="size-3" aria-hidden="true" />
              {task.checklistProgress.completed}/{task.checklistProgress.total}
            </span>
          ) : null}
          {task.labels?.slice(0, 2).map((label) => (
            <span
              key={label}
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
            >
              <TagIcon className="size-3" aria-hidden="true" />
              {label}
            </span>
          ))}
          {(task.labels?.length ?? 0) > 2 ? (
            <span
              className="text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.labels!.length - 2} more labels`}
            >
              +{task.labels!.length - 2}
            </span>
          ) : null}
        </span>

        {planningControl ? (
          <div data-slot="task-card-planning-control" data-no-day-swipe className="shrink-0">
            {planningControl}
          </div>
        ) : null}

        {hasDragHandle ? (
          <Button
            {...handleProps}
            ref={dragHandleRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={readOnly || handleProps.disabled}
            aria-label={handleProps["aria-label"] ?? `Reorder ${task.title}`}
            data-no-day-swipe
            className={cn(
              "shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing",
              dragHandleClassName
            )}
          >
            <GripVerticalIcon />
          </Button>
        ) : null}
      </div>
    </article>
  );
}

export { TaskCard, getTaskMetadata, taskCardSurfaceClassName };
