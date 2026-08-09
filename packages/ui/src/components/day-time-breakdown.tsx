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
  count: number;
  colorToken?: TaskLabelColorToken;
  priority?: TaskPriority;
};

export type DayTimeBreakdownData = {
  totalMinutes: number;
  totalCount: number;
  lists: DayTimeBreakdownSegment[];
  labels: DayTimeBreakdownSegment[];
  priorities: DayTimeBreakdownSegment[];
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

const priorityOrder = ["high", "medium", "low", "none"] as const;
const priorityLabels: Record<TaskPriority, string> = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
  none: "No priority"
};

type SegmentAggregate = {
  minutes: number;
  count: number;
};

function addItem(target: Map<string, SegmentAggregate>, key: string, minutes: number) {
  const current = target.get(key);
  target.set(key, {
    minutes: (current?.minutes ?? 0) + minutes,
    count: (current?.count ?? 0) + 1
  });
}

function sortedSegments(
  aggregatesByKey: ReadonlyMap<string, SegmentAggregate>
): DayTimeBreakdownSegment[] {
  return Array.from(aggregatesByKey, ([label, aggregate]) => ({
    key: label,
    label,
    ...aggregate
  })).sort(
    (left, right) =>
      right.minutes - left.minutes ||
      right.count - left.count ||
      left.label.localeCompare(right.label)
  );
}

function calculateDayTimeBreakdown(items: readonly DayTimeBreakdownItem[]): DayTimeBreakdownData {
  const listAggregates = new Map<string, SegmentAggregate>();
  const labelAggregates = new Map<string, SegmentAggregate>();
  const labelColors = new Map<string, TaskLabelColorToken>();
  const priorityAggregates = new Map<TaskPriority, SegmentAggregate>();
  let totalMinutes = 0;
  let totalCount = 0;

  for (const item of items) {
    if (item.completed) continue;

    const minutes = Math.max(0, item.plannedMinutes ?? 0);

    totalMinutes += minutes;
    totalCount += 1;
    addItem(listAggregates, item.listName?.trim() || "No list", minutes);
    addItem(priorityAggregates, item.priority, minutes);

    const uniqueLabels = new Map<string, DayTimeBreakdownLabel>();
    for (const label of item.labels ?? []) {
      const name = label.name.trim();
      if (!name || uniqueLabels.has(name)) continue;
      uniqueLabels.set(name, label);
    }

    if (uniqueLabels.size === 0) {
      addItem(labelAggregates, "No labels", minutes);
    } else {
      for (const [name, label] of uniqueLabels) {
        addItem(labelAggregates, name, minutes);
        if (label.colorToken && !labelColors.has(name)) labelColors.set(name, label.colorToken);
      }
    }
  }

  return {
    totalMinutes,
    totalCount,
    lists: sortedSegments(listAggregates),
    labels: sortedSegments(labelAggregates).map((segment) => {
      const colorToken = labelColors.get(segment.label);
      return colorToken ? { ...segment, colorToken } : segment;
    }),
    priorities: priorityOrder.flatMap((priority) => {
      const aggregate = priorityAggregates.get(priority);
      return aggregate
        ? [
            {
              key: priority,
              label: priorityLabels[priority],
              ...aggregate,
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
                {segment.count} {segment.count === 1 ? "task" : "tasks"} ·{" "}
                {formatPlannedDuration(segment.minutes)}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div
                className="h-full rounded-full bg-foreground/45"
                style={{
                  width: `${
                    totalMinutes > 0 ? Math.min(100, (segment.minutes / totalMinutes) * 100) : 0
                  }%`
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
        openOnHover={openOnHover}
        delay={250}
        closeDelay={120}
        aria-label={triggerAriaLabel ?? accessibleTotal}
        aria-description={triggerAriaDescription ?? `Show time breakdown for ${dateLabel}`}
        aria-current={triggerAriaCurrent}
        title={`Show time breakdown for ${dateLabel}`}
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
          <PopoverTitle>Time breakdown</PopoverTitle>
          <PopoverDescription>
            {dateLabel} · {accessibleTotal}
          </PopoverDescription>
        </PopoverHeader>

        {breakdown.totalCount === 0 ? (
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
