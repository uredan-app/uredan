import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import type * as TaskServerModule from "@/lib/task-server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getPlannerQuickLinks: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  principal: { subject: "owner-1", transport: "browser" as const },
  updatePlannerQuickLinks: vi.fn()
}));

vi.mock("@/lib/task-server", async (importOriginal) => {
  const original = await importOriginal<typeof TaskServerModule>();
  return {
    ...original,
    getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: routeMocks.getViewerSession,
    isMockAuthMode: routeMocks.isMockAuthMode
  };
});

import { GET, PATCH } from "./route";

const routeUrl = "https://app.uredan.example/api/preferences/planner-quick-links";
const preference = {
  version: 1 as const,
  items: [
    { id: "smart:today" as const, dividerAbove: false, displayEmptyDays: false },
    { id: "priority:high" as const, dividerAbove: true, displayEmptyDays: true }
  ],
  visible: true
};

function patchRequest(body: unknown, origin = "https://app.uredan.example") {
  return new Request(routeUrl, {
    method: "PATCH",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body)
  });
}

describe("Planner quick-links preference route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({
      user: { id: "owner-1", email: "owner@example.com", name: "Owner", image: null }
    });
    routeMocks.getPlannerQuickLinks.mockResolvedValue({ configured: true, preference });
    routeMocks.updatePlannerQuickLinks.mockResolvedValue({ configured: true, preference });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue({
      application: {
        getPlannerQuickLinks: routeMocks.getPlannerQuickLinks,
        updatePlannerQuickLinks: routeMocks.updatePlannerQuickLinks
      },
      ownerId: "owner-1",
      principal: routeMocks.principal
    });
  });

  it("reads the authenticated owner's complete snapshot without caching", async () => {
    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ configured: true, preference });
    expect(routeMocks.getPlannerQuickLinks).toHaveBeenCalledWith(routeMocks.principal, {});
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("writes an atomic initialization through the owner-scoped application", async () => {
    const response = await PATCH(patchRequest({ preference, initializeOnly: true }));

    expect(response.status).toBe(200);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.updatePlannerQuickLinks).toHaveBeenCalledWith(routeMocks.principal, {
      preference,
      initializeOnly: true
    });
  });

  it("rejects invalid, duplicate, and client-owned snapshots", async () => {
    const invalid = await PATCH(patchRequest({ preference: { ...preference, visible: "yes" } }));
    const duplicate = await PATCH(
      patchRequest({
        preference: { ...preference, items: [preference.items[0], preference.items[0]] }
      })
    );
    const suppliedOwner = await PATCH(patchRequest({ preference, ownerId: "owner-2" }));

    expect(invalid.status).toBe(400);
    expect(duplicate.status).toBe(400);
    expect(suppliedOwner.status).toBe(400);
    expect(routeMocks.updatePlannerQuickLinks).not.toHaveBeenCalled();
  });

  it("requires same-origin authentication before writing", async () => {
    const foreign = await PATCH(patchRequest({ preference }, "https://attacker.example"));
    expect(foreign.status).toBe(403);
    expect(routeMocks.getViewerSession).not.toHaveBeenCalled();

    routeMocks.getViewerSession.mockResolvedValue(null);
    const unauthenticated = await PATCH(patchRequest({ preference }));
    expect(unauthenticated.status).toBe(401);
    expect(routeMocks.updatePlannerQuickLinks).not.toHaveBeenCalled();
  });
});
