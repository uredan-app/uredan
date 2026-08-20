import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  correctCompletedTimeline: vi.fn(),
  serializeTask: vi.fn((task) => task)
}));

vi.mock("@/lib/task-application-server", () => ({
  prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof RateLimitModule>()),
  enforceRateLimit: routeMocks.enforceRateLimit
}));

vi.mock("@/lib/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeModule>()),
  getViewerSession: routeMocks.getViewerSession,
  isMockAuthMode: routeMocks.isMockAuthMode
}));

import { PATCH } from "./route";

const taskId = "11111111-1111-4111-8111-111111111111";
const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const principal = { ownerId: "owner-1", source: "browser" as const, scopes: new Set<string>() };

function request(body: unknown): Request {
  return new Request("https://app.uredan.example/api/task-system/planning/timeline/completed", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://app.uredan.example" },
    body: JSON.stringify(body)
  });
}

describe("completed Timeline correction route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.correctCompletedTimeline.mockResolvedValue({
      task: { id: taskId, version: 4, plannedMinutes: 45 }
    });
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue({
      application: { correctCompletedTimeline: routeMocks.correctCompletedTimeline },
      principal,
      serializeTask: routeMocks.serializeTask
    });
  });

  it("delegates one bounded owner-scoped correction and returns the authoritative task", async () => {
    const input = {
      mutationId,
      taskId,
      expectedVersion: 3,
      plannedStartMinutes: 600,
      plannedMinutes: 45
    };
    const response = await PATCH(request(input));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.correctCompletedTimeline).toHaveBeenCalledWith(principal, input);
    await expect(response.json()).resolves.toEqual({
      task: { id: taskId, version: 4, plannedMinutes: 45 }
    });
  });

  it("rejects a correction that crosses local midnight before opening a mutation", async () => {
    const response = await PATCH(
      request({
        mutationId,
        taskId,
        expectedVersion: 3,
        plannedStartMinutes: 1410,
        plannedMinutes: 45
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.prepareBrowserTaskApplicationMutation).not.toHaveBeenCalled();
  });
});
