"use client";

import {
  CalendarDaysIcon,
  CalendarClockIcon,
  Clock3Icon,
  ExternalLinkIcon,
  GripHorizontalIcon,
  LoaderCircleIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
  type Ref
} from "react";

import { TASK_TITLE_MAX_LENGTH } from "../lib/task-content-limits";
import { cn } from "../lib/utils";
import type { TaskPriority } from "./task-card";
import { LabelColorIcon, type TaskLabelColorToken } from "./task-label-picker";
import { TaskList } from "./task-list";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TaskPriorityIndicator } from "./task-property-controls";

const BASE_HOUR_HEIGHT = 96;
const DAY_MINUTES = 1440;
const DEFAULT_DURATION_MINUTES = 30;
const MINIMUM_VISIBLE_BLOCK_MINUTES = 35;
const MINIMUM_EVENT_TARGET_SIZE_PX = 44;
const EMPTY_PENDING_TASK_IDS: ReadonlySet<string> = new Set();
const EMPTY_PENDING_EVENT_IDS: ReadonlySet<string> = new Set();
const TIMELINE_CREATE_DRAG_THRESHOLD_PX = 4;
const TIMELINE_CREATE_POINTER_EXCLUSION =
  "[data-timeline-task-id], [data-calendar-event], [data-timeline-calendar-event-actions], [data-timeline-create-draft], button, a, input, textarea";
const TIMELINE_ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const DEFAULT_TIMELINE_ZOOM = 1;
/** Fits the whole 24-hour day in the viewport, so it is always the smallest available scale. */
const TIMELINE_FIT_ZOOM = "min";
/** The final hour label is centred on the midnight line, so it hangs below the day canvas. */
const TIMELINE_HOUR_LABEL_OVERHANG_PX = 10;
const TIMELINE_HOUR_LABEL_MIN_SPACING_PX = 22;
const TIMELINE_HOUR_LABEL_STEPS = [1, 2, 3, 4, 6, 12] as const;
const timelineFixedSurfaceClassName =
  "border-[color:color-mix(in_oklab,var(--uredan-planning-accent)_52%,var(--border))] bg-[color:color-mix(in_oklab,var(--uredan-planning-accent)_14%,var(--card))]";
const timelinePlanningTimeClassName =
  "text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))]";

export type PlanningIncrementMinutes = 5 | 10 | 15 | 30 | 60;

export type DayTimelineZoomLevel = (typeof TIMELINE_ZOOM_LEVELS)[number] | typeof TIMELINE_FIT_ZOOM;

export type DayTimelineTask = {
  id: string;
  title: string;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  dueTime?: string | null;
  completed?: boolean;
  completedAtMinutes?: number | null;
  priority?: TaskPriority;
  listName?: string | null;
  listIcon?: TaskListIconName | null;
  listColorToken?: TaskListColorToken | null;
  listCustomIconUrl?: string | null;
  labels?: string[];
  labelColorTokens?: TaskLabelColorToken[];
  originLabel?: string | null;
};

type DayTimelineEventBase = {
  /** Owner-scoped projection identifier. Provider identifiers must not be exposed here. */
  id: string;
  title: string;
  providerLabel: string;
  calendarLabel?: string | null;
  calendarColor?: string | null;
  accountLabel?: string | null;
  externalHref?: string | null;
  stale?: boolean;
  staleLabel?: string | null;
  sourceCount?: number;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
  availability?: "busy" | "free";
  plannerDisposition?: "visible" | "dismissed" | "task_created";
};

export type DayTimelineEvent = DayTimelineEventBase &
  (
    | {
        kind: "timed";
        startMinutes: number;
        endMinutes: number;
      }
    | {
        kind: "all-day";
      }
  );

export type DayTimelineCreateRange = {
  startMinutes: number;
  durationMinutes: number;
};

export type DayTimelineProps = {
  tasks: DayTimelineTask[];
  events?: DayTimelineEvent[];
  eventStatus?: {
    state: "loading" | "error";
    message: string;
  } | null;
  workingHours: { startMinutes: number; endMinutes: number };
  variant?: "full" | "panel";
  heading?: string;
  description?: string;
  headerAction?: ReactNode;
  taskList?: ReactNode;
  renderTimelineDropTargets?: (context: {
    hourHeight: number;
    planningIncrementMinutes: PlanningIncrementMinutes;
  }) => ReactNode;
  planningIncrementMinutes?: PlanningIncrementMinutes;
  currentMinutes?: number | null;
  readOnly?: boolean;
  pendingTaskIds?: ReadonlySet<string>;
  pendingEventIds?: ReadonlySet<string>;
  eventActionsDisabled?: boolean;
  className?: string;
  onChangeStart?: (taskId: string, startMinutes: number | null) => void | Promise<void>;
  onChangeDuration?: (taskId: string, durationMinutes: number) => void | Promise<void>;
  onCorrectCompletedTiming?: (
    taskId: string,
    startMinutes: number,
    durationMinutes: number
  ) => void | Promise<void>;
  onOpenTask?: (taskId: string) => void;
  onCreateTaskFromEvent?: (event: DayTimelineEvent) => void | Promise<void>;
  onCreateScheduledTask?: (
    input: DayTimelineCreateRange & { title: string }
  ) => void | Promise<void | { taskId?: string }>;
};

export type ArrangedDayTimelineTask = DayTimelineTask & {
  displayStartMinutes: number | null;
  displayDurationMinutes: number;
  fixed: boolean;
};

