import { describe, expect, it } from "vitest";

import {
  createTaskInputSchema,
  dateOnlySchema,
  moveTaskInputSchema,
  reorderTasksInputSchema,
  updateTaskInputSchema
} from "../src/task-inputs";

const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";

describe("task inputs", () => {
  it("normalizes a minimal task", () => {
    expect(createTaskInputSchema.parse({ title: "  Plan tomorrow  " })).toEqual({
      title: "Plan tomorrow",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null
    });
  });

  it("rejects invalid estimates and blank updates", () => {
    expect(() => createTaskInputSchema.parse({ title: "Task", plannedMinutes: 0 })).toThrow();
    expect(() => updateTaskInputSchema.parse({})).toThrow();
    expect(createTaskInputSchema.safeParse({ title: "Task", ownerId: firstTaskId }).success).toBe(
      false
    );
    expect(updateTaskInputSchema.safeParse({ title: "Task", completed: true }).success).toBe(false);
    expect(
      createTaskInputSchema.safeParse({ title: "Task", plannedStartMinutes: 540 }).success
    ).toBe(false);
    expect(
      updateTaskInputSchema.safeParse({ plannedDate: null, plannedStartMinutes: 540 }).success
    ).toBe(false);
    expect(
      createTaskInputSchema.safeParse({
        title: "Task",
        plannedDate: "2026-08-06",
        plannedStartMinutes: 545
      }).success
    ).toBe(true);
    expect(
      createTaskInputSchema.safeParse({
        title: "Task",
        plannedDate: "2026-08-06",
        plannedStartMinutes: 546
      }).success
    ).toBe(false);
  });

  it("rejects impossible calendar dates", () => {
    expect(dateOnlySchema.safeParse("2026-02-29").success).toBe(false);
    expect(dateOnlySchema.safeParse("2028-02-29").success).toBe(true);
  });

  it("accepts strict final reorder lists, including an emptied source list", () => {
    expect(
      reorderTasksInputSchema.parse({
        lists: [
          { plannedDate: null, taskIds: [] },
          {
            plannedDate: "2026-07-28",
            taskIds: [secondTaskId, firstTaskId]
          }
        ]
      })
    ).toEqual({
      lists: [
        { plannedDate: null, backlogWeekStart: null, taskIds: [] },
        {
          plannedDate: "2026-07-28",
          backlogWeekStart: null,
          taskIds: [secondTaskId, firstTaskId]
        }
      ]
    });
  });

  it("accepts a Monday weekly backlog and rejects ambiguous or non-Monday placement", () => {
    expect(
      createTaskInputSchema.parse({
        title: "Weekly task",
        plannedDate: null,
        backlogWeekStart: "2026-07-27"
      })
    ).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
    expect(
      moveTaskInputSchema.safeParse({
        plannedDate: "2026-07-28",
        backlogWeekStart: "2026-07-27"
      }).success
    ).toBe(false);
    expect(
      moveTaskInputSchema.safeParse({
        plannedDate: null,
        backlogWeekStart: "2026-07-28"
      }).success
    ).toBe(false);
  });

  it("rejects duplicate reorder lists, duplicate task IDs, and unknown fields", () => {
    expect(
      reorderTasksInputSchema.safeParse({
        lists: [
          { plannedDate: null, taskIds: [firstTaskId] },
          { plannedDate: null, taskIds: [secondTaskId] }
        ]
      }).success
    ).toBe(false);
    expect(
      reorderTasksInputSchema.safeParse({
        lists: [
          { plannedDate: null, taskIds: [firstTaskId] },
          { plannedDate: "2026-07-28", taskIds: [firstTaskId] }
        ]
      }).success
    ).toBe(false);
    expect(
      reorderTasksInputSchema.safeParse({
        lists: [{ plannedDate: null, taskIds: [], ignored: true }]
      }).success
    ).toBe(false);
  });
});
