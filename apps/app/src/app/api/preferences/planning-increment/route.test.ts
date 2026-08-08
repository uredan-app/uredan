import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  getPlanningIncrement: vi.fn(),
  updatePlanningIncrement: vi.fn()
}));

vi.mock("@/lib/task-application-server", () => ({
  getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication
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

const principal = { ownerId: "owner-1", source: "browser" as const, scopes: new Set<string>() };
const browser = {
  application: {
    getPlanningIncrement: routeMocks.getPlanningIncrement,
    updatePlanningIncrement: routeMocks.updatePlanningIncrement
  },
  principal
};

function patchRequest(body: unknown): Request {
  return new Request("https://app.uredan.example/api/preferences/planning-increment", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://app.uredan.example" },
    body: JSON.stringify(body)
  });
}

describe("planning-increment preference route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
  });

  it("reads the authenticated owner's increment without caching", async () => {
    routeMocks.getPlanningIncrement.mockResolvedValue({ planningIncrementMinutes: 5 });
    const response = await GET(
      new Request("https://app.uredan.example/api/preferences/planning-increment")
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getPlanningIncrement).toHaveBeenCalledWith(principal, {});
  });

  it("updates one of the supported increments", async () => {
    routeMocks.updatePlanningIncrement.mockResolvedValue({ planningIncrementMinutes: 60 });
    const response = await PATCH(patchRequest({ planningIncrementMinutes: 60 }));

    expect(response.status).toBe(200);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.updatePlanningIncrement).toHaveBeenCalledWith(principal, {
      planningIncrementMinutes: 60
    });
  });

  it("rejects unsupported increments before persistence", async () => {
    expect((await PATCH(patchRequest({ planningIncrementMinutes: 7 }))).status).toBe(400);
    expect(routeMocks.updatePlanningIncrement).not.toHaveBeenCalled();
  });
});
