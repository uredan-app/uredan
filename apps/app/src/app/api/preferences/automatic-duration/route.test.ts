import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getAutomaticDuration: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  updateAutomaticDuration: vi.fn()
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
    getAutomaticDuration: routeMocks.getAutomaticDuration,
    updateAutomaticDuration: routeMocks.updateAutomaticDuration
  },
  principal
};

function patchRequest(body: unknown, origin = "https://app.uredan.example"): Request {
  return new Request("https://app.uredan.example/api/preferences/automatic-duration", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body)
  });
}

describe("automatic-duration preference route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
    routeMocks.getViewerSession.mockResolvedValue({ user: { id: "owner-1" } });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
  });

  it("reads the authenticated owner's setting without caching", async () => {
    routeMocks.getAutomaticDuration.mockResolvedValue({ automaticDurationEnabled: true });
    const response = await GET(
      new Request("https://app.uredan.example/api/preferences/automatic-duration")
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getAutomaticDuration).toHaveBeenCalledWith(principal, {});
  });

  it("updates the owner-scoped setting", async () => {
    routeMocks.updateAutomaticDuration.mockResolvedValue({ automaticDurationEnabled: false });
    const response = await PATCH(patchRequest({ automaticDurationEnabled: false }));

    expect(response.status).toBe(200);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.updateAutomaticDuration).toHaveBeenCalledWith(principal, {
      automaticDurationEnabled: false
    });
  });

  it("rejects invalid, cross-origin, and unauthenticated mutations", async () => {
    expect((await PATCH(patchRequest({ automaticDurationEnabled: "no" }))).status).toBe(400);
    expect(
      (await PATCH(patchRequest({ automaticDurationEnabled: false }, "https://attacker.example")))
        .status
    ).toBe(403);
    routeMocks.getViewerSession.mockResolvedValue(null);
    expect((await PATCH(patchRequest({ automaticDurationEnabled: false }))).status).toBe(401);
    expect(routeMocks.updateAutomaticDuration).not.toHaveBeenCalled();
  });

  it("uses the enabled default in mock mode", async () => {
    routeMocks.isMockAuthMode.mockReturnValue(true);
    const response = await GET(
      new Request("https://app.uredan.example/api/preferences/automatic-duration")
    );
    await expect(response.json()).resolves.toEqual({ automaticDurationEnabled: true });
  });
});
