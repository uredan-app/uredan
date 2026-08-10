"use client";

import { type ReactNode, useId } from "react";

import { cn } from "../lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  type PopoverContentProps
} from "./popover";
import { formatPlannedDuration } from "./task-property-controls";

export type DayTimeBreakdownItem = {
  plannedMinutes?: number | null;
  completed?: boolean;
};

export type DayTimeBreakdownSegment = {
  key: "completed" | "remaining";
  label: string;
  minutes: number;
  count: number;
};

export type DayTimeBreakdownData = {
  totalMinutes: number;
  totalCount: number;
  completedMinutes: number;
  completedCount: number;
  remainingMinutes: number;
  remainingCount: number;
  segments: DayTimeBreakdownSegment[];
};

export type DayTimeBreakdownProps = {
  dateLabel: string;
  items: readonly DayTimeBreakdownItem[];
  totalMinutes?: number | null;
  triggerContent?: ReactNode;
  triggerAriaLabel?: string;
  triggerAriaDescription?: string;
  triggerAriaCurrent?: "date";
  openOnHover?: boolean;
  triggerClassName?: string;
  unavailableClassName?: string;
  contentClassName?: string;
  align?: PopoverContentProps["align"];
  side?: PopoverContentProps["side"];
};

type SegmentAggregate = {
  minutes: number;
  count: number;
};

function calculateDayTimeBreakdown(items: readonly DayTimeBreakdownItem[]): DayTimeBreakdownData {
  const completed: SegmentAggregate = { minutes: 0, count: 0 };
  const remaining: SegmentAggregate = { minutes: 0, count: 0 };

  for (const item of items) {
    const minutes = Math.max(0, item.plannedMinutes ?? 0);
    const aggregate = item.completed ? completed : remaining;
    aggregate.minutes += minutes;
    aggregate.count += 1;
  }

  return {
    totalMinutes: completed.minutes + remaining.minutes,
    totalCount: completed.count + remaining.count,
    completedMinutes: completed.minutes,
    completedCount: completed.count,
    remainingMinutes: remaining.minutes,
    remainingCount: remaining.count,
    segments: [
      { key: "completed", label: "Completed", ...completed },
      { key: "remaining", label: "Remaining", ...remaining }
    ]
  };
}

function SegmentSection({
  heading,
  segments,
  totalCount,
  headingId
}: {
  heading: string;
  segments: readonly DayTimeBreakdownSegment[];
  totalCount: number;
  headingId: string;
}) {
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-1.5">
        <h3 id={headingId} className="text-xs font-semibold text-foreground">
          {heading}
        </h3>
      </div>
      <ul className="space-y-2">
        {segments.map((segment) => (
          <li key={segment.key} data-segment={segment.key}>
            <div className="flex min-w-0 items-center justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    segment.key === "completed"
                      ? "bg-success"
                      : "border border-muted-foreground bg-transparent"
                  )}
                  aria-hidden="true"
                />
                <span className="truncate">{segment.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {segment.count} {segment.count === 1 ? "task" : "tasks"} ·{" "}
                {formatPlannedDuration(segment.minutes)}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div
                data-segment-bar={segment.key}
                className={cn(
                  "h-full rounded-full",
                  segment.key === "completed" ? "bg-success" : "bg-foreground/45"
                )}
                style={{
                  width: `${totalCount > 0 ? Math.min(100, (segment.count / totalCount) * 100) : 0}%`
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DayTimeBreakdown({
  dateLabel,
  items,
  totalMinutes,
  triggerContent,
  triggerAriaLabel,
  triggerAriaDescription,
  triggerAriaCurrent,
  openOnHover = true,
  triggerClassName,
  unavailableClassName,
  contentClassName,
  align = "end",
  side = "bottom"
}: DayTimeBreakdownProps) {
  const headingIdPrefix = useId();
  const breakdown = calculateDayTimeBreakdown(items);
  const resolvedTotalMinutes =
    totalMinutes === undefined ? breakdown.remainingMinutes : totalMinutes;

  if (resolvedTotalMinutes === null) {
    return (
      <span
        data-slot="day-time-breakdown-unavailable"
        className={cn("inline-flex items-center justify-center tabular-nums", unavailableClassName)}
        aria-label="Planned time unavailable"
      >
        —
      </span>
    );
  }

  const accessibleTotal = `${formatPlannedDuration(resolvedTotalMinutes, "long")} remaining planned time`;
  const completedSummary =
    breakdown.totalCount === 0
      ? "No tasks"
      : `${breakdown.completedCount} of ${breakdown.totalCount} ${
          breakdown.totalCount === 1 ? "task" : "tasks"
        } completed`;

  return (
    <Popover>
      <PopoverTrigger
        data-slot="day-time-breakdown-trigger"
        type="button"
        openOnHover={openOnHover}
        delay={250}
        closeDelay={120}
        aria-label={triggerAriaLabel ?? accessibleTotal}
        aria-description={triggerAriaDescription ?? `Show task completion for ${dateLabel}`}
        aria-current={triggerAriaCurrent}
        title={`Show task completion for ${dateLabel}`}
        className={cn(
          "inline-flex items-center justify-center rounded-md tabular-nums outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          triggerClassName
        )}
      >
        {triggerContent ?? formatPlannedDuration(resolvedTotalMinutes)}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        className={cn(
          "max-h-[min(32rem,calc(100dvh-2rem))] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto p-3",
          contentClassName
        )}
      >
        <PopoverHeader className="mb-4">
          <PopoverTitle>Task completion</PopoverTitle>
          <PopoverDescription>
            {dateLabel} · {completedSummary} · {accessibleTotal}
          </PopoverDescription>
        </PopoverHeader>

        {breakdown.totalCount === 0 ? (
          <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">
            No tasks to summarize for this day.
          </p>
        ) : (
          <div className="space-y-4">
            <SegmentSection
              heading="Completion"
              headingId={`${headingIdPrefix}-completion`}
              segments={breakdown.segments}
              totalCount={breakdown.totalCount}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export { calculateDayTimeBreakdown, DayTimeBreakdown };
