"use client";

import { InboxIcon, PanelRightCloseIcon } from "lucide-react";
import { type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerSubmitOptions } from "./task-composer";

export type BraindumpPanelProps = {
  tasks: TaskCardTask[];
  destinationId?: string;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onAddTask?: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  onClose?: () => void;
  readOnly?: boolean;
  className?: string;
};

function getBraindumpCountLabel(count: number): string {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

function BraindumpPanel({
  tasks,
  destinationId = "braindump",
  renderTask,
  children,
  footer,
  onAddTask,
  onClose,
  readOnly = false,
  className
}: BraindumpPanelProps) {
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

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
        {onAddTask ? (
          <TaskComposer
            destinationId={destinationId}
            destinationLabel="Braindump"
            onSubmit={onAddTask}
            placeholder="Capture anything"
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
      </div>
    </aside>
  );
}

export { BraindumpPanel, getBraindumpCountLabel };
