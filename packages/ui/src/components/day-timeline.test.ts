import { describe, expect, it } from "vitest";

import {
  arrangeDayTimelineTasks,
  calendarBusyIntervals,
  dayTimelineCreateRange,
  dayTimelineFitZoom,
  dayTimelineHourLabelStep,
  dayTimelineZoomOptions,
  formatTimelineTime,
  layoutDayTimelineIntervals,
  layoutDayTimelineTasks,
  safeExternalEventHref,
  snapTimelineMinutes,
  visibleCalendarTimelineEvents
} from "./day-timeline";

describe("day timeline helpers", () => {
  it("offers min as the smallest zoom and drops the fixed levels it replaces", () => {
    // The day needs 2304 px at 1x plus the overhang of the midnight hour label.
    expect(dayTimelineFitZoom(2314)).toBe(1);
    expect(dayTimelineZoomOptions(dayTimelineFitZoom(2314))).toEqual(["min", 1, 1.25, 1.5, 2]);

    // A 900 px viewport still leaves 0.5x above the fit scale, so both remain offered.
    expect(dayTimelineFitZoom(900)).toBeCloseTo(0.386);
    expect(dayTimelineZoomOptions(dayTimelineFitZoom(900))).toEqual([
      "min",
      0.5,
      0.75,
      1,
      1.25,
      1.5,
      2
    ]);

    // A viewport tall enough for a 0.5x day makes that level redundant with min.
    expect(dayTimelineZoomOptions(dayTimelineFitZoom(1200))).toEqual([
      "min",
      0.75,
      1,
      1.25,
      1.5,
      2
    ]);
    expect(dayTimelineZoomOptions(dayTimelineFitZoom(1800))).toEqual(["min", 1, 1.25, 1.5, 2]);

    // An unmeasured timeline cannot fit the day, so only the fixed levels are offered.
    expect(dayTimelineFitZoom(0)).toBeNull();
    expect(dayTimelineFitZoom(10)).toBeNull();
    expect(dayTimelineZoomOptions(null)).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2]);
  });

  it("prints fewer hour labels once the scale cannot separate them", () => {
    // Every documented zoom level from 0.5x up keeps an hourly label.
    expect(dayTimelineHourLabelStep(96)).toBe(1);
    expect(dayTimelineHourLabelStep(48)).toBe(1);
    // A short viewport fitting the whole day thins the labels to a divisor of the day.
    expect(dayTimelineHourLabelStep(15.5)).toBe(2);
    expect(dayTimelineHourLabelStep(8)).toBe(3);
    expect(dayTimelineHourLabelStep(1)).toBe(12);
  });

  it("formats day boundaries and snaps starts to the configured increment", () => {
    expect(formatTimelineTime(0)).toBe("00:00");
    expect(formatTimelineTime(1440)).toBe("24:00");
    expect(snapTimelineMinutes(547)).toBe(545);
    expect(snapTimelineMinutes(547, 15)).toBe(540);
    expect(snapTimelineMinutes(1439)).toBe(1435);
  });

  it("turns an empty-scale drag into a snapped scheduled start and duration", () => {
    expect(dayTimelineCreateRange(542, 601, 5)).toEqual({
      startMinutes: 540,
      durationMinutes: 60
    });
    expect(dayTimelineCreateRange(601, 542, 5)).toEqual({
      startMinutes: 540,
      durationMinutes: 60
    });
    expect(dayTimelineCreateRange(540, 541, 5)).toEqual({
      startMinutes: 540,
      durationMinutes: 5
    });
    expect(dayTimelineCreateRange(1430, 1440, 15)).toEqual({
      startMinutes: 1425,
      durationMinutes: 15
    });
    expect(dayTimelineCreateRange(780, 780, 30)).toEqual({
      startMinutes: 780,
      durationMinutes: 30
    });
  });

  it("fills flexible tasks in list order and flows them around fixed blocks", () => {
    const arranged = arrangeDayTimelineTasks(
      [
        { id: "a", title: "A", plannedMinutes: 45 },
        { id: "fixed", title: "Fixed", plannedMinutes: 30, plannedStartMinutes: 600 },
        { id: "b", title: "B", plannedMinutes: 30 },
        { id: "c", title: "C", plannedMinutes: 20 }
      ],
      540,
      5
    );

    expect(
      arranged.map(({ id, displayStartMinutes, fixed }) => ({
        id,
        displayStartMinutes,
        fixed
      }))
    ).toEqual([
      { id: "a", displayStartMinutes: 540, fixed: false },
      { id: "fixed", displayStartMinutes: 600, fixed: true },
      { id: "b", displayStartMinutes: 630, fixed: false },
      { id: "c", displayStartMinutes: 660, fixed: false }
    ]);
  });

  it("flows automatic work around Busy calendar intervals and leaves overflow unplaced", () => {
    const arranged = arrangeDayTimelineTasks(
      [
        { id: "before", title: "Before", plannedMinutes: 45 },
        { id: "after", title: "After", plannedMinutes: 30 },
        { id: "overflow", title: "Overflow", plannedMinutes: 1_000 }
      ],
      540,
      5,
      [{ start: 600, end: 660 }]
    );

    expect(arranged.map(({ id, displayStartMinutes }) => ({ id, displayStartMinutes }))).toEqual([
      { id: "before", displayStartMinutes: 540 },
      { id: "after", displayStartMinutes: 660 },
      { id: "overflow", displayStartMinutes: null }
    ]);
  });

  it("uses only timed Busy events as automatic-placement constraints", () => {
    expect(
      calendarBusyIntervals([
        {
          id: "busy",
          title: "Busy meeting",
          kind: "timed",
          startMinutes: 600,
          endMinutes: 660,
          providerLabel: "Google Calendar",
          availability: "busy"
        },
        {
          id: "free",
          title: "Optional meeting",
          kind: "timed",
          startMinutes: 720,
          endMinutes: 780,
          providerLabel: "Google Calendar",
          availability: "free"
        },
        {
          id: "all-day",
          title: "All-day event",
          kind: "all-day",
          providerLabel: "Google Calendar",
          availability: "busy"
        }
      ])
    ).toEqual([{ start: 600, end: 660 }]);
  });

  it("suppresses only events with an active linked task from Timeline rendering", () => {
    const events = [
      {
        id: "linked",
        title: "Linked meeting",
        kind: "timed" as const,
        startMinutes: 600,
        endMinutes: 660,
        providerLabel: "Google Calendar",
        availability: "busy" as const,
        plannerDisposition: "task_created" as const
      },
      {
        id: "unlinked",
        title: "Unlinked meeting",
        kind: "timed" as const,
        startMinutes: 720,
        endMinutes: 780,
        providerLabel: "Google Calendar",
        availability: "busy" as const,
        plannerDisposition: "visible" as const
      }
    ];

    expect(visibleCalendarTimelineEvents(events).map(({ id }) => id)).toEqual(["unlinked"]);
    expect(calendarBusyIntervals(events)).toEqual([
      { start: 600, end: 660 },
      { start: 720, end: 780 }
    ]);
  });

  it("keeps an automatic task after the scheduled task that precedes it in list order", () => {
    const arranged = arrangeDayTimelineTasks(
      [
        { id: "first", title: "First", plannedMinutes: 30 },
        {
          id: "scheduled",
          title: "Scheduled",
          plannedMinutes: 5,
          plannedStartMinutes: 1320
        },
        { id: "after", title: "After", plannedMinutes: 15 },
        {
          id: "scheduled-again",
          title: "Scheduled again",
          plannedMinutes: 5,
          plannedStartMinutes: 1380
        },
        { id: "after-again", title: "After again", plannedMinutes: 15 }
      ],
      760,
      5
    );

    expect(
      arranged.map(({ id, displayStartMinutes, fixed }) => ({ id, displayStartMinutes, fixed }))
    ).toEqual([
      { id: "first", displayStartMinutes: 760, fixed: false },
      { id: "scheduled", displayStartMinutes: 1320, fixed: true },
      { id: "after", displayStartMinutes: 1325, fixed: false },
      { id: "scheduled-again", displayStartMinutes: 1380, fixed: true },
      { id: "after-again", displayStartMinutes: 1385, fixed: false }
    ]);
  });

  it("rounds flexible work up from a later today anchor without moving fixed work", () => {
    const arranged = arrangeDayTimelineTasks(
      [
        { id: "past-fixed", title: "Past fixed", plannedStartMinutes: 540, plannedMinutes: 30 },
        { id: "next", title: "Next", plannedMinutes: 25 },
        { id: "later-fixed", title: "Later fixed", plannedStartMinutes: 990, plannedMinutes: 30 },
        { id: "after", title: "After", plannedMinutes: 20 }
      ],
      947,
      5
    );

    expect(
      arranged.map(({ id, displayStartMinutes, fixed }) => ({ id, displayStartMinutes, fixed }))
    ).toEqual([
      { id: "past-fixed", displayStartMinutes: 540, fixed: true },
      { id: "next", displayStartMinutes: 950, fixed: false },
      { id: "later-fixed", displayStartMinutes: 990, fixed: true },
      { id: "after", displayStartMinutes: 1020, fixed: false }
    ]);
  });

  it("keeps completed tasks at their derived completion slot without moving active work", () => {
    const arranged = arrangeDayTimelineTasks(
      [
        { id: "active", title: "Active", plannedMinutes: 30 },
        {
          id: "completed",
          title: "Completed",
          plannedMinutes: 45,
          completed: true,
          completedAtMinutes: 615
        },
        { id: "after", title: "After", plannedMinutes: 20 }
      ],
      540,
      5
    );

    expect(
      arranged.map(({ id, displayStartMinutes, displayDurationMinutes, fixed }) => ({
        id,
        displayStartMinutes,
        displayDurationMinutes,
        fixed
      }))
    ).toEqual([
      { id: "active", displayStartMinutes: 540, displayDurationMinutes: 30, fixed: false },
      { id: "completed", displayStartMinutes: 570, displayDurationMinutes: 45, fixed: true },
      { id: "after", displayStartMinutes: 570, displayDurationMinutes: 20, fixed: false }
    ]);
  });

  it("clips a completed block at local midnight while retaining its estimate", () => {
    const [completed] = arrangeDayTimelineTasks(
      [
        {
          id: "completed",
          title: "Completed",
          plannedMinutes: 30,
          completed: true,
          completedAtMinutes: 10
        }
      ],
      540
    );

    expect(completed).toMatchObject({
      displayStartMinutes: 0,
      displayDurationMinutes: 10,
      plannedMinutes: 30
    });
  });

  it("uses a consistent corrected fixed start for completed history", () => {
    const [completed] = arrangeDayTimelineTasks(
      [
        {
          id: "completed",
          title: "Completed",
          plannedMinutes: 45,
          plannedStartMinutes: 600,
          completed: true,
          completedAtMinutes: 645
        }
      ],
      540
    );

    expect(completed).toMatchObject({
      displayStartMinutes: 600,
      displayDurationMinutes: 45,
      fixed: true
    });
  });

  it("retains a scheduled start for completed work instead of the completion time", () => {
    const [early, late] = arrangeDayTimelineTasks(
      [
        {
          id: "early",
          title: "Completed early",
          plannedMinutes: 45,
          plannedStartMinutes: 840,
          completed: true,
          completedAtMinutes: 545
        },
        {
          id: "late",
          title: "Completed late",
          plannedMinutes: 30,
          plannedStartMinutes: 600,
          completed: true,
          completedAtMinutes: 1100
        }
      ],
      540
    );

    expect(early).toMatchObject({
      displayStartMinutes: 840,
      displayDurationMinutes: 45,
      fixed: true
    });
    expect(late).toMatchObject({
      displayStartMinutes: 600,
      displayDurationMinutes: 30,
      fixed: true
    });
  });

  it("clips a retained scheduled slot at local midnight", () => {
    const [completed] = arrangeDayTimelineTasks(
      [
        {
          id: "completed",
          title: "Completed",
          plannedMinutes: 60,
          plannedStartMinutes: 1410,
          completed: true,
          completedAtMinutes: 1415
        }
      ],
      540
    );

    expect(completed).toMatchObject({
      displayStartMinutes: 1410,
      displayDurationMinutes: 30,
      plannedMinutes: 60
    });
  });

  it("assigns deterministic lanes to overlapping task groups", () => {
    const layout = layoutDayTimelineTasks([
      { id: "a", title: "A", plannedStartMinutes: 540, plannedMinutes: 60 },
      { id: "b", title: "B", plannedStartMinutes: 570, plannedMinutes: 60 },
      { id: "c", title: "C", plannedStartMinutes: 600, plannedMinutes: 30 },
      { id: "d", title: "D", plannedStartMinutes: 660, plannedMinutes: 30 }
    ]);

    expect(layout.get("a")).toEqual({ lane: 0, laneCount: 2 });
    expect(layout.get("b")).toEqual({ lane: 1, laneCount: 2 });
    expect(layout.get("c")).toEqual({ lane: 0, laneCount: 2 });
    expect(layout.get("d")).toEqual({ lane: 0, laneCount: 1 });
  });

  it("uses the visual 30-minute duration and clips groups at midnight", () => {
    const layout = layoutDayTimelineTasks([
      { id: "late", title: "Late", plannedStartMinutes: 1425 },
      { id: "overlap", title: "Overlap", plannedStartMinutes: 1430, plannedMinutes: 60 }
    ]);

    expect(layout.get("late")?.laneCount).toBe(2);
    expect(layout.get("overlap")?.laneCount).toBe(2);
  });

  it("lays task and external-event intervals into one deterministic lane group", () => {
    const layout = layoutDayTimelineIntervals([
      { key: "task:focus", startMinutes: 540, endMinutes: 600 },
      { key: "event:standup", startMinutes: 570, endMinutes: 630 },
      { key: "task:review", startMinutes: 600, endMinutes: 660 },
      { key: "event:lunch", startMinutes: 720, endMinutes: 780 }
    ]);

    expect(layout.get("task:focus")).toEqual({ lane: 0, laneCount: 2 });
    expect(layout.get("event:standup")).toEqual({ lane: 1, laneCount: 2 });
    expect(layout.get("task:review")).toEqual({ lane: 0, laneCount: 2 });
    expect(layout.get("event:lunch")).toEqual({ lane: 0, laneCount: 1 });
  });

  it("accepts only credential-free HTTPS external event links", () => {
    expect(safeExternalEventHref("https://calendar.google.com/calendar/event?eid=safe")).toBe(
      "https://calendar.google.com/calendar/event?eid=safe"
    );
    expect(safeExternalEventHref("http://calendar.google.com/calendar/event")).toBeNull();
    expect(safeExternalEventHref("https://user:secret@calendar.google.com/event")).toBeNull();
    expect(safeExternalEventHref("javascript:alert(1)")).toBeNull();
  });
});
