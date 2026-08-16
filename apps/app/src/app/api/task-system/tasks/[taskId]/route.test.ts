import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    clearDue: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    move: vi.fn(),
    restore: vi.fn(),
    setCompleted: vi.fn(),
    setDue: vi.fn(),
    trash: vi.fn(),
    unlinkCalendarOrigin: vi.fn(),
    update: vi.fn()
  },
  getReadableBrowserTaskApplication: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  serializeTask: vi.fn((task: unknown) => task)
}));

vi.mock("@/lib/task-application-server", () => {
  return {
    canonicalPlacement: (plannedDate: string | null, backlogWeekStart: string | null) =>
      plannedDate !== null
        ? { kind: "planned_day", date: plannedDate }
        : backlogWeekStart !== null
          ? { kind: "weekly_backlog", weekStart: backlogWeekStart }
          : { kind: "none" },
    getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication,
    prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
  };
});

import { DELETE, GET, PATCH } from "./route";

const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const routeContext = { params: Promise.resolve({ taskId }) };
const principal = {
  ownerId,
  source: "browser" as const,
  scopes: new Set<string>()
};
const browser = {
  application: routeMocks.application,
  principal,
  serializeList: vi.fn(),
  serializeTask: routeMocks.serializeTask
};

function request(method: "DELETE" | "GET" | "PATCH", body?: unknown): Request {
  return new Request(`https://app.uredan.example/api/task-system/tasks/${taskId}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

describe("consolidated strict task mutation route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    for (const method of [
      "clearDue",
      "move",
      "restore",
      "setCompleted",
      "setDue",
      "trash",
      "unlinkCalendarOrigin",
      "update"
    ] as const) {
      routeMocks.application[method].mockResolvedValue({
        task: { id: taskId, version: 3 }
      });
    }
    routeMocks.application.get.mockResolvedValue({
      task: { id: taskId, version: 2 }
    });
    routeMocks.application.delete.mockResolvedValue({
      deleted: true,
      taskId,
      version: 3
    });
  });

  it("reads one owner-scoped task through the canonical application", async () => {
    const response = await GET(request("GET"), routeContext);

    expect(response.status).toBe(200);
    expect(routeMocks.application.get).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.get).toHaveBeenCalledWith(principal, { taskId });
    await expect(response.json()).resolves.toEqual({
      task: { id: taskId, version: 2 }
    });
  });

  it.each([
    {
      body: { action: "complete", completed: true },
      method: "setCompleted",
      mapped: { completed: true }
    },
    {
      body: { action: "update", values: { title: "Updated", priority: "high" } },
      method: "update",
      mapped: { changes: { title: "Updated", priority: "high" } }
    },
    {
      body: {
        action: "move",
        values: { plannedDate: null, backlogWeekStart: "2026-08-10" }
      },
      method: "move",
      mapped: { placement: { kind: "weekly_backlog", weekStart: "2026-08-10" } }
    },
    {
      body: { action: "set_due", dueDate: "2026-08-12", dueTime: "09:30" },
      method: "setDue",
      mapped: { due: { date: "2026-08-12", time: "09:30" } }
    },
    { body: { action: "clear_due" }, method: "clearDue", mapped: {} },
    { body: { action: "trash" }, method: "trash", mapped: {} },
    {
      body: { action: "unlink_calendar_origin" },
      method: "unlinkCalendarOrigin",
      mapped: {}
    },
    { body: { action: "restore" }, method: "restore", mapped: {} }
  ])("maps $body.action to application.$method exactly once", async ({ body, method, mapped }) => {
    const response = await PATCH(
      request("PATCH", { mutationId, expectedVersion: 2, ...body }),
      routeContext
    );

    expect(response.status).toBe(200);
    const applicationMethod = routeMocks.application[
      method as keyof typeof routeMocks.application
    ] as ReturnType<typeof vi.fn>;
    expect(applicationMethod).toHaveBeenCalledTimes(1);
    expect(applicationMethod).toHaveBeenCalledWith(principal, {
      mutationId,
      taskId,
      expectedVersion: 2,
      ...mapped
    });
    await expect(response.json()).resolves.toEqual({
      task: { id: taskId, version: 3 }
    });
  });

  it("requires mutation ID and expected version for permanent deletion", async () => {
    const response = await DELETE(
      request("DELETE", { mutationId, expectedVersion: 3 }),
      routeContext
    );
    expect(response.status).toBe(200);
    expect(routeMocks.application.delete).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.delete).toHaveBeenCalledWith(principal, {
      mutationId,
      taskId,
      expectedVersion: 3
    });

    const invalid = await DELETE(request("DELETE", { mutationId }), routeContext);
    expect(invalid.status).toBe(400);
    expect(routeMocks.application.delete).toHaveBeenCalledTimes(1);
  });
});
