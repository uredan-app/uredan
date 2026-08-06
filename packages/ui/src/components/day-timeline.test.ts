import { describe, expect, it } from "vitest";

import { formatTimelineTime, layoutDayTimelineTasks, snapTimelineMinutes } from "./day-timeline";

describe("day timeline helpers", () => {
  it("formats day boundaries and snaps starts to safe 15-minute values", () => {
    expect(formatTimelineTime(0)).toBe("00:00");
    expect(formatTimelineTime(1440)).toBe("24:00");
    expect(snapTimelineMinutes(547)).toBe(540);
    expect(snapTimelineMinutes(1439)).toBe(1425);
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
});
