import { getPlannerWeekStart, weeklyBacklogGroup } from "@/lib/planner";
import { addDays, format, parseISO } from "date-fns";
import type { PointerEvent as ReactPointerEvent, UIEvent, Dispatch, SetStateAction } from "react";

import {
  PLANNER_PAN_DISTANCE_PX,
  PLANNER_PAN_EXCLUDED_SELECTOR,
  PLANNER_RECYCLE_DAYS,
  PLANNER_SCROLL_EDGE_PX,
  PLANNER_SELECTION_EXCLUDED_SELECTOR,
  formatAccessibleDate,
  pointerTargetsNativeScrollbar,
  type PlannerMode,
  type PlannerPanOrigin,
  type TaskGroups
} from "./planner-core";

type PlannerRef<T> = { current: T };

export function plannerWeekBacklogHasIncompleteTasks(
  groups: TaskGroups,
  weekStart: string
): boolean {
  return (groups[weeklyBacklogGroup(weekStart)] ?? []).some((task) => !task.completed);
}

export function plannerWeekEntryGroup(groups: TaskGroups, weekStart: string): string {
  return plannerWeekBacklogHasIncompleteTasks(groups, weekStart)
    ? weeklyBacklogGroup(weekStart)
    : weekStart;
}

export function plannerTodayEntryGroup(groups: TaskGroups, today: string): string {
  const weekStart = getPlannerWeekStart(today);
  return plannerWeekBacklogHasIncompleteTasks(groups, weekStart)
    ? weeklyBacklogGroup(weekStart)
    : today;
}

export function plannerWeekBacklogStartsExpanded(
  groups: TaskGroups,
  today: string,
  weekStart: string
): boolean {
  return today === weekStart && plannerWeekBacklogHasIncompleteTasks(groups, weekStart);
}

type CreatePlannerNavigationHandlersOptions = {
  alignPlannerGroup: (group: string) => void;
  clearTaskSelection: () => void;
  dates: string[];
  desktopFinePointer: boolean;
  dragGroupsRef: PlannerRef<TaskGroups | null>;
  isNarrowViewport: boolean;
  plannerMode: PlannerMode;
  plannerPanOriginRef: PlannerRef<PlannerPanOrigin | null>;
  plannerScrollLeftRef: PlannerRef<number>;
  resolveTodayEntryGroup: (today: string) => string;
  resolveWeekEntryGroup: (weekStart: string) => string;
  scrollRecycleLockedRef: PlannerRef<boolean>;
  scrollRecycleRef: PlannerRef<{ left: number } | null>;
  scrollTargetDateRef: PlannerRef<string | null>;
  scrollTargetTodayRef: PlannerRef<boolean>;
  scrollTargetWeekRef: PlannerRef<string | null>;
  selectedDate: string;
  selectedDateRef: PlannerRef<string>;
  selectedTaskCount: number;
  setActionAnnouncement: (message: string) => void;
  setMobileView: (view: "planner" | "braindump") => void;
  setPlannerPanning: Dispatch<SetStateAction<boolean>>;
  setSelectedDate: Dispatch<SetStateAction<string>>;
  setShowWeeklyBacklog: Dispatch<SetStateAction<boolean>>;
  setStartDate: Dispatch<SetStateAction<string>>;
  startDate: string;
  syncPlannerDateToScroll: () => string | null;
  today: string;
};

