import type * as DbModule from "@nunc/db";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const preferenceMocks = vi.hoisted(() => ({
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  updatePreferences: vi.fn()
}));

vi.mock("@nunc/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createProfileRepository: () => ({
      updatePreferences: preferenceMocks.updatePreferences
    })
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: preferenceMocks.getViewerSession,
    isMockAuthMode: preferenceMocks.isMockAuthMode
  };
});

import { PATCH } from "./route";

const routeUrl = "https://app.nunc.example/api/preferences";

function preferenceRequest(body: unknown, origin = "https://app.nunc.example"): Request {
  return new Request(routeUrl, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      origin
    },
    body: JSON.stringify(body)
  });
}

describe("timezone preferences route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    preferenceMocks.isMockAuthMode.mockReturnValue(false);
    preferenceMocks.getViewerSession.mockResolvedValue({
      user: {
        id: "owner-1",
        email: "owner@example.com",
        name: "Owner",
        image: null
      }
    });
    preferenceMocks.updatePreferences.mockResolvedValue({
      timezone: "Europe/Zagreb"
    });
  });

  it("updates the authenticated owner's canonical timezone", async () => {
    const response = await PATCH(preferenceRequest({ timezone: "Europe/Zagreb" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ timezone: "Europe/Zagreb" });
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith("owner-1", {
      timezone: "Europe/Zagreb"
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects invalid zones and client-supplied ownership", async () => {
    const invalidZone = await PATCH(preferenceRequest({ timezone: "GMT" }));
    const suppliedOwner = await PATCH(
      preferenceRequest({ timezone: "Europe/Zagreb", ownerId: "owner-2" })
    );

    expect(invalidZone.status).toBe(400);
    expect(suppliedOwner.status).toBe(400);
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("rejects requests from another origin", async () => {
    const response = await PATCH(
      preferenceRequest({ timezone: "Europe/Zagreb" }, "https://attacker.example")
    );

    expect(response.status).toBe(403);
    expect(preferenceMocks.getViewerSession).not.toHaveBeenCalled();
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("requires an authenticated viewer", async () => {
    preferenceMocks.getViewerSession.mockResolvedValue(null);

    const response = await PATCH(preferenceRequest({ timezone: "Europe/Zagreb" }));

    expect(response.status).toBe(401);
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("persists mock preferences only in the browser cookie", async () => {
    preferenceMocks.isMockAuthMode.mockReturnValue(true);

    const response = await PATCH(preferenceRequest({ timezone: "US/Eastern" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ timezone: "America/New_York" });
    expect(response.headers.get("set-cookie")).toContain("nunc_timezone=America%2FNew_York");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });
});
