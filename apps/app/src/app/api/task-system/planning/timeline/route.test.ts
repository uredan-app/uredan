import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  getTimeline: vi.fn(),
  setTimeline: vi.fn()
}));

vi.mock("@/lib/task-application-server", () => ({
  getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication,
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

import { GET, PATCH } from "./route";

const taskId = "11111111-1111-4111-8111-111111111111";
const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const principal = { ownerId: "owner-1", source: "browser" as const, scopes: new Set<string>() };
const browser = {
  application: { getTimeline: routeMocks.getTimeline, setTimeline: routeMocks.setTimeline },
  principal
};

function patchRequest(body: unknown): Request {
  return new Request("https://app.uredan.example/api/task-system/planning/timeline", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://app.uredan.example" },
    body: JSON.stringify(body)
  });
}

describe("day timeline route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
  });

  it("reads one owner-scoped local day without caching", async () => {
    routeMocks.getTimeline.mockResolvedValue({ date: "2026-08-06", entries: [] });
    const response = await GET(
      new Request("https://app.uredan.example/api/task-system/planning/timeline?date=2026-08-06")
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getTimeline).toHaveBeenCalledWith(principal, { date: "2026-08-06" });
  });

  it("validates and delegates a minute-precise timeline move", async () => {
    routeMocks.setTimeline.mockResolvedValue({
      entry: {
        taskId,
        taskVersion: 3,
        plannedDate: "2026-08-06",
        plannedStartMinutes: 556,
        plannedMinutes: 30,
        dueTime: "12:00"
      }
    });
    const input = { mutationId, taskId, expectedVersion: 2, plannedStartMinutes: 556 };
    const response = await PATCH(patchRequest(input));

    expect(response.status).toBe(200);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.setTimeline).toHaveBeenCalledWith(principal, input);
  });

  it("rejects starts outside the local day before opening a mutation runtime", async () => {
    const response = await PATCH(
      patchRequest({ mutationId, taskId, expectedVersion: 2, plannedStartMinutes: 1440 })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.prepareBrowserTaskApplicationMutation).not.toHaveBeenCalled();
    expect(routeMocks.setTimeline).not.toHaveBeenCalled();
  });
});
