import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getDailyCapacity: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  updateDailyCapacity: vi.fn()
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
    getDailyCapacity: routeMocks.getDailyCapacity,
    updateDailyCapacity: routeMocks.updateDailyCapacity
  },
  principal
};

function patchRequest(body: unknown): Request {
  return new Request("https://app.uredan.example/api/preferences/daily-capacity", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://app.uredan.example" },
    body: JSON.stringify(body)
  });
}

describe("daily-capacity preference route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
  });

  it("reads and updates capacity through the owner-scoped application", async () => {
    routeMocks.getDailyCapacity.mockResolvedValue({ dailyCapacityMinutes: 360 });
    routeMocks.updateDailyCapacity.mockResolvedValue({ dailyCapacityMinutes: 420 });

    const read = await GET(
      new Request("https://app.uredan.example/api/preferences/daily-capacity")
    );
    const update = await PATCH(patchRequest({ dailyCapacityMinutes: 420 }));

    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getDailyCapacity).toHaveBeenCalledWith(principal, {});
    expect(update.status).toBe(200);
    expect(routeMocks.updateDailyCapacity).toHaveBeenCalledWith(principal, {
      dailyCapacityMinutes: 420
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
  });

  it("rejects capacity outside the accepted range", async () => {
    expect((await PATCH(patchRequest({ dailyCapacityMinutes: 0 }))).status).toBe(400);
    expect((await PATCH(patchRequest({ dailyCapacityMinutes: 1441 }))).status).toBe(400);
    expect(routeMocks.updateDailyCapacity).not.toHaveBeenCalled();
  });
});
