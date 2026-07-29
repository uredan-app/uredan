import type * as ApplicationServerModule from "@/lib/application-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { conflictError } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {},
  applyBrowserExactReorder: vi.fn(),
  enforceRateLimit: vi.fn(),
  getBrowserApplicationRuntime: vi.fn(),
  getViewerSession: vi.fn(),
  legacyTasksForOwner: vi.fn(),
  ownerId: "11111111-1111-4111-8111-111111111111",
  principal: {
    subject: "11111111-1111-4111-8111-111111111111",
    transport: "browser" as const
  }
}));

vi.mock("@/lib/application-server", async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationServerModule>();
  return {
    ...original,
    applyBrowserExactReorder: routeMocks.applyBrowserExactReorder,
    getBrowserApplicationRuntime: routeMocks.getBrowserApplicationRuntime,
    legacyTasksForOwner: routeMocks.legacyTasksForOwner
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: routeMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: routeMocks.getViewerSession,
    isMockAuthMode: () => false
  };
});

import { PUT } from "./route";

const ownerId = "11111111-1111-4111-8111-111111111111";
const firstTaskId = "22222222-2222-4222-8222-222222222222";
const secondTaskId = "33333333-3333-4333-8333-333333333333";

function request(body: unknown): Request {
  return new Request("https://app.uredan.example/api/tasks/reorder", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify(body)
  });
}

describe("task reorder route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "owner@example.com",
        name: "Owner",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    routeMocks.getBrowserApplicationRuntime.mockResolvedValue({
      application: routeMocks.application,
      ownerId: routeMocks.ownerId,
      principal: routeMocks.principal
    });
  });

  it("passes strict final lists to the owner-scoped application adapter and returns authoritative tasks", async () => {
    routeMocks.legacyTasksForOwner.mockResolvedValue([
      {
        id: secondTaskId,
        title: "Second",
        notes: undefined,
        plannedMinutes: undefined,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        sortKey: 1024,
        completed: false,
        rolloverCount: 0
      },
      {
        id: firstTaskId,
        title: "First",
        notes: undefined,
        plannedMinutes: undefined,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        sortKey: 2048,
        completed: false,
        rolloverCount: 0
      }
    ]);
    const lists = [
      { plannedDate: null, backlogWeekStart: null, taskIds: [] },
      {
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        taskIds: [secondTaskId, firstTaskId]
      }
    ];

    const response = await PUT(request({ lists }));

    expect(response.status).toBe(200);
    expect(routeMocks.applyBrowserExactReorder).toHaveBeenCalledWith(
      routeMocks.application,
      routeMocks.principal,
      [
        { placement: { kind: "braindump" }, taskIds: [] },
        {
          placement: { kind: "date", plannedDate: "2026-07-28" },
          taskIds: [secondTaskId, firstTaskId]
        }
      ]
    );
    expect(routeMocks.legacyTasksForOwner).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: routeMocks.ownerId }),
      ownerId,
      [secondTaskId, firstTaskId]
    );
    await expect(response.json()).resolves.toMatchObject({
      tasks: [
        { id: secondTaskId, plannedDate: "2026-07-28", sortKey: 1024 },
        { id: firstTaskId, plannedDate: "2026-07-28", sortKey: 2048 }
      ]
    });
  });

  it("rejects duplicate IDs before calling the repository", async () => {
    const response = await PUT(
      request({
        lists: [
          { plannedDate: null, taskIds: [firstTaskId] },
          { plannedDate: "2026-07-28", taskIds: [firstTaskId] }
        ]
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
    expect(routeMocks.applyBrowserExactReorder).not.toHaveBeenCalled();
  });

  it("returns a conflict when an affected list changed", async () => {
    routeMocks.applyBrowserExactReorder.mockRejectedValue(
      conflictError("The affected task lists changed. Refresh them and try the reorder again.")
    );

    const response = await PUT(
      request({
        lists: [{ plannedDate: null, taskIds: [firstTaskId] }]
      })
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "The affected task lists changed. Refresh them and try the reorder again."
    });
  });
});
