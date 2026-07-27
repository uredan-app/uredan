import { describe, expect, it } from "vitest";

import { createTaskInputSchema, dateOnlySchema, updateTaskInputSchema } from "../src/task-inputs";

describe("task inputs", () => {
  it("normalizes a minimal task", () => {
    expect(createTaskInputSchema.parse({ title: "  Plan tomorrow  " })).toEqual({
      title: "Plan tomorrow",
      notes: null,
      plannedMinutes: null,
      priority: "none",
      plannedDate: null
    });
  });

  it("rejects invalid estimates and blank updates", () => {
    expect(() => createTaskInputSchema.parse({ title: "Task", plannedMinutes: 0 })).toThrow();
    expect(() => updateTaskInputSchema.parse({})).toThrow();
  });

  it("rejects impossible calendar dates", () => {
    expect(dateOnlySchema.safeParse("2026-02-29").success).toBe(false);
    expect(dateOnlySchema.safeParse("2028-02-29").success).toBe(true);
  });
});
