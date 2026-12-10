import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => {
  const application = {
    applyChecklist: vi.fn(),
    applyChecklistTasks: vi.fn(),
    applyLabel: vi.fn(),
    applyListLabel: vi.fn(),
    applyRecurrenceV2: vi.fn(),
    applySavedView: vi.fn(),
    assignLabels: vi.fn(),
    assignListLabels: vi.fn(),
    assignListLabelsV2: vi.fn(),
    assignTaskStatus: vi.fn(),
    assignTaskStatusV2: vi.fn(),
    assignTaskStatusV3: vi.fn(),
    assignTaskStatusV4: vi.fn(),
    cancelImport: vi.fn(),
    cancelReminderV2: vi.fn(),
    commitImport: vi.fn(),
    convertChecklistItemToTask: vi.fn(),
    createRecurrenceV2: vi.fn(),
    dismissReminderV2: vi.fn(),
    getChecklist: vi.fn(),
    getChecklistTasks: vi.fn(),
    getImportStatus: vi.fn(),
    getRecurrence: vi.fn(),
    getReminder: vi.fn(),
    getTaskLabels: vi.fn(),
    getTaskListLabels: vi.fn(),
    getTaskStatuses: vi.fn(),
    getTaskStatusesV2: vi.fn(),
    getTaskStatusesV3: vi.fn(),
    listLabels: vi.fn(),
    listListLabels: vi.fn(),
    listSavedViews: vi.fn(),
    listStatuses: vi.fn(),
    listStatusesV2: vi.fn(),
    listStatusesV3: vi.fn(),
    previewImport: vi.fn(),
    promoteLegacyChecklistItems: vi.fn(),
    removeLabel: vi.fn(),
    removeListLabel: vi.fn(),
    reorderLabels: vi.fn(),
    rollbackImport: vi.fn(),
    setRecurrencePreviewVisibility: vi.fn(),
    setReminder: vi.fn(),
    setReminderV3: vi.fn(),
    snoozeReminderV2: vi.fn(),
    updateStatusCatalog: vi.fn(),
    updateStatusCatalogV2: vi.fn(),
    updateStatusCatalogV3: vi.fn()
  };
  return {
    application,
    getReadable: vi.fn(),
    prepareMutation: vi.fn()
  };
});

vi.mock("@/lib/advanced-task-system-server", () => ({
  advancedTaskSystemRouteError: () => Response.json({ error: "invalid" }, { status: 400 }),
  getReadableAdvancedBrowserTaskApplication: routeMocks.getReadable,
  parseAdvancedArchivedQuery: (value: string | null) =>
    value === "all" ? "all" : value === "true",
  parseAdvancedTaskRouteId: (value: string) => value,
  prepareAdvancedBrowserTaskApplicationMutation: routeMocks.prepareMutation,
  readAdvancedTaskJsonObject: (request: Request) => request.json()
}));

import { GET as getRecurrence, POST as createRecurrence } from "./recurrence/route";
import { PATCH as applyRecurrence } from "./recurrence/[seriesId]/route";
import { PATCH as setRecurrencePreviewVisibility } from "./recurrence/preview/route";
import {
  DELETE as cancelReminder,
  GET as getReminder,
  PATCH as applyReminderAction,
  PUT as setReminder
} from "./tasks/[taskId]/reminder/route";
import {
  GET as getChecklist,
  PATCH as applyChecklist,
  POST as convertChecklistItemToTask
} from "./tasks/[taskId]/checklist/route";
import {
  GET as getChecklistTasks,
  PATCH as applyChecklistTasks
} from "./tasks/[taskId]/checklist-tasks/route";
import { POST as promoteLegacyChecklistItems } from "./tasks/[taskId]/checklist-tasks/promote/route";
import { GET as getTaskLabels, PUT as assignLabels } from "./tasks/[taskId]/labels/route";
import {
  GET as getTaskListLabels,
  PUT as assignListLabels
} from "./tasks/[taskId]/list-labels/route";
import { GET as listLabels, POST as applyLabel } from "./labels/route";
import { PUT as reorderLabels } from "./labels/reorder/route";
import { DELETE as removeLabel } from "./labels/[labelId]/route";
import { DELETE as removeListLabel } from "./list-labels/[labelId]/route";
import { GET as listListLabels, POST as applyListLabel } from "./lists/[listId]/labels/route";
import { GET as listSavedViews, POST as applySavedView } from "./saved-views/route";
import { POST as previewImport } from "./imports/route";
import { DELETE as cancelImport, GET as getImportStatus } from "./imports/[batchId]/route";
import { POST as commitImport } from "./imports/[batchId]/commit/route";
import { POST as rollbackImport } from "./imports/[batchId]/rollback/route";
import { GET as listStatuses, PATCH as updateStatusCatalog } from "./statuses/route";
import { POST as getTaskStatuses } from "./statuses/tasks/route";
import { PUT as assignTaskStatus } from "./tasks/[taskId]/status/route";

