import { describe, expect, it } from "vitest";

import type { PlannerTask } from "./planner";
import { canSortUnscheduledDayTasks, sortUnscheduledDayTasks } from "./day-task-sort";

function task(id: string, overrides: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id,
    title: id,
    priority: "none",
    plannedDate: "2026-07-27",
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    ...overrides
  };
}

describe("day task sorting", () => {
  it("orders higher priorities first and preserves stable ties", () => {
    const tasks = [
      task("low", { priority: "low" }),
      task("high-first", { priority: "high" }),
      task("none", { priority: "none" }),
      task("high-second", { priority: "high" }),
      task("medium", { priority: "medium" })
    ];

    expect(sortUnscheduledDayTasks(tasks, "priority", []).map(({ id }) => id)).toEqual([
      "high-first",
      "high-second",
      "medium",
      "low",
      "none"
    ]);
  });

  it("orders known durations in either direction and leaves unknown duration last", () => {
    const tasks = [
      task("thirty", { plannedMinutes: 30 }),
      task("unknown"),
      task("ten", { plannedMinutes: 10 }),
      task("sixty", { plannedMinutes: 60 })
    ];

    expect(sortUnscheduledDayTasks(tasks, "shortest", []).map(({ id }) => id)).toEqual([
      "ten",
      "thirty",
      "sixty",
      "unknown"
    ]);
    expect(sortUnscheduledDayTasks(tasks, "longest", []).map(({ id }) => id)).toEqual([
      "sixty",
      "thirty",
      "ten",
      "unknown"
    ]);
  });

  it("orders creation timestamps in either direction and leaves missing metadata last", () => {
    const tasks = [
      task("middle", { createdAt: "2026-07-27T10:00:00.000Z" }),
      task("missing"),
      task("old", { createdAt: "2026-07-26T10:00:00.000Z" }),
      task("new", { createdAt: "2026-07-28T10:00:00.000Z" })
    ];

    expect(sortUnscheduledDayTasks(tasks, "newest", []).map(({ id }) => id)).toEqual([
      "new",
      "middle",
      "old",
      "missing"
    ]);
    expect(sortUnscheduledDayTasks(tasks, "oldest", []).map(({ id }) => id)).toEqual([
      "old",
      "middle",
      "new",
      "missing"
    ]);
  });

  it("uses Tasks List order while preserving order inside each List", () => {
    const tasks = [
      task("unassigned"),
      task("list-a-first", { listId: "list-a" }),
      task("list-b", { listId: "list-b" }),
      task("list-a-second", { listId: "list-a" }),
      task("archived-list", { listId: "list-archived" })
    ];

    expect(
      sortUnscheduledDayTasks(tasks, "list", ["list-b", "list-a"]).map(({ id }) => id)
    ).toEqual(["list-b", "list-a-first", "list-a-second", "unassigned", "archived-list"]);
  });

  it("keeps scheduled slots fixed and sorts active and completed tasks separately", () => {
    const scheduledActive = task("scheduled-active", {
      priority: "none",
      plannedStartMinutes: 660
    });
    const scheduledCompleted = task("scheduled-completed", {
      priority: "none",
      plannedStartMinutes: 720,
      completed: true
    });
    const tasks = [
      task("active-low", { priority: "low" }),
      scheduledActive,
      task("completed-low", { priority: "low", completed: true }),
      task("active-high", { priority: "high" }),
      scheduledCompleted,
      task("completed-high", { priority: "high", completed: true })
    ];

    const sorted = sortUnscheduledDayTasks(tasks, "priority", []);
    expect(sorted.map(({ id }) => id)).toEqual([
      "active-high",
      "scheduled-active",
      "completed-high",
      "active-low",
      "scheduled-completed",
      "completed-low"
    ]);
    expect(sorted[1]).toBe(scheduledActive);
    expect(sorted[4]).toBe(scheduledCompleted);
  });

  it("enables sorting only when one visible lifecycle group has multiple flexible tasks", () => {
    expect(canSortUnscheduledDayTasks([task("one")])).toBe(false);
    expect(
      canSortUnscheduledDayTasks([
        task("active"),
        task("completed", { completed: true }),
        task("scheduled", { plannedStartMinutes: 600 })
      ])
    ).toBe(false);
    expect(canSortUnscheduledDayTasks([task("one"), task("two")])).toBe(true);
  });
});
