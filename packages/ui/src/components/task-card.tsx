"use client";

import { Clock3Icon, GripVerticalIcon, RotateCcwIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { Badge } from "./badge";
import { Button } from "./button";
import { Checkbox } from "./checkbox";

export type TaskPriority = "none" | "low" | "medium" | "high";

export type TaskCardTask = {
  id: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  priority: TaskPriority;
  completed: boolean;
  rolloverCount: number;
};

export type TaskCardProps = {
  task: TaskCardTask;
  onToggle?: (task: TaskCardTask) => void | Promise<void>;
  onEdit?: (task: TaskCardTask) => void;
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

const priorityClasses: Record<Exclude<TaskPriority, "none">, string> = {
  low: "border-sky-200 bg-sky-50 text-sky-700",
  medium: "border-amber-200 bg-amber-50 text-amber-800",
  high: "border-rose-200 bg-rose-50 text-rose-700"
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
  return values;
}

function TaskCard({
  task,
  onToggle,
  onEdit,
  planningControl,
  dragHandleProps,
  dragHandleRef,
  selected = false,
  readOnly = false,
  className
}: TaskCardProps) {
  const { className: dragHandleClassName, ...handleProps } = dragHandleProps ?? {};
  const hasDragHandle = dragHandleProps !== undefined;

  return (
    <article
      data-slot="task-card"
      data-completed={task.completed || undefined}
      data-selected={selected || undefined}
      className={cn(
        "group relative flex min-h-16 items-start gap-2 rounded-lg border border-border bg-card p-2.5 text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.025)] transition-[border-color,background-color,box-shadow] hover:border-stone-300 motion-reduce:transition-none data-[completed]:bg-muted/50 data-[selected]:border-stone-400 data-[selected]:bg-stone-50 data-[selected]:shadow-[0_0_0_1px_var(--ring)]",
        className
      )}
    >
      <div className="flex size-11 items-center justify-center sm:h-9 sm:w-6">
        <Checkbox
          checked={task.completed}
          disabled={readOnly || !onToggle}
          aria-label={`${task.completed ? "Mark incomplete" : "Complete"}: ${task.title}`}
          onCheckedChange={
            onToggle
              ? () => {
                  void onToggle(task);
                }
              : undefined
          }
        />
      </div>

      <button
        type="button"
        disabled={!onEdit}
        aria-label={`View details for ${task.title}`}
        aria-pressed={onEdit ? selected : undefined}
        onClick={() => onEdit?.(task)}
        className="min-h-11 min-w-0 flex-1 rounded-md px-1 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:min-h-0"
      >
        <span
          className={cn(
            "block truncate text-sm font-medium leading-5",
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
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {task.plannedMinutes ? (
            <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
              <Clock3Icon className="size-3" aria-hidden="true" />
              {task.plannedMinutes}m
            </span>
          ) : null}
          {task.priority !== "none" ? (
            <Badge
              variant="outline"
              className={cn("h-5 px-1.5 text-[0.625rem]", priorityClasses[task.priority])}
            >
              {priorityLabels[task.priority]}
            </Badge>
          ) : null}
          {task.rolloverCount > 0 ? (
            <span
              className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground"
              aria-label={`${task.rolloverCount} rollovers`}
            >
              <RotateCcwIcon className="size-3" aria-hidden="true" />
              {task.rolloverCount}
            </span>
          ) : null}
        </span>
      </button>

      {planningControl ? (
        <div data-slot="task-card-planning-control" className="mt-0.5 shrink-0">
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
          className={cn(
            "mt-0.5 cursor-grab touch-none text-muted-foreground active:cursor-grabbing",
            dragHandleClassName
          )}
        >
          <GripVerticalIcon />
        </Button>
      ) : null}
    </article>
  );
}

export { TaskCard, getTaskMetadata };
