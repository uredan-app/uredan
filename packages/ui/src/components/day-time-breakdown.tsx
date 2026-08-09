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
import { LabelColorIcon, type TaskLabelColorToken } from "./task-label-picker";
import type { TaskPriority } from "./task-card";
import { formatPlannedDuration, TaskPriorityIndicator } from "./task-property-controls";

export type DayTimeBreakdownLabel = {
  name: string;
  colorToken?: TaskLabelColorToken;
};

export type DayTimeBreakdownItem = {
  plannedMinutes?: number | null;
  completed?: boolean;
  priority: TaskPriority;
  listName?: string | null;
  labels?: readonly DayTimeBreakdownLabel[];
};

export type DayTimeBreakdownSegment = {
  key: string;
  label: string;
  minutes: number;
  colorToken?: TaskLabelColorToken;
  priority?: TaskPriority;
};

export type DayTimeBreakdownData = {
  totalMinutes: number;
  lists: DayTimeBreakdownSegment[];
  labels: DayTimeBreakdownSegment[];
  priorities: DayTimeBreakdownSegment[];
};

export type DayTimeBreakdownProps = {
  dateLabel: string;
  items: readonly DayTimeBreakdownItem[];
  totalMinutes?: number | null;
  triggerClassName?: string;
  unavailableClassName?: string;
  contentClassName?: string;
  align?: PopoverContentProps["align"];
  side?: PopoverContentProps["side"];
};

const priorityOrder = ["high", "medium", "low", "none"] as const;
const priorityLabels: Record<TaskPriority, string> = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
  none: "No priority"
};

function addMinutes(target: Map<string, number>, key: string, minutes: number) {
  target.set(key, (target.get(key) ?? 0) + minutes);
}

function sortedSegments(minutesByKey: ReadonlyMap<string, number>): DayTimeBreakdownSegment[] {
  return Array.from(minutesByKey, ([label, minutes]) => ({ key: label, label, minutes })).sort(
    (left, right) => right.minutes - left.minutes || left.label.localeCompare(right.label)
  );
}

function calculateDayTimeBreakdown(items: readonly DayTimeBreakdownItem[]): DayTimeBreakdownData {
  const listMinutes = new Map<string, number>();
  const labelMinutes = new Map<string, number>();
  const labelColors = new Map<string, TaskLabelColorToken>();
  const priorityMinutes = new Map<TaskPriority, number>();
  let totalMinutes = 0;

  for (const item of items) {
    const minutes = item.completed ? 0 : (item.plannedMinutes ?? 0);
    if (minutes <= 0) continue;

    totalMinutes += minutes;
    addMinutes(listMinutes, item.listName?.trim() || "No list", minutes);
    addMinutes(priorityMinutes, item.priority, minutes);

    const uniqueLabels = new Map<string, DayTimeBreakdownLabel>();
    for (const label of item.labels ?? []) {
      const name = label.name.trim();
      if (!name || uniqueLabels.has(name)) continue;
      uniqueLabels.set(name, label);
    }

    if (uniqueLabels.size === 0) {
      addMinutes(labelMinutes, "No labels", minutes);
    } else {
      for (const [name, label] of uniqueLabels) {
        addMinutes(labelMinutes, name, minutes);
        if (label.colorToken && !labelColors.has(name)) labelColors.set(name, label.colorToken);
      }
    }
  }

  return {
    totalMinutes,
    lists: sortedSegments(listMinutes),
    labels: sortedSegments(labelMinutes).map((segment) => {
      const colorToken = labelColors.get(segment.label);
      return colorToken ? { ...segment, colorToken } : segment;
    }),
    priorities: priorityOrder.flatMap((priority) => {
      const minutes = priorityMinutes.get(priority);
      return minutes
        ? [
            {
              key: priority,
              label: priorityLabels[priority],
              minutes,
              priority
            }
          ]
        : [];
    })
  };
}

function SegmentSection({
  heading,
  segments,
  totalMinutes,
  description,
  renderMarker,
  headingId
}: {
  heading: string;
  segments: readonly DayTimeBreakdownSegment[];
  totalMinutes: number;
  description?: string;
  renderMarker?: (segment: DayTimeBreakdownSegment) => ReactNode;
  headingId: string;
}) {
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-1.5">
        <h3 id={headingId} className="text-xs font-semibold text-foreground">
          {heading}
        </h3>
        {description ? (
          <p className="mt-0.5 text-[0.6875rem] leading-4 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <ul className="space-y-2">
        {segments.map((segment) => (
          <li key={segment.key} data-segment={segment.key}>
            <div className="flex min-w-0 items-center justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                {renderMarker?.(segment)}
                <span className="truncate">{segment.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatPlannedDuration(segment.minutes)}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div
                className="h-full rounded-full bg-foreground/45"
                style={{ width: `${Math.min(100, (segment.minutes / totalMinutes) * 100)}%` }}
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
  triggerClassName,
  unavailableClassName,
  contentClassName,
  align = "end",
  side = "bottom"
}: DayTimeBreakdownProps) {
  const headingIdPrefix = useId();
  const breakdown = calculateDayTimeBreakdown(items);
  const resolvedTotalMinutes = totalMinutes === undefined ? breakdown.totalMinutes : totalMinutes;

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

  return (
    <Popover>
      <PopoverTrigger
        data-slot="day-time-breakdown-trigger"
        type="button"
        openOnHover
        delay={250}
        closeDelay={120}
        aria-label={accessibleTotal}
        aria-description={`Show time breakdown for ${dateLabel}`}
        title={`Show time breakdown for ${dateLabel}`}
        className={cn(
          "inline-flex items-center justify-center rounded-md tabular-nums outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          triggerClassName
        )}
      >
        {formatPlannedDuration(resolvedTotalMinutes)}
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
          <PopoverTitle>Time breakdown</PopoverTitle>
          <PopoverDescription>
            {dateLabel} · {accessibleTotal}
          </PopoverDescription>
        </PopoverHeader>

        {resolvedTotalMinutes === 0 ? (
          <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">
            No remaining planned time for this day.
          </p>
        ) : (
          <div className="space-y-4">
            <SegmentSection
              heading="Lists"
              headingId={`${headingIdPrefix}-lists`}
              segments={breakdown.lists}
              totalMinutes={resolvedTotalMinutes}
            />
            <SegmentSection
              heading="Labels"
              headingId={`${headingIdPrefix}-labels`}
              description="Tasks with multiple labels appear in each label."
              segments={breakdown.labels}
              totalMinutes={resolvedTotalMinutes}
              renderMarker={(segment) =>
                segment.colorToken ? <LabelColorIcon colorToken={segment.colorToken} /> : null
              }
            />
            <SegmentSection
              heading="Priority"
              headingId={`${headingIdPrefix}-priority`}
              segments={breakdown.priorities}
              totalMinutes={resolvedTotalMinutes}
              renderMarker={(segment) =>
                segment.priority && segment.priority !== "none" ? (
                  <TaskPriorityIndicator
                    priority={segment.priority}
                    decorative
                    className="shrink-0 text-muted-foreground"
                  />
                ) : null
              }
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export { calculateDayTimeBreakdown, DayTimeBreakdown };
