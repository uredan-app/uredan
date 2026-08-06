import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  getWorkingHours: vi.fn(),
  updateWorkingHours: vi.fn()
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
    getWorkingHours: routeMocks.getWorkingHours,
    updateWorkingHours: routeMocks.updateWorkingHours
  },
  principal
};

function patchRequest(body: unknown): Request {
  return new Request("https://app.uredan.example/api/preferences/working-hours", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "https://app.uredan.example" },
    body: JSON.stringify(body)
  });
}

describe("working-hours preference route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
  });

  it("reads the authenticated owner's window without caching", async () => {
    routeMocks.getWorkingHours.mockResolvedValue({
      workingHours: { startMinutes: 540, endMinutes: 1020 }
    });
    const response = await GET(
      new Request("https://app.uredan.example/api/preferences/working-hours")
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getWorkingHours).toHaveBeenCalledWith(principal, {});
  });

  it("updates a valid same-day 15-minute window", async () => {
    const workingHours = { startMinutes: 480, endMinutes: 960 };
    routeMocks.updateWorkingHours.mockResolvedValue({ workingHours });
    const response = await PATCH(patchRequest(workingHours));

    expect(response.status).toBe(200);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.updateWorkingHours).toHaveBeenCalledWith(principal, workingHours);
  });

  it("rejects reversed and non-quarter-hour windows before persistence", async () => {
    expect((await PATCH(patchRequest({ startMinutes: 1020, endMinutes: 540 }))).status).toBe(400);
    expect((await PATCH(patchRequest({ startMinutes: 541, endMinutes: 1020 }))).status).toBe(400);
    expect(routeMocks.updateWorkingHours).not.toHaveBeenCalled();
  });
});
