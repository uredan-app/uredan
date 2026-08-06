import { describe, expect, it } from "vitest";

import type { PlannerTask } from "./planner";
import { duplicateIncompleteChecklistItems, duplicateTaskCreatePayload } from "./task-duplication";

describe("task duplication", () => {
  it("copies task content and context without lifecycle or fixed timeline state", () => {
    const source: PlannerTask = {
      id: "source",
      title: "Prepare launch",
      notes: "Bring the final metrics",
      plannedMinutes: 45,
      plannedStartMinutes: 615,
      priority: "high",
      listId: "planning",
      plannedDate: "2026-08-06",
      backlogWeekStart: null,
      dueDate: "2026-08-06",
      dueTime: "16:00",
      completed: true,
      rolloverCount: 4,
      sortKey: 1024,
      recurrenceStatus: "active",
      reminder: {
        localDate: "2026-08-06",
        localTime: "14:00",
        timezone: "Europe/Zagreb",
        status: "scheduled"
      }
    };

    const payload = duplicateTaskCreatePayload(source, "mutation");
    expect(payload).toEqual({
      mutationId: "mutation",
      title: "Prepare launch",
      notes: "Bring the final metrics",
      plannedMinutes: 45,
      priority: "high",
      listId: "planning",
      plannedDate: "2026-08-06",
      backlogWeekStart: null,
      dueDate: "2026-08-06",
      dueTime: "16:00"
    });
    expect(payload).not.toHaveProperty("plannedStartMinutes");
    expect(payload).not.toHaveProperty("completed");
    expect(payload).not.toHaveProperty("rolloverCount");
    expect(payload).not.toHaveProperty("recurrenceStatus");
    expect(payload).not.toHaveProperty("reminder");
  });

  it("copies only active checklist titles with new IDs", () => {
    let nextId = 0;
    expect(
      duplicateIncompleteChecklistItems(
        [
          { title: "Keep", completed: false },
          { title: "Leave behind", completed: true },
          { title: "Also keep", completed: false }
        ],
        () => `copy-${(nextId += 1)}`
      )
    ).toEqual([
      { id: "copy-1", title: "Keep" },
      { id: "copy-2", title: "Also keep" }
    ]);
  });
});
