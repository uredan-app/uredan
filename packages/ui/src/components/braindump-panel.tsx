"use client";

import { ChevronDownIcon, InboxIcon, LoaderCircleIcon, PanelLeftCloseIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerSubmitOptions } from "./task-composer";
import type { TaskDayOption } from "./task-day-picker";

export type BraindumpCompletedStatus = "idle" | "loading" | "loaded" | "error";

export type BraindumpPanelProps = {
  id?: string;
  tasks: TaskCardTask[];
  destinationId?: string;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  completedTasks?: TaskCardTask[];
  renderCompletedTask?: (task: TaskCardTask, index: number) => ReactNode;
  completedStatus?: BraindumpCompletedStatus;
  onLoadCompleted?: () => void | Promise<void>;
  children?: ReactNode;
  footer?: ReactNode;
  onAddTask?: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  composerDueOptions?: TaskDayOption[];
  onClose?: () => void;
  readOnly?: boolean;
  className?: string;
};

function getBraindumpCountLabel(count: number): string {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

function BraindumpPanel({
  id,
  tasks,
  destinationId = "braindump",
  renderTask,
  completedTasks = [],
  renderCompletedTask,
  completedStatus = "loaded",
  onLoadCompleted,
  children,
  footer,
  onAddTask,
  composerDueOptions,
  onClose,
  readOnly = false,
  className
}: BraindumpPanelProps) {
  const [completedOpen, setCompletedOpen] = useState(false);
  const taskContent =
    children ??
    tasks.map((task, index) =>
      renderTask ? renderTask(task, index) : <TaskCard key={task.id} task={task} readOnly />
    );
  const completedContent = completedTasks.map((task, index) =>
    renderCompletedTask ? (
      renderCompletedTask(task, index)
    ) : (
      <TaskCard key={task.id} task={task} readOnly />
    )
  );

  function toggleCompleted() {
    const nextOpen = !completedOpen;
    setCompletedOpen(nextOpen);
    if (nextOpen && (completedStatus === "idle" || completedStatus === "error")) {
      void onLoadCompleted?.();
    }
  }

  return (
    <aside
      id={id}
      data-slot="braindump-panel"
      aria-label="Braindump"
      className={cn(
        "flex min-h-0 w-full min-w-0 flex-col bg-transparent md:min-w-72 md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl",
        className
      )}
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <InboxIcon
            data-braindump-panel-icon
            aria-hidden="true"
            className="mt-0.5 hidden size-4 shrink-0 text-muted-foreground md:block"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Braindump</h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {getBraindumpCountLabel(tasks.length)} · plan them when ready
            </p>
          </div>
        </div>
        {onClose ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Collapse Braindump"
            onClick={onClose}
          >
            <PanelLeftCloseIcon />
          </Button>
        ) : null}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
        {onAddTask ? (
          <TaskComposer
            destinationId={destinationId}
            destinationLabel="Braindump"
            onSubmit={onAddTask}
            dueOptions={composerDueOptions}
            placeholder="Add a thought"
            readOnly={readOnly}
          />
        ) : null}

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

        {footer ? (
          <footer className="mt-auto border-t border-border p-1 pt-2">{footer}</footer>
        ) : null}

        <section
          className="mt-auto border-t border-border pt-1"
          aria-label="Completed Braindump tasks"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-between text-muted-foreground"
            aria-expanded={completedOpen}
            onClick={toggleCompleted}
          >
            {completedStatus === "loaded" ? `Completed, ${completedTasks.length}` : "Completed"}
            <ChevronDownIcon
              className={cn(
                "transition-transform motion-reduce:transition-none",
                completedOpen && "rotate-180"
              )}
              aria-hidden="true"
            />
          </Button>
          {completedOpen ? (
            <div className="grid gap-2 px-0.5 pb-1 pt-1">
              {completedStatus === "loading" ? (
                <p
                  role="status"
                  className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"
                >
                  <LoaderCircleIcon
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  Loading completed thoughts…
                </p>
              ) : completedStatus === "error" ? (
                <div className="space-y-2 px-2 py-2">
                  <p role="alert" className="text-xs text-error-foreground">
                    Completed thoughts could not be loaded.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void onLoadCompleted?.()}
                  >
                    Retry
                  </Button>
                </div>
              ) : completedTasks.length > 0 ? (
                completedContent
              ) : (
                <p className="px-2 py-3 text-xs text-muted-foreground">
                  No completed thoughts yet.
                </p>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </aside>
  );
}

export { BraindumpPanel, getBraindumpCountLabel };