export function createPlannerNavigationHandlers({
  alignPlannerGroup,
  clearTaskSelection,
  dates,
  desktopFinePointer,
  dragGroupsRef,
  isNarrowViewport,
  plannerMode,
  plannerPanOriginRef,
  plannerScrollLeftRef,
  resolveTodayEntryGroup,
  resolveWeekEntryGroup,
  scrollRecycleLockedRef,
  scrollRecycleRef,
  scrollTargetDateRef,
  scrollTargetTodayRef,
  scrollTargetWeekRef,
  selectedDate,
  selectedDateRef,
  selectedTaskCount,
  setActionAnnouncement,
  setMobileView,
  setPlannerPanning,
  setSelectedDate,
  setShowWeeklyBacklog,
  setStartDate,
  startDate,
  syncPlannerDateToScroll,
  today
}: CreatePlannerNavigationHandlersOptions) {
  function shiftWeek(weeksToAdd: number) {
    const daysToAdd = weeksToAdd * 7;
    const nextStart = format(addDays(parseISO(startDate), daysToAdd), "yyyy-MM-dd");
    const nextSelected = nextStart;
    scrollTargetTodayRef.current = false;
    scrollTargetDateRef.current = null;
    scrollTargetWeekRef.current = nextStart;
    selectedDateRef.current = nextSelected;
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    if (nextStart === startDate) {
      scrollRecycleLockedRef.current = true;
      requestAnimationFrame(() => {
        alignPlannerGroup(resolveWeekEntryGroup(nextStart));
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scrollRecycleLockedRef.current = false;
          });
        });
      });
    }
  }

  function shiftSelectedDay(daysToAdd: number) {
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    const nextStart = getPlannerWeekStart(nextSelected);
    if (nextStart !== startDate) setStartDate(nextStart);
    selectedDateRef.current = nextSelected;
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
    setActionAnnouncement(`Showing ${formatAccessibleDate(nextSelected)}.`);
  }

  function returnToToday() {
    const todayWeekStart = getPlannerWeekStart(today);
    scrollTargetTodayRef.current = true;
    scrollTargetDateRef.current = null;
    scrollTargetWeekRef.current = todayWeekStart;
    selectedDateRef.current = today;
    setStartDate(todayWeekStart);
    setSelectedDate(today);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
    if (todayWeekStart === startDate) {
      scrollRecycleLockedRef.current = true;
      requestAnimationFrame(() => {
        scrollTargetWeekRef.current = null;
        scrollTargetTodayRef.current = false;
        scrollTargetDateRef.current = null;
        alignPlannerGroup(resolveTodayEntryGroup(today));
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scrollRecycleLockedRef.current = false;
          });
        });
      });
    }
  }

  function finishPlannerPan(container: HTMLDivElement, pointerId: number) {
    const origin = plannerPanOriginRef.current;
    if (!origin || origin.pointerId !== pointerId) return;

    plannerPanOriginRef.current = null;
    if (origin.panning) setPlannerPanning(false);
    if (container.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
  }

  function handlePlannerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target : null;
    const panSurface = target?.closest("[data-planner-pan-surface]");
    const panExcluded = target?.closest(PLANNER_PAN_EXCLUDED_SELECTOR);
    const selectionExcluded = target?.closest(PLANNER_SELECTION_EXCLUDED_SELECTOR);
    const plannerBackground = target?.closest("[data-planner-scroll-container]");

    if (
      selectedTaskCount > 0 &&
      plannerBackground &&
      !selectionExcluded &&
      event.isPrimary &&
      event.button === 0
    ) {
      clearTaskSelection();
      setActionAnnouncement("Task selection cleared.");
    }

    if (
      !desktopFinePointer ||
      plannerMode !== "tasks" ||
      event.pointerType !== "mouse" ||
      !event.isPrimary ||
      event.button !== 0 ||
      !target ||
      !panSurface ||
      panExcluded ||
      pointerTargetsNativeScrollbar(target, event.clientX, event.clientY)
    ) {
      return;
    }

    plannerPanOriginRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      panning: false
    };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePlannerPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const origin = plannerPanOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    if ((event.buttons & 1) === 0) {
      finishPlannerPan(event.currentTarget, event.pointerId);
      return;
    }

    const horizontalDistance = event.clientX - origin.startX;
    const verticalDistance = event.clientY - origin.startY;
    if (!origin.panning) {
      if (
        Math.abs(horizontalDistance) <= PLANNER_PAN_DISTANCE_PX ||
        Math.abs(horizontalDistance) <= Math.abs(verticalDistance)
      ) {
        return;
      }
      origin.panning = true;
      setPlannerPanning(true);
    }

    event.preventDefault();
    event.currentTarget.scrollLeft = origin.startScrollLeft - horizontalDistance;
  }

  function handlePlannerScroll(event: UIEvent<HTMLDivElement>) {
    const container = event.currentTarget;
    const previousScrollLeft = plannerScrollLeftRef.current;
    plannerScrollLeftRef.current = container.scrollLeft;
    const settledScroll =
      !isNarrowViewport &&
      !scrollRecycleLockedRef.current &&
      !dragGroupsRef.current &&
      Math.abs(container.scrollLeft - previousScrollLeft) >= 0.5;
    const leadingScrollDate = settledScroll ? syncPlannerDateToScroll() : null;

    if (!settledScroll || container.scrollWidth <= container.clientWidth) return;

    const remaining = container.scrollWidth - container.clientWidth - container.scrollLeft;
    const horizontalDelta = container.scrollLeft - previousScrollLeft;
    const direction =
      container.scrollLeft <= PLANNER_SCROLL_EDGE_PX && horizontalDelta < 0
        ? -1
        : remaining <= PLANNER_SCROLL_EDGE_PX && horizontalDelta > 0
          ? 1
          : 0;
    if (direction === 0) return;

    const firstDate = container.querySelector<HTMLElement>(`[data-task-group="${dates[0]}"]`);
    const nextWeekDate = container.querySelector<HTMLElement>(
      `[data-task-group="${dates[PLANNER_RECYCLE_DAYS]}"]`
    );
    if (!firstDate || !nextWeekDate) return;

    const weekWidth =
      nextWeekDate.getBoundingClientRect().left - firstDate.getBoundingClientRect().left;
    if (weekWidth <= 0) return;

    scrollRecycleLockedRef.current = true;
    scrollRecycleRef.current = {
      left: container.scrollLeft + (direction < 0 ? weekWidth : -weekWidth)
    };
    const nextStart = format(
      addDays(parseISO(startDate), direction * PLANNER_RECYCLE_DAYS),
      "yyyy-MM-dd"
    );
    const nextSelected =
      leadingScrollDate ?? (direction > 0 ? (dates[PLANNER_RECYCLE_DAYS] ?? nextStart) : startDate);
    selectedDateRef.current = nextSelected;
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    setActionAnnouncement(`Showing dates from ${formatAccessibleDate(nextStart)}.`);
  }

  return {
    finishPlannerPan,
    handlePlannerPointerDown,
    handlePlannerPointerMove,
    handlePlannerScroll,
    returnToToday,
    shiftSelectedDay,
    shiftWeek
  };
}
