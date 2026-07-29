import type * as ApplicationServerModule from "@/lib/application-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserApplicationRuntime: vi.fn(),
  getViewerSession: vi.fn()
}));

vi.mock("@/lib/application-server", async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationServerModule>();
  return {
    ...original,
    getBrowserApplicationRuntime: routeMocks.getBrowserApplicationRuntime
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: routeMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: routeMocks.getViewerSession,
    isMockAuthMode: () => false
  };
});

import { RateLimitExceededError } from "@/lib/rate-limit";

import { POST } from "./route";

describe("task mutation rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getViewerSession.mockResolvedValue({
      user: {
        id: "owner-1",
        email: "owner@example.com",
        name: "Owner",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
  });

  it("maps exhaustion before loading mutable planner state or reading the body", async () => {
    routeMocks.enforceRateLimit.mockRejectedValue(new RateLimitExceededError(19));
    const response = await POST(
      new Request("https://app.uredan.example/api/tasks", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.uredan.example"
        },
        body: "{not-json"
      })
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("19");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: "owner-1",
        policy: expect.objectContaining({ scope: "task-mutation" })
      })
    );
    expect(routeMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
  });
});
