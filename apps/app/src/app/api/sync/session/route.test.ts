import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  getViewerSession: vi.fn()
}));

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: routeMocks.getViewerSession,
    isMockAuthMode: () => false
  };
});

import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";

import { POST } from "./route";

const routeUrl = "https://app.uredan.example/api/sync/session";
const ownerId = "11111111-1111-4111-8111-111111111111";
const sessionId = "session-1";
const secret = "planner-session-route-test-secret-at-least-32-characters";
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, secret);

function request(token = scopeToken, origin: string | null = "https://app.uredan.example") {
  const headers = new Headers({ "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  return new Request(routeUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ scopeToken: token })
  });
}

describe("planner session activation route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("RATE_LIMIT_SECRET", secret);
    routeMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "owner@example.test",
        name: "Owner",
        image: null
      },
      session: { id: sessionId, expiresAt: null }
    });
  });

  it("confirms only the current server-validated owner and session", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ ownerId });
  });

  it("rejects stale sessions before local activation", async () => {
    const response = await POST(
      request(createPlannerSyncScopeToken(ownerId, "stale-session", secret))
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("requires a session and same-origin request", async () => {
    routeMocks.getViewerSession.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);

    routeMocks.getViewerSession.mockClear();
    expect((await POST(request(scopeToken, null))).status).toBe(403);
    expect(routeMocks.getViewerSession).not.toHaveBeenCalled();
  });
});
