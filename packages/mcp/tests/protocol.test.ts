import { describe, expect, it, vi } from "vitest";

import {
  ApplicationError,
  catalogConflictError,
  taskCapabilityRegistry,
  createMcpPrincipal,
  createTaskApplication,
  taskCapabilityIds,
  type ApplicationPrincipal,
  type PersonalTask as Task,
  type TaskApplication,
  type TaskApplicationPorts,
  type TaskCapabilityId,
  type TaskIdempotencyPort,
  type TaskList,
  type TaskListV2,
  type TaskListV4
} from "@uredan/application";

import { annotationsForCapability, createMcpRouteHandlers, invokeTaskCapability } from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const mutationId = "44444444-4444-4444-8444-444444444444";

const applicationMethodByCapability = {
  "attachments.list": "listAttachments",
  "attachments.add": "addAttachment",
  "attachments.remove": "removeAttachment",
  "attachments.add_v2": "addAttachmentV2",
  "attachments.remove_v2": "removeAttachmentV2",
  "tasks.list_v2": "list",
  "tasks.query": "query",
  "tasks.get_v2": "get",
  "tasks.suggest": "suggest",
  "tasks.create_v2": "createV2",
  "tasks.create_v3": "create",
  "tasks.update_v2": "update",
  "tasks.unlink_calendar_origin": "unlinkCalendarOrigin",
  "tasks.set_completion_v2": "setCompleted",
  "tasks.move_v2": "move",
  "tasks.reorder_v2": "reorder",
  "tasks.assign_organization": "assignOrganization",
  "tasks.reorder_organization": "reorderOrganization",
  "tasks.set_due": "setDue",
  "tasks.clear_due": "clearDue",
  "planning.timeline_read": "getTimeline",
  "planning.timeline_update": "setTimeline",
  "planning.completed_timeline_update": "correctCompletedTimeline",
  "planning.working_hours_read": "getWorkingHours",
  "planning.working_hours_update": "updateWorkingHours",
  "planning.increment_read": "getPlanningIncrement",
  "planning.increment_update": "updatePlanningIncrement",
  "planning.auto_duration_read": "getAutomaticDuration",
  "planning.auto_duration_update": "updateAutomaticDuration",
  "planning.daily_capacity_read": "getDailyCapacity",
  "planning.daily_capacity_update": "updateDailyCapacity",
  "planning.daily_ritual_read": "getDailyPlanning",
  "planning.daily_ritual_update": "updateDailyPlanning",
  "tasks.trash": "trash",
  "tasks.restore": "restore",
  "tasks.delete_v2": "delete",
  "lists.list": "listLists",
  "lists.list_v2": "listListsV2",
  "lists.list_v3": "listListsV3",
  "lists.list_v4": "listListsV4",
  "lists.create": "createList",
  "lists.create_v2": "createListV2",
  "lists.create_v3": "createListV3",
  "lists.create_v4": "createListV4",
  "lists.update": "updateList",
  "lists.update_v2": "updateListV2",
  "lists.update_v3": "updateListV3",
  "lists.update_v4": "updateListV4",
  "lists.archive": "archiveList",
  "lists.archive_v2": "archiveListV2",
  "lists.archive_v3": "archiveListV3",
  "lists.archive_v4": "archiveListV4",
  "lists.restore": "restoreList",
  "lists.restore_v2": "restoreListV2",
  "lists.restore_v3": "restoreListV3",
  "lists.restore_v4": "restoreListV4",
  "lists.reorder": "reorderLists",
  "lists.reorder_v2": "reorderListsV2",
  "lists.reorder_v3": "reorderListsV3",
  "lists.reorder_v4": "reorderListsV4",
  "lists.remove": "removeList",
  "lists.create_v5": "createListV5",
  "lists.update_v5": "updateListV5",
  "lists.move": "moveList",
  "recurrence.get": "getRecurrence",
  "recurrence.create": "createRecurrence",
  "recurrence.create_v2": "createRecurrenceV2",
  "recurrence.apply": "applyRecurrence",
  "recurrence.apply_v2": "applyRecurrenceV2",
  "recurrence.set_preview_visibility": "setRecurrencePreviewVisibility",
  "reminders.get": "getReminder",
  "reminders.set": "setReminder",
  "reminders.set_v2": "setReminderV2",
  "reminders.set_v3": "setReminderV3",
  "reminders.cancel": "cancelReminder",
  "reminders.cancel_v2": "cancelReminderV2",
  "reminders.snooze": "snoozeReminder",
  "reminders.snooze_v2": "snoozeReminderV2",
  "reminders.dismiss": "dismissReminder",
  "reminders.dismiss_v2": "dismissReminderV2",
  "checklists.get": "getChecklist",
  "checklists.apply": "applyChecklist",
  "checklists.get_v2": "getChecklistTasks",
  "checklists.apply_v2": "applyChecklistTasks",
  "checklists.apply_v3": "applyChecklistTasksV3",
  "checklists.promote_legacy": "promoteLegacyChecklistItems",
  "checklists.convert_to_task": "convertChecklistItemToTask",
  "tasks.group_as_checklist": "groupTasksAsChecklist",
  "tasks.group_as_checklist_v2": "groupTasksAsChecklistTasks",
  "tasks.group_as_checklist_v3": "groupTasksAsChecklistTasksV3",
  "tasks.group_as_checklist_v4": "groupTasksAsChecklistTasksV4",
  "tasks.split_duration": "splitTaskDuration",
  "tasks.split_duration_v2": "splitTaskDurationV2",
  "tasks.reorder_in_list": "reorderListTasks",
  "tasks.move_in_list": "moveTaskInList",
  "lists.get_custom_icon": "getCustomListIcon",
  "lists.set_custom_icon": "setCustomListIcon",
  "labels.get_custom_icon": "getCustomLabelIcon",
  "labels.set_custom_icon": "setCustomLabelIcon",
  "labels.list": "listLabels",
  "labels.reorder": "reorderLabels",
  "labels.get_for_task": "getTaskLabels",
  "labels.apply": "applyLabel",
  "labels.apply_v2": "applyLabelV2",
  "labels.assign": "assignLabels",
  "labels.remove": "removeLabel",
  "list_labels.list": "listListLabels",
  "list_labels.get_for_task": "getTaskListLabels",
  "list_labels.apply": "applyListLabel",
  "list_labels.apply_v2": "applyListLabelV2",
  "list_labels.assign": "assignListLabels",
  "list_labels.assign_v2": "assignListLabelsV2",
  "list_labels.remove": "removeListLabel",
  "statuses.list": "listStatuses",
  "statuses.update": "updateStatusCatalog",
  "statuses.get_for_tasks": "getTaskStatuses",
  "statuses.assign": "assignTaskStatus",
  "statuses.list_v2": "listStatusesV2",
  "statuses.update_v2": "updateStatusCatalogV2",
  "statuses.get_for_tasks_v2": "getTaskStatusesV2",
  "statuses.assign_v2": "assignTaskStatusV2",
  "statuses.list_v3": "listStatusesV3",
  "statuses.update_v3": "updateStatusCatalogV3",
  "statuses.get_for_tasks_v3": "getTaskStatusesV3",
  "statuses.assign_v3": "assignTaskStatusV3",
  "statuses.assign_v4": "assignTaskStatusV4",
  "work_sessions.list": "listWorkSessions",
  "work_sessions.start": "startWorkSession",
  "work_sessions.update": "updateWorkSession",
  "saved_views.list": "listSavedViews",
  "saved_views.apply": "applySavedView",
  "saved_views.apply_v2": "applySavedViewV2",
  "planner.quick_links.read": "getPlannerQuickLinks",
  "planner.quick_links.update": "updatePlannerQuickLinks",
  "imports.preview": "previewImport",
  "imports.commit": "commitImport",
  "imports.status": "getImportStatus",
  "imports.cancel": "cancelImport",
  "imports.rollback": "rollbackImport"
} as const satisfies Record<TaskCapabilityId, keyof TaskApplication>;

