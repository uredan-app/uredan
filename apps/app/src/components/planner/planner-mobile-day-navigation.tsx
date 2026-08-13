"use client";

import { getPlannerDayLabel, type PlannerTask } from "@/lib/planner";
import {
  calculatePlannedRepeatMinutes,
  calculateRemainingMinutes,
  DayTimeBreakdown,
  formatPlannedDuration,
  cn,
  type DayTimeBreakdownItem,
  type PlannedRepeatPreview
} from "@uredan/ui";
import { format, parseISO } from "date-fns";
import type { RefObject } from "react";

type PlannerMobileDayNavigationProps = {
  activeInspector: boolean;
  backlogRemainingMinutes: number | null;
  dateLabels: Record<string, string>;
  dayTimeBreakdownItemsByDate: Record<string, DayTimeBreakdownItem[]>;
  groups: Record<string, PlannerTask[]>;
  loadedDates: ReadonlySet<string>;
  mobileDates: string[];
  mobileDayStripRef: RefObject<HTMLDivElement | null>;
  mobileView: "planner" | "braindump";
  mode: "mock" | "live";
  onSelectBacklog: () => void;
  onSelectDate: (date: string) => void;
  plannedRepeatPreviewsByDate: Record<string, PlannedRepeatPreview[]>;
  selectedDate: string;
  showWeeklyBacklog: boolean;
  startDate: string;
  today: string;
};

export function PlannerMobileDayNavigation({
  activeInspector,
  backlogRemainingMinutes,
  dateLabels,
  dayTimeBreakdownItemsByDate,
  groups,
  loadedDates,
  mobileDates,
  mobileDayStripRef,
  mobileView,
  mode,
  onSelectBacklog,
  onSelectDate,
  plannedRepeatPreviewsByDate,
  selectedDate,
  showWeeklyBacklog,
  startDate,
  today
}: PlannerMobileDayNavigationProps) {
  return (
    <nav
      aria-label="Choose a planning list"
      className={cn(
        "sticky top-[calc(4rem+env(safe-area-inset-top))] z-30 -mx-2 flex border-b border-border bg-background/80 backdrop-blur-xl md:hidden",
        (mobileView !== "planner" || activeInspector) && "hidden"
      )}
    >
      <div className="shrink-0 border-r border-border px-2 py-2">
        <button
          type="button"
          aria-label={`Weekly backlog for ${format(parseISO(startDate), "MMMM d, yyyy")}`}
          aria-description={
            backlogRemainingMinutes === null
              ? "Planned time loading"
              : `${formatPlannedDuration(backlogRemainingMinutes, "long")} remaining planned time`
          }
          aria-current={showWeeklyBacklog ? "page" : undefined}
          onClick={onSelectBacklog}
          className={cn(
            "w-[5.25rem] rounded-lg px-3 py-2.5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            showWeeklyBacklog
              ? "bg-primary text-primary-foreground"
              : "bg-transparent text-muted-foreground hover:bg-accent"
          )}
        >
          <span className="block text-xs font-semibold">Backlog</span>
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 block text-[0.6875rem] tabular-nums",
              showWeeklyBacklog ? "text-primary-foreground/75" : "text-muted-foreground"
            )}
          >
            {backlogRemainingMinutes === null
              ? "—"
              : formatPlannedDuration(backlogRemainingMinutes)}
          </span>
        </button>
      </div>
      <div
        ref={mobileDayStripRef}
        data-mobile-day-strip
        className="scrollbar-none flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto px-2 py-2"
      >
        {mobileDates.map((date) => {
          const active = !showWeeklyBacklog && date === selectedDate;
          const dateLoaded = mode !== "live" || loadedDates.has(date);
          const dayTasks = groups[date] ?? [];
          const dayPreviews = plannedRepeatPreviewsByDate[date] ?? [];
          const remainingMinutes = dateLoaded
            ? calculateRemainingMinutes(dayTasks) + calculatePlannedRepeatMinutes(dayPreviews)
            : null;
          const timeBreakdownItems = dateLoaded ? (dayTimeBreakdownItemsByDate[date] ?? []) : [];
          const accessibleRemainingTime =
            remainingMinutes === null
              ? "Planned time loading"
              : `${formatPlannedDuration(remainingMinutes, "long")} remaining planned time`;
          const content = (
            <>
              <span className="block text-xs font-semibold">{getPlannerDayLabel(date, today)}</span>
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 block text-[0.6875rem] font-normal tabular-nums",
                  active ? "text-primary-foreground/75" : "text-muted-foreground"
                )}
              >
                {remainingMinutes === null ? "—" : formatPlannedDuration(remainingMinutes)}
              </span>
            </>
          );
          return (
            <div
              key={date}
              data-mobile-planner-date={date}
              className={cn(
                "min-w-28 snap-start rounded-lg transition-colors motion-reduce:transition-none",
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-transparent text-muted-foreground"
              )}
            >
              {active && remainingMinutes !== null ? (
                <DayTimeBreakdown
                  dateLabel={dateLabels[date] ?? date}
                  items={timeBreakdownItems}
                  totalMinutes={remainingMinutes}
                  align="center"
                  triggerContent={content}
                  triggerAriaLabel={dateLabels[date] ?? date}
                  triggerAriaDescription={`${accessibleRemainingTime}. Show task progress`}
                  triggerAriaCurrent="date"
                  openOnHover={false}
                  triggerClassName="min-h-11 w-full flex-col rounded-lg bg-primary px-2 text-center text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                />
              ) : (
                <button
                  type="button"
                  aria-label={dateLabels[date] ?? date}
                  aria-description={accessibleRemainingTime}
                  aria-current={active ? "date" : undefined}
                  disabled={active}
                  onClick={() => onSelectDate(date)}
                  className={cn(
                    "min-h-11 w-full rounded-lg px-2 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-accent hover:text-accent-foreground"
                  )}
                >
                  {content}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
