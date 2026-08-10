import { describe, expect, it } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import { placeTaskBlockInGroup } from "./planner-client";

function task(id: string, title: string, plannedDate: string | null): PlannerTask {
  return {
    id,
    title,
    priority: "none",
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    plannedDate,
    backlogWeekStart: null,
    version: 1
  };
}

describe("Planner selected-task placement", () => {
  it("moves selected tasks as one stable block across groups", () => {
    const first = task("11111111-1111-4111-8111-111111111111", "First", null);
    const second = task("22222222-2222-4222-8222-222222222222", "Second", "2026-08-10");
    const third = task("33333333-3333-4333-8333-333333333333", "Third", "2026-08-10");
    const retained = task("44444444-4444-4444-8444-444444444444", "Retained", "2026-08-11");

    const moved = placeTaskBlockInGroup(
      {
        braindump: [first],
        "2026-08-10": [second, third],
        "2026-08-11": [retained]
      },
      [first.id, third.id],
      "2026-08-11",
      0
    );

    expect(moved.braindump).toEqual([]);
    expect(moved["2026-08-10"]?.map(({ id }) => id)).toEqual([second.id]);
    expect(moved["2026-08-11"]?.map(({ id }) => id)).toEqual([first.id, third.id, retained.id]);
    expect(moved["2026-08-11"]?.slice(0, 2)).toEqual([
      expect.objectContaining({ id: first.id, plannedDate: "2026-08-11" }),
      expect.objectContaining({ id: third.id, plannedDate: "2026-08-11" })
    ]);
  });

  it("does not mutate groups when one selected task is not loaded", () => {
    const first = task("11111111-1111-4111-8111-111111111111", "First", null);
    const groups = { braindump: [first] };

    expect(
      placeTaskBlockInGroup(
        groups,
        [first.id, "22222222-2222-4222-8222-222222222222"],
        "2026-08-11"
      )
    ).toBe(groups);
  });
});
