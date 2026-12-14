import { describe, expect, it } from "vitest";

import { plannerSortKeysForListMove } from "../src/repositories/task-lists";

describe("single-task List move Planner mirroring (ADR 0055, Track B step B5)", () => {
  it("re-slots only the List tasks on the moved task's day, in the List's new order", () => {
    // The List's new order after "third" moved to the start.
    const listOrder = [
      { id: "third", plannedDate: "2026-08-19", sortKey: 3072 },
      { id: "first", plannedDate: "2026-08-19", sortKey: 1024 },
      { id: "other-day", plannedDate: "2026-08-20", sortKey: 512 },
      { id: "second", plannedDate: "2026-08-19", sortKey: 2048 },
      { id: "unplanned", plannedDate: null, sortKey: 5120 }
    ];

    expect(Object.fromEntries(plannerSortKeysForListMove(listOrder, "third"))).toEqual({
      third: 1024,
      first: 2048,
      second: 3072
    });
  });

  it("changes nothing when the day already follows the List's order", () => {
    const listOrder = [
      { id: "first", plannedDate: "2026-08-19", sortKey: 100 },
      { id: "moved", plannedDate: "2026-08-19", sortKey: 200 },
      { id: "second", plannedDate: "2026-08-19", sortKey: 300 }
    ];
    expect(plannerSortKeysForListMove(listOrder, "moved").size).toBe(0);
  });

  it("leaves the Planner alone for an unplanned task, and for a task not in the order", () => {
    const listOrder = [
      { id: "planned", plannedDate: "2026-08-19", sortKey: 2048 },
      { id: "unplanned", plannedDate: null, sortKey: 1024 },
      { id: "also-planned", plannedDate: "2026-08-19", sortKey: 1024 }
    ];
    expect(plannerSortKeysForListMove(listOrder, "unplanned").size).toBe(0);
    expect(plannerSortKeysForListMove(listOrder, "missing").size).toBe(0);
  });
});
