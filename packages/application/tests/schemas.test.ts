import { describe, expect, it } from "vitest";

import {
  backlogWeekStartSchema,
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  taskCreateInputSchema,
  taskMoveInputSchema,
  taskSchema,
  taskUpdateInputSchema,
  tasksListInputSchema
} from "../src";

const taskId = "11111111-1111-4111-8111-111111111111";

describe("canonical application schemas", () => {
  it("enforces the canonical title and notes limits", () => {
    expect(
      taskCreateInputSchema.safeParse({
        title: "t".repeat(TASK_TITLE_MAX_LENGTH),
        notes: "n".repeat(TASK_NOTES_MAX_LENGTH)
      }).success
    ).toBe(true);
    expect(
      taskCreateInputSchema.safeParse({
        title: "t".repeat(TASK_TITLE_MAX_LENGTH + 1)
      }).success
    ).toBe(false);
    expect(
      taskCreateInputSchema.safeParse({
        title: "Task",
        notes: "n".repeat(TASK_NOTES_MAX_LENGTH + 1)
      }).success
    ).toBe(false);
  });

  it("decodes persisted tasks created under the wider storage and sync limits", () => {
    const persistedTask = {
      id: taskId,
      title: "t".repeat(500),
      notes: "n".repeat(10_000),
      plannedMinutes: null,
      priority: "none",
      placement: { kind: "braindump" },
      completed: false,
      completedAt: null,
      rolloverCount: 0,
      createdAt: "2026-07-29T10:00:00.000Z",
      updatedAt: "2026-07-29T10:00:00.000Z"
    };

    expect(taskSchema.safeParse(persistedTask).success).toBe(true);
    expect(
      taskSchema.safeParse({
        ...persistedTask,
        title: `${persistedTask.title}x`
      }).success
    ).toBe(false);
    expect(
      taskSchema.safeParse({
        ...persistedTask,
        notes: `${persistedTask.notes}x`
      }).success
    ).toBe(false);
  });

  it("accepts only Monday weekly-backlog placements", () => {
    expect(backlogWeekStartSchema.safeParse("2026-08-03").success).toBe(true);
    expect(backlogWeekStartSchema.safeParse("2026-08-04").success).toBe(false);
    expect(
      taskCreateInputSchema.safeParse({
        title: "Plan week",
        placement: {
          kind: "backlog",
          backlogWeekStart: "2026-08-03"
        }
      }).success
    ).toBe(true);
  });

  it("never accepts owner identity or storage ordering details", () => {
    expect(
      taskCreateInputSchema.safeParse({
        title: "Private",
        ownerId: "22222222-2222-4222-8222-222222222222"
      }).success
    ).toBe(false);
    expect(
      taskMoveInputSchema.safeParse({
        taskId,
        placement: { kind: "braindump" },
        sortKey: 2048
      }).success
    ).toBe(false);
    expect(
      taskMoveInputSchema.safeParse({
        taskId,
        placement: { kind: "braindump" },
        position: 2
      }).success
    ).toBe(false);
    expect(
      taskUpdateInputSchema.safeParse({
        taskId,
        positionKey: "a0"
      }).success
    ).toBe(false);
  });

  it("uses bounded opaque continuations instead of numeric pagination", () => {
    const parsed = tasksListInputSchema.parse({
      cursor: "opaque.signed.continuation"
    });
    expect(parsed.cursor).toBe("opaque.signed.continuation");
    expect(parsed.limit).toBe(50);
    expect(parsed.filter).toEqual({ kind: "default" });
    expect(tasksListInputSchema.parse({ filter: { kind: "all" } }).filter).toEqual({
      kind: "all"
    });
    expect(
      tasksListInputSchema.safeParse({
        cursor: 10
      }).success
    ).toBe(false);
    expect(
      tasksListInputSchema.safeParse({
        offset: 10
      }).success
    ).toBe(false);
  });

  it("limits explicit ranges to 1–31 inclusive local days", () => {
    expect(
      tasksListInputSchema.safeParse({
        filter: {
          kind: "range",
          startDate: "2026-07-01",
          endDate: "2026-07-31"
        }
      }).success
    ).toBe(true);
    expect(
      tasksListInputSchema.safeParse({
        filter: {
          kind: "range",
          startDate: "2026-07-01",
          endDate: "2026-08-01"
        }
      }).success
    ).toBe(false);
    expect(
      tasksListInputSchema.safeParse({
        filter: {
          kind: "range",
          startDate: "2026-07-02",
          endDate: "2026-07-01"
        }
      }).success
    ).toBe(false);
  });

  it("rejects self, duplicate, and non-UUID anchors", () => {
    expect(
      taskMoveInputSchema.safeParse({
        taskId,
        placement: { kind: "braindump" },
        beforeId: taskId
      }).success
    ).toBe(false);
    expect(
      taskMoveInputSchema.safeParse({
        taskId,
        placement: { kind: "braindump" },
        beforeId: "not-an-id"
      }).success
    ).toBe(false);
  });
});
