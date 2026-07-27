import { describe, expect, it } from "vitest";

import {
  BRAINDUMP_GROUP,
  createDemoTasks,
  flattenTaskGroups,
  getPlannerDates,
  groupTasks,
  moveTaskToGroup
} from "./planner";

describe("planner view helpers", () => {
  it("builds a seven-day date-only range", () => {
    expect(getPlannerDates("2026-07-27")).toEqual([
      "2026-07-27",
      "2026-07-28",
      "2026-07-29",
      "2026-07-30",
      "2026-07-31",
      "2026-08-01",
      "2026-08-02"
    ]);
  });

  it("groups and flattens scheduled and Braindump tasks", () => {
    const tasks = createDemoTasks("2026-07-27");
    const groups = groupTasks(tasks, getPlannerDates("2026-07-27"));
    expect(groups[BRAINDUMP_GROUP]).toHaveLength(2);

    const flattened = flattenTaskGroups(groups);
    expect(flattened).toHaveLength(tasks.length);
    expect(flattened.find((task) => task.id === "demo-book")?.plannedDate).toBeNull();
  });

  it("moves a task to a day without changing other tasks", () => {
    const tasks = createDemoTasks("2026-07-27");
    const moved = moveTaskToGroup(tasks, "demo-book", "2026-07-28");
    expect(moved.find((task) => task.id === "demo-book")?.plannedDate).toBe("2026-07-28");
    expect(moved.find((task) => task.id === "demo-focus")?.plannedDate).toBe("2026-07-27");
  });
});
