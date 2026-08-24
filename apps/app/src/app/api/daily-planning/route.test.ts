import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getDailyPlanning: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  updateDailyPlanning: vi.fn()
}));

vi.mock("@/lib/task-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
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

const principal = { ownerId: "owner-1", source: "browser" as const, scopes: new Set<string>() };
const browser = {
  application: {
    getDailyPlanning: routeMocks.getDailyPlanning,
    updateDailyPlanning: routeMocks.updateDailyPlanning
  },
  principal
};
const routeUrl = "https://app.uredan.example/api/daily-planning?date=2026-07-29";

function patchRequest(body: unknown, cookie?: string, origin = "https://app.uredan.example") {
  return new Request(routeUrl, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      origin,
      ...(cookie ? { cookie } : {})
    },
    body: JSON.stringify(body)
  });
}

describe("daily planning route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
  });

  it("reads and advances owner-local progress through the task application", async () => {
    routeMocks.getDailyPlanning.mockResolvedValue({ localDate: "2026-07-29", session: null });
    routeMocks.updateDailyPlanning.mockResolvedValue({
      session: {
        localDate: "2026-07-29",
        currentStep: "choose",
        completedAt: null,
        version: 2
      }
    });

    const read = await GET(new Request(routeUrl));
    const update = await PATCH(
      patchRequest({ currentStep: "choose", completed: false, expectedVersion: 1 })
    );

    expect(read.status).toBe(200);
    expect(routeMocks.getDailyPlanning).toHaveBeenCalledWith(principal, {});
    expect(update.status).toBe(200);
    expect(routeMocks.updateDailyPlanning).toHaveBeenCalledWith(principal, {
      currentStep: "choose",
      completed: false,
      expectedVersion: 1
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
  });

  it("rejects invalid, cross-origin, and unauthenticated updates", async () => {
    expect((await PATCH(patchRequest({ currentStep: "choose", completed: false }))).status).toBe(
      400
    );
    expect(
      (
        await PATCH(
          patchRequest(
            { currentStep: "review", completed: false },
            undefined,
            "https://attacker.example"
          )
        )
      ).status
    ).toBe(403);
    routeMocks.getViewerSession.mockResolvedValueOnce(null);
    expect((await PATCH(patchRequest({ currentStep: "review", completed: false }))).status).toBe(
      401
    );
    expect(routeMocks.updateDailyPlanning).not.toHaveBeenCalled();
  });

  it("persists resumable mock state in an HttpOnly cookie", async () => {
    routeMocks.isMockAuthMode.mockReturnValue(true);
    const started = await PATCH(
      new Request("http://localhost:3000/api/daily-planning?date=2026-07-29", {
        method: "PATCH",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ currentStep: "review", completed: false })
      })
    );
    const cookie = started.headers.get("set-cookie");
    expect(started.status).toBe(200);
    expect(cookie).toContain("uredan_mock_daily_planning=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Secure");

    const read = await GET(
      new Request("http://localhost:3000/api/daily-planning?date=2026-07-29", {
        headers: { cookie: cookie!.split(";")[0]! }
      })
    );
    await expect(read.json()).resolves.toMatchObject({
      localDate: "2026-07-29",
      session: { currentStep: "review", version: 1 }
    });

    const startedCookie = cookie!.split(";")[0]!;
    const completed = await PATCH(
      new Request("http://localhost:3000/api/daily-planning?date=2026-07-29", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: startedCookie
        },
        body: JSON.stringify({ currentStep: "order", completed: true, expectedVersion: 1 })
      })
    );
    const completedPayload = (await completed.json()) as {
      session: { completedAt: string; version: number };
    };
    const completedCookie = completed.headers.get("set-cookie")!.split(";")[0]!;
    const repeated = await PATCH(
      new Request("http://localhost:3000/api/daily-planning?date=2026-07-29", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: completedCookie
        },
        body: JSON.stringify({ currentStep: "order", completed: true, expectedVersion: 1 })
      })
    );
    await expect(repeated.json()).resolves.toEqual({ session: completedPayload.session });
  });
});
