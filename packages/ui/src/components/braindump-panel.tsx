"use client";

import { ChevronDownIcon, InboxIcon, LoaderCircleIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { SidePanel } from "./side-panel";
import { TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerListOption, type TaskComposerProps } from "./task-composer";
import type { TaskDayOption } from "./task-day-picker";
import type { TaskLabelOption } from "./task-label-picker";
import { TaskList } from "./task-list";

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
  sourceNavigation?: ReactNode;
  headerAction?: ReactNode;
  onAddTask?: TaskComposerProps["onSubmit"];
  composerDueOptions?: TaskDayOption[];
  composerListOptions?: TaskComposerListOption[];
  composerLabelOptions?: TaskLabelOption[];
  composerLabelsLoading?: boolean;
  composerMetadataOffline?: boolean;
  composerListLabelsOffline?: boolean;
  composerAttachmentsOffline?: boolean;
  /**
   * While offline, the composer keeps chosen files on this device to upload later instead of
   * blocking them (ADR 0056). Pass it only once queued attachments are accepted.
   */
  composerAttachmentsSavedOnDevice?: boolean;
  composerValue?: TaskComposerProps["value"];
  onComposerDraftChange?: TaskComposerProps["onDraftChange"];
  composerOperation?: TaskComposerProps["operation"];
  onComposerOperationChange?: TaskComposerProps["onOperationChange"];
  composerDraftStorageError?: TaskComposerProps["draftStorageError"];
  onClose?: () => void;
  readOnly?: boolean;
  className?: string;
  contentClassName?: string;
};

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
  sourceNavigation,
  headerAction,
  onAddTask,
  composerDueOptions,
  composerListOptions,
  composerLabelOptions,
  composerLabelsLoading,
  composerMetadataOffline,
  composerListLabelsOffline,
  composerAttachmentsOffline,
  composerAttachmentsSavedOnDevice,
  composerValue,
  onComposerDraftChange,
  composerOperation,
  onComposerOperationChange,
  composerDraftStorageError,
  onClose,
  readOnly = false,
  className,
  contentClassName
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
    <SidePanel
      id={id}
      data-panel-kind="braindump"
      ariaLabel="Braindump"
      side="left"
      heading="Braindump"
      icon={<InboxIcon data-braindump-panel-icon />}
      topNavigation={sourceNavigation}
      headerAction={headerAction}
      closeLabel="Collapse Braindump"
      onClose={onClose}
      showHeader={!sourceNavigation}
      surface="responsive"
      className={cn("md:min-w-72", className)}
      headerClassName="min-h-11 py-1.5"
      contentId={id ? `${id}-content` : undefined}
      contentClassName={cn("scroll-fade gap-2 overflow-y-auto", contentClassName ?? "p-2.5")}
    >
      {onAddTask ? (
        <TaskComposer
          destinationId={destinationId}
          destinationLabel="Braindump"
          onSubmit={onAddTask}
          dueOptions={composerDueOptions}
          listOptions={composerListOptions}
          labelOptions={composerLabelOptions}
          labelsLoading={composerLabelsLoading}
          metadataOffline={composerMetadataOffline}
          listLabelsOffline={composerListLabelsOffline}
          attachmentsOffline={composerAttachmentsOffline}
          attachmentsSavedOnDevice={composerAttachmentsSavedOnDevice}
          value={composerValue}
          onDraftChange={onComposerDraftChange}
          operation={composerOperation}
          onOperationChange={onComposerOperationChange}
          draftStorageError={composerDraftStorageError}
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
        <TaskList>{taskContent}</TaskList>
      )}

      {footer ? (
        <footer className="mt-auto border-t border-border p-1 pt-2">{footer}</footer>
      ) : null}

      <section className="mt-auto pt-1" aria-label="Completed Braindump tasks">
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
          completedStatus === "loading" ? (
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
            <TaskList className="px-0.5 pb-1 pt-1">{completedContent}</TaskList>
          ) : (
            <p className="px-2 py-3 text-xs text-muted-foreground">No completed thoughts yet.</p>
          )
        ) : null}
      </section>
    </SidePanel>
  );
}

export { BraindumpPanel };
