import type { TaskView } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";
const listId = "44444444-4444-4444-8444-444444444444";

function task(id: string, values: Partial<TaskView> = {}): TaskView {
  return {
    id,
    ownerId,
    title: "Parent task",
    notes: null,
    plannedMinutes: 30,
    plannedStartMinutes: null,
    priority: "medium",
    plannedDate: "2026-08-14",
    backlogWeekStart: null,
    sortKey: 2048,
    positionKey: null,
    revision: null,
    completedAt: null,
    rolloverCount: 0,
    version: 3,
    listId,
    organizationSortKey: 1024,
    dueDate: null,
    dueTime: null,
    createdAt: new Date("2026-08-14T08:00:00.000Z"),
    updatedAt: new Date("2026-08-14T08:00:00.000Z"),
    originKind: null,
    originUrl: null,
    originEventId: null,
    ...values
  };
}

describe("canonical checklist task persistence", () => {
  it("creates each new item as an unplaced task that inherits the parent List", async () => {
    const parent = task(parentId);
    const createWithTaskSystemMetadata = vi.fn().mockResolvedValue(task(itemId, { version: 1 }));
    const replace = vi.fn(async (_ownerId, _taskId, input) => ({
      taskVersion: 4,
      items: input.items
    }));
    const repositories = {
      tasks: {
        getById: vi.fn().mockResolvedValue(parent),
        createWithTaskSystemMetadata
      },
      checklists: {
        getParentForLinkedTask: vi.fn().mockResolvedValue(null),
        listForTask: vi.fn().mockResolvedValue([]),
        replace
      }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({ repositories });

    const result = await port.applyChecklistTasks(ownerId, {
      taskId: parentId,
      expectedTaskVersion: 3,
      command: {
        kind: "add_many",
        expectedItemCount: 0,
        idempotencyKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        items: [{ id: itemId, title: "Draft announcement" }]
      }
    });

    expect(createWithTaskSystemMetadata).toHaveBeenCalledWith(ownerId, {
      id: itemId,
      title: "Draft announcement",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null,
      listId,
      dueDate: null,
      dueTime: null
    });
    expect(replace).toHaveBeenCalledWith(
      ownerId,
      parentId,
      expect.objectContaining({
        expectedTaskVersion: 3,
        items: [expect.objectContaining({ id: itemId, linkedTaskId: itemId })]
      })
    );
    expect(result.items).toEqual([
      expect.objectContaining({ id: itemId, taskId: itemId, title: "Draft announcement" })
    ]);
  });

  it("rejects recurrence for a linked checklist task", async () => {
    const create = vi.fn();
    const repositories = {
      checklists: {
        getParentForLinkedTask: vi.fn().mockResolvedValue({ parentTaskId: parentId, itemId })
      },
      recurrence: { create }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({ repositories });

    await expect(
      port.createRecurrence(ownerId, {
        idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        seriesId: "55555555-5555-4555-8555-555555555555",
        taskId: itemId,
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        anchorDate: "2026-08-14",
        rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
        template: {
          title: "Draft announcement",
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          organization: { kind: "list", listId },
          labelIds: [],
          checklistTitles: [],
          reminder: null
        }
      })
    ).rejects.toMatchObject({ code: "CONFLICT", message: "Checklist tasks cannot repeat." });
    expect(create).not.toHaveBeenCalled();
  });

  it("restores a legacy row without inventing a missing canonical child", async () => {
    const restore = vi.fn();
    const replace = vi.fn(async (_ownerId, _taskId, input) => ({
      taskVersion: 4,
      items: input.items
    }));
    const repositories = {
      tasks: {
        getById: vi.fn().mockResolvedValue(task(parentId)),
        getByIdIncludingTrash: vi.fn().mockResolvedValue(null),
        restore
      },
      checklists: {
        getParentForLinkedTask: vi.fn().mockResolvedValue(null),
        listForTask: vi.fn().mockResolvedValue([]),
        replace
      }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({ repositories });

    const result = await port.applyChecklistTasks(ownerId, {
      taskId: parentId,
      expectedTaskVersion: 3,
      command: {
        kind: "restore",
        expectedItemCount: 0,
        idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        undo: {
          item: {
            id: itemId,
            title: "Legacy checklist item",
            completed: false,
            version: 2
          },
          index: 0
        }
      }
    });

    expect(restore).not.toHaveBeenCalled();
    expect(result.items).toEqual([
      expect.objectContaining({ id: itemId, taskId: null, title: "Legacy checklist item" })
    ]);
  });

  it("promotes the complete legacy set through the atomic task repository boundary", async () => {
    const childTaskId = "55555555-5555-4555-8555-555555555555";
    const promoteLegacyChecklistItems = vi.fn().mockResolvedValue({
      taskVersion: 4,
      items: [
        {
          id: itemId,
          taskId: parentId,
          ownerId,
          linkedTaskId: childTaskId,
          title: "Legacy checklist item",
          completed: true,
          sortKey: 1,
          version: 3,
          createdAt: new Date("2026-08-14T08:00:00.000Z"),
          updatedAt: new Date("2026-08-16T08:00:00.000Z")
        }
      ]
    });
    const repositories = {
      tasks: { promoteLegacyChecklistItems }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({ repositories });
    const input = {
      idempotencyKey: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      taskId: parentId,
      expectedTaskVersion: 3,
      expectedLegacyItemCount: 1,
      items: [{ itemId, expectedVersion: 2, taskId: childTaskId }]
    };

    await expect(port.promoteLegacyChecklistItems(ownerId, input)).resolves.toEqual({
      taskId: parentId,
      taskVersion: 4,
      items: [
        expect.objectContaining({
          id: itemId,
          taskId: childTaskId,
          title: "Legacy checklist item",
          completed: true,
          version: 3
        })
      ],
      undo: null
    });
    expect(promoteLegacyChecklistItems).toHaveBeenCalledWith(ownerId, parentId, {
      expectedTaskVersion: 3,
      expectedLegacyItemCount: 1,
      items: input.items
    });
  });
});
