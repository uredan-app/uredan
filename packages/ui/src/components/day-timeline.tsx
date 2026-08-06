"use client";

import { Clock3Icon, GripHorizontalIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { cn } from "../lib/utils";

const HOUR_HEIGHT = 96;
const DAY_MINUTES = 1440;
const DEFAULT_DURATION_MINUTES = 30;
const MINIMUM_VISIBLE_BLOCK_MINUTES = 22;
const EMPTY_PENDING_TASK_IDS: ReadonlySet<string> = new Set();

export type PlanningIncrementMinutes = 5 | 10 | 15 | 30;

export type DayTimelineTask = {
  id: string;
  title: string;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  dueTime?: string | null;
  completed?: boolean;
};

export type DayTimelineProps = {
  tasks: DayTimelineTask[];
  workingHours: { startMinutes: number; endMinutes: number };
  planningIncrementMinutes?: PlanningIncrementMinutes;
  currentMinutes?: number | null;
  readOnly?: boolean;
  pendingTaskIds?: ReadonlySet<string>;
  className?: string;
  onChangeStart?: (taskId: string, startMinutes: number | null) => void | Promise<void>;
  onChangeDuration?: (taskId: string, durationMinutes: number) => void | Promise<void>;
};

export type ArrangedDayTimelineTask = DayTimelineTask & {
  displayStartMinutes: number;
  fixed: boolean;
};

export function formatTimelineTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(DAY_MINUTES, minutes));
  if (bounded === DAY_MINUTES) return "24:00";
  const hours = Math.floor(bounded / 60);
  return `${String(hours).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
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

function nextFlexibleStart(
  requestedStart: number,
  duration: number,
  fixedIntervals: Array<{ start: number; end: number }>,
  increment: PlanningIncrementMinutes
): number {
  let start = snapTimelineMinutesUp(requestedStart, increment);
  for (const interval of fixedIntervals) {
    if (start + duration <= interval.start) break;
    if (start < interval.end && start + duration > interval.start) {
      start = snapTimelineMinutesUp(interval.end, increment);
    }
  }
  return Math.min(DAY_MINUTES - increment, start);
}

export function arrangeDayTimelineTasks(
  tasks: DayTimelineTask[],
  workingStartMinutes: number,
  increment: PlanningIncrementMinutes = 5
): ArrangedDayTimelineTask[] {
  const activeTasks = tasks.filter((task) => !task.completed);
  const fixedIntervals = activeTasks
    .filter((task) => task.plannedStartMinutes != null)
    .map((task) => ({
      start: task.plannedStartMinutes!,
      end: Math.min(DAY_MINUTES, task.plannedStartMinutes! + taskDuration(task))
    }))
    .toSorted((left, right) => left.start - right.start || left.end - right.end);
  let flexibleCursor = snapTimelineMinutesUp(workingStartMinutes, increment);

  return activeTasks.map((task) => {
    if (task.plannedStartMinutes != null) {
      return { ...task, displayStartMinutes: task.plannedStartMinutes, fixed: true };
    }
    const displayStartMinutes = nextFlexibleStart(
      flexibleCursor,
      taskDuration(task),
      fixedIntervals,
      increment
    );
    flexibleCursor = displayStartMinutes + taskDuration(task);
    return { ...task, displayStartMinutes, fixed: false };
  });
}

export type DayTimelineTaskLayout = {
  lane: number;
  laneCount: number;
};

export function layoutDayTimelineTasks(
  tasks: DayTimelineTask[]
): ReadonlyMap<string, DayTimelineTaskLayout> {
  const sorted = tasks
    .filter((task) => task.plannedStartMinutes != null)
    .map((task) => ({
      id: task.id,
      start: task.plannedStartMinutes!,
      end: Math.min(
        DAY_MINUTES,
        task.plannedStartMinutes! + Math.max(taskDuration(task), MINIMUM_VISIBLE_BLOCK_MINUTES)
      )
    }))
    .toSorted((left, right) => left.start - right.start || left.id.localeCompare(right.id));
  const result = new Map<string, DayTimelineTaskLayout>();
  let group: Array<{ id: string; lane: number }> = [];
  let groupEnd = -1;
  let laneEnds: number[] = [];

  function commitGroup() {
    const laneCount = laneEnds.length;
    for (const item of group) result.set(item.id, { lane: item.lane, laneCount });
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
    group.push({ id: item.id, lane });
    groupEnd = Math.max(groupEnd, item.end);
  }
  if (group.length > 0) commitGroup();
  return result;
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

export function DayTimeline({
  tasks,
  workingHours,
  planningIncrementMinutes = 5,
  currentMinutes = null,
  readOnly = false,
  pendingTaskIds = EMPTY_PENDING_TASK_IDS,
  className,
  onChangeStart,
  onChangeDuration
}: DayTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const interactionCleanupRef = useRef<(() => void) | null>(null);
  const [movePreview, setMovePreview] = useState<{
    taskId: string;
    startMinutes: number;
  } | null>(null);
  const [durationPreview, setDurationPreview] = useState<{
    taskId: string;
    durationMinutes: number;
  } | null>(null);
  const arrangedTasks = useMemo(() => {
    const previewedTasks = tasks.map((task) => ({
      ...task,
      ...(movePreview?.taskId === task.id ? { plannedStartMinutes: movePreview.startMinutes } : {}),
      ...(durationPreview?.taskId === task.id
        ? { plannedMinutes: durationPreview.durationMinutes }
        : {})
    }));
    return arrangeDayTimelineTasks(
      previewedTasks,
      Math.max(workingHours.startMinutes, currentMinutes ?? workingHours.startMinutes),
      planningIncrementMinutes
    );
  }, [
    currentMinutes,
    durationPreview,
    movePreview,
    planningIncrementMinutes,
    tasks,
    workingHours.startMinutes
  ]);
  const fixedTaskIds = useMemo(
    () => new Set(tasks.filter((task) => task.plannedStartMinutes != null).map((task) => task.id)),
    [tasks]
  );
  const taskLayout = useMemo(
    () =>
      layoutDayTimelineTasks(
        arrangedTasks.map((task) => ({
          ...task,
          plannedStartMinutes: task.displayStartMinutes
        }))
      ),
    [arrangedTasks]
  );

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const automaticStart = Math.max(
      workingHours.startMinutes,
      currentMinutes ?? workingHours.startMinutes
    );
    viewport.scrollTop = Math.max(0, ((automaticStart - 60) / 60) * HOUR_HEIGHT);
  }, [currentMinutes, workingHours.startMinutes]);

  useEffect(
    () => () => {
      interactionCleanupRef.current?.();
    },
    []
  );

  function moveStart(event: PointerEvent<HTMLDivElement>, task: ArrangedDayTimelineTask) {
    if (readOnly || pendingTaskIds.has(task.id)) return;
    const originY = event.clientY;
    const originMinutes = task.displayStartMinutes;
    interactionCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      setMovePreview({
        taskId: task.id,
        startMinutes: snapTimelineMinutes(
          originMinutes + ((moveEvent.clientY - originY) / HOUR_HEIGHT) * 60,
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
      const next = snapTimelineMinutes(
        originMinutes + ((upEvent.clientY - originY) / HOUR_HEIGHT) * 60,
        planningIncrementMinutes
      );
      setMovePreview(null);
      cleanup();
      if (next !== originMinutes) void onChangeStart?.(task.id, next);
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
    if (readOnly || pendingTaskIds.has(task.id)) return;
    event.preventDefault();
    event.stopPropagation();
    const originY = event.clientY;
    const originDuration = taskDuration(task);
    interactionCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      setDurationPreview({
        taskId: task.id,
        durationMinutes: snapDuration(
          originDuration + ((moveEvent.clientY - originY) / HOUR_HEIGHT) * 60,
          task.displayStartMinutes,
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
        originDuration + ((upEvent.clientY - originY) / HOUR_HEIGHT) * 60,
        task.displayStartMinutes,
        planningIncrementMinutes
      );
      setDurationPreview(null);
      cleanup();
      if (next !== originDuration) void onChangeDuration?.(task.id, next);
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

  return (
    <section className={cn("grid min-h-0 gap-4 xl:grid-cols-[18rem_minmax(28rem,1fr)]", className)}>
      <div className="min-w-0 rounded-xl border bg-card/90 p-3 text-card-foreground xl:max-h-[min(72dvh,48rem)] xl:overflow-y-auto">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Day plan</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Flexible tasks follow list order. Move one to fix its time.
            </p>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {formatTimelineTime(workingHours.startMinutes)}–
            {formatTimelineTime(workingHours.endMinutes)}
          </span>
        </div>
        <ol className="mt-3 space-y-2" aria-label="Tasks in day planning order">
          {arrangedTasks.length === 0 ? (
            <li className="rounded-lg bg-muted/60 px-3 py-4 text-sm text-muted-foreground">
              Add a task to this day before planning it.
            </li>
          ) : (
            arrangedTasks.map((task) => (
              <li
                key={task.id}
                data-timeline-fixed={task.fixed || undefined}
                className={cn(
                  "rounded-lg border px-3 py-2.5",
                  task.fixed ? "border-primary/60 bg-primary/10" : "border-border bg-background/90"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm font-medium leading-5">{task.title}</p>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatTimelineTime(task.displayStartMinutes)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {taskDuration(task)} min · {task.fixed ? "Fixed" : "Automatic"}
                </p>
              </li>
            ))
          )}
        </ol>
      </div>

      <div
        ref={scrollRef}
        role="region"
        tabIndex={0}
        className="relative max-h-[min(72dvh,48rem)] min-h-[28rem] overflow-y-auto rounded-xl border bg-card/90 text-card-foreground outline-none overscroll-contain focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="24-hour day plan"
      >
        <div className="relative ml-14" style={{ height: HOUR_HEIGHT * 24 }}>
          <div
            className="pointer-events-none absolute inset-x-0 bg-muted/45"
            style={{ top: 0, height: (workingHours.startMinutes / 60) * HOUR_HEIGHT }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 bg-muted/45"
            style={{ top: (workingHours.endMinutes / 60) * HOUR_HEIGHT, bottom: 0 }}
            aria-hidden="true"
          />
          {Array.from({ length: 25 }, (_, hour) => (
            <div
              key={hour}
              className="pointer-events-none absolute inset-x-0 border-t border-border/70"
              style={{ top: hour * HOUR_HEIGHT }}
              aria-hidden="true"
            >
              <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] tabular-nums text-muted-foreground">
                {formatTimelineTime(hour * 60)}
              </span>
            </div>
          ))}
          {[workingHours.startMinutes, workingHours.endMinutes].map((minute) => (
            <div
              key={minute}
              className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-foreground/40"
              style={{ top: (minute / 60) * HOUR_HEIGHT }}
              aria-hidden="true"
            />
          ))}
          {tasks.flatMap((task) => {
            const due = timeValue(task.dueTime);
            return due == null
              ? []
              : [
                  <div
                    key={`due-${task.id}`}
                    className="pointer-events-none absolute inset-x-0 z-10 border-t border-error-foreground/60"
                    style={{ top: (due / 60) * HOUR_HEIGHT }}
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
              className="pointer-events-none absolute inset-x-0 z-30 border-t-2 border-error-foreground"
              style={{ top: (currentMinutes / 60) * HOUR_HEIGHT }}
              aria-hidden="true"
            />
          ) : null}
          {arrangedTasks.map((task) => {
            const start = task.displayStartMinutes;
            const duration = taskDuration(task);
            const height = Math.max(
              (MINIMUM_VISIBLE_BLOCK_MINUTES / 60) * HOUR_HEIGHT,
              (Math.min(duration, DAY_MINUTES - start) / 60) * HOUR_HEIGHT
            );
            const due = timeValue(task.dueTime);
            const pending = pendingTaskIds.has(task.id);
            const layout = taskLayout.get(task.id) ?? { lane: 0, laneCount: 1 };
            const overlapDescription =
              layout.laneCount > 1 ? ", overlaps another planned task" : "";
            return (
              <div
                key={task.id}
                className="absolute z-20"
                style={{
                  top: (start / 60) * HOUR_HEIGHT,
                  height,
                  left: `calc(${(layout.lane / layout.laneCount) * 100}% + 0.5rem)`,
                  width: `calc(${100 / layout.laneCount}% - 0.75rem)`
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-timeline-fixed={task.fixed || undefined}
                  title={task.title}
                  aria-label={`${task.title}, ${task.fixed ? "fixed" : "automatic"} at ${formatTimelineTime(start)} for ${duration} minutes${due == null ? "" : `, due ${formatTimelineTime(due)}`}${overlapDescription}.${readOnly || pending ? "" : ` Use Up and Down arrows to move by ${planningIncrementMinutes} minutes; hold Shift to move by one hour.`}`}
                  aria-disabled={readOnly || pending}
                  aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
                  className={cn(
                    "h-full min-h-8 select-none overflow-hidden rounded-lg border px-2 py-1 text-left shadow-sm outline-none",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    task.fixed
                      ? "border-primary/60 bg-primary/15"
                      : "border-border bg-background/95",
                    !readOnly && !pending && "cursor-grab touch-none active:cursor-grabbing",
                    (readOnly || pending) && "opacity-70"
                  )}
                  onPointerDown={(event) => moveStart(event, task)}
                  onKeyDown={(event) => {
                    if (readOnly || pending) return;
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    const delta =
                      (event.shiftKey ? 60 : planningIncrementMinutes) *
                      (event.key === "ArrowUp" ? -1 : 1);
                    void onChangeStart?.(
                      task.id,
                      snapTimelineMinutes(start + delta, planningIncrementMinutes)
                    );
                  }}
                >
                  <div className="flex min-w-0 items-start gap-2 pr-7 leading-4">
                    <span className="shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground">
                      {formatTimelineTime(start)} · {duration}m
                    </span>
                    <span className="min-w-0 overflow-hidden text-xs font-semibold">
                      {task.title}
                    </span>
                  </div>
                  {due != null && height >= 52 ? (
                    <span className="mt-0.5 flex items-center gap-1 text-[10px] text-error-foreground">
                      <Clock3Icon className="size-3" aria-hidden="true" /> Due{" "}
                      {formatTimelineTime(due)}
                    </span>
                  ) : null}
                </div>
                {!readOnly && fixedTaskIds.has(task.id) ? (
                  <button
                    type="button"
                    className="absolute right-1 top-1 grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Return ${task.title} to automatic placement`}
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
                      void onChangeDuration?.(
                        task.id,
                        snapDuration(duration + delta, start, planningIncrementMinutes)
                      );
                    }}
                  >
                    <GripHorizontalIcon className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}
          {arrangedTasks.length === 0 ? (
            <p className="absolute left-4 right-4 top-24 rounded-lg border border-dashed bg-background/85 p-4 text-center text-sm text-muted-foreground">
              Add a task to this day before planning it.
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
