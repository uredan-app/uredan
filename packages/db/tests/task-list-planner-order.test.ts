import { describe, expect, it } from "vitest";

import { plannerSortKeysForListOrder } from "../src/repositories/task-lists";

describe("List order Planner mirroring", () => {
  it("reuses only the List tasks' existing slots on each day", () => {
    const current = [
      { id: "first", plannedDate: "2026-08-19", sortKey: 1024 },
      { id: "other-day", plannedDate: "2026-08-20", sortKey: 2048 },
      { id: "second", plannedDate: "2026-08-19", sortKey: 4096 },
      { id: "unplanned", plannedDate: null, sortKey: 5120 }
    ];

    expect(
      Object.fromEntries(
        plannerSortKeysForListOrder(current, ["second", "other-day", "unplanned", "first"])
      )
    ).toEqual({ second: 1024, "other-day": 2048, first: 4096 });
  });
});