const task: Task = {
  id: taskId,
  version: 3,
  title: "Review the day",
  notes: null,
  plannedMinutes: 20,
  priority: "medium",
  organization: { kind: "braindump" },
  placement: { kind: "planned_day", date: "2026-07-29" },
  due: { date: "2026-07-30", time: null },
  lifecycle: {
    state: "active",
    completedAt: null,
    trashedAt: null
  },
  rolloverCount: 0,
  createdAt: "2026-07-28T08:00:00.000Z",
  updatedAt: "2026-07-29T08:00:00.000Z"
};

const list: TaskList = {
  id: listId,
  name: "Launch",
  version: 2,
  archivedAt: null,
  createdAt: "2026-07-28T08:00:00.000Z",
  updatedAt: "2026-07-29T08:00:00.000Z"
};
const listV2: TaskListV2 = { ...list, icon: "briefcase" };
const listV4: TaskListV4 = { ...listV2, colorToken: "blue", parentListId: null };

const executeIdempotently: TaskIdempotencyPort["execute"] = async (_input, mutation) => mutation();

type JsonRpcResponse = {
  error?: {
    code: number;
    message: string;
  };
  id: number | string | null;
  jsonrpc: "2.0";
  result?: Record<string, unknown>;
};

function createPorts(): TaskApplicationPorts {
  return {
    profiles: {
      ensure: vi.fn().mockResolvedValue({
        timezone: "Europe/Zagreb",
        workingHoursStartMinutes: 540,
        workingHoursEndMinutes: 1020,
        planningIncrementMinutes: 5,
        automaticDurationEnabled: true
      }),
      updateWorkingHours: vi.fn().mockResolvedValue({
        workingHoursStartMinutes: 540,
        workingHoursEndMinutes: 1020
      }),
      updatePlanningIncrement: vi.fn().mockResolvedValue({ planningIncrementMinutes: 5 }),
      updateAutomaticDuration: vi.fn().mockResolvedValue({ automaticDurationEnabled: true })
    },
    entitlements: {
      evaluate: vi.fn().mockResolvedValue({ canWrite: true })
    },
    rollover: {
      run: vi.fn().mockResolvedValue(undefined)
    },
    idempotency: {
      execute: vi.fn(executeIdempotently) as unknown as TaskIdempotencyPort["execute"]
    },
    tasks: {
      list: vi.fn().mockResolvedValue({ tasks: [task], nextCursor: null }),
      query: vi.fn().mockResolvedValue({
        tasks: [
          {
            ...task,
            checklistProgress: null,
            labels: [],
            recurrenceStatus: "paused"
          }
        ],
        nextCursor: null,
        total: 1
      }),
      get: vi.fn().mockResolvedValue(task),
      listRecentDurationExamples: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(task),
      update: vi.fn().mockResolvedValue(task),
      unlinkCalendarOrigin: vi.fn().mockResolvedValue({ ...task, version: 4 }),
      setCompleted: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        lifecycle: {
          state: "completed",
          completedAt: "2026-07-29T08:00:00.000Z",
          trashedAt: null
        }
      }),
      move: vi.fn().mockResolvedValue(task),
      reorder: vi.fn().mockResolvedValue([task]),
      assignOrganization: vi.fn().mockResolvedValue([task]),
      reorderOrganization: vi.fn().mockResolvedValue([task]),
      setDue: vi.fn().mockResolvedValue(task),
      clearDue: vi.fn().mockResolvedValue({ ...task, due: null }),
      getTimeline: vi.fn().mockResolvedValue({
        date: "2026-07-29",
        entries: [
          {
            taskId,
            taskVersion: 3,
            plannedDate: "2026-07-29",
            plannedStartMinutes: 540,
            plannedMinutes: 20,
            dueTime: null
          }
        ]
      }),
      setTimeline: vi.fn().mockResolvedValue({
        entry: {
          taskId,
          taskVersion: 4,
          plannedDate: "2026-07-29",
          plannedStartMinutes: 555,
          plannedMinutes: 20,
          dueTime: null
        }
      }),
      correctCompletedTimeline: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        plannedStartMinutes: 540,
        plannedMinutes: 20,
        lifecycle: {
          state: "completed",
          completedAt: "2026-07-29T07:20:00.000Z",
          trashedAt: null
        }
      }),
      trash: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        lifecycle: {
          state: "trashed",
          completedAt: null,
          trashedAt: "2026-07-29T08:00:00.000Z"
        }
      }),
      restore: vi.fn().mockResolvedValue(task),
      delete: vi.fn().mockResolvedValue(true)
    },
    lists: {
      list: vi.fn().mockResolvedValue([listV4]),
      create: vi.fn().mockResolvedValue(listV4),
      update: vi.fn().mockResolvedValue(listV4),
      archive: vi.fn().mockResolvedValue({
        ...listV4,
        version: 3,
        archivedAt: "2026-07-29T08:00:00.000Z"
      }),
      restore: vi.fn().mockResolvedValue(listV4),
      reorder: vi.fn().mockResolvedValue([listV4]),
      createWithId: vi.fn().mockResolvedValue(listV4),
      updateFields: vi.fn().mockResolvedValue(listV4),
      move: vi.fn().mockResolvedValue(listV4),
      remove: vi.fn().mockResolvedValue({
        listId,
        removed: true,
        version: 2,
        unassignedTaskCount: 0
      })
    },
    clock: () => new Date("2026-07-29T08:00:00.000Z")
  };
}

