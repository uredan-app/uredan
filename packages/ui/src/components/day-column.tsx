"use client";

import { CalendarPlusIcon, PlusIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { cn } from "../lib/utils";
import { Badge } from "./badge";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { Input } from "./input";
import { TaskCard, type TaskCardTask } from "./task-card";

export type DayColumnProps = {
  dateLabel: string;
  dateDescription?: string;
  tasks: TaskCardTask[];
  remainingMinutes?: number;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  children?: ReactNode;
  onAddTask?: (title: string) => void | Promise<void>;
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
  dateDescription,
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
  const inputId = useId();
  const [title, setTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !onAddTask || readOnly) return;

    setSubmitting(true);
    try {
      await onAddTask(trimmedTitle);
      setTitle("");
    } catch {
      // The consumer owns error feedback; keep the title available for retry.
      return;
    } finally {
      setSubmitting(false);
    }
  }

  const taskContent =
    children ??
    tasks.map((task, index) =>
      renderTask ? renderTask(task, index) : <TaskCard key={task.id} task={task} readOnly />
    );

  return (
    <section
      data-slot="day-column"
      aria-label={`${dateLabel} tasks`}
      className={cn(
        "flex min-h-[30rem] w-full min-w-0 flex-col rounded-xl border border-border bg-stone-50/70 sm:min-w-72",
        isToday && "border-stone-300 bg-background",
        className
      )}
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold">{dateLabel}</h2>
            {isToday ? <Badge variant="secondary">Today</Badge> : null}
          </div>
          {dateDescription ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{dateDescription}</p>
          ) : null}
        </div>
        <span
          className="shrink-0 text-xs tabular-nums text-muted-foreground"
          aria-label={`${remainingMinutes} remaining planned minutes`}
        >
          {remainingMinutes}m
        </span>
      </header>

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

      {onAddTask ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex items-center gap-2 border-t border-border p-2.5"
        >
          <label htmlFor={inputId} className="sr-only">
            Add task to {dateLabel}
          </label>
          <Input
            id={inputId}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            placeholder="Add a task"
            disabled={readOnly || submitting}
            className="border-transparent bg-transparent shadow-none focus-visible:bg-background"
          />
          <Button
            type="submit"
            size="icon-sm"
            variant="ghost"
            disabled={readOnly || submitting || !title.trim()}
            aria-label={`Add task to ${dateLabel}`}
          >
            <PlusIcon />
          </Button>
        </form>
      ) : null}
    </section>
  );
}

export { DayColumn, calculateRemainingMinutes };
