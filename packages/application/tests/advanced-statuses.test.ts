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

  it("keeps the global vocabulary disabled and accepts an unassigned task", () => {
    const catalog = taskAdvancedStatuses.taskStatusCatalogV2Schema.parse({
      id: "55555555-5555-4555-8555-555555555555",
      listId: null,
      inherited: false,
      enabled: false,
      assignByDefault: false,
      version: 1,
      privateVersion: 1,
      statuses: taskAdvancedStatuses.taskStatusDraftsSchema.parse(statuses)
    });

    expect(
      taskAdvancedStatuses.taskStatusSelectionV2Schema.parse({
        taskId: "66666666-6666-4666-8666-666666666666",
        taskVersion: 2,
        catalog,
        status: null
      }).status
    ).toBeNull();
    expect(
      taskAdvancedStatuses.taskStatusCatalogV2Schema.safeParse({
        ...catalog,
        enabled: true
      }).success
    ).toBe(false);
  });

  it("requires enabled List statuses before opt-in default assignment", () => {
    const baseCommand = {
      kind: "set_list_settings" as const,
      idempotencyKey: "status-settings-1",
      listId: "77777777-7777-4777-8777-777777777777",
      expectedVersion: 1
    };

    expect(
      taskAdvancedStatuses.taskStatusCatalogCommandV2Schema.safeParse({
        ...baseCommand,
        enabled: false,
        assignByDefault: true
      }).success
    ).toBe(false);
    expect(
      taskAdvancedStatuses.taskStatusCatalogCommandV2Schema.safeParse({
        ...baseCommand,
        enabled: true,
        assignByDefault: false
      }).success
    ).toBe(true);
  });

  it("allows v3 global-task enablement without widening the v2 contract", () => {
    const catalog = {
      id: "55555555-5555-4555-8555-555555555555",
      listId: null,
      inherited: false,
      enabled: true,
      assignByDefault: false,
      version: 2,
      privateVersion: 2,
      statuses: taskAdvancedStatuses.taskStatusDraftsSchema.parse(statuses)
    };

    expect(taskAdvancedStatuses.taskStatusCatalogV3Schema.safeParse(catalog).success).toBe(true);
    expect(taskAdvancedStatuses.taskStatusCatalogV2Schema.safeParse(catalog).success).toBe(false);
    expect(
      taskAdvancedStatuses.taskStatusCatalogCommandV3Schema.safeParse({
        kind: "set_scope_settings",
        idempotencyKey: "global-status-settings-1",
        listId: null,
        enabled: true,
        assignByDefault: true,
        expectedVersion: 2
      }).success
    ).toBe(true);
  });
});
