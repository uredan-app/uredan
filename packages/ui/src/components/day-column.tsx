"use client";

import {
  BellIcon,
  CalendarPlusIcon,
  ChevronDownIcon,
  Clock3Icon,
  ListChecksIcon,
  Repeat2Icon
} from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { DayTimeBreakdown, type DayTimeBreakdownItem } from "./day-time-breakdown";
import { EmptyState } from "./empty-state";
import { taskCardSurfaceClassName, TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerListOption, type TaskComposerProps } from "./task-composer";
import type { TaskDayOption } from "./task-day-picker";
import {
  LabelColorIcon,
  type TaskLabelColorToken,
  type TaskLabelOption
} from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TaskList } from "./task-list";
import { formatPlannedDuration, TaskPriorityIndicator } from "./task-property-controls";

export type PlannedRepeatPreview = {
  key: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  priority: TaskCardTask["priority"];
  listName?: string | null;
  listIcon?: TaskListIconName | null;
  listColorToken?: TaskListColorToken | null;
  labels?: Array<{ name: string; colorToken: TaskLabelColorToken }>;
  checklistTotal?: number;
  reminderLabel?: string | null;
  reminderTimeZone?: string | null;
};

export type DayColumnProps = {
  dateLabel: string;
  dateSubLabel?: string;
  dateAccessibleLabel?: string;
  destinationId?: string;
  tasks: TaskCardTask[];
  remainingMinutes?: number | null;
  timeBreakdownItems?: readonly DayTimeBreakdownItem[];
  headerAction?: ReactNode;
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  plannedRepeatPreviews?: PlannedRepeatPreview[];
  calendarEvents?: ReactNode;
  children?: ReactNode;
  onAddTask?: TaskComposerProps["onSubmit"];
  composerDueOptions?: TaskDayOption[];
  composerListOptions?: TaskComposerListOption[];
  composerLabelOptions?: TaskLabelOption[];
  composerLabelsLoading?: boolean;
  composerMetadataOffline?: boolean;
  composerListLabelsOffline?: boolean;
  composerAttachmentsOffline?: boolean;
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

const previewPriorityLabels = {
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority"
} as const;

function plannedRepeatAccessibleLabel(preview: PlannedRepeatPreview): string {
  const metadata = [
    "Planned repeat",
    preview.plannedMinutes ? formatPlannedDuration(preview.plannedMinutes, "long") : null,
    preview.priority === "none" ? null : previewPriorityLabels[preview.priority],
    preview.listName ? `List ${preview.listName}` : null,
    preview.reminderLabel
      ? `Reminder ${preview.reminderLabel}${preview.reminderTimeZone ? ` ${preview.reminderTimeZone}` : ""}`
      : null,
    preview.checklistTotal ? `0 of ${preview.checklistTotal} checklist items` : null,
    preview.labels?.length ? `Labels ${preview.labels.map(({ name }) => name).join(", ")}` : null
  ].filter(Boolean);
  return `${preview.title}. ${metadata.join(". ")}`;
}

function PlannedRepeatProjection({ preview }: { preview: PlannedRepeatPreview }) {
  return (
    <div
      data-slot="planned-repeat-preview"
      role="note"
      aria-label={plannedRepeatAccessibleLabel(preview)}
      className={cn(
        taskCardSurfaceClassName,
        "border-dashed border-border bg-muted/35 text-muted-foreground shadow-sm hover:border-border hover:shadow-sm"
      )}
    >
      <div className="flex w-full min-w-0 items-start gap-0.5">
        <div className="flex min-w-0 flex-1 flex-col px-1 py-3 sm:py-2">
          <span className="block w-full whitespace-normal break-words text-[0.9375rem] font-semibold leading-5 text-foreground/80">
            {preview.title}
          </span>
          {preview.notes ? (
            <span className="mt-0.5 block w-full truncate text-xs leading-4 text-muted-foreground">
              {preview.notes}
            </span>
          ) : null}
        </div>
        {preview.plannedMinutes ? (
          <span className="mt-1 inline-flex shrink-0 items-center gap-1 px-1.5 text-[0.6875rem] tabular-nums text-muted-foreground">
            <Clock3Icon className="size-3" aria-hidden="true" />
            {formatPlannedDuration(preview.plannedMinutes)}
          </span>
        ) : null}
      </div>

      <div className="flex min-h-11 w-full min-w-0 items-start gap-0.5 sm:min-h-9">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 px-1 pb-2 text-[0.6875rem] text-muted-foreground">
          <span
            role="img"
            aria-label="Planned repeat"
            title="Planned repeat"
            className="inline-flex items-center font-medium"
          >
            <Repeat2Icon className="size-3.5" aria-hidden="true" />
          </span>
          {preview.priority !== "none" ? (
            <TaskPriorityIndicator priority={preview.priority} className="text-muted-foreground" />
          ) : null}
          {preview.listName ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <TaskListIcon
                icon={preview.listIcon}
                colorToken={preview.listColorToken}
                className="size-3"
              />
              <span className="truncate">{preview.listName}</span>
            </span>
          ) : null}
          {preview.reminderLabel ? (
            <span className="inline-flex items-center gap-1">
              <BellIcon className="size-3" aria-hidden="true" />
              {preview.reminderLabel}
            </span>
          ) : null}
          {preview.checklistTotal ? (
            <span className="inline-flex items-center gap-1">
              <ListChecksIcon className="size-3" aria-hidden="true" />
              0/{preview.checklistTotal}
            </span>
          ) : null}
          {preview.labels?.slice(0, 2).map(({ name, colorToken }) => (
            <span key={name} className="inline-flex min-w-0 items-center gap-1">
              <LabelColorIcon colorToken={colorToken} />
              <span className="truncate">{name}</span>
            </span>
          ))}
          {(preview.labels?.length ?? 0) > 2 ? (
            <span aria-label={`${preview.labels!.length - 2} more labels`}>
              +{preview.labels!.length - 2}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}

function DayColumn({
  dateLabel,
  dateSubLabel,
  dateAccessibleLabel = dateLabel,
  destinationId = dateLabel,
  tasks,
  remainingMinutes,
  timeBreakdownItems,
  headerAction,
  renderTask,
  plannedRepeatPreviews = [],
  calendarEvents,
  children,
  onAddTask,
  composerDueOptions,
  composerListOptions,
  composerLabelOptions,
  composerLabelsLoading,
  composerMetadataOffline,
  composerListLabelsOffline,
  composerAttachmentsOffline,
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
  const [completedOpen, setCompletedOpen] = useState(true);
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

        {calendarEvents ? (
          <div data-slot="calendar-event-cards" className="grid gap-1.5">
            {calendarEvents}
          </div>
        ) : null}

        {tasks.length === 0 && !children && !calendarEvents ? (
          plannedRepeatPreviews.length === 0 && emptyTitle ? (
            <EmptyState
              compact
              icon={<CalendarPlusIcon />}
              title={emptyTitle}
              description={emptyDescription}
              className="my-auto"
            />
          ) : null
        ) : (
          <TaskList>{taskContent}</TaskList>
        )}

        {plannedRepeatPreviews.length > 0 ? (
          <div data-slot="planned-repeat-previews" className="grid gap-1.5">
            {plannedRepeatPreviews.map((preview) => (
              <PlannedRepeatProjection key={preview.key} preview={preview} />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export { DayColumn, calculatePlannedRepeatMinutes, calculateRemainingMinutes };