function protocolRequest(
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request("https://app.uredan.example/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: "Bearer deterministic-test-token",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function createProtocolHandler(
  application: TaskApplication,
  principal: ApplicationPrincipal = createMcpPrincipal(
    ownerId,
    ["tasks:read", "tasks:write", "tasks:delete"],
    "test-client"
  )
) {
  return createMcpRouteHandlers({
    application,
    enabled: () => true,
    verifyPrincipal: async () => principal
  }).POST;
}

async function parseResponse(response: Response): Promise<JsonRpcResponse> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("mcp-session-id")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
  return (await response.json()) as JsonRpcResponse;
}

describe("MCP protocol transport", () => {
  it("initializes through stateless JSON Streamable HTTP", async () => {
    const application = createTaskApplication(createPorts());
    const post = createProtocolHandler(application);

    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: {
            name: "uredan-protocol-test",
            version: "1.0.0"
          }
        }
      })
    );
    const rpc = await parseResponse(response);

    expect(rpc.result).toEqual(
      expect.objectContaining({
        protocolVersion: "2025-06-18",
        serverInfo: {
          name: "uredan",
          version: "0.1.0"
        }
      })
    );
  });

  it("generates discovery schemas, metadata, and annotations from the registry", async () => {
    const application = createTaskApplication(createPorts());
    const post = createProtocolHandler(application);
    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {}
      })
    );
    const rpc = await parseResponse(response);
    const tools = rpc.result?.tools as
      | Array<{
          _meta?: Record<string, unknown>;
          annotations?: Record<string, unknown>;
          inputSchema?: Record<string, unknown>;
          name: string;
          outputSchema?: Record<string, unknown>;
        }>
      | undefined;
    const mcpCapabilityIds = taskCapabilityIds.filter(
      (id) => taskCapabilityRegistry[id].mcp !== null
    );

    expect(tools).toHaveLength(mcpCapabilityIds.length);
    expect(tools?.map(({ name }) => name)).toEqual(
      mcpCapabilityIds.map((id) => taskCapabilityRegistry[id].mcp?.tool)
    );

    for (const id of mcpCapabilityIds) {
      const capability = taskCapabilityRegistry[id];
      const tool = tools?.find(({ name }) => name === capability.mcp?.tool);

      expect(tool).toBeDefined();
      expect(tool?.inputSchema).toEqual(expect.objectContaining({ type: "object" }));
      expect(tool?.outputSchema).toEqual(expect.objectContaining({ type: "object" }));
      expect(tool?.annotations).toEqual(annotationsForCapability(id));
      expect(tool?._meta).toEqual(
        expect.objectContaining({
          securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
          "uredan/capability": id,
          "uredan/inputSchema": capability.inputSchema,
          "uredan/outputSchema": capability.outputSchema,
          "uredan/requiredPermission": capability.mcp?.scope,
          "uredan/requiredScope": capability.mcp?.scope
        })
      );
    }
  });

  it("dispatches every registered capability to its canonical application use case", async () => {
    const principal = createMcpPrincipal(
      ownerId,
      ["tasks:read", "tasks:write", "tasks:delete"],
      "test-client"
    );

    for (const id of taskCapabilityIds) {
      const calls: Array<{ arguments: unknown[]; method: PropertyKey }> = [];
      const application = new Proxy({} as TaskApplication, {
        get:
          (_target, method) =>
          (...args: unknown[]) => {
            calls.push({ arguments: args, method });
            return Promise.reject(new ApplicationError("NOT_FOUND", "Expected dispatch probe."));
          }
      });
      const input = { capability: id };

      const result = await invokeTaskCapability(id, application, principal, input);

      expect(calls, id).toEqual([
        {
          arguments: [principal, input],
          method: applicationMethodByCapability[id]
        }
      ]);
      expect(result.isError, id).toBe(true);
    }
  });

  it("delegates canonical input through the injected TaskApplication", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const post = createProtocolHandler(application);
    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "tasks_list_v2",
          arguments: {
            days: 3,
            limit: 10
          }
        }
      })
    );
    const rpc = await parseResponse(response);
    const result = rpc.result as {
      content: Array<{ text: string; type: "text" }>;
      structuredContent: Record<string, unknown>;
    };

    expect(ports.tasks.list).toHaveBeenCalledWith(ownerId, {
      days: 3,
      limit: 10,
      localToday: "2026-07-29"
    });
    expect(result.structuredContent).toEqual({
      tasks: [
        {
          ...task,
          checklistProgress: null,
          labels: [],
          recurrenceStatus: null,
          reminder: null
        }
      ],
      nextCursor: null
    });
    expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  });

  it("routes recurring-task reopen through the canonical completion capability", async () => {
    const ports = createPorts();
    vi.mocked(ports.tasks.setCompleted).mockResolvedValue({
      ...task,
      version: 4,
      lifecycle: {
        state: "active",
        completedAt: null,
        trashedAt: null
      }
    });
    const post = createProtocolHandler(createTaskApplication(ports));

    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 30,
        method: "tools/call",
        params: {
          name: "tasks_set_completion_v2",
          arguments: {
            mutationId,
            taskId,
            expectedVersion: 3,
            completed: false
          }
        }
      })
    );
    const rpc = await parseResponse(response);

    expect(ports.tasks.setCompleted).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 3,
      completed: false
    });
    expect((rpc.result as { structuredContent: unknown }).structuredContent).toMatchObject({
      task: {
        id: taskId,
        version: 4,
        lifecycle: { state: "active" }
      }
    });
  });

  it("dispatches smart-view and List tools through the same application boundary", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const post = createProtocolHandler(application);

    const queryResponse = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: {
          name: "tasks_query",
          arguments: {
            view: "list",
            listId,
            filters: [
              { field: "priority", values: ["medium", "high"] },
              { field: "completion", value: "completed" }
            ],
            sort: "default",
            limit: 20
          }
        }
      })
    );
    const queryRpc = await parseResponse(queryResponse);

    expect(ports.tasks.query).toHaveBeenCalledWith(ownerId, {
      view: "list",
      listId,
      query: "",
      labelMatch: "any",
      filters: [
        { field: "priority", values: ["medium", "high"] },
        { field: "completion", value: "completed" }
      ],
      sort: "default",
      limit: 20,
      localToday: "2026-07-29"
    });
    expect((queryRpc.result as { structuredContent: unknown }).structuredContent).toEqual({
      tasks: [
        {
          ...task,
          checklistProgress: null,
          labels: [],
          recurrenceStatus: "paused",
          reminder: null
        }
      ],
      nextCursor: null,
      total: 1
    });

    const createListResponse = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 32,
        method: "tools/call",
        params: {
          name: "lists_create",
          arguments: {
            mutationId,
            name: "Launch"
          }
        }
      })
    );
    const createListRpc = await parseResponse(createListResponse);

    expect(ports.lists.create).toHaveBeenCalledWith(ownerId, { name: "Launch" });
    expect(ports.idempotency.execute).toHaveBeenCalledWith(
      {
        ownerId,
        mutationId,
        operation: "lists.create",
        payload: { name: "Launch" }
      },
      expect.any(Function)
    );
    expect((createListRpc.result as { structuredContent: unknown }).structuredContent).toEqual({
      list
    });
  });

  it("dispatches advanced task-label reads through the canonical application method", async () => {
    const getTaskLabels = vi.fn().mockResolvedValue({
      taskId,
      taskVersion: 3,
      labels: [
        {
          id: listId,
          name: "Focus",
          normalizedName: "focus",
          colorToken: "blue",
          icon: null,
          archived: false,
          version: 1
        }
      ]
    });
    const application = {
      ...createTaskApplication(createPorts()),
      getTaskLabels
    } as TaskApplication;
    const post = createProtocolHandler(application);

    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 33,
        method: "tools/call",
        params: {
          name: "labels_get_for_task",
          arguments: { taskId }
        }
      })
    );
    const rpc = await parseResponse(response);

    expect(getTaskLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        source: "mcp"
      }),
      { taskId }
    );
    expect((rpc.result as { structuredContent: unknown }).structuredContent).toEqual({
      taskId,
      taskVersion: 3,
      labels: [
        {
          id: listId,
          name: "Focus",
          normalizedName: "focus",
          colorToken: "blue",
          icon: null,
          archived: false,
          version: 1
        }
      ]
    });
  });

  it("lets the shared application service enforce least-privilege scope", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const post = createProtocolHandler(
      application,
      createMcpPrincipal(ownerId, ["tasks:read"], "test-client")
    );
    const response = await post(
      protocolRequest({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "tasks_delete_v2",
          arguments: { mutationId, taskId, expectedVersion: 3 }
        }
      })
    );
    const rpc = await parseResponse(response);
    const result = rpc.result as {
      content: Array<{ text: string; type: "text" }>;
      isError: boolean;
    };

    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      error: {
        code: "PERMISSION_DENIED",
        message: "This connection does not grant the required task permission."
      }
    });
    expect(ports.tasks.delete).not.toHaveBeenCalled();
  });

  it("maps domain and unexpected failures to fixed safe codes", async () => {
    const base = createTaskApplication(createPorts());
    const domainApplication = {
      ...base,
      get: vi
        .fn()
        .mockRejectedValue(
          new ApplicationError("NOT_FOUND", "Secret task title and persistence detail")
        )
    } as TaskApplication;
    const unexpectedApplication = {
      ...base,
      get: vi.fn().mockRejectedValue(new Error("Secret database connection detail"))
    } as TaskApplication;

    for (const [application, expectedCode, forbidden] of [
      [domainApplication, "NOT_FOUND", "Secret task title"],
      [unexpectedApplication, "UNAVAILABLE", "Secret database"]
    ] as const) {
      const response = await createProtocolHandler(application)(
        protocolRequest({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "tasks_get_v2",
            arguments: { taskId }
          }
        })
      );
      const text = await response.text();

      expect(response.status).toBe(200);
      expect(text).toContain(expectedCode);
      expect(text).not.toContain(forbidden);
    }
  });

  it("returns recurrence Undo persistence conflicts as safe MCP conflicts", async () => {
    const application = {
      ...createTaskApplication(createPorts()),
      applyRecurrence: vi.fn().mockRejectedValue(
        new ApplicationError(
          "CONFLICT",
          "Undo is no longer available because the generated occurrence changed.",
          {
            conflictKind: "recurrence_undo_generated_occurrence_changed",
            seriesId: listId,
            occurrenceId: taskId
          }
        )
      )
    } as TaskApplication;

    const result = await invokeTaskCapability(
      "recurrence.apply",
      application,
      createMcpPrincipal(ownerId, ["tasks:write"], "test-client"),
      {
        seriesId: listId,
        command: {
          kind: "undo_skip",
          expectedVersion: 2,
          idempotencyKey: mutationId,
          previousOccurrence: {
            id: "55555555-5555-4555-8555-555555555555",
            sequence: 1,
            anchorDate: "2026-07-29"
          },
          generatedOccurrenceId: taskId
        }
      }
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    const [content] = result.content;
    expect(content?.type).toBe("text");
    if (content?.type !== "text") throw new Error("Expected an MCP text fallback.");
    expect(JSON.parse(content.text)).toEqual({
      error: {
        code: "CONFLICT",
        message: "The requested item changed while the request was being applied."
      }
    });
  });

  it("names a List v5 conflict's reason and fields without echoing values", async () => {
    const application = {
      ...createTaskApplication(createPorts()),
      updateListV5: vi
        .fn()
        .mockRejectedValue(
          catalogConflictError(
            { reason: "changed-field", fields: ["name"] },
            "Secret List name changed elsewhere"
          )
        )
    } as TaskApplication;

    const result = await invokeTaskCapability(
      "lists.update_v5",
      application,
      createMcpPrincipal(ownerId, ["tasks:write"], "test-client"),
      { mutationId, listId, values: { name: "Secret new name" }, expected: { name: "Old" } }
    );

    expect(result.isError).toBe(true);
    const [content] = result.content;
    if (content?.type !== "text") throw new Error("Expected an MCP text fallback.");
    expect(content.text).not.toContain("Secret");
    expect(JSON.parse(content.text)).toEqual({
      error: {
        code: "CONFLICT",
        message: "The requested item changed while the request was being applied.",
        conflict: { reason: "changed-field", fields: ["name"] }
      }
    });
  });

  it("preserves planned recurrence previews in structured MCP output", async () => {
    const recurrenceResult = {
      series: {
        id: listId,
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
          title: "Review the day",
          notes: null,
          plannedMinutes: 20,
          priority: "medium" as const,
          organization: { kind: "braindump" as const },
          labelIds: [],
          checklistTitles: [],
          reminder: null
        },
        currentOccurrence: {
          id: taskId,
          sequence: 1,
          anchorDate: "2026-07-29"
        }
      },
      futureDates: ["2026-07-30", "2026-07-31"]
    };
    const application = {
      ...createTaskApplication(createPorts()),
      getRecurrence: vi.fn().mockResolvedValue(recurrenceResult)
    } as TaskApplication;

    const result = await invokeTaskCapability(
      "recurrence.get",
      application,
      createMcpPrincipal(ownerId, ["tasks:read"], "test-client"),
      { taskId }
    );

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual(recurrenceResult);
  });

  it("rejects invalid canonical output before creating structured content", async () => {
    const base = createTaskApplication(createPorts());
    const invalidApplication = {
      ...base,
      list: vi.fn().mockResolvedValue({
        tasks: Array.from({ length: 101 }, () => task),
        nextCursor: null
      })
    } as unknown as TaskApplication;
    const result = await invokeTaskCapability(
      "tasks.list_v2",
      invalidApplication,
      createMcpPrincipal(ownerId, ["tasks:read"], "test-client"),
      {}
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    const [content] = result.content;
    expect(content?.type).toBe("text");
    if (content?.type !== "text") throw new Error("Expected an MCP text fallback.");
    expect(JSON.parse(content.text)).toEqual({
      error: {
        code: "UNAVAILABLE",
        message: "The task service is temporarily unavailable."
      }
    });
  });

  it("publishes conservative annotations for reads, writes, and delete", () => {
    expect(annotationsForCapability("tasks.list_v2")).toEqual({
      title: "List tasks",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("tasks.create_v2")).toEqual({
      title: "Create task",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("tasks.delete_v2")).toEqual({
      title: "Permanently delete task",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("tasks.trash")).toEqual({
      title: "Move task to Trash",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("recurrence.apply")).toEqual({
      title: "Apply recurrence command",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("lists.remove")).toEqual({
      title: "Remove List",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    });
    expect(annotationsForCapability("labels.remove")).toEqual({
      title: "Permanently delete label",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    });
  });
});
