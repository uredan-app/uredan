import { describe, expect, it } from "vitest";

import {
  canReuseInitialPlannerRange,
  collectCompletePlannerRange,
  plannerRangeFailureMessage,
  plannerRangeLoadMoreNeedsRefresh,
  plannerRangePlacementIsBlocked
} from "./planner-range-pagination";

describe("planner range pagination", () => {
  it("reuses the server-rendered initial range only while its pagination cursor is current", () => {
    const initialRange = {
      startDate: "2026-08-10",
      initialWeekStart: "2026-08-10",
      unloadedDateCount: 0,
      visibleRangeKey: "2026-08-10:7"
    };

    expect(
      canReuseInitialPlannerRange({
        ...initialRange,
        paginationRangeKey: "2026-08-10:7"
      })
    ).toBe(true);
    expect(
      canReuseInitialPlannerRange({
        ...initialRange,
        paginationRangeKey: "2026-08-17:7"
      })
    ).toBe(false);
  });

  it("reloads when any date in the initial range has not been loaded", () => {
    expect(
      canReuseInitialPlannerRange({
        startDate: "2026-08-10",
        initialWeekStart: "2026-08-10",
        unloadedDateCount: 1,
        visibleRangeKey: "2026-08-10:7",
        paginationRangeKey: "2026-08-10:7"
      })
    ).toBe(false);
  });

  it("blocks placement until the live range and its pagination are complete", () => {
    const liveRange = {
      live: true,
      usesReplica: false,
      offlineRestore: false,
      visibleRangeKey: "2026-08-10:7",
      paginationRangeKey: "2026-08-10:7",
      nextCursor: null,
      loading: false
    };

    expect(plannerRangePlacementIsBlocked(liveRange)).toBe(false);
    expect(plannerRangePlacementIsBlocked({ ...liveRange, nextCursor: "next-page" })).toBe(true);
    expect(
      plannerRangePlacementIsBlocked({
        ...liveRange,
        paginationRangeKey: "2026-08-17:7"
      })
    ).toBe(true);
    expect(plannerRangePlacementIsBlocked({ ...liveRange, loading: true })).toBe(true);
    expect(
      plannerRangePlacementIsBlocked({
        ...liveRange,
        usesReplica: true,
        nextCursor: "server-pagination-does-not-apply"
      })
    ).toBe(false);
  });

  it("refreshes page one when an allowed edit invalidates the load-more checkpoint", () => {
    expect(plannerRangeLoadMoreNeedsRefresh(409)).toBe(true);
    expect(plannerRangeLoadMoreNeedsRefresh(500)).toBe(false);
    expect(plannerRangeLoadMoreNeedsRefresh(null)).toBe(false);
  });

  it("keeps routine range loading visually quiet while retaining failure recovery", () => {
    expect(
      plannerRangeFailureMessage({ destination: "day", loaded: false, failed: false })
    ).toBeNull();
    expect(
      plannerRangeFailureMessage({ destination: "backlog", loaded: false, failed: false })
    ).toBeNull();
    expect(plannerRangeFailureMessage({ destination: "day", loaded: false, failed: true })).toBe(
      "Tasks for this day could not be loaded. Change weeks to retry."
    );
    expect(
      plannerRangeFailureMessage({ destination: "backlog", loaded: false, failed: true })
    ).toBe("This backlog could not be loaded. Change weeks to retry.");
    expect(
      plannerRangeFailureMessage({ destination: "day", loaded: true, failed: true })
    ).toBeNull();
  });

  it("loads every page required for an exact off-range destination move", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => `task-${index + 1}`);
    const requestedCursors: Array<string | undefined> = [];

    await expect(
      collectCompletePlannerRange(async (cursor) => {
        requestedCursors.push(cursor);
        return cursor
          ? { tasks: ["task-101"], nextCursor: null }
          : { tasks: firstPage, nextCursor: "page-2" };
      })
    ).resolves.toHaveLength(101);
    expect(requestedCursors).toEqual([undefined, "page-2"]);
  });

  it("fails closed when destination pagination repeats a cursor", async () => {
    await expect(
      collectCompletePlannerRange(async () => ({
        tasks: [],
        nextCursor: "repeated"
      }))
    ).rejects.toThrow("repeated pagination cursor");
  });
});
