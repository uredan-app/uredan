"use client";

import { Clock3Icon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { cn } from "../lib/utils";

const HOUR_HEIGHT = 64;
const DAY_MINUTES = 1440;
const SNAP_MINUTES = 15;
const EMPTY_PENDING_TASK_IDS: ReadonlySet<string> = new Set();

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
  currentMinutes?: number | null;
  readOnly?: boolean;
  pendingTaskIds?: ReadonlySet<string>;
  className?: string;
  onChangeStart?: (taskId: string, startMinutes: number | null) => void | Promise<void>;
};

export function formatTimelineTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(DAY_MINUTES, minutes));
  if (bounded === DAY_MINUTES) return "24:00";
  const hours = Math.floor(bounded / 60);
  return `${String(hours).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
}

export function snapTimelineMinutes(minutes: number): number {
  return Math.max(0, Math.min(1425, Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES));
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
      end: Math.min(DAY_MINUTES, task.plannedStartMinutes! + (task.plannedMinutes ?? 30))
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

function nextAvailableStart(tasks: DayTimelineTask[], workStart: number): number {
  return snapTimelineMinutes(
    tasks.reduce((latest, task) => {
      if (task.plannedStartMinutes == null) return latest;
      return Math.max(latest, task.plannedStartMinutes + (task.plannedMinutes ?? 30));
    }, workStart)
  );
}

export function DayTimeline({
  tasks,
  workingHours,
  currentMinutes = null,
  readOnly = false,
  pendingTaskIds = EMPTY_PENDING_TASK_IDS,
  className,
  onChangeStart
}: DayTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [preview, setPreview] = useState<{ taskId: string; startMinutes: number } | null>(null);
  const scheduled = useMemo(
    () => tasks.filter((task) => task.plannedStartMinutes != null),
    [tasks]
  );
  const unscheduled = useMemo(
    () => tasks.filter((task) => task.plannedStartMinutes == null),
    [tasks]
  );
  const taskLayout = useMemo(() => layoutDayTimelineTasks(scheduled), [scheduled]);

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    viewport.scrollTop = Math.max(0, ((workingHours.startMinutes - 60) / 60) * HOUR_HEIGHT);
  }, [workingHours.startMinutes]);

  useEffect(
    () => () => {
      dragCleanupRef.current?.();
    },
    []
  );

  function pointerStart(event: PointerEvent<HTMLDivElement>, task: DayTimelineTask) {
    if (readOnly || pendingTaskIds.has(task.id) || task.plannedStartMinutes == null) return;
    const originY = event.clientY;
    const originMinutes = task.plannedStartMinutes;
    dragCleanupRef.current?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: globalThis.PointerEvent) => {
      setPreview({
        taskId: task.id,
        startMinutes: snapTimelineMinutes(
          originMinutes + ((moveEvent.clientY - originY) / HOUR_HEIGHT) * 60
        )
      });
    };
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", cancel);
      dragCleanupRef.current = null;
    };
    const finish = (upEvent: globalThis.PointerEvent) => {
      const next = snapTimelineMinutes(
        originMinutes + ((upEvent.clientY - originY) / HOUR_HEIGHT) * 60
      );
      setPreview(null);
      cleanup();
      if (next !== originMinutes) void onChangeStart?.(task.id, next);
    };
    const cancel = () => {
      setPreview(null);
      cleanup();
    };
    dragCleanupRef.current = cleanup;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", cancel);
  }

  const nextStart = nextAvailableStart(scheduled, workingHours.startMinutes);

  return (
    <section className={cn("grid min-h-0 gap-4 xl:grid-cols-[18rem_minmax(28rem,1fr)]", className)}>
      <div className="min-w-0 rounded-xl border bg-card/90 p-3 text-card-foreground">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Day tasks</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Schedule a start without changing the deadline.
            </p>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {formatTimelineTime(workingHours.startMinutes)}–
            {formatTimelineTime(workingHours.endMinutes)}
          </span>
        </div>
        <div className="mt-3 space-y-2" aria-label="Tasks without a timeline start">
          {unscheduled.length === 0 ? (
            <p className="rounded-lg bg-muted/60 px-3 py-4 text-sm text-muted-foreground">
              Every task has a place on the timeline.
            </p>
          ) : (
            unscheduled.map((task, index) => (
              <div key={task.id} className="rounded-lg border bg-background/90 p-3">
                <p
                  className={cn("text-sm font-medium", task.completed && "line-through opacity-70")}
                >
                  {task.title}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{task.plannedMinutes ? `${task.plannedMinutes} min` : "30 min block"}</span>
                  {!readOnly ? (
                    <button
                      type="button"
                      className="min-h-9 rounded-md px-2 font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      disabled={pendingTaskIds.has(task.id)}
                      onClick={() =>
                        void onChangeStart?.(
                          task.id,
                          snapTimelineMinutes(nextStart + index * SNAP_MINUTES)
                        )
                      }
                    >
                      Add at{" "}
                      {formatTimelineTime(snapTimelineMinutes(nextStart + index * SNAP_MINUTES))}
                    </button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        role="region"
        tabIndex={0}
        className="relative max-h-[min(68dvh,44rem)] min-h-[28rem] overflow-y-auto rounded-xl border bg-card/90 text-card-foreground outline-none overscroll-contain focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="24-hour task timeline"
      >
        <div className="relative ml-14" style={{ height: HOUR_HEIGHT * 24 }}>
          <div
            className="pointer-events-none absolute inset-x-0 bg-muted/45"
            style={{ top: 0, height: (workingHours.startMinutes / 60) * HOUR_HEIGHT }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 bg-muted/45"
            style={{
              top: (workingHours.endMinutes / 60) * HOUR_HEIGHT,
              bottom: 0
            }}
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
          {scheduled.map((task) => {
            const start =
              preview?.taskId === task.id ? preview.startMinutes : task.plannedStartMinutes!;
            const duration = task.plannedMinutes ?? 30;
            const height = Math.max(
              32,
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
                  aria-label={`${task.title}, planned ${formatTimelineTime(start)} for ${duration} minutes${due == null ? "" : `, due ${formatTimelineTime(due)}`}${overlapDescription}.${readOnly || pending ? "" : " Use Up and Down arrows to move by 15 minutes; hold Shift to move by one hour."}`}
                  aria-disabled={readOnly || pending}
                  aria-keyshortcuts="ArrowUp ArrowDown Shift+ArrowUp Shift+ArrowDown"
                  className={cn(
                    "h-full min-h-8 select-none overflow-hidden rounded-lg border border-primary/40 bg-accent px-3 py-2 text-left shadow-sm outline-none",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    !readOnly && !pending && "cursor-grab touch-none active:cursor-grabbing",
                    (readOnly || pending) && "opacity-70"
                  )}
                  onPointerDown={(event) => pointerStart(event, task)}
                  onKeyDown={(event) => {
                    if (readOnly || pending) return;
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    const delta =
                      (event.shiftKey ? 60 : SNAP_MINUTES) * (event.key === "ArrowUp" ? -1 : 1);
                    void onChangeStart?.(task.id, snapTimelineMinutes(start + delta));
                  }}
                >
                  <span className="block pr-7 text-[11px] font-medium tabular-nums text-muted-foreground">
                    {formatTimelineTime(start)} · {duration} min
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 block text-sm font-semibold leading-tight",
                      task.completed && "line-through"
                    )}
                  >
                    {task.title}
                  </span>
                  {due != null ? (
                    <span className="mt-1 flex items-center gap-1 text-[11px] text-error-foreground">
                      <Clock3Icon className="size-3" aria-hidden="true" /> Due{" "}
                      {formatTimelineTime(due)}
                    </span>
                  ) : null}
                </div>
                {!readOnly ? (
                  <button
                    type="button"
                    className="absolute right-1 top-1 grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Remove ${task.title} from timeline`}
                    disabled={pending}
                    onClick={() => void onChangeStart?.(task.id, null)}
                  >
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}
          {tasks.length === 0 ? (
            <p className="absolute left-4 right-4 top-24 rounded-lg border border-dashed bg-background/85 p-4 text-center text-sm text-muted-foreground">
              Plan a task for this day to place it on the timeline.
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
