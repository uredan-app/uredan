import { describe, expect, it } from "vitest";

import type { PlannerTask } from "./planner";
import { tomorrowTaskInsertionIndex } from "./tomorrow-task-order";

const options = { workdayStartMinutes: 9 * 60, planningIncrementMinutes: 5 as const };

function task(
  id: string,
  plannedMinutes: number | null,
  plannedStartMinutes: number | null = null
): PlannerTask {
  return {
    id,
    title: id,
    plannedMinutes: plannedMinutes ?? undefined,
    plannedStartMinutes,
    priority: "none",
    plannedDate: "2026-08-14",
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024
  };
}

describe("tomorrowTaskInsertionIndex", () => {
  it("places work before a scheduled task when the complete block fits", () => {
    expect(
      tomorrowTaskInsertionIndex(
        [task("existing", 25), task("scheduled", 30, 10 * 60)],
        [task("moving", 30)],
        options
      )
    ).toBe(1);
  });

  it("places work after the scheduled boundary when the block would overfill the gap", () => {
    expect(
      tomorrowTaskInsertionIndex(
        [task("existing", 45), task("scheduled", 30, 10 * 60)],
        [task("moving", 30)],
        options
      )
    ).toBe(2);
  });

  it("uses the 30-minute fallback and the combined selected-block duration", () => {
    expect(
      tomorrowTaskInsertionIndex(
        [task("scheduled", 30, 10 * 60)],
        [task("one", null), task("two", 35)],
        options
      )
    ).toBe(1);
  });

  it("rounds each duration to the saved increment", () => {
    expect(
      tomorrowTaskInsertionIndex(
        [task("existing", 31), task("scheduled", 30, 10 * 60)],
        [task("moving", 29)],
        { ...options, planningIncrementMinutes: 15 }
      )
    ).toBe(2);
  });

  it("appends when tomorrow has no scheduled boundary", () => {
    expect(
      tomorrowTaskInsertionIndex([task("one", 20), task("two", 20)], [task("moving", 15)], options)
    ).toBe(2);
  });
});
