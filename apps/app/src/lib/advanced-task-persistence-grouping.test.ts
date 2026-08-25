import type { TaskView } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";
const parentId = "44444444-4444-4444-8444-444444444444";

function task(id: string, values: Partial<TaskView> = {}): TaskView {
  return {
    id,
    ownerId,
    title: id === firstId ? "First step" : "Second step",
    notes: null,
    plannedMinutes: 30,
    plannedStartMinutes: null,
    priority: "none",
    plannedDate: "2026-08-10",
    backlogWeekStart: null,
    sortKey: id === firstId ? 2048 : 4096,
    positionKey: null,
    revision: null,
    completedAt: id === secondId ? new Date("2026-08-10T10:00:00.000Z") : null,
    rolloverCount: 0,
    version: id === firstId ? 2 : 4,
    listId: "55555555-5555-4555-8555-555555555555",
    organizationSortKey: id === firstId ? 1024 : 2048,
    dueDate: null,
    dueTime: null,
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-02T08:00:00.000Z"),
    ...values,
    originKind: values.originKind ?? null,
    originUrl: values.originUrl ?? null,
    originEventId: values.originEventId ?? null
  };
}

function harness() {
  const sourceTasks = new Map([
    [firstId, task(firstId)],
    [secondId, task(secondId)]
  ]);
  const createWithTaskSystemMetadata = vi.fn(async (_ownerId, input) =>
    task(parentId, {
      ...input,
      version: 1,
      completedAt: null,
      listId: input.listId,
      organizationSortKey: input.organizationSortKey ?? 1024
    })
  );
  const replace = vi.fn(async (_ownerId, _taskId, input) => ({
    taskVersion: 2,
    items: input.items.map((item: { linkedTaskId?: string | null }) => ({
      ...item,
      linkedTaskId: item.linkedTaskId ?? null
    }))
  }));
  const trash = vi.fn().mockImplementation(async (_ownerId, taskId) => sourceTasks.get(taskId));
  const touchRelationshipMetadata = vi.fn(
    async (_ownerId: string, input: { clearPlacement?: boolean }) =>
      [...sourceTasks.values()].map((sourceTask) => ({
        ...sourceTask,
        ...(input.clearPlacement
          ? { plannedDate: null, backlogWeekStart: null, plannedStartMinutes: null }
          : {}),
        version: sourceTask.version + 1
      }))
  );
  const assignTasks = vi.fn(async () =>
    [...sourceTasks.values()].map((sourceTask) => ({
      ...sourceTask,
      listId: null,
      version: sourceTask.version + 1
    }))
  );
  const repositories = {
    tasks: {
      getById: vi.fn(async (_ownerId, taskId) => sourceTasks.get(taskId) ?? null),
      createWithTaskSystemMetadata,
      trash,
      touchRelationshipMetadata,
      runOwnerTransaction: vi.fn(async (_ownerId, operation) => operation({}))
    },
    checklists: {
      replace,
      getParentForLinkedTask: vi.fn().mockResolvedValue(null),
      listForTask: vi.fn().mockResolvedValue([])
    },
    lists: { assignTasks },
    recurrence: { getByTask: vi.fn().mockResolvedValue(null) }
  } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({
      repositories,
      repositoriesFor: () => repositories
    }),
    createWithTaskSystemMetadata,
    replace,
    trash,
    touchRelationshipMetadata,
    assignTasks
  };
}

