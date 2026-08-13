import { describe, expect, it } from "vitest";

import { taskAdvancedStatuses } from "../src";

const statuses = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "New",
    colorToken: "blue",
    category: "not_started",
    isDefault: true
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "To Do",
    colorToken: "stone",
    category: "not_started",
    isDefault: false
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Doing",
    colorToken: "amber",
    category: "in_progress",
    isDefault: false
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    name: "Done",
    colorToken: "green",
    category: "complete",
    isDefault: true
  }
] as const;

describe("task status contracts", () => {
  it("accepts the default workflow and derives stable normalized names and positions", () => {
    expect(taskAdvancedStatuses.taskStatusDraftsSchema.parse(statuses)).toEqual(
      statuses.map((status, position) => ({
        ...status,
        normalizedName: status.name.toLocaleLowerCase("en"),
        position
      }))
    );
  });

  it("requires unique names and one open and complete default", () => {
    expect(
      taskAdvancedStatuses.taskStatusDraftsSchema.safeParse(
        statuses.map((status) => ({ ...status, isDefault: false }))
      ).success
    ).toBe(false);
    expect(
      taskAdvancedStatuses.taskStatusDraftsSchema.safeParse([
        ...statuses.slice(0, 3),
        { ...statuses[3], name: "new" }
      ]).success
    ).toBe(false);
  });
});
