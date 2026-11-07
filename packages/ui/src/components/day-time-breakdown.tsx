"use client";

import { type ReactNode, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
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
  remainingMinutes: number;
  remainingCount: number;
  completedCount: number;
  totalCount: number;
  colorToken?: TaskLabelColorToken;
  priority?: TaskPriority;
};

export type DayTimeBreakdownData = {
  totalMinutes: number;
  totalCount: number;
  completedMinutes: number;
  completedCount: number;
  remainingMinutes: number;
  remainingCount: number;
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
  dailyCapacityMinutes?: number;
  planningAction?: {
    label: string;
    onSelect: (returnFocus?: HTMLElement) => void;
    disabled?: boolean;
    disabledReason?: string;
  };
};

type SegmentAggregate = {
  remainingMinutes: number;
  remainingCount: number;
  completedCount: number;
  totalCount: number;
};

const priorityOrder = ["high", "medium", "low", "none"] as const;
const priorityLabels: Record<TaskPriority, string> = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
  none: "No priority"
};

function addItem(
  target: Map<string, SegmentAggregate>,
  key: string,
  completed: boolean,
  minutes: number
) {
  const current = target.get(key) ?? {
    remainingMinutes: 0,
    remainingCount: 0,
    completedCount: 0,
    totalCount: 0
  };
  target.set(key, {
    remainingMinutes: current.remainingMinutes + (completed ? 0 : minutes),
    remainingCount: current.remainingCount + (completed ? 0 : 1),
    completedCount: current.completedCount + (completed ? 1 : 0),
    totalCount: current.totalCount + 1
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
      right.remainingMinutes - left.remainingMinutes ||
      right.remainingCount - left.remainingCount ||
      right.totalCount - left.totalCount ||
      left.label.localeCompare(right.label)
  );
}

function calculateDayTimeBreakdown(items: readonly DayTimeBreakdownItem[]): DayTimeBreakdownData {
  const listAggregates = new Map<string, SegmentAggregate>();
  const labelAggregates = new Map<string, SegmentAggregate>();
  const labelColors = new Map<string, TaskLabelColorToken>();
  const priorityAggregates = new Map<TaskPriority, SegmentAggregate>();
  let completedMinutes = 0;
  let completedCount = 0;
  let remainingMinutes = 0;
  let remainingCount = 0;

  for (const item of items) {
    const minutes = Math.max(0, item.plannedMinutes ?? 0);
    const completed = Boolean(item.completed);

    if (completed) {
      completedMinutes += minutes;
      completedCount += 1;
    } else {
      remainingMinutes += minutes;
      remainingCount += 1;
    }

    addItem(listAggregates, item.listName?.trim() || "No list", completed, minutes);
    addItem(priorityAggregates, item.priority, completed, minutes);

    const uniqueLabels = new Map<string, DayTimeBreakdownLabel>();
    for (const label of item.labels ?? []) {
      const name = label.name.trim();
      if (!name || uniqueLabels.has(name)) continue;
      uniqueLabels.set(name, label);
    }

    if (uniqueLabels.size === 0) {
      addItem(labelAggregates, "No labels", completed, minutes);
    } else {
      for (const [name, label] of uniqueLabels) {
        addItem(labelAggregates, name, completed, minutes);
        if (label.colorToken && !labelColors.has(name)) labelColors.set(name, label.colorToken);
      }
    }
  }

  return {
    totalMinutes: completedMinutes + remainingMinutes,
    totalCount: completedCount + remainingCount,
    completedMinutes,
    completedCount,
    remainingMinutes,
    remainingCount,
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

function describeDailyCapacity(remainingMinutes: number, capacityMinutes: number): string {
  const capacity = formatPlannedDuration(capacityMinutes, "long");
  if (remainingMinutes === 0) return `Nothing remains planned against your ${capacity} capacity.`;
  if (remainingMinutes < capacityMinutes) {
    return `${formatPlannedDuration(capacityMinutes - remainingMinutes, "long")} remains within your ${capacity} capacity.`;
  }
  if (remainingMinutes === capacityMinutes) {
    return `Remaining planned time matches your ${capacity} capacity.`;
  }
  return `${formatPlannedDuration(remainingMinutes - capacityMinutes, "long")} is planned beyond your ${capacity} capacity.`;
}

function ProgressBar({
  completedCount,
  totalCount,
  dataAttribute
}: {
  completedCount: number;
  totalCount: number;
  dataAttribute?: "overall" | string;
}) {
  const progress = totalCount > 0 ? Math.min(100, (completedCount / totalCount) * 100) : 0;

  return (
    <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <div
        {...(dataAttribute === "overall"
          ? { "data-overall-progress": "" }
          : { "data-segment-progress": dataAttribute })}
        className="h-full rounded-full bg-success"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

function OverallProgress({
  completedCount,
  totalCount,
  remainingMinutes,
  headingId
}: {
  completedCount: number;
  totalCount: number;
  remainingMinutes: number;
  headingId: string;
}) {
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="mb-1.5 text-xs font-semibold text-foreground">
        Overall progress
      </h3>
      <div className="mb-1 flex items-center justify-between gap-3 text-xs">
        <span>
          {completedCount} of {totalCount} {totalCount === 1 ? "task" : "tasks"} completed
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {formatPlannedDuration(remainingMinutes)} remaining
        </span>
      </div>
      <ProgressBar
        completedCount={completedCount}
        totalCount={totalCount}
        dataAttribute="overall"
      />
    </section>
  );
}

function SegmentSection({
  heading,
  segments,
  description,
  renderMarker,
  headingId
}: {
  heading: string;
  segments: readonly DayTimeBreakdownSegment[];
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
                {segment.completedCount}/{segment.totalCount} completed
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <ProgressBar
                  completedCount={segment.completedCount}
                  totalCount={segment.totalCount}
                  dataAttribute={segment.key}
                />
              </div>
              <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
                {formatPlannedDuration(segment.remainingMinutes)} remaining
              </span>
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
  side = "bottom",
  dailyCapacityMinutes,
  planningAction
}: DayTimeBreakdownProps) {
  const headingIdPrefix = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        ref={triggerRef}
        data-slot="day-time-breakdown-trigger"
        type="button"
        openOnHover={openOnHover}
        delay={250}
        closeDelay={120}
        aria-label={
          triggerAriaLabel ?? `${accessibleTotal}, ${formatPlannedDuration(resolvedTotalMinutes)}`
        }
        aria-description={triggerAriaDescription ?? `Show task progress for ${dateLabel}`}
        aria-current={triggerAriaCurrent}
        title={`Show task progress for ${dateLabel}`}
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
          <PopoverTitle>Task progress</PopoverTitle>
          <PopoverDescription>
            {dateLabel} · {accessibleTotal}
          </PopoverDescription>
        </PopoverHeader>

        {dailyCapacityMinutes !== undefined ? (
          <p
            data-slot="day-time-breakdown-capacity"
            className="mb-4 rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground"
          >
            {describeDailyCapacity(resolvedTotalMinutes, dailyCapacityMinutes)}
          </p>
        ) : null}

        {breakdown.totalCount === 0 ? (
          <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">
            No tasks to summarize for this day.
          </p>
        ) : (
          <div className="space-y-4">
            <OverallProgress
              headingId={`${headingIdPrefix}-overall`}
              completedCount={breakdown.completedCount}
              totalCount={breakdown.totalCount}
              remainingMinutes={breakdown.remainingMinutes}
            />
            <SegmentSection
              heading="Lists"
              headingId={`${headingIdPrefix}-lists`}
              segments={breakdown.lists}
            />
            <SegmentSection
              heading="Labels"
              headingId={`${headingIdPrefix}-labels`}
              description="Tasks with multiple labels appear in each label."
              segments={breakdown.labels}
              renderMarker={(segment) =>
                segment.colorToken ? <LabelColorIcon colorToken={segment.colorToken} /> : null
              }
            />
            <SegmentSection
              heading="Priority"
              headingId={`${headingIdPrefix}-priority`}
              segments={breakdown.priorities}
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
        {planningAction ? (
          <div className="mt-4 border-t border-border pt-3">
            <Button
              type="button"
              size="sm"
              className="w-full"
              disabled={planningAction.disabled}
              title={planningAction.disabledReason}
              onClick={() => {
                setOpen(false);
                planningAction.onSelect(triggerRef.current ?? undefined);
              }}
            >
              {planningAction.label}
            </Button>
            {planningAction.disabled && planningAction.disabledReason ? (
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {planningAction.disabledReason}
              </p>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export { calculateDayTimeBreakdown, DayTimeBreakdown, describeDailyCapacity };