const principal = {
  ownerId: "99999999-9999-4999-8999-999999999999",
  source: "browser" as const,
  scopes: new Set()
};
const browser = {
  application: routeMocks.application,
  principal
};
const taskId = "11111111-1111-4111-8111-111111111111";
const seriesId = "22222222-2222-4222-8222-222222222222";
const batchId = "33333333-3333-4333-8333-333333333333";
const labelId = "44444444-4444-4444-8444-444444444444";
const listId = "55555555-5555-4555-8555-555555555555";

function request(path: string, method = "GET", body?: unknown): Request {
  return new Request(`https://app.uredan.example${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

describe("advanced task-system routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadable.mockResolvedValue(browser);
    routeMocks.prepareMutation.mockResolvedValue(browser);
    Object.values(routeMocks.application).forEach((method) =>
      method.mockResolvedValue({ ok: true })
    );
  });

  it("maps recurrence lookup/create/apply without trusting a body series ID", async () => {
    await getRecurrence(request(`/api/task-system/recurrence?taskId=${taskId}`));
    expect(routeMocks.application.getRecurrence).toHaveBeenCalledWith(principal, {
      seriesId: undefined,
      taskId
    });

    const createBody = {
      idempotencyKey: "recurrence-create-0001",
      seriesId,
      taskId
    };
    expect(
      (await createRecurrence(request("/api/task-system/recurrence", "POST", createBody))).status
    ).toBe(201);
    expect(routeMocks.application.createRecurrenceV2).toHaveBeenCalledWith(principal, createBody);

    await applyRecurrence(
      request(`/api/task-system/recurrence/${seriesId}`, "PATCH", {
        seriesId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        command: { kind: "pause" }
      }),
      { params: Promise.resolve({ seriesId }) }
    );
    expect(routeMocks.application.applyRecurrenceV2).toHaveBeenCalledWith(principal, {
      seriesId,
      command: { kind: "pause" }
    });

    const previewBody = {
      taskId,
      date: "2026-08-19",
      visible: false,
      idempotencyKey: "recurrence-preview-dismiss-0001"
    };
    await setRecurrencePreviewVisibility(
      request("/api/task-system/recurrence/preview", "PATCH", previewBody)
    );
    expect(routeMocks.application.setRecurrencePreviewVisibility).toHaveBeenCalledWith(
      principal,
      previewBody
    );
  });

  it("binds reminder and checklist operations to the path task", async () => {
    const routeContext = { params: Promise.resolve({ taskId }) };
    await getReminder(request(`/api/task-system/tasks/${taskId}/reminder`), routeContext);
    expect(routeMocks.application.getReminder).toHaveBeenCalledWith(principal, {
      taskId
    });

    await setReminder(
      request(`/api/task-system/tasks/${taskId}/reminder`, "PUT", {
        taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        localDate: "2026-08-11"
      }),
      routeContext
    );
    expect(routeMocks.application.setReminderV3).toHaveBeenCalledWith(principal, {
      taskId,
      localDate: "2026-08-11"
    });

    await cancelReminder(
      request(`/api/task-system/tasks/${taskId}/reminder`, "DELETE", {
        reminderId: "44444444-4444-4444-8444-444444444444"
      }),
      routeContext
    );
    expect(routeMocks.application.cancelReminderV2).toHaveBeenCalledWith(principal, {
      taskId,
      reminderId: "44444444-4444-4444-8444-444444444444"
    });

    await applyReminderAction(
      request(`/api/task-system/tasks/${taskId}/reminder`, "PATCH", {
        action: "snooze",
        reminderId: "44444444-4444-4444-8444-444444444444",
        localDate: "2026-08-12",
        localTime: "09:00"
      }),
      routeContext
    );
    expect(routeMocks.application.snoozeReminderV2).toHaveBeenCalledWith(principal, {
      taskId,
      reminderId: "44444444-4444-4444-8444-444444444444",
      localDate: "2026-08-12",
      localTime: "09:00"
    });

    await applyReminderAction(
      request(`/api/task-system/tasks/${taskId}/reminder`, "PATCH", {
        action: "dismiss",
        reminderId: "44444444-4444-4444-8444-444444444444"
      }),
      routeContext
    );
    expect(routeMocks.application.dismissReminderV2).toHaveBeenCalledWith(principal, {
      taskId,
      reminderId: "44444444-4444-4444-8444-444444444444"
    });

    await getChecklist(request(`/api/task-system/tasks/${taskId}/checklist`), routeContext);
    await applyChecklist(
      request(`/api/task-system/tasks/${taskId}/checklist`, "PATCH", {
        expectedTaskVersion: 2,
        command: { kind: "add_many" }
      }),
      routeContext
    );
    expect(routeMocks.application.getChecklist).toHaveBeenCalledWith(principal, { taskId });
    expect(routeMocks.application.applyChecklist).toHaveBeenCalledWith(principal, {
      taskId,
      expectedTaskVersion: 2,
      command: { kind: "add_many" }
    });

    await getChecklistTasks(
      request(`/api/task-system/tasks/${taskId}/checklist-tasks`),
      routeContext
    );
    await applyChecklistTasks(
      request(`/api/task-system/tasks/${taskId}/checklist-tasks`, "PATCH", {
        taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        expectedTaskVersion: 3,
        command: { kind: "reorder", itemId: labelId }
      }),
      routeContext
    );
    expect(routeMocks.application.getChecklistTasks).toHaveBeenCalledWith(principal, { taskId });
    expect(routeMocks.application.applyChecklistTasks).toHaveBeenCalledWith(principal, {
      taskId,
      expectedTaskVersion: 3,
      command: { kind: "reorder", itemId: labelId }
    });

    const promoteBody = {
      taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      idempotencyKey: "checklist-promote-0001",
      expectedTaskVersion: 4,
      expectedLegacyItemCount: 1,
      items: [{ itemId: labelId, expectedVersion: 2, taskId: listId }]
    };
    await promoteLegacyChecklistItems(
      request(`/api/task-system/tasks/${taskId}/checklist-tasks/promote`, "POST", promoteBody),
      routeContext
    );
    expect(routeMocks.application.promoteLegacyChecklistItems).toHaveBeenCalledWith(principal, {
      ...promoteBody,
      taskId
    });

    await convertChecklistItemToTask(
      request(`/api/task-system/tasks/${taskId}/checklist`, "POST", {
        taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        itemId: labelId,
        expectedTaskVersion: 3,
        expectedItemVersion: 2,
        createdTaskId: listId,
        idempotencyKey: "checklist-convert-0001"
      }),
      routeContext
    );
    expect(routeMocks.application.convertChecklistItemToTask).toHaveBeenCalledWith(principal, {
      taskId,
      itemId: labelId,
      expectedTaskVersion: 3,
      expectedItemVersion: 2,
      createdTaskId: listId,
      idempotencyKey: "checklist-convert-0001"
    });
  });

  it("maps label and saved-view collection and task-resource operations", async () => {
    const taskContext = { params: Promise.resolve({ taskId }) };
    await listLabels(request("/api/task-system/labels?archived=all"));
    expect(routeMocks.application.listLabels).toHaveBeenCalledWith(principal, {
      archived: "all"
    });
    await applyLabel(
      request("/api/task-system/labels", "POST", {
        command: { kind: "create" }
      })
    );
    expect(routeMocks.application.applyLabel).toHaveBeenCalledWith(principal, {
      command: { kind: "create" }
    });
    const reorderBody = {
      idempotencyKey: "77777777-7777-4777-8777-777777777777",
      labelIds: [labelId],
      expectedVersions: { [labelId]: 2 }
    };
    await reorderLabels(request("/api/task-system/labels/reorder", "PUT", reorderBody));
    expect(routeMocks.application.reorderLabels).toHaveBeenCalledWith(principal, reorderBody);
    await getTaskLabels(request(`/api/task-system/tasks/${taskId}/labels`), taskContext);
    await assignLabels(
      request(`/api/task-system/tasks/${taskId}/labels`, "PUT", {
        expectedTaskVersion: 1,
        labelIds: []
      }),
      taskContext
    );
    expect(routeMocks.application.getTaskLabels).toHaveBeenCalledWith(principal, { taskId });
    expect(routeMocks.application.assignLabels).toHaveBeenCalledWith(principal, {
      taskId,
      expectedTaskVersion: 1,
      labelIds: []
    });
    await removeLabel(
      request(`/api/task-system/labels/${labelId}`, "DELETE", {
        labelId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        idempotencyKey: "label-remove-0001",
        expectedVersion: 2
      }),
      { params: Promise.resolve({ labelId }) }
    );
    expect(routeMocks.application.removeLabel).toHaveBeenCalledWith(principal, {
      labelId,
      idempotencyKey: "label-remove-0001",
      expectedVersion: 2
    });

    const listContext = { params: Promise.resolve({ listId }) };
    await listListLabels(
      request(`/api/task-system/lists/${listId}/labels?archived=false`),
      listContext
    );
    await applyListLabel(
      request(`/api/task-system/lists/${listId}/labels`, "POST", {
        command: { kind: "create" }
      }),
      listContext
    );
    expect(routeMocks.application.listListLabels).toHaveBeenCalledWith(principal, {
      listId,
      archived: false
    });
    expect(routeMocks.application.applyListLabel).toHaveBeenCalledWith(principal, {
      listId,
      command: { kind: "create" }
    });
    await getTaskListLabels(
      request(`/api/task-system/tasks/${taskId}/list-labels?listId=${listId}`),
      taskContext
    );
    await assignListLabels(
      request(`/api/task-system/tasks/${taskId}/list-labels`, "PUT", {
        listId,
        expectedTaskVersion: 2,
        labelIds: []
      }),
      taskContext
    );
    expect(routeMocks.application.getTaskListLabels).toHaveBeenCalledWith(principal, {
      taskId,
      listId
    });
    // ADR 0026 (2026-11-08): the route uses v2, which keeps v1's behaviour without a base.
    expect(routeMocks.application.assignListLabels).not.toHaveBeenCalled();
    expect(routeMocks.application.assignListLabelsV2).toHaveBeenCalledWith(principal, {
      taskId,
      listId,
      expectedTaskVersion: 2,
      labelIds: []
    });
    await removeListLabel(
      request(`/api/task-system/list-labels/${labelId}`, "DELETE", {
        listId,
        idempotencyKey: "list-label-remove-0001",
        expectedVersion: 3
      }),
      { params: Promise.resolve({ labelId }) }
    );
    expect(routeMocks.application.removeListLabel).toHaveBeenCalledWith(principal, {
      labelId,
      listId,
      idempotencyKey: "list-label-remove-0001",
      expectedVersion: 3
    });

    await listSavedViews(request("/api/task-system/saved-views?archived=true"));
    await applySavedView(
      request("/api/task-system/saved-views", "POST", {
        command: { kind: "create" }
      })
    );
    expect(routeMocks.application.listSavedViews).toHaveBeenCalledWith(principal, {
      archived: true
    });
    expect(routeMocks.application.applySavedView).toHaveBeenCalledWith(principal, {
      command: { kind: "create" }
    });
  });

  it("injects the import batch path into status, cancel, commit, and rollback", async () => {
    const routeContext = { params: Promise.resolve({ batchId }) };
    const path = `/api/task-system/imports/${batchId}`;
    await previewImport(
      request("/api/task-system/imports", "POST", {
        batchId,
        rows: [{}]
      })
    );
    expect(routeMocks.application.previewImport).toHaveBeenCalledWith(principal, {
      batchId,
      rows: [{}]
    });

    await getImportStatus(request(path), routeContext);
    await cancelImport(request(path, "DELETE", { expectedPreviewVersion: 1 }), routeContext);
    await commitImport(
      request(`${path}/commit`, "POST", { expectedPreviewVersion: 1 }),
      routeContext
    );
    await rollbackImport(
      request(`${path}/rollback`, "POST", { confirmEditedTasks: true }),
      routeContext
    );
    expect(routeMocks.application.getImportStatus).toHaveBeenCalledWith(principal, { batchId });
    expect(routeMocks.application.cancelImport).toHaveBeenCalledWith(principal, {
      batchId,
      expectedPreviewVersion: 1
    });
    expect(routeMocks.application.commitImport).toHaveBeenCalledWith(principal, {
      batchId,
      expectedPreviewVersion: 1
    });
    expect(routeMocks.application.rollbackImport).toHaveBeenCalledWith(principal, {
      batchId,
      confirmEditedTasks: true
    });
  });

  it("maps global, List, and task status operations without trusting a body task ID", async () => {
    const command = { kind: "set_list_mode", listId, inherited: false };
    await listStatuses(request("/api/task-system/statuses"));
    await listStatuses(request(`/api/task-system/statuses?listId=${listId}`));
    expect(routeMocks.application.listStatusesV3).toHaveBeenNthCalledWith(1, principal, {
      listId: null
    });
    expect(routeMocks.application.listStatusesV3).toHaveBeenNthCalledWith(2, principal, { listId });

    await updateStatusCatalog(request("/api/task-system/statuses", "PATCH", { command }));
    expect(routeMocks.application.updateStatusCatalogV3).toHaveBeenCalledWith(principal, {
      command
    });

    await getTaskStatuses(
      request("/api/task-system/statuses/tasks", "POST", { taskIds: [taskId] })
    );
    expect(routeMocks.application.getTaskStatusesV3).toHaveBeenCalledWith(principal, {
      taskIds: [taskId]
    });

    await assignTaskStatus(
      request(`/api/task-system/tasks/${taskId}/status`, "PUT", {
        taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        statusId: labelId,
        expectedTaskVersion: 2
      }),
      { params: Promise.resolve({ taskId }) }
    );
    // ADR 0032 (2026-11-08): the route uses v4, which keeps v3's behaviour without expectations.
    expect(routeMocks.application.assignTaskStatusV3).not.toHaveBeenCalled();
    expect(routeMocks.application.assignTaskStatusV4).toHaveBeenCalledWith(principal, {
      taskId,
      statusId: labelId,
      expectedTaskVersion: 2
    });
  });
});