describe("task grouping persistence", () => {
  it("inherits shared placement and List, preserves visible order, and trashes every source", async () => {
    const { port, createWithTaskSystemMetadata, replace, trash } = harness();
    const result = await port.groupTasksAsChecklist(ownerId, {
      idempotencyKey: "group-selected-tasks-0001",
      parentTaskId: parentId,
      title: "Prepare launch",
      sourceTaskIds: [firstId, secondId],
      expectedVersions: { [firstId]: 2, [secondId]: 4 }
    });

    expect(createWithTaskSystemMetadata).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        id: parentId,
        title: "Prepare launch",
        plannedDate: "2026-08-10",
        backlogWeekStart: null,
        sortKey: 2048,
        listId: "55555555-5555-4555-8555-555555555555",
        organizationSortKey: 1024
      })
    );
    expect(replace).toHaveBeenCalledWith(
      ownerId,
      parentId,
      expect.objectContaining({
        expectedTaskVersion: 1,
        items: [
          expect.objectContaining({ title: "First step", completed: false, version: 1 }),
          expect.objectContaining({ title: "Second step", completed: true, version: 1 })
        ]
      })
    );
    expect(trash.mock.calls.map((call) => call[1])).toEqual([firstId, secondId]);
    expect(result).toMatchObject({
      parentTaskId: parentId,
      parentTaskVersion: 2,
      trashedTaskIds: [firstId, secondId]
    });
  });

  it("rejects the whole conversion before creating a parent when a source version changed", async () => {
    const { port, createWithTaskSystemMetadata, trash } = harness();
    await expect(
      port.groupTasksAsChecklist(ownerId, {
        idempotencyKey: "group-selected-tasks-0002",
        parentTaskId: parentId,
        title: "Prepare launch",
        sourceTaskIds: [firstId, secondId],
        expectedVersions: { [firstId]: 99, [secondId]: 4 }
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(createWithTaskSystemMetadata).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
  });

  it("creates linked checklist tasks without trashing the selected source tasks", async () => {
    const { port, replace, trash, touchRelationshipMetadata, assignTasks } = harness();
    const result = await port.groupTasksAsChecklistTasks(ownerId, {
      idempotencyKey: "group-selected-tasks-v2-0001",
      parentTaskId: parentId,
      title: "Prepare launch",
      sourceTaskIds: [firstId, secondId],
      expectedVersions: { [firstId]: 2, [secondId]: 4 }
    });

    expect(replace).toHaveBeenCalledWith(
      ownerId,
      parentId,
      expect.objectContaining({
        items: [
          expect.objectContaining({ linkedTaskId: firstId, title: "First step" }),
          expect.objectContaining({ linkedTaskId: secondId, title: "Second step" })
        ]
      })
    );
    expect(touchRelationshipMetadata).toHaveBeenCalledWith(ownerId, {
      taskIds: [firstId, secondId],
      expectedVersions: { [firstId]: 2, [secondId]: 4 }
    });
    expect(assignTasks).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      parentTaskId: parentId,
      parentTaskVersion: 2,
      parentListId: "55555555-5555-4555-8555-555555555555",
      items: [{ taskId: firstId }, { taskId: secondId }],
      sourceTaskVersions: { [firstId]: 3, [secondId]: 5 }
    });
  });

  it("moves shared placement to the v3 parent and clears it from every linked child", async () => {
    const { port, createWithTaskSystemMetadata, touchRelationshipMetadata, trash } = harness();
    const result = await port.groupTasksAsChecklistTasksV3(ownerId, {
      idempotencyKey: "group-selected-tasks-v3-0001",
      parentTaskId: parentId,
      title: "Prepare launch",
      sourceTaskIds: [firstId, secondId],
      expectedVersions: { [firstId]: 2, [secondId]: 4 }
    });

    expect(createWithTaskSystemMetadata).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        plannedDate: "2026-08-10",
        backlogWeekStart: null,
        sortKey: 2048
      })
    );
    expect(touchRelationshipMetadata).toHaveBeenCalledWith(ownerId, {
      taskIds: [firstId, secondId],
      expectedVersions: { [firstId]: 2, [secondId]: 4 },
      clearPlacement: true
    });
    expect(trash).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      parentTaskId: parentId,
      parentListId: "55555555-5555-4555-8555-555555555555",
      sourceTaskVersions: { [firstId]: 3, [secondId]: 5 }
    });
  });
});
