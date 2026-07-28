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

function preferenceRequest(
  body: unknown,
  origin = "https://app.nunc.example",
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
    preferenceMocks.updatePreferences.mockResolvedValue({
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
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
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith("owner-1", {
      timezone: "Europe/Zagreb"
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain("nunc_timezone=Europe%2FZagreb");
    expect(response.headers.get("set-cookie")).toContain("nunc_color_mode=dark");
    expect(response.headers.get("set-cookie")).toContain("nunc_visual_theme=aurora");
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });

  it("updates one appearance preference without requiring the other fields", async () => {
    const response = await PATCH(preferenceRequest({ visualTheme: "time" }));

    expect(response.status).toBe(200);
    expect(preferenceMocks.updatePreferences).toHaveBeenCalledWith("owner-1", {
      visualTheme: "time"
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

  it("merges mock preferences with canonical cookie values", async () => {
    preferenceMocks.isMockAuthMode.mockReturnValue(true);

    const response = await PATCH(
      preferenceRequest(
        { visualTheme: "time" },
        "https://app.nunc.example",
        ["nunc_timezone=US%2FEastern", "nunc_color_mode=dark", "nunc_visual_theme=ocean"].join("; ")
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      timezone: "America/New_York",
      colorMode: "dark",
      visualTheme: "time"
    });
    expect(response.headers.get("set-cookie")).toContain("nunc_timezone=America%2FNew_York");
    expect(response.headers.get("set-cookie")).toContain("nunc_color_mode=dark");
    expect(response.headers.get("set-cookie")).toContain("nunc_visual_theme=time");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(preferenceMocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("falls back from null live appearance values", async () => {
    preferenceMocks.updatePreferences.mockResolvedValue({
      timezone: "Europe/Zagreb",
      colorMode: null,
      visualTheme: null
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