export function formatTimelineTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(DAY_MINUTES, minutes));
  if (bounded === DAY_MINUTES) return "24:00";
  const hours = Math.floor(bounded / 60);
  return `${String(hours).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
}

/**
 * Lists the offered zoom levels from the smallest to the largest. `fitZoom` is the scale that
 * shows the whole day at once; a fixed level that is no longer a zoom-out from it is dropped so
 * "min" stays the smallest option on a tall viewport. `null` means the viewport is not measured
 * yet, so only the fixed levels are offered.
 */
export function dayTimelineZoomOptions(fitZoom: number | null): DayTimelineZoomLevel[] {
  if (fitZoom === null) return [...TIMELINE_ZOOM_LEVELS];
  return [
    TIMELINE_FIT_ZOOM,
    ...TIMELINE_ZOOM_LEVELS.filter((level) => level >= DEFAULT_TIMELINE_ZOOM || level > fitZoom)
  ];
}

/**
 * The scale that shows the whole day at once in `availableHeight` pixels, or `null` when the
 * timeline has no measured on-screen height to fit into.
 */
export function dayTimelineFitZoom(availableHeight: number): number | null {
  const fittedHeight = availableHeight - TIMELINE_HOUR_LABEL_OVERHANG_PX;
  return fittedHeight > 0 ? fittedHeight / (BASE_HOUR_HEIGHT * 24) : null;
}

/**
 * How many hours separate two printed hour labels. A zoomed-out scale keeps every gridline but
 * prints fewer labels, so they stay legible instead of stacking on each other.
 */
export function dayTimelineHourLabelStep(hourHeight: number): number {
  return (
    TIMELINE_HOUR_LABEL_STEPS.find(
      (step) => step * hourHeight >= TIMELINE_HOUR_LABEL_MIN_SPACING_PX
    ) ?? TIMELINE_HOUR_LABEL_STEPS[TIMELINE_HOUR_LABEL_STEPS.length - 1]
  );
}

function measureTimelineFitHeight(viewport: HTMLElement): number {
  const view = viewport.ownerDocument.defaultView;
  if (!view) return viewport.clientHeight;
  // A viewport that is not height-bounded grows with the day canvas, so the space left on the
  // screen below its top edge is what "min" can honestly fit into.
  const onScreenHeight = view.innerHeight - viewport.getBoundingClientRect().top;
  return Math.max(0, Math.min(viewport.clientHeight, onScreenHeight));
}

export function snapTimelineMinutes(
  minutes: number,
  increment: PlanningIncrementMinutes = 5
): number {
  return Math.max(
    0,
    Math.min(DAY_MINUTES - increment, Math.round(minutes / increment) * increment)
  );
}

function snapTimelineMinutesUp(minutes: number, increment: PlanningIncrementMinutes): number {
  return Math.max(0, Math.min(DAY_MINUTES - increment, Math.ceil(minutes / increment) * increment));
}

function taskDuration(task: DayTimelineTask): number {
  return task.plannedMinutes ?? DEFAULT_DURATION_MINUTES;
}

/**
 * A completed task keeps the slot the owner scheduled. Only a task that was never
 * given a start is placed from `completed_at`, ending there and starting one planned
 * duration earlier, clipped at local midnight.
 */
export function completedTimelineSpanMinutes(
  task: DayTimelineTask
): { startMinutes: number; endMinutes: number } | null {
  if (!task.completed || task.completedAtMinutes == null) return null;
  const duration = taskDuration(task);
  if (task.plannedStartMinutes != null) {
    const startMinutes = Math.max(0, Math.min(DAY_MINUTES, task.plannedStartMinutes));
    return { startMinutes, endMinutes: Math.min(DAY_MINUTES, startMinutes + duration) };
  }
  const endMinutes = Math.max(0, Math.min(DAY_MINUTES, task.completedAtMinutes));
  return { startMinutes: Math.max(0, endMinutes - duration), endMinutes };
}

export function completedTimelineStartMinutes(task: DayTimelineTask): number | null {
  return completedTimelineSpanMinutes(task)?.startMinutes ?? null;
}

const timelinePriorityLabels: Record<Exclude<TaskPriority, "none">, string> = {
  low: "Low",
  medium: "Medium",
  high: "High"
};

function timelineTaskMetadataDescription(task: DayTimelineTask): string {
  const values: string[] = [];
  if (task.priority && task.priority !== "none") {
    values.push(`${timelinePriorityLabels[task.priority]} priority`);
  }
  if (task.listName) values.push(`List ${task.listName}`);
  if (task.labels?.length) values.push(`Labels ${task.labels.join(", ")}`);
  if (task.originLabel) values.push(`Created from ${task.originLabel}`);
  return values.length > 0 ? `, ${values.join(", ")}` : "";
}

function TimelineTaskMetadata({ task }: { task: DayTimelineTask }) {
  const priority = task.priority ?? "none";
  const visibleLabels = task.labels?.slice(0, 2) ?? [];
  if (priority === "none" && !task.listName && visibleLabels.length === 0 && !task.originLabel) {
    return null;
  }

  return (
    <span
      data-timeline-task-metadata
      className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-3 text-muted-foreground"
    >
      {priority !== "none" ? (
        <span className="inline-flex shrink-0 items-center gap-1">
          <TaskPriorityIndicator priority={priority} decorative />
          <span>{timelinePriorityLabels[priority]}</span>
        </span>
      ) : null}
      {task.listName ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <TaskListIcon
            icon={task.listIcon}
            colorToken={task.listColorToken}
            customIconUrl={task.listCustomIconUrl}
            className="size-3"
          />
          <span className="max-w-24 truncate">{task.listName}</span>
        </span>
      ) : null}
      {visibleLabels.map((label, index) => (
        <span key={`${label}-${index}`} className="inline-flex min-w-0 items-center gap-1">
          <LabelColorIcon
            colorToken={task.labelColorTokens?.[index] ?? "stone"}
            className="size-2.5"
          />
          <span className="max-w-20 truncate">{label}</span>
        </span>
      ))}
      {(task.labels?.length ?? 0) > 2 ? <span>+{task.labels!.length - 2}</span> : null}
      {task.originLabel ? (
        <span data-timeline-task-origin className="inline-flex min-w-0 items-center gap-1">
          <CalendarDaysIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="max-w-28 truncate">{task.originLabel}</span>
        </span>
      ) : null}
    </span>
  );
}

function nextFlexibleStart(
  requestedStart: number,
  duration: number,
  fixedIntervals: Array<{ start: number; end: number }>,
  increment: PlanningIncrementMinutes
): number | null {
  let start = snapTimelineMinutesUp(requestedStart, increment);
  for (const interval of fixedIntervals) {
    if (start + duration <= interval.start) break;
    if (start < interval.end && start + duration > interval.start) {
      start = snapTimelineMinutesUp(interval.end, increment);
    }
  }
  return start + duration <= DAY_MINUTES ? start : null;
}

export function arrangeDayTimelineTasks(
  tasks: DayTimelineTask[],
  workingStartMinutes: number,
  increment: PlanningIncrementMinutes = 5,
  blockedIntervals: Array<{ start: number; end: number }> = []
): ArrangedDayTimelineTask[] {
  const activeTasks = tasks.filter((task) => !task.completed);
  const fixedIntervals = activeTasks
    .filter((task) => task.plannedStartMinutes != null)
    .map((task) => ({
      start: task.plannedStartMinutes!,
      end: Math.min(DAY_MINUTES, task.plannedStartMinutes! + taskDuration(task))
    }))
    .concat(
      blockedIntervals
        .map(({ start, end }) => ({
          start: Math.max(0, Math.min(DAY_MINUTES, start)),
          end: Math.max(0, Math.min(DAY_MINUTES, end))
        }))
        .filter(({ start, end }) => end > start)
    )
    .toSorted((left, right) => left.start - right.start || left.end - right.end);
  let flexibleCursor = snapTimelineMinutesUp(workingStartMinutes, increment);

  const activeArranged = activeTasks.map((task) => {
    if (task.plannedStartMinutes != null) {
      flexibleCursor = Math.max(
        flexibleCursor,
        Math.min(DAY_MINUTES, task.plannedStartMinutes + taskDuration(task))
      );
      return {
        ...task,
        displayStartMinutes: task.plannedStartMinutes,
        displayDurationMinutes: taskDuration(task),
        fixed: true
      };
    }
    const displayStartMinutes = nextFlexibleStart(
      flexibleCursor,
      taskDuration(task),
      fixedIntervals,
      increment
    );
    if (displayStartMinutes !== null) {
      flexibleCursor = displayStartMinutes + taskDuration(task);
    }
    return {
      ...task,
      displayStartMinutes,
      displayDurationMinutes: taskDuration(task),
      fixed: false
    };
  });
  const activeById = new Map(activeArranged.map((task) => [task.id, task]));

  return tasks.flatMap((task) => {
    if (!task.completed) {
      const active = activeById.get(task.id);
      return active ? [active] : [];
    }
    const completedSpan = completedTimelineSpanMinutes(task);
    if (completedSpan == null) return [];
    return [
      {
        ...task,
        displayStartMinutes: completedSpan.startMinutes,
        displayDurationMinutes: Math.max(1, completedSpan.endMinutes - completedSpan.startMinutes),
        fixed: true
      }
    ];
  });
}

export function calendarBusyIntervals(
  events: DayTimelineEvent[]
): Array<{ start: number; end: number }> {
  return events.flatMap((event) =>
    event.kind === "timed" && event.availability !== "free"
      ? [{ start: event.startMinutes, end: event.endMinutes }]
      : []
  );
}

export function visibleCalendarTimelineEvents(events: DayTimelineEvent[]): DayTimelineEvent[] {
  return events.filter((event) => event.plannerDisposition !== "task_created");
}

export type DayTimelineTaskLayout = {
  lane: number;
  laneCount: number;
};

export type DayTimelineInterval = {
  key: string;
  startMinutes: number;
  endMinutes: number;
};

export function layoutDayTimelineIntervals(
  intervals: DayTimelineInterval[]
): ReadonlyMap<string, DayTimelineTaskLayout> {
  const sorted = intervals
    .map((interval) => ({
      key: interval.key,
      start: Math.max(0, Math.min(DAY_MINUTES, interval.startMinutes)),
      end: Math.max(0, Math.min(DAY_MINUTES, interval.endMinutes))
    }))
    .filter((interval) => interval.end > interval.start)
    .toSorted((left, right) => left.start - right.start || left.key.localeCompare(right.key));
  const result = new Map<string, DayTimelineTaskLayout>();
  let group: Array<{ key: string; lane: number }> = [];
  let groupEnd = -1;
  let laneEnds: number[] = [];

  function commitGroup() {
    const laneCount = laneEnds.length;
    for (const item of group) result.set(item.key, { lane: item.lane, laneCount });
    group = [];
    laneEnds = [];
  }

  for (const item of sorted) {
    if (group.length > 0 && item.start >= groupEnd) commitGroup();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    group.push({ key: item.key, lane });
    groupEnd = Math.max(groupEnd, item.end);
  }
  if (group.length > 0) commitGroup();
  return result;
}

export function layoutDayTimelineTasks(
  tasks: DayTimelineTask[]
): ReadonlyMap<string, DayTimelineTaskLayout> {
  const intervals = tasks
    .filter((task) => task.plannedStartMinutes != null)
    .map((task) => ({
      key: task.id,
      startMinutes: task.plannedStartMinutes!,
      endMinutes: Math.min(
        DAY_MINUTES,
        task.plannedStartMinutes! + Math.max(taskDuration(task), MINIMUM_VISIBLE_BLOCK_MINUTES)
      )
    }));
  return layoutDayTimelineIntervals(intervals);
}

export function safeExternalEventHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const href = new URL(value);
    if (href.protocol !== "https:" || href.username || href.password) return null;
    return href.toString();
  } catch {
    return null;
  }
}

function eventProvenance(event: DayTimelineEvent): string {
  const source = event.calendarLabel?.trim() || event.providerLabel;
  return event.accountLabel ? `${source} · ${event.accountLabel}` : source;
}

function eventContinuation(event: DayTimelineEvent): string | null {
  if (event.continuesBefore && event.continuesAfter) return "Continues before and after this day";
  if (event.continuesBefore) return "Continues from the previous day";
  if (event.continuesAfter) return "Continues into the next day";
  return null;
}

function eventSourceDescription(event: DayTimelineEvent): string {
  const values = [eventProvenance(event), event.availability === "free" ? "Free" : "Busy"];
  if (event.sourceCount && event.sourceCount > 1) {
    values.push(`Available via ${event.sourceCount} accounts`);
  }
  if (event.stale) values.push(event.staleLabel || "Last confirmed event");
  const continuation = eventContinuation(event);
  if (continuation) values.push(continuation);
  return values.join(", ");
}

function ExternalEventLink({ event }: { event: DayTimelineEvent }) {
  const href = safeExternalEventHref(event.externalHref);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="pointer-events-auto grid size-11 shrink-0 place-content-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      aria-label={`Open ${event.title} in ${event.providerLabel}`}
      title={`Open in ${event.providerLabel}`}
    >
      <ExternalLinkIcon className="size-4" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function TimelineEventActions({
  event,
  disabled,
  pending,
  onCreateTask,
  stacked = false
}: {
  event: DayTimelineEvent;
  disabled: boolean;
  pending: boolean;
  onCreateTask?: (event: DayTimelineEvent) => void | Promise<void>;
  stacked?: boolean;
}) {
  const href = safeExternalEventHref(event.externalHref);
  if (!onCreateTask && !href) return null;
  return (
    <span
      data-timeline-calendar-event-actions
      className={cn("pointer-events-auto flex shrink-0 items-start", stacked && "flex-col")}
    >
      {onCreateTask ? (
        <button
          type="button"
          className="grid size-11 shrink-0 place-content-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-45"
          disabled={disabled || pending || event.stale}
          data-calendar-event-action="create-task"
          aria-label={`Create task from ${event.title}`}
          aria-busy={pending || undefined}
          title={`Create task from ${event.title}`}
          onClick={() => void onCreateTask(event)}
        >
          {pending ? (
            <LoaderCircleIcon
              className="size-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <PlusIcon className="size-4" aria-hidden="true" />
          )}
        </button>
      ) : null}
      {href ? <ExternalEventLink event={{ ...event, externalHref: href }} /> : null}
    </span>
  );
}

function timeValue(value: string | null | undefined): number | null {
  const match = value ? /^(\d{2}):(\d{2})$/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function snapDuration(
  minutes: number,
  startMinutes: number,
  increment: PlanningIncrementMinutes
): number {
  const maximum = Math.max(increment, DAY_MINUTES - startMinutes);
  return Math.max(increment, Math.min(maximum, Math.round(minutes / increment) * increment));
}

export function dayTimelineCreateRange(
  originMinutes: number,
  currentMinutes: number,
  increment: PlanningIncrementMinutes = 5
): DayTimelineCreateRange {
  const origin = snapTimelineMinutes(originMinutes, increment);
  const current = snapTimelineMinutes(currentMinutes, increment);
  const startMinutes = Math.min(origin, current);
  return {
    startMinutes,
    durationMinutes: snapDuration(Math.abs(current - origin), startMinutes, increment)
  };
}

function timelineMinutesFromClientY(
  canvas: HTMLElement,
  clientY: number,
  hourHeight: number
): number {
  const top = canvas.getBoundingClientRect().top;
  return ((clientY - top) / hourHeight) * 60;
}

function canStartTimelineCreate(
  event: PointerEvent<HTMLElement> | globalThis.PointerEvent,
  options: { enabled: boolean; readOnly: boolean }
): boolean {
  if (!options.enabled || options.readOnly) return false;
  if (event.pointerType === "touch") return false;
  if ("button" in event && event.button !== 0) return false;
  const target = event.target;
  return target instanceof Element && !target.closest(TIMELINE_CREATE_POINTER_EXCLUSION);
}

function TimelineCreateBlock({
  range,
  hourHeight,
  title,
  error,
  pending,
  interactive,
  onTitleChange,
  onSubmit,
  onCancel,
  titleRef
}: {
  range: DayTimelineCreateRange;
  hourHeight: number;
  title: string;
  error?: string | null;
  pending?: boolean;
  interactive: boolean;
  onTitleChange?: (title: string) => void;
  onSubmit?: () => void;
  onCancel?: () => void;
  titleRef?: Ref<HTMLTextAreaElement>;
}) {
  const height = Math.max(
    (MINIMUM_VISIBLE_BLOCK_MINUTES / 60) * hourHeight,
    (Math.min(range.durationMinutes, DAY_MINUTES - range.startMinutes) / 60) * hourHeight
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit?.();
  }

  return (
    <div
      data-timeline-create-draft={interactive || undefined}
      data-timeline-create-preview={!interactive || undefined}
      className="absolute inset-x-2 z-[25]"
      style={{
        top: (range.startMinutes / 60) * hourHeight,
        height
      }}
    >
      <div
        className={cn(
          "flex h-full min-h-8 flex-col overflow-hidden rounded-lg border px-2 py-1 shadow-sm",
          timelineFixedSurfaceClassName
        )}
      >
        <span
          data-timeline-start-time={formatTimelineTime(range.startMinutes)}
          className={cn(
            "block bg-transparent text-[10px] font-semibold leading-3 tabular-nums",
            timelinePlanningTimeClassName
          )}
        >
          {formatTimelineTime(range.startMinutes)} · {range.durationMinutes}m
        </span>
        {interactive ? (
          <form
            className="mt-0.5 flex min-h-0 min-w-0 flex-1 flex-col gap-1"
            onSubmit={handleSubmit}
          >
            <textarea
              ref={titleRef}
              aria-label="New task title"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "timeline-create-error" : undefined}
              placeholder="Add a task"
              maxLength={TASK_TITLE_MAX_LENGTH}
              rows={2}
              disabled={pending}
              value={title}
              onChange={(event) => onTitleChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  onCancel?.();
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  onSubmit?.();
                }
              }}
              className="min-h-0 w-full resize-none bg-transparent text-xs font-semibold leading-4 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-70"
            />
            {error ? (
              <p
                id="timeline-create-error"
                role="alert"
                className="text-[10px] leading-3 text-error-foreground"
              >
                {error}
              </p>
            ) : null}
          </form>
        ) : (
          <span className="mt-0.5 block text-xs font-semibold leading-4 text-muted-foreground">
            New task
          </span>
        )}
      </div>
    </div>
  );
}

export function DayTimeline({
  tasks,
  events = [],
  eventStatus = null,
  workingHours,
  variant = "full",
  heading = "Timeline",
  description,
  headerAction,
  taskList,
  renderTimelineDropTargets,
  planningIncrementMinutes = 5,
  currentMinutes = null,
  readOnly = false,
  pendingTaskIds = EMPTY_PENDING_TASK_IDS,
  pendingEventIds = EMPTY_PENDING_EVENT_IDS,
  eventActionsDisabled = false,
  className,
  onChangeStart,
  onChangeDuration,
  onCorrectCompletedTiming,
  onOpenTask,
  onCreateTaskFromEvent,
  onCreateScheduledTask
}: DayTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const createTitleRef = useRef<HTMLTextAreaElement>(null);
  const interactionCleanupRef = useRef<(() => void) | null>(null);
  const suppressedTaskActivationRef = useRef<string | null>(null);
  const zoomAnchorMinutesRef = useRef<number | null>(null);
  const hourHeightRef = useRef(BASE_HOUR_HEIGHT);
  const [zoomLevel, setZoomLevel] = useState<DayTimelineZoomLevel>(DEFAULT_TIMELINE_ZOOM);
  const [timelineFitHeight, setTimelineFitHeight] = useState(0);
  const [movePreview, setMovePreview] = useState<{
    taskId: string;
    startMinutes: number;
  } | null>(null);
  const [durationPreview, setDurationPreview] = useState<{
    taskId: string;
    durationMinutes: number;
  } | null>(null);
  const [createPreview, setCreatePreview] = useState<DayTimelineCreateRange | null>(null);
  const [createDraft, setCreateDraft] = useState<{
    startMinutes: number;
    durationMinutes: number;
    title: string;
    error: string | null;
    pending: boolean;
  } | null>(null);
  const fitZoom = dayTimelineFitZoom(timelineFitHeight);
  const zoomOptions = useMemo(() => dayTimelineZoomOptions(fitZoom), [fitZoom]);
  // A viewport that grew past a fixed level drops it, so the scale falls back to the new smallest.
  const activeZoomLevel = zoomOptions.includes(zoomLevel)
    ? zoomLevel
    : (zoomOptions[0] ?? DEFAULT_TIMELINE_ZOOM);
  const zoomIndex = Math.max(0, zoomOptions.indexOf(activeZoomLevel));
  const zoom =
    activeZoomLevel === TIMELINE_FIT_ZOOM ? (fitZoom ?? TIMELINE_ZOOM_LEVELS[0]) : activeZoomLevel;
  const hourHeight = BASE_HOUR_HEIGHT * zoom;
  const hourLabelStep = dayTimelineHourLabelStep(hourHeight);
  const arrangedTasks = useMemo(() => {
    const previewedTasks = tasks.map((task) => {
      const completedStart = completedTimelineStartMinutes(task);
      const previewStart = movePreview?.taskId === task.id ? movePreview.startMinutes : null;
      const previewDuration =
        durationPreview?.taskId === task.id ? durationPreview.durationMinutes : null;
      if (task.completed && completedStart != null && (previewStart != null || previewDuration)) {
        const plannedStartMinutes = previewStart ?? completedStart;
        const plannedMinutes = previewDuration ?? taskDuration(task);
        return {
          ...task,
          plannedStartMinutes,
          plannedMinutes,
          completedAtMinutes: plannedStartMinutes + plannedMinutes
        };
      }
      return {
        ...task,
        ...(previewStart != null ? { plannedStartMinutes: previewStart } : {}),
        ...(previewDuration != null ? { plannedMinutes: previewDuration } : {})
      };
    });
    return arrangeDayTimelineTasks(
      previewedTasks,
      Math.max(workingHours.startMinutes, currentMinutes ?? workingHours.startMinutes),
      planningIncrementMinutes,
      calendarBusyIntervals(events)
    );
  }, [
    currentMinutes,
    durationPreview,
    events,
    movePreview,
    planningIncrementMinutes,
    tasks,
    workingHours.startMinutes
  ]);
  const fixedTaskIds = useMemo(
    () =>
      new Set(
        tasks
          .filter((task) => !task.completed && task.plannedStartMinutes != null)
          .map((task) => task.id)
      ),
    [tasks]
  );
  const visibleEvents = useMemo(() => visibleCalendarTimelineEvents(events), [events]);
  const timedEvents = useMemo(
    () =>
      visibleEvents.filter(
        (event): event is Extract<DayTimelineEvent, { kind: "timed" }> => event.kind === "timed"
      ),
    [visibleEvents]
  );
  const allDayEvents = useMemo(
    () => visibleEvents.filter((event) => event.kind === "all-day"),
    [visibleEvents]
  );
  const intervalLayout = useMemo(
    () =>
      layoutDayTimelineIntervals([
        ...arrangedTasks.flatMap((task) =>
          task.displayStartMinutes === null
            ? []
            : [
                {
                  key: `task:${task.id}`,
                  startMinutes: task.displayStartMinutes,
                  endMinutes:
                    task.displayStartMinutes +
                    Math.max(task.displayDurationMinutes, MINIMUM_VISIBLE_BLOCK_MINUTES)
                }
              ]
        ),
        ...timedEvents.map((event) => ({
          key: `event:${event.id}`,
          startMinutes: event.startMinutes,
          endMinutes: Math.max(event.endMinutes, event.startMinutes + MINIMUM_VISIBLE_BLOCK_MINUTES)
        }))
      ]),
    [arrangedTasks, timedEvents]
  );

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const automaticStart = Math.max(
      workingHours.startMinutes,
      currentMinutes ?? workingHours.startMinutes
    );
    viewport.scrollTop = Math.max(0, ((automaticStart - 60) / 60) * hourHeightRef.current);
  }, [currentMinutes, workingHours.startMinutes]);

  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const measure = () => setTimelineFitHeight(measureTimelineFitHeight(viewport));
    measure();
    const view = viewport.ownerDocument.defaultView;
    view?.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    observer?.observe(viewport);
    return () => {
      view?.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    hourHeightRef.current = hourHeight;
    const viewport = scrollRef.current;
    const anchorMinutes = zoomAnchorMinutesRef.current;
    if (!viewport || anchorMinutes === null) return;
    viewport.scrollTop = (anchorMinutes / 60) * hourHeight;
    zoomAnchorMinutesRef.current = null;
  }, [hourHeight]);

  useEffect(
    () => () => {
      interactionCleanupRef.current?.();
    },
    []
  );

  const createEnabled = Boolean(onCreateScheduledTask) && !readOnly;
  const createDraftRef = useRef(createDraft);
  createDraftRef.current = createDraft;

  const draftOpen = Boolean(createDraft && !createDraft.pending);

  useLayoutEffect(() => {
    if (!draftOpen) return;
    createTitleRef.current?.focus();
    createTitleRef.current?.select();
  }, [createDraft?.startMinutes, createDraft?.durationMinutes, draftOpen]);

  useEffect(() => {
    if (!draftOpen) return;
    const cancelIfOutside = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-timeline-create-draft]")) return;
      setCreateDraft(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setCreateDraft(null);
      scrollRef.current?.focus();
    };
    document.addEventListener("pointerdown", cancelIfOutside, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", cancelIfOutside, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [draftOpen]);

  function rangeFromClientY(originMinutes: number, clientY: number): DayTimelineCreateRange {
    const canvas = canvasRef.current;
    const pointerMinutes = canvas
      ? timelineMinutesFromClientY(canvas, clientY, hourHeight)
      : originMinutes;
    return dayTimelineCreateRange(originMinutes, pointerMinutes, planningIncrementMinutes);
  }

  function createStart(event: PointerEvent<HTMLDivElement>) {
    if (
      !canStartTimelineCreate(event, { enabled: createEnabled, readOnly }) ||
      createDraftRef.current?.pending
    ) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (createDraftRef.current) setCreateDraft(null);
    const originMinutes = timelineMinutesFromClientY(canvas, event.clientY, hourHeight);
    const originY = event.clientY;
    let moved = false;
    interactionCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      if (Math.abs(moveEvent.clientY - originY) >= TIMELINE_CREATE_DRAG_THRESHOLD_PX) moved = true;
      if (!moved) return;
      setCreatePreview(rangeFromClientY(originMinutes, moveEvent.clientY));
    };
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", cancel);
      interactionCleanupRef.current = null;
    };
    const finish = (upEvent: globalThis.PointerEvent) => {
      const range = rangeFromClientY(originMinutes, upEvent.clientY);
      setCreatePreview(null);
      cleanup();
      if (!moved) return;
      setCreateDraft({ ...range, title: "", error: null, pending: false });
    };
    const cancel = () => {
      setCreatePreview(null);
      cleanup();
    };
    interactionCleanupRef.current = cleanup;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", cancel);
  }

  async function submitCreateDraft() {
    const draft = createDraftRef.current;
    const title = draft?.title.trim() ?? "";
    if (!draft || draft.pending) return;
    if (!title) {
      setCreateDraft({ ...draft, error: "Enter a task title." });
      createTitleRef.current?.focus();
      return;
    }
    setCreateDraft({ ...draft, title, error: null, pending: true });
    try {
      const result = await onCreateScheduledTask?.({
        startMinutes: draft.startMinutes,
        durationMinutes: draft.durationMinutes,
        title
      });
      setCreateDraft(null);
      const taskId = result?.taskId;
      requestAnimationFrame(() => {
        const created = taskId
          ? canvasRef.current?.querySelector<HTMLElement>(`[data-timeline-task-id="${taskId}"]`)
          : null;
        (created ?? scrollRef.current)?.focus();
      });
    } catch {
      setCreateDraft({
        ...draft,
        title,
        error: "The task was not created. Try again.",
        pending: false
      });
      createTitleRef.current?.focus();
    }
  }

  function moveStart(event: PointerEvent<HTMLDivElement>, task: ArrangedDayTimelineTask) {
    if (task.displayStartMinutes === null || readOnly || pendingTaskIds.has(task.id)) {
      return;
    }
    const originY = event.clientY;
    const originMinutes = task.displayStartMinutes;
    let moved = false;
    interactionCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      if (Math.abs(moveEvent.clientY - originY) >= 4) moved = true;
      const snapped = snapTimelineMinutes(
        originMinutes + ((moveEvent.clientY - originY) / hourHeight) * 60,
        planningIncrementMinutes
      );
      setMovePreview({
        taskId: task.id,
        startMinutes: task.completed ? Math.min(snapped, DAY_MINUTES - taskDuration(task)) : snapped
      });
    };
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", cancel);
      interactionCleanupRef.current = null;
    };
    const finish = (upEvent: globalThis.PointerEvent) => {
      const snapped = snapTimelineMinutes(
        originMinutes + ((upEvent.clientY - originY) / hourHeight) * 60,
        planningIncrementMinutes
      );
      const next = task.completed ? Math.min(snapped, DAY_MINUTES - taskDuration(task)) : snapped;
      setMovePreview(null);
      cleanup();
      if (moved || next !== originMinutes) {
        suppressedTaskActivationRef.current = task.id;
        window.setTimeout(() => {
          if (suppressedTaskActivationRef.current === task.id) {
            suppressedTaskActivationRef.current = null;
          }
        }, 0);
      }
      if (next !== originMinutes) {
        if (task.completed) {
          void onCorrectCompletedTiming?.(task.id, next, taskDuration(task));
        } else {
          void onChangeStart?.(task.id, next);
        }
      }
    };
    const cancel = () => {
      setMovePreview(null);
      cleanup();
    };
    interactionCleanupRef.current = cleanup;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", cancel);
  }

  function resizeStart(event: PointerEvent<HTMLButtonElement>, task: ArrangedDayTimelineTask) {
    if (task.displayStartMinutes === null || readOnly || pendingTaskIds.has(task.id)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const originY = event.clientY;
    const originDuration = taskDuration(task);
    const originStartMinutes = task.displayStartMinutes;
    interactionCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      setDurationPreview({
        taskId: task.id,
        durationMinutes: snapDuration(
          originDuration + ((moveEvent.clientY - originY) / hourHeight) * 60,
          originStartMinutes,
          planningIncrementMinutes
        )
      });
    };
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", cancel);
      interactionCleanupRef.current = null;
    };
    const finish = (upEvent: globalThis.PointerEvent) => {
      const next = snapDuration(
        originDuration + ((upEvent.clientY - originY) / hourHeight) * 60,
        originStartMinutes,
        planningIncrementMinutes
      );
      setDurationPreview(null);
      cleanup();
      if (next !== originDuration) {
        if (task.completed) {
          void onCorrectCompletedTiming?.(task.id, originStartMinutes, next);
        } else {
          void onChangeDuration?.(task.id, next);
        }
      }
    };
    const cancel = () => {
      setDurationPreview(null);
      cleanup();
    };
    interactionCleanupRef.current = cleanup;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", cancel);
  }

  function changeZoom(nextIndex: number) {
    const boundedIndex = Math.max(0, Math.min(zoomOptions.length - 1, nextIndex));
    const nextLevel = zoomOptions[boundedIndex];
    if (nextLevel === undefined || nextLevel === activeZoomLevel) return;
    const viewport = scrollRef.current;
    if (viewport) zoomAnchorMinutesRef.current = (viewport.scrollTop / hourHeight) * 60;
    setZoomLevel(nextLevel);
  }

  return (
    <section
      data-day-timeline-variant={variant}
      className={cn(
        variant === "panel"
          ? "flex h-full min-h-0 flex-col"
          : "grid h-full min-h-[36rem] flex-1 gap-4 md:min-h-0 xl:grid-cols-[18rem_minmax(28rem,1fr)]",
        className
      )}
    >
      {variant === "full" ? (
        <div className="flex min-h-0 min-w-0 flex-col rounded-xl border bg-card/90 p-3 text-card-foreground">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Day plan</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatTimelineTime(workingHours.startMinutes)}–
              {formatTimelineTime(workingHours.endMinutes)}
            </span>
          </div>
          {taskList !== undefined ? (
            <div
              data-day-plan-task-list
              className="scroll-fade mt-3 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pr-1"
              aria-label="Tasks in day planning order"
            >
              {taskList}
            </div>
          ) : (
            <TaskList
              as="ol"
              className="scroll-fade mt-3 min-h-0 overflow-y-auto pr-1"
              aria-label="Tasks in day planning order"
            >
              {arrangedTasks.length === 0 ? (
                <li className="rounded-lg bg-muted/60 px-3 py-4 text-sm text-muted-foreground">
                  Add a task to this day before planning it.
                </li>
              ) : (
                arrangedTasks.map((task) => {
                  const startPassed =
                    !task.completed &&
                    currentMinutes != null &&
                    task.displayStartMinutes !== null &&
                    task.displayStartMinutes < currentMinutes;
                  return (
                    <li
                      key={task.id}
                      data-timeline-fixed={task.fixed || undefined}
                      data-timeline-tone={
                        task.completed ? "muted" : task.fixed ? "theme" : "neutral"
                      }
                      className={cn(
                        "rounded-lg border px-3 py-2.5",
                        task.completed
                          ? "border-border bg-muted/70 text-muted-foreground"
                          : task.fixed
                            ? timelineFixedSurfaceClassName
                            : "border-border bg-background/90"
                      )}
                    >
                      <span
                        data-timeline-start-time={
                          task.displayStartMinutes === null
                            ? undefined
                            : formatTimelineTime(task.displayStartMinutes)
                        }
                        data-state={
                          task.displayStartMinutes === null
                            ? "unavailable"
                            : startPassed
                              ? "past"
                              : "scheduled"
                        }
                        className={cn(
                          "block bg-transparent text-xs font-semibold leading-4 tabular-nums",
                          startPassed
                            ? "text-warning-foreground"
                            : task.completed
                              ? "text-muted-foreground"
                              : task.fixed
                                ? timelinePlanningTimeClassName
                                : "text-muted-foreground"
                        )}
                      >
                        {task.displayStartMinutes === null
                          ? "No open time"
                          : formatTimelineTime(task.displayStartMinutes)}
                      </span>
                      <p className="mt-0.5 min-w-0 text-sm font-medium leading-5">{task.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {taskDuration(task)} min ·{" "}
                        {task.completed
                          ? "Completed"
                          : task.fixed
                            ? "Scheduled"
                            : task.displayStartMinutes === null
                              ? "Unplaced"
                              : "Automatic"}
                      </p>
                      <TimelineTaskMetadata task={task} />
                    </li>
                  );
                })
              )}
            </TaskList>
          )}
        </div>
      ) : null}

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden text-card-foreground",
          variant === "panel" ? "h-full" : "min-h-[28rem] rounded-xl border bg-card/90"
        )}
      >
        {variant === "full" ? (
          <header
            data-timeline-card-header
            className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3"
          >
            <CalendarClockIcon
              data-timeline-header-icon
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-semibold">{heading}</h2>
              {description ? (
                <p className="truncate text-xs text-muted-foreground">{description}</p>
              ) : null}
            </div>
            {headerAction}
          </header>
        ) : null}
        <div
          data-timeline-surface
          className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {eventStatus ? (
            <p
              data-calendar-events-status={eventStatus.state}
              className={
                // A terminal failure stays readable; a transient load is announced only, so
                // the timeline does not shift while it resolves.
                eventStatus.state === "error"
                  ? "shrink-0 border-b border-error-border bg-error-surface px-3 py-2 text-xs leading-5 text-error-foreground"
                  : "sr-only"
              }
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {eventStatus.message}
            </p>
          ) : null}
          {allDayEvents.length > 0 ? (
            <div
              data-timeline-all-day-strip
              className="shrink-0 border-b border-border/80 bg-muted/25 px-3 py-2"
              aria-label="All-day calendar events"
            >
              <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                All day
              </p>
              <ul className="grid max-h-32 gap-1.5 overflow-y-auto">
                {allDayEvents.map((event) => (
                  <li key={event.id}>
                    <div
                      role="group"
                      aria-label={`${event.title}, all day, ${eventSourceDescription(event)}`}
                      data-calendar-event
                      data-calendar-event-kind="all-day"
                      data-calendar-event-stale={event.stale || undefined}
                      style={
                        event.calendarColor
                          ? {
                              borderLeftColor: event.calendarColor,
                              backgroundColor: `${event.calendarColor}14`
                            }
                          : undefined
                      }
                      className="pointer-events-none flex min-w-0 items-center gap-2 rounded-md border border-l-[3px] border-dashed border-border-strong bg-background/80 py-1 pl-2 pr-1"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-xs font-semibold leading-4">{event.title}</p>
                        <p className="mt-0.5 break-words text-[10px] leading-4 text-muted-foreground">
                          {eventSourceDescription(event)}
                        </p>
                      </div>
                      <TimelineEventActions
                        event={event}
                        disabled={readOnly || eventActionsDisabled}
                        pending={pendingEventIds.has(event.id)}
                        onCreateTask={onCreateTaskFromEvent}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div
              data-timeline-zoom-controls
              role="group"
              className="absolute left-1 top-2 z-40 flex w-10 flex-col items-center bg-transparent p-0.5"
              aria-label="Timeline zoom"
            >
              <button
                type="button"
                className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35"
                aria-label="Zoom in timeline"
                title="Zoom in timeline"
                disabled={zoomIndex === zoomOptions.length - 1}
                onClick={() => changeZoom(zoomIndex + 1)}
              >
                <PlusIcon className="size-3.5" aria-hidden="true" />
              </button>
              <output
                data-timeline-zoom-level={activeZoomLevel}
                className="py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground"
                aria-label={
                  activeZoomLevel === TIMELINE_FIT_ZOOM
                    ? "Timeline zoom minimum, whole day visible"
                    : `Timeline zoom ${activeZoomLevel} times`
                }
              >
                {activeZoomLevel === TIMELINE_FIT_ZOOM ? TIMELINE_FIT_ZOOM : `${activeZoomLevel}×`}
              </output>
              <button
                type="button"
                className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35"
                aria-label="Zoom out timeline"
                title="Zoom out timeline"
                disabled={zoomIndex === 0}
                onClick={() => changeZoom(zoomIndex - 1)}
              >
                <MinusIcon className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            <div
              ref={scrollRef}
              role="region"
              tabIndex={0}
              className="scroll-fade h-full min-h-0 overflow-y-auto outline-none overscroll-contain focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label="24-hour day plan"
            >
              {createEnabled ? (
                <p className="sr-only">
                  Drag empty time to create a scheduled task. Keyboard users can add a task in the
                  day list, then move its Timeline block.
                </p>
              ) : null}
              <div
                ref={canvasRef}
                data-timeline-canvas
                data-timeline-create={createEnabled || undefined}
                onPointerDown={createStart}
                className={cn("relative ml-[5.25rem]", createEnabled && "cursor-crosshair")}
                style={{ height: hourHeight * 24 }}
              >
                <div
                  className="pointer-events-none absolute inset-x-0 bg-muted/45"
                  style={{ top: 0, height: (workingHours.startMinutes / 60) * hourHeight }}
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute inset-x-0 bg-muted/45"
                  style={{ top: (workingHours.endMinutes / 60) * hourHeight, bottom: 0 }}
                  aria-hidden="true"
                />
                {Array.from({ length: 25 }, (_, hour) => (
                  <div
                    key={hour}
                    className="pointer-events-none absolute inset-x-0 border-t border-border/70"
                    style={{ top: hour * hourHeight }}
                    aria-hidden="true"
                  >
                    {hour % hourLabelStep === 0 ? (
                      <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] tabular-nums text-muted-foreground">
                        {formatTimelineTime(hour * 60)}
                      </span>
                    ) : null}
                  </div>
                ))}
                {[workingHours.startMinutes, workingHours.endMinutes].map((minute) => (
                  <div
                    key={minute}
                    className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-foreground/40"
                    style={{ top: (minute / 60) * hourHeight }}
                    aria-hidden="true"
                  />
                ))}
                {tasks.flatMap((task) => {
                  if (task.completed) return [];
                  const due = timeValue(task.dueTime);
                  return due == null
                    ? []
                    : [
                        <div
                          key={`due-${task.id}`}
                          className="pointer-events-none absolute inset-x-0 z-10 border-t border-error-foreground/60"
                          style={{ top: (due / 60) * hourHeight }}
                          aria-hidden="true"
                        >
                          <span className="absolute right-1 -translate-y-full bg-card px-1 text-[10px] text-error-foreground">
                            Due {formatTimelineTime(due)} · {task.title}
                          </span>
                        </div>
                      ];
                })}
                {currentMinutes != null ? (
                  <div
                    data-timeline-current-time
                    // `bg-destructive` rather than a border color: the global `*` border reset
                    // is unlayered, so it wins over `border-<color>` utilities.
                    className="pointer-events-none absolute inset-x-0 z-30 h-0.5 bg-destructive"
                    style={{ top: (currentMinutes / 60) * hourHeight }}
                    aria-hidden="true"
                  />
                ) : null}
                {renderTimelineDropTargets?.({ hourHeight, planningIncrementMinutes })}
                {arrangedTasks.flatMap((task) => {
                  if (task.displayStartMinutes === null) return [];
                  const start = task.displayStartMinutes;
                  const duration = taskDuration(task);
                  const displayDuration = task.displayDurationMinutes;
                  const height = Math.max(
                    (MINIMUM_VISIBLE_BLOCK_MINUTES / 60) * hourHeight,
                    (Math.min(displayDuration, DAY_MINUTES - start) / 60) * hourHeight
                  );
                  const due = task.completed ? null : timeValue(task.dueTime);
                  const pending = pendingTaskIds.has(task.id);
                  const layout = intervalLayout.get(`task:${task.id}`) ?? { lane: 0, laneCount: 1 };
                  const overlapDescription =
                    layout.laneCount > 1 ? ", overlaps another planned item" : "";
                  const startPassed =
                    !task.completed && currentMinutes != null && start < currentMinutes;
                  const completedEnd = start + displayDuration;
                  // A retained scheduled slot is not a completion instant, so only a
                  // task placed from `completed_at` announces a completion time.
                  const completedDescription =
                    task.plannedStartMinutes != null
                      ? `completed, scheduled at ${formatTimelineTime(start)}`
                      : `completed at ${formatTimelineTime(completedEnd)}`;
                  return [
                    <div
                      key={task.id}
                      className="absolute z-20"
                      style={{
                        top: (start / 60) * hourHeight,
                        height,
                        left: `calc(${(layout.lane / layout.laneCount) * 100}% + 0.5rem)`,
                        width: `calc(${100 / layout.laneCount}% - 0.75rem)`
                      }}
                    >
                      <div
                        role={task.completed && !onOpenTask ? "group" : "button"}
                        tabIndex={task.completed && !onOpenTask ? undefined : 0}
                        data-timeline-task-id={task.id}
                        data-timeline-fixed={task.fixed || undefined}
                        data-timeline-completed={task.completed || undefined}
                        data-timeline-tone={
                          task.completed ? "muted" : task.fixed ? "theme" : "neutral"
                        }
                        title={task.title}
                        aria-label={
                          task.completed
                            ? `${task.title}, ${completedDescription}, estimated duration ${duration} minutes${timelineTaskMetadataDescription(task)}${overlapDescription}.${readOnly || pending ? "" : ` Use Up and Down arrows to move by ${planningIncrementMinutes} minutes; hold Shift to move by one hour.`}`
                            : `${task.title}, ${task.fixed ? "scheduled" : "automatic"} at ${formatTimelineTime(start)} for ${duration} minutes${due == null ? "" : `, due ${formatTimelineTime(due)}`}${timelineTaskMetadataDescription(task)}${overlapDescription}.${readOnly || pending ? "" : ` Use Up and Down arrows to move by ${planningIncrementMinutes} minutes; hold Shift to move by one hour.`}`
                        }
                        aria-disabled={
                          task.completed ? undefined : onOpenTask ? false : readOnly || pending
                        }
                        aria-keyshortcuts={
                          onOpenTask
                            ? "Enter Space ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
                            : "ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
                        }
                        className={cn(
                          "h-full min-h-8 select-none overflow-hidden rounded-lg border px-2 py-1 text-left shadow-sm outline-none",
                          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                          task.completed
                            ? "border-border bg-muted/80 text-muted-foreground"
                            : task.fixed
                              ? timelineFixedSurfaceClassName
                              : "border-border bg-background/95",
                          !readOnly && !pending && "cursor-grab touch-none active:cursor-grabbing",
                          (readOnly || pending) && !onOpenTask && "opacity-70",
                          (readOnly || pending) && onOpenTask && "cursor-pointer"
                        )}
                        onPointerDown={(event) => moveStart(event, task)}
                        onClick={() => {
                          if (suppressedTaskActivationRef.current === task.id) {
                            suppressedTaskActivationRef.current = null;
                            return;
                          }
                          onOpenTask?.(task.id);
                        }}
                        onKeyDown={(event) => {
                          if (onOpenTask && (event.key === "Enter" || event.key === " ")) {
                            event.preventDefault();
                            onOpenTask(task.id);
                            return;
                          }
                          if (readOnly || pending) return;
                          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                          event.preventDefault();
                          const delta =
                            (event.shiftKey ? 60 : planningIncrementMinutes) *
                            (event.key === "ArrowUp" ? -1 : 1);
                          const snapped = snapTimelineMinutes(
                            start + delta,
                            planningIncrementMinutes
                          );
                          const next = task.completed
                            ? Math.min(snapped, DAY_MINUTES - duration)
                            : snapped;
                          if (task.completed) {
                            void onCorrectCompletedTiming?.(task.id, next, duration);
                          } else {
                            void onChangeStart?.(task.id, next);
                          }
                        }}
                      >
                        <div className={cn("min-w-0 pb-2", !task.completed && "pr-7")}>
                          <span
                            data-timeline-start-time={formatTimelineTime(start)}
                            data-state={
                              task.completed ? "completed" : startPassed ? "past" : "scheduled"
                            }
                            className={cn(
                              "block bg-transparent text-[10px] font-semibold leading-3 tabular-nums",
                              startPassed
                                ? "text-warning-foreground"
                                : task.completed
                                  ? "text-muted-foreground"
                                  : task.fixed
                                    ? timelinePlanningTimeClassName
                                    : "text-muted-foreground"
                            )}
                          >
                            {task.completed
                              ? `${formatTimelineTime(start)}–${formatTimelineTime(completedEnd)} · Completed`
                              : `${formatTimelineTime(start)} · ${duration}m`}
                          </span>
                          <span className="mt-0.5 block min-w-0 break-words text-xs font-semibold leading-4">
                            {task.title}
                          </span>
                          <TimelineTaskMetadata task={task} />
                        </div>
                        {due != null && height >= 52 ? (
                          <span className="mt-0.5 flex items-center gap-1 text-[10px] text-error-foreground">
                            <Clock3Icon className="size-3" aria-hidden="true" /> Due{" "}
                            {formatTimelineTime(due)}
                          </span>
                        ) : null}
                      </div>
                      {!task.completed && !readOnly && fixedTaskIds.has(task.id) ? (
                        <button
                          type="button"
                          className="absolute right-1 top-1 grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`Return ${task.title} to automatic placement`}
                          title={`Return ${task.title} to automatic placement`}
                          disabled={pending}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => void onChangeStart?.(task.id, null)}
                        >
                          <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                      {!readOnly ? (
                        <button
                          type="button"
                          className="absolute inset-x-1 bottom-0 flex h-3 cursor-ns-resize touch-none items-end justify-center rounded-b-md text-muted-foreground outline-none hover:bg-background/60 focus-visible:h-5 focus-visible:bg-background/80 focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`Resize ${task.title}, currently ${duration} minutes. Use Up and Down arrows to change by ${planningIncrementMinutes} minutes; hold Shift to change by one hour.`}
                          aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
                          disabled={pending}
                          onPointerDown={(event) => resizeStart(event, task)}
                          onKeyDown={(event) => {
                            if (pending) return;
                            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                            event.preventDefault();
                            const delta =
                              (event.shiftKey ? 60 : planningIncrementMinutes) *
                              (event.key === "ArrowUp" ? -1 : 1);
                            const next = snapDuration(
                              duration + delta,
                              start,
                              planningIncrementMinutes
                            );
                            if (task.completed) {
                              void onCorrectCompletedTiming?.(task.id, start, next);
                            } else {
                              void onChangeDuration?.(task.id, next);
                            }
                          }}
                        >
                          <GripHorizontalIcon className="size-3" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  ];
                })}
                {timedEvents.map((event) => {
                  const start = Math.max(0, Math.min(DAY_MINUTES, event.startMinutes));
                  const end = Math.max(start + 1, Math.min(DAY_MINUTES, event.endMinutes));
                  const height = Math.max(
                    MINIMUM_EVENT_TARGET_SIZE_PX,
                    (MINIMUM_VISIBLE_BLOCK_MINUTES / 60) * hourHeight,
                    ((end - start) / 60) * hourHeight
                  );
                  const layout = intervalLayout.get(`event:${event.id}`) ?? {
                    lane: 0,
                    laneCount: 1
                  };
                  return (
                    <div
                      key={event.id}
                      className="pointer-events-none absolute z-[15]"
                      style={{
                        top: (start / 60) * hourHeight,
                        height,
                        left: `calc(${(layout.lane / layout.laneCount) * 100}% + 0.5rem)`,
                        width: `calc(${100 / layout.laneCount}% - 0.75rem)`
                      }}
                    >
                      <div
                        role="group"
                        aria-label={`${event.title}, ${formatTimelineTime(start)} to ${formatTimelineTime(end)}, ${eventSourceDescription(event)}${layout.laneCount > 1 ? ", overlaps another planned item" : ""}`}
                        data-calendar-event
                        data-calendar-event-kind="timed"
                        data-calendar-event-stale={event.stale || undefined}
                        style={
                          event.calendarColor
                            ? {
                                borderLeftColor: event.calendarColor,
                                backgroundColor: `${event.calendarColor}14`
                              }
                            : undefined
                        }
                        className="relative h-full min-h-11 overflow-visible rounded-md border border-l-[3px] border-dashed border-border-strong bg-muted/85 text-left"
                      >
                        <div className="h-full min-w-0 overflow-hidden py-1 pl-2 pr-11">
                          <p className="text-[10px] font-semibold leading-3 tabular-nums text-muted-foreground">
                            {formatTimelineTime(start)}–{formatTimelineTime(end)}
                          </p>
                          <p className="mt-0.5 break-words text-xs font-semibold leading-4">
                            {event.title}
                          </p>
                          <p
                            data-calendar-event-source
                            className={cn(
                              "mt-0.5 break-words text-[10px] leading-4 text-muted-foreground",
                              height < 60 && "sr-only"
                            )}
                          >
                            {eventSourceDescription(event)}
                          </p>
                        </div>
                        <span className="absolute right-0 top-0">
                          <TimelineEventActions
                            event={event}
                            disabled={readOnly || eventActionsDisabled}
                            pending={pendingEventIds.has(event.id)}
                            onCreateTask={onCreateTaskFromEvent}
                            stacked
                          />
                        </span>
                      </div>
                    </div>
                  );
                })}
                {arrangedTasks.length === 0 && visibleEvents.length === 0 ? (
                  <p className="pointer-events-none absolute left-4 right-4 top-24 rounded-lg border border-dashed bg-background/85 p-4 text-center text-sm text-muted-foreground">
                    {createEnabled
                      ? "Drag empty time to add a scheduled task, or add one to the day first."
                      : "Add a task to this day before planning it."}
                  </p>
                ) : null}
                {createPreview ? (
                  <TimelineCreateBlock
                    range={createPreview}
                    hourHeight={hourHeight}
                    title=""
                    interactive={false}
                  />
                ) : null}
                {createDraft ? (
                  <TimelineCreateBlock
                    range={createDraft}
                    hourHeight={hourHeight}
                    title={createDraft.title}
                    error={createDraft.error}
                    pending={createDraft.pending}
                    interactive
                    titleRef={createTitleRef}
                    onTitleChange={(title) =>
                      setCreateDraft((current) =>
                        current ? { ...current, title, error: null } : current
                      )
                    }
                    onSubmit={() => void submitCreateDraft()}
                    onCancel={() => {
                      setCreateDraft(null);
                      scrollRef.current?.focus();
                    }}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
