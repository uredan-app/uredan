"use client";

import { CalendarPlusIcon } from "lucide-react";
import { type ReactNode } from "react";

import { cn } from "../lib/utils";
import { EmptyState } from "./empty-state";
import { TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerSubmitOptions } from "./task-composer";

export type DayColumnProps = {
  dateLabel: string;
  dateAccessibleLabel?: string;
  destinationId?: string;
  tasks: TaskCardTask[];
  remainingMinutes?: number;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  children?: ReactNode;
  onAddTask?: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  emptyTitle?: string;
  emptyDescription?: string;
  readOnly?: boolean;
  isToday?: boolean;
  className?: string;
};

function calculateRemainingMinutes(tasks: TaskCardTask[]): number {
  return tasks.reduce(
    (total, task) => (task.completed ? total : total + (task.plannedMinutes ?? 0)),
    0
  );
}

function DayColumn({
  dateLabel,
  dateAccessibleLabel = dateLabel,
  destinationId = dateLabel,
  tasks,
  remainingMinutes = calculateRemainingMinutes(tasks),
  renderTask,
  children,
  onAddTask,
  emptyTitle = "A clear day",
  emptyDescription = "Add a task or move one here from your Braindump.",
  readOnly = false,
  isToday = false,
  className
}: DayColumnProps) {
  const taskContent =
    children ??
    tasks.map((task, index) =>
      renderTask ? renderTask(task, index) : <TaskCard key={task.id} task={task} readOnly />
    );

  return (
    <section
      data-slot="day-column"
      aria-label={`${dateAccessibleLabel} tasks`}
      className={cn(
        "flex min-h-[30rem] w-full min-w-0 flex-col rounded-xl border border-border bg-stone-50/70 sm:min-w-72",
        isToday && "border-stone-300 bg-background",
        className
      )}
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{dateLabel}</h2>
        </div>
        <span
          className="shrink-0 text-xs tabular-nums text-muted-foreground"
          aria-label={`${remainingMinutes} remaining planned minutes`}
        >
          {remainingMinutes}m
        </span>
      </header>

      {onAddTask ? (
        <TaskComposer
          destinationId={destinationId}
          destinationLabel={dateAccessibleLabel}
          onSubmit={onAddTask}
          readOnly={readOnly}
          className="border-b border-border p-2.5"
        />
      ) : null}

      <div className="flex flex-1 flex-col gap-2 p-2.5">
        {tasks.length === 0 && !children ? (
          <EmptyState
            compact
            icon={<CalendarPlusIcon />}
            title={emptyTitle}
            description={emptyDescription}
            className="my-auto"
          />
        ) : (
          taskContent
        )}
      </div>
    </section>
  );
}

export { DayColumn, calculateRemainingMinutes };
