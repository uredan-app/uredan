import type * as PlannerServerModule from "@/lib/planner-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { TaskReorderConflictError } from "@nunc/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getViewerSession: vi.fn(),
  getWritablePlannerContext: vi.fn(),
  reorder: vi.fn()
}));

vi.mock("@/lib/planner-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerServerModule>();
  return {
    ...original,
    getWritablePlannerContext: routeMocks.getWritablePlannerContext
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
  return new Request("https://app.nunc.example/api/tasks/reorder", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      origin: "https://app.nunc.example"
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
    routeMocks.getWritablePlannerContext.mockResolvedValue({
      taskRepository: { reorder: routeMocks.reorder }
    });
  });

  it("passes strict final lists to the owner-scoped repository and returns authoritative tasks", async () => {
    routeMocks.reorder.mockResolvedValue([
      {
        id: secondTaskId,
        ownerId,
        title: "Second",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        sortKey: 1024,
        completedAt: null,
        rolloverCount: 0,
        createdAt: new Date("2026-07-27T08:00:00.000Z"),
        updatedAt: new Date("2026-07-27T09:00:00.000Z")
      },
      {
        id: firstTaskId,
        ownerId,
        title: "First",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        sortKey: 2048,
        completedAt: null,
        rolloverCount: 0,
        createdAt: new Date("2026-07-27T08:00:00.000Z"),
        updatedAt: new Date("2026-07-27T09:00:00.000Z")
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
    expect(routeMocks.reorder).toHaveBeenCalledWith(ownerId, { lists });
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
    expect(routeMocks.reorder).not.toHaveBeenCalled();
  });

  it("returns a conflict when an affected list changed", async () => {
    routeMocks.reorder.mockRejectedValue(new TaskReorderConflictError());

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
