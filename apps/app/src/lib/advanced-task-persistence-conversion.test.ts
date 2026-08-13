import type { TaskView } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";
const createdTaskId = "44444444-4444-4444-8444-444444444444";
const listId = "55555555-5555-4555-8555-555555555555";

function task(id: string, values: Partial<TaskView> = {}): TaskView {
  return {
    id,
    ownerId,
    title: "Parent task",
    notes: "Parent context",
    plannedMinutes: 30,
    plannedStartMinutes: 600,
    priority: "high",
    plannedDate: "2026-08-13",
    backlogWeekStart: null,
    sortKey: 2048,
    positionKey: null,
    revision: null,
    completedAt: null,
    rolloverCount: 0,
    version: 3,
    listId,
    organizationSortKey: 1024,
    dueDate: "2026-08-14",
    dueTime: "12:00",
    createdAt: new Date("2026-08-12T08:00:00.000Z"),
    updatedAt: new Date("2026-08-13T08:00:00.000Z"),
    originKind: null,
    originUrl: null,
    originEventId: null,
    ...values
  };
}

function harness(parentVersion = 3) {
  const parent = task(parentId, { version: parentVersion });
  const createWithTaskSystemMetadata = vi.fn(async (_ownerId, input) =>
    task(createdTaskId, {
      ...input,
      title: input.title,
      version: 1,
      plannedStartMinutes: input.plannedStartMinutes,
      listId: input.listId,
      organizationSortKey: input.organizationSortKey ?? 1024
    })
  );
  const replace = vi.fn(async (_ownerId, _taskId, input) => ({
    taskVersion: 4,
    items: input.items
  }));
  const repositories = {
    tasks: {
      getById: vi.fn(async (_ownerId, taskId) => (taskId === parentId ? parent : null)),
      createWithTaskSystemMetadata
    },
    checklists: {
      listForTask: vi
        .fn()
        .mockResolvedValue([
          { id: itemId, title: "Promote this step", completed: true, version: 2 }
        ]),
      replace
    }
  } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({ repositories }),
    createWithTaskSystemMetadata,
    replace
  };
}

describe("checklist-item task conversion persistence", () => {
  it("uses the stored item title, inherits only List and placement, and removes the item", async () => {
    const { port, createWithTaskSystemMetadata, replace } = harness();
    const result = await port.convertChecklistItemToTask(ownerId, {
      idempotencyKey: "checklist-convert-0001",
      taskId: parentId,
      expectedTaskVersion: 3,
      itemId,
      expectedItemVersion: 2,
      createdTaskId
    });

    expect(createWithTaskSystemMetadata).toHaveBeenCalledWith(ownerId, {
      id: createdTaskId,
      title: "Promote this step",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: "2026-08-13",
      backlogWeekStart: null,
      sortKey: 2048,
      listId,
      organizationSortKey: 1024,
      dueDate: null,
      dueTime: null
    });
    expect(replace).toHaveBeenCalledWith(
      ownerId,
      parentId,
      expect.objectContaining({
        expectedTaskVersion: 3,
        expectedItemVersions: { [itemId]: 2 },
        items: []
      })
    );
    expect(result).toEqual({
      taskId: parentId,
      taskVersion: 4,
      items: [],
      createdTaskId
    });
  });

  it("rejects a stale parent before creating a task", async () => {
    const { port, createWithTaskSystemMetadata, replace } = harness(4);
    await expect(
      port.convertChecklistItemToTask(ownerId, {
        idempotencyKey: "checklist-convert-0002",
        taskId: parentId,
        expectedTaskVersion: 3,
        itemId,
        expectedItemVersion: 2,
        createdTaskId
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(createWithTaskSystemMetadata).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
