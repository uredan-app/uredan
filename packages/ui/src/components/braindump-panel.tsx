"use client";

import { InboxIcon, PanelRightCloseIcon, PlusIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { Input } from "./input";
import { TaskCard, type TaskCardTask } from "./task-card";

export type BraindumpPanelProps = {
  tasks: TaskCardTask[];
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  children?: ReactNode;
  onAddTask?: (title: string) => void | Promise<void>;
  onClose?: () => void;
  readOnly?: boolean;
  className?: string;
};

function getBraindumpCountLabel(count: number): string {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

function BraindumpPanel({
  tasks,
  renderTask,
  children,
  onAddTask,
  onClose,
  readOnly = false,
  className
}: BraindumpPanelProps) {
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
    <aside
      data-slot="braindump-panel"
      aria-label="Braindump"
      className={cn(
        "flex min-h-0 w-full min-w-0 flex-col rounded-xl border border-border bg-background md:min-w-72",
        className
      )}
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Braindump</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {getBraindumpCountLabel(tasks.length)} · plan them when ready
          </p>
        </div>
        {onClose ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Close Braindump"
            onClick={onClose}
          >
            <PanelRightCloseIcon />
          </Button>
        ) : null}
      </header>

      {onAddTask ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex items-center gap-2 border-b border-border p-2.5"
        >
          <label htmlFor={inputId} className="sr-only">
            Add task to Braindump
          </label>
          <Input
            id={inputId}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            placeholder="Capture anything"
            disabled={readOnly || submitting}
            className="bg-stone-50"
          />
          <Button
            type="submit"
            size="icon-sm"
            variant="ghost"
            disabled={readOnly || submitting || !title.trim()}
            aria-label="Add task to Braindump"
          >
            <PlusIcon />
          </Button>
        </form>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
        {tasks.length === 0 && !children ? (
          <EmptyState
            icon={<InboxIcon />}
            title="Your mind is clear"
            description="Capture loose tasks here before deciding which day they belong to."
            className="my-auto"
          />
        ) : (
          taskContent
        )}
      </div>
    </aside>
  );
}

export { BraindumpPanel, getBraindumpCountLabel };
