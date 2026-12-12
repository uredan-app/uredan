"use client";

import { CalendarPlusIcon, ChevronDownIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import {
  DayTimeBreakdown,
  type DayTimeBreakdownItem,
  type DayTimeBreakdownProps
} from "./day-time-breakdown";
import { EmptyState } from "./empty-state";
import {
  PlannedRepeatTaskCard,
  type PlannedRepeatPreview,
  TaskCard,
  type TaskCardTask
} from "./task-card";
import { TaskComposer, type TaskComposerListOption, type TaskComposerProps } from "./task-composer";
import type { TaskDayOption } from "./task-day-picker";
import type { TaskLabelOption } from "./task-label-picker";
import { TaskList } from "./task-list";

export type DayColumnProps = {
  dateLabel: string;
  dateSubLabel?: string;
  dateAccessibleLabel?: string;
  destinationId?: string;
  tasks: TaskCardTask[];
  remainingMinutes?: number | null;
  timeBreakdownItems?: readonly DayTimeBreakdownItem[];
  dailyCapacityMinutes?: number;
  planningAction?: DayTimeBreakdownProps["planningAction"];
  headerAction?: ReactNode;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  plannedRepeatPreviews?: PlannedRepeatPreview[];
  onDismissPlannedRepeat?: (preview: PlannedRepeatPreview) => void | Promise<void>;
  plannedRepeatDismissDisabled?: boolean;
  plannedRepeatDismissDisabledReason?: string;
  plannedRepeatPendingKeys?: ReadonlySet<string>;
  calendarEvents?: ReactNode;
  /** One quiet, optional notice shown above the day's events and tasks. */
  notice?: ReactNode;
  children?: ReactNode;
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
  emptyTitle?: string;
  emptyDescription?: string;
  readOnly?: boolean;
  isToday?: boolean;
  isPast?: boolean;
  onSwipePrevious?: () => void;
  onSwipeNext?: () => void;
  className?: string;
};

type SwipeOrigin = {
  pointerId: number;
  x: number;
  y: number;
};

const DAY_SWIPE_DISTANCE = 56;
const DAY_SWIPE_INTERACTIVE_SELECTOR =
  'a, button, input, textarea, select, [role="button"], [data-task-id], [data-slot="task-card"], [data-slot="task-composer"], [data-no-day-swipe]';

function calculateRemainingMinutes(tasks: TaskCardTask[]): number {
  return tasks.reduce(
    (total, task) => (task.completed ? total : total + (task.plannedMinutes ?? 0)),
    0
  );
}

function calculatePlannedRepeatMinutes(previews: PlannedRepeatPreview[]): number {
  return previews.reduce((total, preview) => total + (preview.plannedMinutes ?? 0), 0);
}

function DayColumn({
  dateLabel,
  dateSubLabel,
  dateAccessibleLabel = dateLabel,
  destinationId = dateLabel,
  tasks,
  remainingMinutes,
  timeBreakdownItems,
  dailyCapacityMinutes,
  planningAction,
  headerAction,
  renderTask,
  plannedRepeatPreviews = [],
  onDismissPlannedRepeat,
  plannedRepeatDismissDisabled = false,
  plannedRepeatDismissDisabledReason,
  plannedRepeatPendingKeys,
  calendarEvents,
  notice,
  children,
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
  emptyTitle,
  emptyDescription,
  readOnly = false,
  isToday = false,
  isPast = false,
  onSwipePrevious,
  onSwipeNext,
  className
}: DayColumnProps) {
  const swipeOriginRef = useRef<SwipeOrigin | null>(null);
  const swipeEnabled = Boolean(onSwipePrevious || onSwipeNext);
  const [completedOpen, setCompletedOpen] = useState(isPast);
  const resolvedRemainingMinutes =
    remainingMinutes === undefined
      ? calculateRemainingMinutes(tasks) + calculatePlannedRepeatMinutes(plannedRepeatPreviews)
      : remainingMinutes;
  const resolvedTimeBreakdownItems = timeBreakdownItems ?? [
    ...tasks.map((task) => ({
      plannedMinutes: task.plannedMinutes,
      completed: task.completed,
      priority: task.priority,
      listName: task.listName,
      labels: task.labels?.map((name, index) => {
        const colorToken = task.labelColorTokens?.[index];
        return colorToken ? { name, colorToken } : { name };
      })
    })),
    ...plannedRepeatPreviews.map((preview) => ({
      plannedMinutes: preview.plannedMinutes,
      completed: false,
      priority: preview.priority,
      listName: preview.listName,
      labels: preview.labels
    }))
  ];
  const activeTasks = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => !task.completed);
  const completedTasks = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => task.completed);
  const showPlannedTime =
    resolvedRemainingMinutes === null ||
    resolvedRemainingMinutes > 0 ||
    !isPast ||
    resolvedTimeBreakdownItems.length > 0;
  const renderEntry = ({ task, index }: { task: TaskCardTask; index: number }) =>
    renderTask ? (
      renderTask(task, index)
    ) : (
      <TaskCard key={task.id} task={task} readOnly deemphasized={isPast} />
    );
  const taskContent =
    children ??
    (completedTasks.length > 0 ? (
      <>
        {activeTasks.map(renderEntry)}
        <div className="mt-1 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-between text-muted-foreground"
            aria-expanded={completedOpen}
            onClick={() => setCompletedOpen((current) => !current)}
          >
            Completed, {completedTasks.length}
            <ChevronDownIcon
              className={cn(
                "transition-transform motion-reduce:transition-none",
                completedOpen && "rotate-180"
              )}
              aria-hidden="true"
            />
          </Button>
          {completedOpen ? (
            <TaskList className="mt-1">{completedTasks.map(renderEntry)}</TaskList>
          ) : null}
        </div>
      </>
    ) : (
      activeTasks.map(renderEntry)
    ));

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    const target = event.target instanceof Element ? event.target : null;
    if (
      !swipeEnabled ||
      event.pointerType !== "touch" ||
      !event.isPrimary ||
      target?.closest(DAY_SWIPE_INTERACTIVE_SELECTOR)
    ) {
      swipeOriginRef.current = null;
      return;
    }

    swipeOriginRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY
    };
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const origin = swipeOriginRef.current;
    swipeOriginRef.current = null;
    if (!origin || origin.pointerId !== event.pointerId) return;

    const horizontalDistance = event.clientX - origin.x;
    const verticalDistance = event.clientY - origin.y;
    if (
      Math.abs(horizontalDistance) < DAY_SWIPE_DISTANCE ||
      Math.abs(horizontalDistance) <= Math.abs(verticalDistance)
    ) {
      return;
    }

    if (horizontalDistance < 0) {
      onSwipeNext?.();
    } else {
      onSwipePrevious?.();
    }
  }

  return (
    <section
      data-slot="day-column"
      data-today={isToday || undefined}
      data-past={isPast || undefined}
      data-swipe-navigation={swipeEnabled || undefined}
      aria-label={`${dateAccessibleLabel} tasks`}
      tabIndex={-1}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeOriginRef.current = null;
      }}
      className={cn(
        "flex min-h-[30rem] w-full min-w-0 flex-col rounded-lg bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-72",
        swipeEnabled && "touch-pan-y",
        className
      )}
    >
      <header
        data-slot="day-column-header"
        className="hidden min-h-12 items-center justify-between gap-3 px-1 py-1.5 md:flex"
      >
        <div className="hidden min-w-0 md:block">
          <h2 className="truncate text-sm font-semibold">{dateLabel}</h2>
          {dateSubLabel ? (
            <p className="truncate text-xs leading-4 text-muted-foreground">{dateSubLabel}</p>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {headerAction ? (
            <div
              data-slot="day-column-header-action"
              className="transition-opacity motion-reduce:transition-none"
            >
              {headerAction}
            </div>
          ) : null}
          {showPlannedTime ? (
            <span data-slot="day-column-planned-time" className="hidden md:inline-flex">
              <DayTimeBreakdown
                dateLabel={dateAccessibleLabel}
                items={resolvedTimeBreakdownItems}
                totalMinutes={resolvedRemainingMinutes}
                dailyCapacityMinutes={dailyCapacityMinutes}
                planningAction={planningAction}
                triggerClassName="min-h-8 px-1 text-xs text-muted-foreground"
                unavailableClassName="min-h-8 px-1 text-xs text-muted-foreground"
              />
            </span>
          ) : null}
        </div>
      </header>

      <div
        data-slot="day-column-content"
        className="flex flex-1 flex-col gap-2 px-1 py-2 md:min-h-0 md:scroll-fade md:overflow-y-auto"
      >
        {onAddTask ? (
          <TaskComposer
            destinationId={destinationId}
            destinationLabel={dateAccessibleLabel}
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
            placeholder="Add a task"
            readOnly={readOnly}
            className={cn(
              isPast &&
                "opacity-70 transition-opacity hover:opacity-100 focus-within:opacity-100 motion-reduce:transition-none"
            )}
          />
        ) : null}

        {notice ? <div data-slot="day-column-notice">{notice}</div> : null}

        {calendarEvents ? (
          <div data-slot="calendar-event-cards" className="grid gap-1.5">
            {calendarEvents}
          </div>
        ) : null}

        {tasks.length === 0 &&
        !children &&
        !calendarEvents &&
        plannedRepeatPreviews.length === 0 ? (
          emptyTitle ? (
            <EmptyState
              compact
              icon={<CalendarPlusIcon />}
              title={emptyTitle}
              description={emptyDescription}
              className="my-auto"
            />
          ) : null
        ) : tasks.length > 0 || children || plannedRepeatPreviews.length > 0 ? (
          <TaskList>
            {taskContent}
            {plannedRepeatPreviews.map((preview) => (
              <PlannedRepeatTaskCard
                key={preview.key}
                preview={preview}
                onDismiss={onDismissPlannedRepeat}
                dismissDisabled={plannedRepeatDismissDisabled}
                dismissDisabledReason={plannedRepeatDismissDisabledReason}
                dismissPending={plannedRepeatPendingKeys?.has(preview.key)}
              />
            ))}
          </TaskList>
        ) : null}
      </div>
    </section>
  );
}

export { DayColumn, calculatePlannedRepeatMinutes, calculateRemainingMinutes };
