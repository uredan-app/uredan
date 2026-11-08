import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  getViewerSession: vi.fn()
}));

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return { ...original, getViewerSession: routeMocks.getViewerSession };
});

import { GET } from "./route";

const routeUrl = "https://app.uredan.example/offline/session";

describe("offline shell session check route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns only the signed-in owner and is never cached", async () => {
    routeMocks.getViewerSession.mockResolvedValue({
      user: { id: "owner-one", email: "owner@example.test" },
      session: { id: "session-1" }
    });

    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ ownerId: "owner-one" });
  });

  it("reports a missing session as unauthenticated", async () => {
    routeMocks.getViewerSession.mockResolvedValue(null);

    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ ownerId: null });
  });
});
