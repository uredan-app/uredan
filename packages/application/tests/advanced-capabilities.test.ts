import { describe, expect, it, vi } from "vitest";

import {
  ApplicationError,
  advancedCapabilitySchemasById,
  createAdvancedTaskApplication,
  createMcpPrincipal,
  getCapability,
  previewImportInputSchema,
  type AdvancedTaskApplicationPort
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const entityId = "33333333-3333-4333-8333-333333333333";
const nextTaskId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const listId = "66666666-6666-4666-8666-666666666666";

const principal = createMcpPrincipal(ownerId, ["tasks:read", "tasks:write"], "test-client");

const label = {
  id: entityId,
  name: "Focus",
  normalizedName: "focus",
  colorToken: "blue" as const,
  icon: null,
  archived: false,
  version: 1
};

const reminder = {
  id: entityId,
  taskId,
  version: 1,
  localDate: "2026-07-31",
  localTime: "09:30",
  timezone: "Europe/Zagreb",
  schedule: { kind: "exact" as const },
  resolved: {
    instant: "2026-07-31T07:30:00.000Z",
    resolution: "exact" as const
  },
  status: "scheduled" as const,
  deliveryKey: `${entityId}:v1`,
  deliveredAt: null,
  suspensionReason: null,
  cancellationReason: null
};

const recurrenceSeries = {
  id: entityId,
  version: 2,
  status: "active" as const,
  timezone: "Europe/Zagreb",
  anchorKind: "planned_date" as const,
  rule: {
    kind: "daily" as const,
    interval: 1,
    endsOn: null,
    occurrenceCount: null
  },
  template: {
    title: "Morning review",
    notes: null,
    plannedMinutes: null,
    priority: "none" as const,
    organization: { kind: "braindump" as const },
    labelIds: [],
    checklistTitles: [],
    reminder: null
  },
  currentOccurrence: {
    id: nextTaskId,
    sequence: 2,
    anchorDate: "2026-07-31"
  }
};

function createHarness(port: Partial<AdvancedTaskApplicationPort>) {
  const prepare = vi.fn().mockResolvedValue({
    localToday: "2026-07-30",
    timezone: "Europe/Zagreb",
    now: "2026-07-30T10:00:00.000Z"
  });
  const executeIdempotently = vi.fn();
  return {
    application: createAdvancedTaskApplication({
      port: port as AdvancedTaskApplicationPort,
      prepare,
      async executeIdempotently<TResult>(input: unknown, mutation: () => Promise<TResult>) {
        executeIdempotently(input, mutation);
        return mutation();
      }
    }),
    prepare,
    executeIdempotently
  };
}

describe("advanced capability contracts", () => {
  it("registers each advanced workflow with browser and MCP parity metadata", () => {
    expect(Object.keys(advancedCapabilitySchemasById)).toEqual([
      "recurrence.get",
      "recurrence.create",
      "recurrence.create_v2",
      "recurrence.apply",
      "recurrence.apply_v2",
      "recurrence.set_preview_visibility",
      "reminders.get",
      "reminders.set",
      "reminders.set_v2",
      "reminders.set_v3",
      "reminders.cancel",
      "reminders.cancel_v2",
      "reminders.snooze",
      "reminders.snooze_v2",
      "reminders.dismiss",
      "reminders.dismiss_v2",
      "checklists.get",
      "checklists.get_v2",
      "checklists.apply",
      "checklists.apply_v2",
      "checklists.promote_legacy",
      "checklists.convert_to_task",
      "tasks.group_as_checklist",
      "tasks.group_as_checklist_v2",
      "tasks.group_as_checklist_v3",
      "tasks.split_duration",
      "checklists.apply_v3",
      "tasks.split_duration_v2",
      "tasks.group_as_checklist_v4",
      "tasks.reorder_in_list",
      "tasks.move_in_list",
      "lists.get_custom_icon",
      "lists.set_custom_icon",
      "labels.get_custom_icon",
      "labels.set_custom_icon",
      "labels.list",
      "labels.reorder",
      "labels.get_for_task",
      "labels.apply",
      "labels.apply_v2",
      "labels.assign",
      "labels.remove",
      "list_labels.list",
      "list_labels.get_for_task",
      "list_labels.apply",
      "list_labels.apply_v2",
      "list_labels.assign",
      "list_labels.assign_v2",
      "list_labels.remove",
      "statuses.list",
      "statuses.update",
      "statuses.get_for_tasks",
      "statuses.assign",
      "statuses.list_v2",
      "statuses.update_v2",
      "statuses.get_for_tasks_v2",
      "statuses.assign_v2",
      "statuses.list_v3",
      "statuses.update_v3",
      "statuses.get_for_tasks_v3",
      "statuses.assign_v3",
      "statuses.assign_v4",
      "work_sessions.list",
      "work_sessions.start",
      "work_sessions.update",
      "saved_views.list",
      "saved_views.apply",
      "saved_views.apply_v2",
      "imports.preview",
      "imports.commit",
      "imports.status",
      "imports.cancel",
      "imports.rollback"
    ]);

    for (const id of Object.keys(
      advancedCapabilitySchemasById
    ) as (keyof typeof advancedCapabilitySchemasById)[]) {
      expect(getCapability(id).browser).not.toBeNull();
      expect(getCapability(id).mcp).not.toBeNull();
      expect(getCapability(id).exemption).toBeNull();
    }

    // ADR 0034, 2026-11-08 amendment: the browser reaches these through semantic sync kinds.
    for (const [id, operation, tool] of [
      [
        "checklists.apply_v3",
        "POST checklist-add|checklist-reorder|checklist-remove|checklist-restore",
        "tasks_checklist_tasks_apply_v3"
      ],
      ["tasks.split_duration_v2", "POST split-duration", "tasks_split_duration_v2"],
      ["tasks.group_as_checklist_v4", "POST group-as-checklist", "tasks_group_as_checklist_v4"]
    ] as const) {
      expect(getCapability(id)).toMatchObject({
        mode: "write",
        browser: { entrypoint: "apps/app/src/app/api/sync/route.ts", operation },
        mcp: { tool, scope: "tasks:write" }
      });
    }
    expect(getCapability("labels.get_for_task").browser).toMatchObject({
      entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/labels/route.ts",
      operation: "GET"
    });
    expect(getCapability("labels.assign").browser).toMatchObject({
      entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/labels/route.ts",
      operation: "PUT"
    });
    expect(getCapability("labels.reorder")).toMatchObject({
      mode: "write",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/labels/reorder/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "labels_reorder", scope: "tasks:write" }
    });
    expect(getCapability("labels.remove")).toMatchObject({
      mode: "delete",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/labels/[labelId]/route.ts",
        operation: "DELETE"
      },
      mcp: { tool: "labels_remove", scope: "tasks:delete" }
    });
    expect(getCapability("list_labels.assign")).toMatchObject({
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/list-labels/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "list_labels_assign", scope: "tasks:write" }
    });
    expect(getCapability("tasks.split_duration")).toMatchObject({
      mode: "write",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/split-duration/route.ts",
        operation: "POST"
      },
      mcp: { tool: "tasks_split_duration", scope: "tasks:write" }
    });
    expect(getCapability("tasks.reorder_in_list")).toMatchObject({
      mode: "write",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/lists/[listId]/reorder-tasks/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "tasks_reorder_in_list", scope: "tasks:write" }
    });
    expect(getCapability("tasks.move_in_list")).toMatchObject({
      mode: "write",
      browser: {
        entrypoint: "apps/app/src/app/api/sync/route.ts",
        operation: "POST:set-organization-order"
      },
      mcp: { tool: "tasks_move_in_list", scope: "tasks:write" }
    });
    expect(getCapability("lists.set_custom_icon")).toMatchObject({
      mode: "write",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/lists/[listId]/custom-icon/route.ts",
        operation: "PUT|DELETE"
      },
      mcp: { tool: "lists_set_custom_icon", scope: "tasks:write" }
    });
    expect(getCapability("statuses.assign")).toMatchObject({
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/status/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "statuses_assign", scope: "tasks:write" }
    });
    expect(getCapability("statuses.assign_v4")).toMatchObject({
      mode: "write",
      inputSchema: "statuses.assign_v4.input.v4",
      outputSchema: "statuses.assign_v4.output.v3",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/status/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "statuses_assign_v4", scope: "tasks:write" }
    });
    expect(getCapability("list_labels.assign_v2")).toMatchObject({
      mode: "write",
      inputSchema: "list_labels.assign_v2.input.v2",
      outputSchema: "list_labels.assign_v2.output.v3",
      browser: {
        entrypoint: "apps/app/src/app/api/task-system/tasks/[taskId]/list-labels/route.ts",
        operation: "PUT"
      },
      mcp: { tool: "list_labels_assign_v2", scope: "tasks:write" }
    });
  });

  it("keeps the v4 status and v2 List-label expectations optional and strict", () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const catalogId = "22222222-2222-4222-8222-222222222222";
    const statusId = "33333333-3333-4333-8333-333333333333";
    const listId = "44444444-4444-4444-8444-444444444444";
    const status = advancedCapabilitySchemasById["statuses.assign_v4"].input;
    const v3 = { idempotencyKey, taskId, statusId, expectedTaskVersion: 2 };
    expect(status.parse(v3)).toEqual(v3);
    expect(
      status.parse({
        ...v3,
        expectedCatalogId: catalogId,
        previousStatusId: null,
        expectedCategory: "in_progress"
      })
    ).toMatchObject({ previousStatusId: null, expectedCategory: "in_progress" });
    expect(status.safeParse({ ...v3, expectedCategory: "done" }).success).toBe(false);
    expect(status.safeParse({ ...v3, expectedVersion: 2 }).success).toBe(false);
    // v3 keeps its exact contract.
    expect(
      advancedCapabilitySchemasById["statuses.assign_v3"].input.safeParse({
        ...v3,
        expectedCatalogId: catalogId
      }).success
    ).toBe(false);

    const labels = advancedCapabilitySchemasById["list_labels.assign_v2"].input;
    const v1 = { idempotencyKey, taskId, listId, expectedTaskVersion: 2, labelIds: [statusId] };
    expect(labels.parse(v1)).toEqual(v1);
    expect(labels.parse({ ...v1, previousLabelIds: [] })).toMatchObject({ previousLabelIds: [] });
    expect(labels.safeParse({ ...v1, previousLabelIds: [statusId, statusId] }).success).toBe(false);
    expect(labels.safeParse({ ...v1, listId: undefined }).success).toBe(false);
    expect(
      advancedCapabilitySchemasById["list_labels.assign"].input.safeParse({
        ...v1,
        previousLabelIds: []
      }).success
    ).toBe(false);
  });

  it("validates and dispatches atomic task-to-checklist grouping", async () => {
    const parentTaskId = "66666666-6666-4666-8666-666666666666";
    const input = {
      idempotencyKey,
      parentTaskId,
      title: "Prepare launch",
      sourceTaskIds: [taskId, nextTaskId],
      expectedVersions: { [taskId]: 2, [nextTaskId]: 4 }
    };
    expect(
      advancedCapabilitySchemasById["tasks.group_as_checklist"].input.safeParse(input).success
    ).toBe(true);
    expect(
      advancedCapabilitySchemasById["tasks.group_as_checklist"].input.safeParse({
        ...input,
        expectedVersions: { [taskId]: 2 }
      }).success
    ).toBe(false);

    const groupTasksAsChecklist = vi.fn().mockResolvedValue({
      parentTaskId,
      parentTaskVersion: 2,
      items: [
        { id: entityId, title: "First", completed: false, version: 1 },
        { id: nextTaskId, title: "Second", completed: true, version: 1 }
      ],
      trashedTaskIds: [taskId, nextTaskId]
    });
    const { application, executeIdempotently } = createHarness({ groupTasksAsChecklist });
    await expect(application.groupTasksAsChecklist(principal, input)).resolves.toMatchObject({
      parentTaskId,
      parentTaskVersion: 2,
      trashedTaskIds: [taskId, nextTaskId]
    });
    expect(groupTasksAsChecklist).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        idempotencyKey,
        operation: "tasks.group_as_checklist"
      }),
      expect.any(Function)
    );
  });

  it("dispatches task-backed grouping through the versioned capability", async () => {
    const parentTaskId = "66666666-6666-4666-8666-666666666666";
    const input = {
      idempotencyKey,
      parentTaskId,
      title: "Prepare launch",
      sourceTaskIds: [taskId, nextTaskId],
      expectedVersions: { [taskId]: 2, [nextTaskId]: 4 }
    };
    const groupTasksAsChecklistTasks = vi.fn().mockResolvedValue({
      parentTaskId,
      parentTaskVersion: 2,
      parentListId: listId,
      items: [
        { id: entityId, taskId, title: "First", completed: false, version: 1 },
        { id: nextTaskId, taskId: nextTaskId, title: "Second", completed: true, version: 1 }
      ],
      sourceTaskVersions: { [taskId]: 3, [nextTaskId]: 5 }
    });
    const { application, executeIdempotently } = createHarness({ groupTasksAsChecklistTasks });

    await expect(application.groupTasksAsChecklistTasks(principal, input)).resolves.toMatchObject({
      parentTaskId,
      parentListId: listId,
      sourceTaskVersions: { [taskId]: 3, [nextTaskId]: 5 }
    });
    expect(groupTasksAsChecklistTasks).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        idempotencyKey,
        operation: "tasks.group_as_checklist_v2"
      }),
      expect.any(Function)
    );
  });

  it("dispatches placement-transferring grouping through v3", async () => {
    const parentTaskId = "66666666-6666-4666-8666-666666666666";
    const input = {
      idempotencyKey,
      parentTaskId,
      title: "Prepare launch",
      sourceTaskIds: [taskId, nextTaskId],
      expectedVersions: { [taskId]: 2, [nextTaskId]: 4 }
    };
    const groupTasksAsChecklistTasksV3 = vi.fn().mockResolvedValue({
      parentTaskId,
      parentTaskVersion: 2,
      parentListId: listId,
      items: [
        { id: entityId, taskId, title: "First", completed: false, version: 1 },
        { id: nextTaskId, taskId: nextTaskId, title: "Second", completed: true, version: 1 }
      ],
      sourceTaskVersions: { [taskId]: 3, [nextTaskId]: 5 }
    });
    const { application, executeIdempotently } = createHarness({
      groupTasksAsChecklistTasksV3
    });

    await expect(application.groupTasksAsChecklistTasksV3(principal, input)).resolves.toMatchObject(
      {
        parentTaskId,
        parentListId: listId,
        sourceTaskVersions: { [taskId]: 3, [nextTaskId]: 5 }
      }
    );
    expect(groupTasksAsChecklistTasksV3).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        idempotencyKey,
        operation: "tasks.group_as_checklist_v3"
      }),
      expect.any(Function)
    );
  });

  it("validates and dispatches an idempotent duration split", async () => {
    const input = {
      idempotencyKey,
      sourceTaskId: taskId,
      createdTaskId: nextTaskId,
      expectedVersion: 3,
      originalPlannedMinutes: 30,
      createdPlannedMinutes: 15
    };
    const splitTaskDuration = vi.fn().mockResolvedValue({
      sourceTaskId: taskId,
      sourceTaskVersion: 4,
      originalPlannedMinutes: 30,
      createdTaskId: nextTaskId,
      createdTaskVersion: 1,
      createdPlannedMinutes: 15
    });
    const { application, executeIdempotently } = createHarness({ splitTaskDuration });

    await expect(application.splitTaskDuration(principal, input)).resolves.toMatchObject({
      sourceTaskVersion: 4,
      originalPlannedMinutes: 30,
      createdTaskVersion: 1,
      createdPlannedMinutes: 15
    });
    expect(splitTaskDuration).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "tasks.split_duration", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("reads and writes a private custom List icon through scoped capabilities", async () => {
    const icon = {
      contentType: "image/png" as const,
      contentBase64: "iVBORw0KGgo=",
      byteSize: 8,
      updatedAt: "2026-08-19T12:00:00.000Z"
    };
    const getCustomListIcon = vi.fn().mockResolvedValue({
      listId,
      listVersion: 2,
      icon
    });
    const setCustomListIcon = vi.fn().mockResolvedValue({
      listId,
      listVersion: 3,
      icon: { ...icon, updatedAt: "2026-08-19T12:01:00.000Z" }
    });
    const { application, executeIdempotently } = createHarness({
      getCustomListIcon,
      setCustomListIcon
    });

    await expect(application.getCustomListIcon(principal, { listId })).resolves.toMatchObject({
      listVersion: 2,
      icon
    });
    const input = {
      idempotencyKey,
      listId,
      expectedVersion: 2,
      icon: {
        contentType: icon.contentType,
        contentBase64: icon.contentBase64,
        byteSize: icon.byteSize
      }
    };
    await expect(application.setCustomListIcon(principal, input)).resolves.toMatchObject({
      listVersion: 3,
      icon: { contentType: "image/png" }
    });
    expect(getCustomListIcon).toHaveBeenCalledWith(ownerId, { listId });
    expect(setCustomListIcon).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "lists.set_custom_icon", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("dispatches one exact List order with same-day Planner mirroring", async () => {
    const input = {
      idempotencyKey,
      listId,
      taskIds: [nextTaskId, taskId],
      expectedVersions: { [nextTaskId]: 2, [taskId]: 3 }
    };
    const reorderedTasks = [
      { id: nextTaskId, version: 3, sortKey: 1024, organizationSortKey: 1024 },
      { id: taskId, version: 4, sortKey: 2048, organizationSortKey: 2048 }
    ];
    const reorderListTasks = vi.fn().mockResolvedValue({ tasks: reorderedTasks });
    const { application, executeIdempotently } = createHarness({ reorderListTasks });

    await expect(application.reorderListTasks(principal, input)).resolves.toEqual({
      tasks: reorderedTasks
    });
    expect(reorderListTasks).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "tasks.reorder_in_list", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("validates and dispatches one task's move inside its List as an idempotent write", async () => {
    const input = {
      idempotencyKey,
      taskId,
      listId,
      beforeId: nextTaskId,
      afterId: null,
      expectedVersion: 3
    };
    const movedTasks = [{ id: taskId, version: 4, sortKey: 512, organizationSortKey: 512 }];
    const moveTaskInList = vi.fn().mockResolvedValue({ tasks: movedTasks });
    const { application, executeIdempotently } = createHarness({ moveTaskInList });

    await expect(application.moveTaskInList(principal, input)).resolves.toEqual({
      tasks: movedTasks
    });
    expect(moveTaskInList).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "tasks.move_in_list", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("refuses a move anchored on the task itself or on one task twice", () => {
    const schemas = advancedCapabilitySchemasById["tasks.move_in_list"];
    const base = {
      idempotencyKey,
      taskId,
      listId,
      beforeId: null,
      afterId: null,
      expectedVersion: 3
    };
    expect(schemas.input.safeParse(base).success).toBe(true);
    expect(schemas.input.safeParse({ ...base, beforeId: taskId }).success).toBe(false);
    expect(schemas.input.safeParse({ ...base, afterId: taskId }).success).toBe(false);
    expect(
      schemas.input.safeParse({ ...base, beforeId: nextTaskId, afterId: nextTaskId }).success
    ).toBe(false);
    expect(schemas.output.safeParse({ tasks: [] }).success).toBe(false);
  });

  it("accepts a complete List order as large as the repository allows", () => {
    const taskIds = Array.from(
      { length: 1_000 },
      (_unused, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    );
    const schemas = advancedCapabilitySchemasById["tasks.reorder_in_list"];
    const input = {
      idempotencyKey,
      listId,
      taskIds,
      expectedVersions: Object.fromEntries(taskIds.map((id) => [id, 1]))
    };

    // The repository requires the List's complete task set, so the capability must not cap
    // the order below what a real List can hold.
    expect(schemas.input.safeParse(input).success).toBe(true);
    expect(
      schemas.output.safeParse({
        tasks: taskIds.map((id, index) => ({
          id,
          version: 2,
          sortKey: (index + 1) * 1024,
          organizationSortKey: (index + 1) * 1024
        }))
      }).success
    ).toBe(true);
  });

  it("validates and dispatches checklist-item conversion as one task write", async () => {
    const input = {
      idempotencyKey,
      taskId,
      expectedTaskVersion: 3,
      itemId: entityId,
      expectedItemVersion: 2,
      createdTaskId: nextTaskId
    };
    const convertChecklistItemToTask = vi.fn().mockResolvedValue({
      taskId,
      taskVersion: 4,
      items: [],
      createdTaskId: nextTaskId
    });
    const { application, executeIdempotently } = createHarness({
      convertChecklistItemToTask
    });

    await expect(application.convertChecklistItemToTask(principal, input)).resolves.toEqual({
      taskId,
      taskVersion: 4,
      items: [],
      createdTaskId: nextTaskId
    });
    expect(convertChecklistItemToTask).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        idempotencyKey,
        operation: "checklists.convert_to_task"
      }),
      expect.any(Function)
    );
  });

  it("validates and dispatches legacy checklist promotion as one idempotent write", async () => {
    const input = {
      idempotencyKey,
      taskId,
      expectedTaskVersion: 3,
      expectedLegacyItemCount: 1,
      items: [{ itemId: entityId, expectedVersion: 2, taskId: nextTaskId }]
    };
    expect(
      advancedCapabilitySchemasById["checklists.promote_legacy"].input.safeParse(input).success
    ).toBe(true);
    expect(
      advancedCapabilitySchemasById["checklists.promote_legacy"].input.safeParse({
        ...input,
        expectedLegacyItemCount: 2
      }).success
    ).toBe(false);

    const promoteLegacyChecklistItems = vi.fn().mockResolvedValue({
      taskId,
      taskVersion: 4,
      items: [
        {
          id: entityId,
          taskId: nextTaskId,
          title: "Existing step",
          completed: false,
          version: 3
        }
      ],
      undo: null
    });
    const { application, executeIdempotently } = createHarness({ promoteLegacyChecklistItems });

    await expect(application.promoteLegacyChecklistItems(principal, input)).resolves.toMatchObject({
      taskId,
      taskVersion: 4,
      items: [{ id: entityId, taskId: nextTaskId }]
    });
    expect(promoteLegacyChecklistItems).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        idempotencyKey,
        operation: "checklists.promote_legacy"
      }),
      expect.any(Function)
    );
  });

  it("keeps import payloads bounded and derives adapter-owned context server-side", () => {
    const base = {
      idempotencyKey,
      batchId: entityId,
      source: "uredan_csv",
      sourceFingerprint: "a".repeat(64),
      mappingVersion: "v1",
      fileSizeBytes: 1024,
      rows: [{ sourceRow: 1, title: "Imported task" }]
    };

    expect(previewImportInputSchema.safeParse(base).success).toBe(true);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        source: "generic_csv",
        mappingVersion: "v2"
      }).success
    ).toBe(true);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        timezone: "UTC"
      }).success
    ).toBe(false);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        rows: Array.from({ length: 5001 }, () => ({}))
      }).success
    ).toBe(false);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        fileSizeBytes: 10 * 1024 * 1024 + 1
      }).success
    ).toBe(false);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        rows: [{ sourceRow: 1, title: "x".repeat(64 * 1024) }]
      }).success
    ).toBe(false);
    expect(
      previewImportInputSchema.safeParse({
        ...base,
        rows: Array.from({ length: 65 }, (_, index) => ({
          sourceRow: index + 1,
          title: "é".repeat(32 * 1024 - 100)
        }))
      }).success
    ).toBe(false);
  });

  it("injects saved timezone and idempotency policy into reminder writes", async () => {
    const setReminder = vi.fn().mockResolvedValue(reminder);
    const { application, prepare, executeIdempotently } = createHarness({ setReminder });

    await expect(
      application.setReminder(principal, {
        idempotencyKey,
        reminderId: entityId,
        taskId,
        expectedVersion: null,
        schedule: {
          kind: "exact",
          localDate: "2026-07-31",
          localTime: "09:30"
        }
      })
    ).resolves.toEqual({ reminder });

    expect(prepare).toHaveBeenCalledWith(principal, "tasks:write");
    expect(setReminder).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      reminderId: entityId,
      taskId,
      expectedVersion: null,
      schedule: {
        kind: "exact",
        localDate: "2026-07-31",
        localTime: "09:30"
      },
      timezone: "Europe/Zagreb",
      now: "2026-07-30T10:00:00.000Z"
    });
    expect(executeIdempotently).toHaveBeenCalledWith(
      {
        ownerId,
        idempotencyKey,
        operation: "reminders.set",
        payload: expect.objectContaining({ taskId })
      },
      expect.any(Function)
    );
  });

  it("accepts planned-start-relative reminders through the versioned write capability", async () => {
    const setReminder = vi.fn().mockResolvedValue({
      ...reminder,
      schedule: { kind: "relative_to_planned_start" as const, minutesBeforeStart: 15 }
    });
    const { application, executeIdempotently } = createHarness({ setReminder });

    await expect(
      application.setReminderV2(principal, {
        idempotencyKey,
        reminderId: entityId,
        taskId,
        expectedVersion: null,
        schedule: { kind: "relative_to_planned_start", minutesBeforeStart: 15 }
      })
    ).resolves.toMatchObject({
      reminder: {
        schedule: { kind: "relative_to_planned_start", minutesBeforeStart: 15 }
      }
    });

    expect(setReminder).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      reminderId: entityId,
      taskId,
      expectedVersion: null,
      schedule: { kind: "relative_to_planned_start", minutesBeforeStart: 15 },
      timezone: "Europe/Zagreb",
      now: "2026-07-30T10:00:00.000Z"
    });
    expect(executeIdempotently).toHaveBeenCalledWith(
      {
        ownerId,
        idempotencyKey,
        operation: "reminders.set_v2",
        payload: expect.objectContaining({ taskId })
      },
      expect.any(Function)
    );
  });

  it("injects the authoritative local day into occurrence transitions", async () => {
    const applyRecurrence = vi.fn().mockResolvedValue(recurrenceSeries);
    const listRecurrenceExceptionDates = vi.fn().mockResolvedValue([]);
    const { application } = createHarness({
      applyRecurrence,
      listRecurrenceExceptionDates
    });

    await expect(
      application.applyRecurrence(principal, {
        seriesId: entityId,
        command: {
          kind: "complete",
          expectedVersion: 1,
          idempotencyKey,
          occurrenceId: taskId,
          nextOccurrenceId: nextTaskId
        }
      })
    ).resolves.toEqual({
      series: recurrenceSeries,
      futureDates: expect.arrayContaining(["2026-08-01", "2026-08-02"])
    });

    expect(applyRecurrence).toHaveBeenCalledWith(ownerId, {
      seriesId: entityId,
      command: {
        kind: "complete",
        expectedVersion: 1,
        idempotencyKey,
        occurrenceId: taskId,
        nextOccurrenceId: nextTaskId,
        localToday: "2026-07-30",
        actionLocalDate: "2026-07-30"
      }
    });
  });

  it("returns the task versions a recurrence transition committed, from v2 only (ADR 0057 A.3)", async () => {
    const applyRecurrence = vi.fn(
      async (
        _ownerId: string,
        _input: unknown,
        observe?: (taskVersions: Readonly<Record<string, number>>) => void
      ) => {
        observe?.({ [taskId]: 4 });
        // A retried transaction reports again; its later values win.
        observe?.({ [taskId]: 5, [nextTaskId]: 1 });
        return recurrenceSeries;
      }
    );
    const { application } = createHarness({
      applyRecurrence,
      listRecurrenceExceptionDates: vi.fn().mockResolvedValue([])
    });
    const input = {
      seriesId: entityId,
      command: {
        kind: "complete",
        expectedVersion: 1,
        idempotencyKey,
        occurrenceId: taskId,
        nextOccurrenceId: nextTaskId
      }
    };

    await expect(application.applyRecurrenceV2(principal, input)).resolves.toMatchObject({
      taskVersions: { [taskId]: 5, [nextTaskId]: 1 }
    });
    expect(applyRecurrence).toHaveBeenLastCalledWith(
      ownerId,
      expect.objectContaining({ seriesId: entityId }),
      expect.any(Function)
    );

    // The original capability keeps its strict result: no versions, and no observer.
    const original = await application.applyRecurrence(principal, input);
    expect(original).not.toHaveProperty("taskVersions");
    expect(applyRecurrence.mock.lastCall).toHaveLength(2);
  });

  it("returns the reminder task's committed version from v3 only (ADR 0057 A.3)", async () => {
    const setReminder = vi.fn(
      async (
        _ownerId: string,
        _input: unknown,
        observe?: (taskVersions: Readonly<Record<string, number>>) => void
      ) => {
        // Only the reminder's own task becomes `taskVersion`.
        observe?.({ [taskId]: 7, [nextTaskId]: 3 });
        return reminder;
      }
    );
    const input = {
      idempotencyKey,
      reminderId: entityId,
      taskId,
      expectedVersion: null,
      schedule: { kind: "exact" as const, localDate: "2026-07-31", localTime: "09:30" }
    };
    const { application } = createHarness({ setReminder });

    await expect(application.setReminderV3(principal, input)).resolves.toEqual({
      reminder,
      taskVersion: 7
    });
    await expect(application.setReminderV2(principal, input)).resolves.toEqual({ reminder });
    expect(setReminder.mock.lastCall).toHaveLength(2);

    // A command that changed no task reports no version, and the result omits it.
    await expect(
      createHarness({ setReminder: vi.fn().mockResolvedValue(reminder) }).application.setReminderV3(
        principal,
        input
      )
    ).resolves.toEqual({ reminder });
  });

  it("keeps every original reminder and recurrence result strict, so existing clients never see the versions", () => {
    const series = { series: recurrenceSeries, futureDates: [] };
    for (const id of ["recurrence.create", "recurrence.apply"] as const) {
      expect(
        advancedCapabilitySchemasById[id].output.safeParse({ ...series, taskVersions: {} }).success
      ).toBe(false);
    }
    for (const id of ["recurrence.create_v2", "recurrence.apply_v2"] as const) {
      expect(
        advancedCapabilitySchemasById[id].output.safeParse({
          ...series,
          taskVersions: { [taskId]: 2 }
        }).success
      ).toBe(true);
    }
    for (const id of [
      "reminders.set",
      "reminders.set_v2",
      "reminders.cancel",
      "reminders.snooze",
      "reminders.dismiss"
    ] as const) {
      expect(
        advancedCapabilitySchemasById[id].output.safeParse({ reminder, taskVersion: 2 }).success
      ).toBe(false);
    }
    for (const id of [
      "reminders.set_v3",
      "reminders.cancel_v2",
      "reminders.snooze_v2",
      "reminders.dismiss_v2"
    ] as const) {
      expect(
        advancedCapabilitySchemasById[id].output.safeParse({ reminder, taskVersion: 2 }).success
      ).toBe(true);
    }
  });

  it("keeps safe recurrence Undo under tasks:write and preserves structured conflicts", async () => {
    const conflict = new ApplicationError(
      "CONFLICT",
      "Undo is no longer available because the generated occurrence changed.",
      {
        conflictKind: "recurrence_undo_generated_occurrence_changed",
        seriesId: entityId,
        occurrenceId: nextTaskId
      }
    );
    const applyRecurrence = vi.fn().mockRejectedValue(conflict);
    const { application, prepare } = createHarness({ applyRecurrence });
    const writeOnlyPrincipal = createMcpPrincipal(ownerId, ["tasks:write"], "test-client");

    await expect(
      application.applyRecurrence(writeOnlyPrincipal, {
        seriesId: entityId,
        command: {
          kind: "undo_skip",
          expectedVersion: 2,
          idempotencyKey,
          previousOccurrence: {
            id: taskId,
            sequence: 1,
            anchorDate: "2026-07-30"
          },
          generatedOccurrenceId: nextTaskId
        }
      })
    ).rejects.toBe(conflict);

    expect(prepare).toHaveBeenCalledWith(writeOnlyPrincipal, "tasks:write");
    expect(getCapability("recurrence.apply")).toMatchObject({
      mode: "write",
      mcp: {
        tool: "tasks_recurrence_apply",
        scope: "tasks:write"
      }
    });
  });

  it("dismisses one planned repeat date through the owner-scoped recurrence capability", async () => {
    const setRecurrencePreviewVisibility = vi.fn().mockResolvedValue(recurrenceSeries);
    const listRecurrenceExceptionDates = vi.fn().mockResolvedValue(["2026-08-01"]);
    const { application, prepare, executeIdempotently } = createHarness({
      setRecurrencePreviewVisibility,
      listRecurrenceExceptionDates
    });

    const result = await application.setRecurrencePreviewVisibility(principal, {
      taskId,
      date: "2026-08-01",
      visible: false,
      idempotencyKey
    });
    expect(result.series).toEqual(recurrenceSeries);
    expect(result.futureDates).toHaveLength(28);
    expect(result.futureDates.slice(0, 3)).toEqual(["2026-08-02", "2026-08-03", "2026-08-04"]);
    expect(result.futureDates).not.toContain("2026-08-01");

    expect(prepare).toHaveBeenCalledWith(principal, "tasks:write");
    expect(setRecurrencePreviewVisibility).toHaveBeenCalledWith(ownerId, {
      taskId,
      date: "2026-08-01",
      visible: false,
      idempotencyKey,
      localToday: "2026-07-30"
    });
    expect(listRecurrenceExceptionDates).toHaveBeenCalledWith(ownerId, recurrenceSeries.id);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "recurrence.set_preview_visibility" }),
      expect.any(Function)
    );
    expect(getCapability("recurrence.set_preview_visibility")).toMatchObject({
      mode: "write",
      mcp: {
        tool: "tasks_recurrence_set_preview_visibility",
        scope: "tasks:write"
      }
    });
  });

  it("provides explicit task-label reads before versioned assignment", async () => {
    const getTaskLabels = vi.fn().mockResolvedValue({
      taskId,
      taskVersion: 7,
      labels: [label]
    });
    const { application, prepare } = createHarness({ getTaskLabels });

    await expect(application.getTaskLabels(principal, { taskId })).resolves.toEqual({
      taskId,
      taskVersion: 7,
      labels: [label]
    });
    expect(prepare).toHaveBeenCalledWith(principal, "tasks:read");
  });

  it("dispatches an exact label order as one idempotent write", async () => {
    const reordered = [
      { ...label, id: nextTaskId, name: "Home", normalizedName: "home", version: 3 },
      { ...label, version: 2 }
    ];
    const reorderLabels = vi.fn().mockResolvedValue(reordered);
    const { application, prepare, executeIdempotently } = createHarness({ reorderLabels });
    const input = {
      idempotencyKey,
      labelIds: [nextTaskId, entityId],
      expectedVersions: { [nextTaskId]: 2, [entityId]: 1 }
    };

    await expect(application.reorderLabels(principal, input)).resolves.toEqual({
      labels: reordered
    });
    expect(prepare).toHaveBeenCalledWith(principal, "tasks:write");
    expect(reorderLabels).toHaveBeenCalledWith(ownerId, input);
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "labels.reorder", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("requires delete scope for archived label removal", async () => {
    const removeLabel = vi.fn().mockResolvedValue({
      labelId: entityId,
      removed: true,
      version: 2
    });
    const { application, prepare } = createHarness({ removeLabel });
    const deletePrincipal = createMcpPrincipal(ownerId, ["tasks:delete"], "test-client");

    await expect(
      application.removeLabel(deletePrincipal, {
        idempotencyKey,
        labelId: entityId,
        expectedVersion: 2
      })
    ).resolves.toEqual({
      labelId: entityId,
      removed: true,
      version: 2
    });
    expect(prepare).toHaveBeenCalledWith(deletePrincipal, "tasks:delete");
    expect(removeLabel).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      labelId: entityId,
      expectedVersion: 2
    });
  });

  it("dispatches List-label reads and assignments through the scoped capability", async () => {
    const listLabel = { ...label, listId };
    const listListLabels = vi.fn().mockResolvedValue([listLabel]);
    const assignListLabels = vi.fn().mockResolvedValue({
      taskId,
      taskVersion: 8,
      labels: [listLabel]
    });
    const { application } = createHarness({ listListLabels, assignListLabels });

    await expect(
      application.listListLabels(principal, { listId, archived: false })
    ).resolves.toEqual({ labels: [listLabel] });
    await expect(
      application.assignListLabels(principal, {
        taskId,
        listId,
        expectedTaskVersion: 7,
        idempotencyKey,
        labelIds: [entityId]
      })
    ).resolves.toEqual({ taskId, taskVersion: 8, labels: [listLabel] });
    expect(listListLabels).toHaveBeenCalledWith(ownerId, { listId, archived: false });
    expect(assignListLabels).toHaveBeenCalledWith(ownerId, {
      taskId,
      listId,
      expectedTaskVersion: 7,
      idempotencyKey,
      labelIds: [entityId]
    });
  });

  it("reads and assigns a versioned task status through the shared application boundary", async () => {
    const statuses = [
      {
        id: entityId,
        name: "New",
        normalizedName: "new",
        colorToken: "blue" as const,
        category: "not_started" as const,
        isDefault: true,
        position: 0
      },
      {
        id: nextTaskId,
        name: "Done",
        normalizedName: "done",
        colorToken: "green" as const,
        category: "complete" as const,
        isDefault: true,
        position: 1
      }
    ];
    const catalog = {
      id: "77777777-7777-4777-8777-777777777777",
      listId: null,
      inherited: false,
      version: 1,
      privateVersion: 1,
      statuses
    };
    const selection = { taskId, taskVersion: 4, catalog, status: statuses[0]! };
    const getTaskStatuses = vi.fn().mockResolvedValue([selection]);
    const assignTaskStatus = vi.fn().mockResolvedValue({
      ...selection,
      taskVersion: 5,
      status: statuses[1]!
    });
    const { application, executeIdempotently } = createHarness({
      getTaskStatuses,
      assignTaskStatus
    });

    await expect(application.getTaskStatuses(principal, { taskIds: [taskId] })).resolves.toEqual({
      selections: [selection]
    });
    await expect(
      application.assignTaskStatus(principal, {
        idempotencyKey,
        taskId,
        expectedTaskVersion: 4,
        statusId: nextTaskId
      })
    ).resolves.toMatchObject({ selection: { taskVersion: 5, status: statuses[1] } });
    expect(assignTaskStatus).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      taskId,
      expectedTaskVersion: 4,
      statusId: nextTaskId
    });
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "statuses.assign", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("registers and finishes an MCP work session without changing task completion", async () => {
    const session = {
      id: entityId,
      taskId,
      provider: "codex",
      clientName: "Codex",
      role: "worker" as const,
      status: "working" as const,
      referenceId: "thread-123",
      referenceUrl: "codex://task/thread-123",
      version: 1,
      startedAt: "2026-07-30T10:00:00.000Z",
      updatedAt: "2026-07-30T10:00:00.000Z",
      finishedAt: null
    };
    const startWorkSession = vi.fn().mockResolvedValue({ session, taskVersion: 4 });
    const updateWorkSession = vi.fn().mockResolvedValue({
      session: {
        ...session,
        status: "completed",
        version: 2,
        updatedAt: "2026-07-30T10:30:00.000Z",
        finishedAt: "2026-07-30T10:30:00.000Z"
      },
      taskVersion: 5
    });
    const { application, executeIdempotently } = createHarness({
      startWorkSession,
      updateWorkSession
    });

    await expect(
      application.startWorkSession(principal, {
        idempotencyKey,
        sessionId: entityId,
        taskId,
        provider: "codex",
        clientName: "Codex",
        role: "worker",
        referenceId: "thread-123",
        referenceUrl: "codex://task/thread-123"
      })
    ).resolves.toEqual({ session, taskVersion: 4 });
    expect(startWorkSession).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      sessionId: entityId,
      taskId,
      provider: "codex",
      clientName: "Codex",
      role: "worker",
      referenceId: "thread-123",
      referenceUrl: "codex://task/thread-123",
      source: "mcp",
      clientId: "test-client"
    });

    await expect(
      application.updateWorkSession(principal, {
        idempotencyKey,
        sessionId: entityId,
        taskId,
        expectedVersion: 1,
        status: "completed"
      })
    ).resolves.toMatchObject({ session: { status: "completed" }, taskVersion: 5 });
    expect(updateWorkSession).toHaveBeenCalledWith(ownerId, {
      idempotencyKey,
      sessionId: entityId,
      taskId,
      expectedVersion: 1,
      status: "completed",
      source: "mcp",
      clientId: "test-client"
    });
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "work_sessions.start", idempotencyKey }),
      expect.any(Function)
    );
    expect(executeIdempotently).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "work_sessions.update", idempotencyKey }),
      expect.any(Function)
    );
  });

  it("rejects credential-bearing work-session backlinks before persistence", async () => {
    const startWorkSession = vi.fn();
    const { application } = createHarness({ startWorkSession });

    await expect(
      application.startWorkSession(principal, {
        idempotencyKey,
        sessionId: entityId,
        taskId,
        provider: "codex",
        clientName: "Codex",
        role: "worker",
        referenceUrl: "https://token:secret@example.com/session"
      })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(startWorkSession).not.toHaveBeenCalled();
  });

  it("fails closed when advanced persistence has not been composed", async () => {
    const application = createAdvancedTaskApplication({
      prepare: vi.fn().mockResolvedValue({
        localToday: "2026-07-30",
        timezone: "Europe/Zagreb",
        now: "2026-07-30T10:00:00.000Z"
      }),
      executeIdempotently: async (_input, mutation) => mutation()
    });

    await expect(application.getReminder(principal, { taskId })).rejects.toMatchObject({
      code: "UNAVAILABLE"
    } satisfies Partial<ApplicationError>);
  });
});
