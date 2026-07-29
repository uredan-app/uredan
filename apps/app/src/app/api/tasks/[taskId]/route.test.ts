import type * as ApplicationServerModule from "@/lib/application-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserApplicationRuntime: vi.fn(),
  getViewerSession: vi.fn(),
  legacyTasksForOwner: vi.fn(),
  moveTask: vi.fn(),
  updateTask: vi.fn(),
  updateTaskAtomically: vi.fn()
}));

vi.mock("@/lib/application-server", async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationServerModule>();
  return {
    ...original,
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

import { PATCH } from "./route";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const principal = { subject: ownerId, transport: "browser" as const };

describe("task PATCH compatibility", () => {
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
    routeMocks.updateTaskAtomically.mockResolvedValue({ task: { id: taskId } });
    routeMocks.getBrowserApplicationRuntime.mockResolvedValue({
      application: {
        moveTask: routeMocks.moveTask,
        updateTask: routeMocks.updateTask,
        updateTaskAtomically: routeMocks.updateTaskAtomically
      },
      ownerId,
      principal
    });
    routeMocks.legacyTasksForOwner.mockResolvedValue([
      {
        id: taskId,
        title: "Updated",
        notes: undefined,
        plannedMinutes: undefined,
        priority: "none",
        plannedDate: "2026-07-30",
        backlogWeekStart: null,
        sortKey: 1024,
        completed: false,
        rolloverCount: 0
      }
    ]);
  });

  it("keeps combined content and placement changes in one application transaction", async () => {
    const request = new Request(`https://app.uredan.example/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: "https://app.uredan.example"
      },
      body: JSON.stringify({
        action: "update",
        values: {
          title: "Updated",
          plannedDate: "2026-07-30"
        }
      })
    });

    const response = await PATCH(request, { params: Promise.resolve({ taskId }) });

    expect(response.status).toBe(200);
    expect(routeMocks.updateTaskAtomically).toHaveBeenCalledTimes(1);
    expect(routeMocks.updateTaskAtomically).toHaveBeenCalledWith(principal, {
      taskId,
      title: "Updated",
      placement: { kind: "date", plannedDate: "2026-07-30" }
    });
    expect(routeMocks.updateTask).not.toHaveBeenCalled();
    expect(routeMocks.moveTask).not.toHaveBeenCalled();
  });
});
