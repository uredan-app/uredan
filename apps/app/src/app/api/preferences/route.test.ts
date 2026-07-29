import type * as ApplicationServerModule from "@/lib/application-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const preferenceMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserApplicationRuntime: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  principal: { subject: "owner-1", transport: "browser" as const },
  updatePreferences: vi.fn()
}));

vi.mock("@/lib/application-server", async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationServerModule>();
  return {
    ...original,
    getBrowserApplicationRuntime: preferenceMocks.getBrowserApplicationRuntime
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: preferenceMocks.enforceRateLimit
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

const routeUrl = "https://app.uredan.example/api/preferences";

function preferenceRequest(
  body: unknown,
  origin = "https://app.uredan.example",
  cookie?: string,
  url = routeUrl
): Request {
  return new Request(url, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      origin,
      ...(cookie ? { cookie } : {})
    },
    body: JSON.stringify(body)
  });
}

describe("profile preferences route", () => {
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
    preferenceMocks.getBrowserApplicationRuntime.mockResolvedValue({
      application: { updatePreferences: preferenceMocks.updatePreferences },
      ownerId: "owner-1",
      principal: preferenceMocks.principal
    });
    preferenceMocks.updatePreferences.mockResolvedValue({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "dark",
        visualTheme: "aurora"
      }
    });
  });

  it("updates the authenticated owner's canonical timezone", async () => {
    const response = await PATCH(preferenceRequest({ timezone: "Europe/Zagreb" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
    });
    expect(preferenceMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith(preferenceMocks.principal, {
      timezone: "Europe/Zagreb"
    });
    expect(preferenceMocks.getBrowserApplicationRuntime).toHaveBeenCalledWith(expect.any(Headers));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain("uredan_timezone=Europe%2FZagreb");
    expect(response.headers.get("set-cookie")).toContain("uredan_color_mode=dark");
    expect(response.headers.get("set-cookie")).toContain("uredan_visual_theme=aurora");
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });

  it("updates one appearance preference without requiring the other fields", async () => {
    const response = await PATCH(preferenceRequest({ visualTheme: "time" }));

    expect(response.status).toBe(200);
    expect(preferenceMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith(preferenceMocks.principal, {
      visualTheme: "time"
    });
  });

  it("keeps timezone rescheduling and simultaneous appearance updates in one application call", async () => {
    preferenceMocks.updatePreferences.mockResolvedValue({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "light",
        visualTheme: "aurora"
      }
    });

    const response = await PATCH(
      preferenceRequest({ timezone: "Europe/Zagreb", colorMode: "light" })
    );

    expect(response.status).toBe(200);
    expect(preferenceMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledTimes(1);
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith(preferenceMocks.principal, {
      timezone: "Europe/Zagreb",
      colorMode: "light"
    });
    await expect(response.json()).resolves.toEqual({
      timezone: "Europe/Zagreb",
      colorMode: "light",
      visualTheme: "aurora"
    });
  });

  it("rejects empty, invalid, and client-owned preference updates", async () => {
    const empty = await PATCH(preferenceRequest({}));
    const invalidZone = await PATCH(preferenceRequest({ timezone: "GMT" }));
    const invalidMode = await PATCH(preferenceRequest({ colorMode: "automatic" }));
    const invalidTheme = await PATCH(preferenceRequest({ visualTheme: "rainbow" }));
    const suppliedOwner = await PATCH(
      preferenceRequest({ timezone: "Europe/Zagreb", ownerId: "owner-2" })
    );

    expect(empty.status).toBe(400);
    expect(invalidZone.status).toBe(400);
    expect(invalidMode.status).toBe(400);
    expect(invalidTheme.status).toBe(400);
    expect(suppliedOwner.status).toBe(400);
    expect(preferenceMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(preferenceMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("rejects requests from another origin", async () => {
    const response = await PATCH(
      preferenceRequest({ timezone: "Europe/Zagreb" }, "https://attacker.example")
    );

    expect(response.status).toBe(403);
    expect(preferenceMocks.getViewerSession).not.toHaveBeenCalled();
    expect(preferenceMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(preferenceMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("requires an authenticated viewer", async () => {
    preferenceMocks.getViewerSession.mockResolvedValue(null);

    const response = await PATCH(preferenceRequest({ timezone: "Europe/Zagreb" }));

    expect(response.status).toBe(401);
    expect(preferenceMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(preferenceMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("merges mock preferences with canonical cookie values", async () => {
    preferenceMocks.isMockAuthMode.mockReturnValue(true);

    const response = await PATCH(
      preferenceRequest(
        { visualTheme: "time" },
        "https://app.uredan.example",
        [
          "uredan_timezone=US%2FEastern",
          "uredan_color_mode=dark",
          "uredan_visual_theme=ocean"
        ].join("; ")
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      timezone: "America/New_York",
      colorMode: "dark",
      visualTheme: "time"
    });
    expect(response.headers.get("set-cookie")).toContain("uredan_timezone=America%2FNew_York");
    expect(response.headers.get("set-cookie")).toContain("uredan_color_mode=dark");
    expect(response.headers.get("set-cookie")).toContain("uredan_visual_theme=time");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("migrates pre-rebrand mock preference cookies to Uredan names", async () => {
    preferenceMocks.isMockAuthMode.mockReturnValue(true);

    const response = await PATCH(
      preferenceRequest(
        { visualTheme: "time" },
        "https://app.uredan.example",
        ["nunc_timezone=US%2FEastern", "nunc_color_mode=dark", "nunc_visual_theme=ocean"].join("; ")
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      timezone: "America/New_York",
      colorMode: "dark",
      visualTheme: "time"
    });
    expect(response.headers.get("set-cookie")).toContain("uredan_timezone=America%2FNew_York");
    expect(response.headers.get("set-cookie")).toContain("uredan_color_mode=dark");
    expect(response.headers.get("set-cookie")).toContain("uredan_visual_theme=time");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(preferenceMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(preferenceMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("falls back from null live appearance values", async () => {
    preferenceMocks.updatePreferences.mockResolvedValue({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "system",
        visualTheme: "neutral"
      }
    });

    const response = await PATCH(preferenceRequest({ colorMode: "system" }));

    await expect(response.json()).resolves.toEqual({
      timezone: "Europe/Zagreb",
      colorMode: "system",
      visualTheme: "neutral"
    });
  });

  it("does not mark development cookies as secure over HTTP", async () => {
    preferenceMocks.isMockAuthMode.mockReturnValue(true);

    const response = await PATCH(
      preferenceRequest(
        { colorMode: "light" },
        "http://localhost:3000",
        undefined,
        "http://localhost:3000/api/preferences"
      )
    );
    const cookies = response.headers.get("set-cookie");

    expect(cookies).toContain("SameSite=Lax");
    expect(cookies).not.toContain("Secure");
  });
});
