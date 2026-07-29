import type * as RateLimitModule from "@/lib/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authRouteMocks = vi.hoisted(() => {
  const response = () => Promise.resolve(Response.json({ ok: true }));
  return {
    enforceRateLimit: vi.fn(),
    handlers: {
      GET: vi.fn(response),
      POST: vi.fn(response),
      PUT: vi.fn(response),
      PATCH: vi.fn(response),
      DELETE: vi.fn(response)
    }
  };
});

vi.mock("@uredan/auth/server", () => ({
  getNeonAuth: () => ({
    handler: () => authRouteMocks.handlers
  })
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: authRouteMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", () => ({
  isMockAuthMode: () => false
}));

import { RateLimitExceededError } from "@/lib/rate-limit";

import { GET, POST } from "./route";

describe("auth route rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authRouteMocks.enforceRateLimit.mockResolvedValue(undefined);
  });

  it("maps an exhausted sign-in mutation without invoking Neon Auth", async () => {
    authRouteMocks.enforceRateLimit.mockRejectedValue(new RateLimitExceededError(23));
    const response = await POST(
      new Request("https://app.uredan.example/api/auth/sign-in/social", {
        method: "POST"
      }),
      { params: Promise.resolve({ path: ["sign-in", "social"] }) }
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("23");
    expect(authRouteMocks.handlers.POST).not.toHaveBeenCalled();
  });

  it("does not rate-limit the read-only session lookup", async () => {
    const response = await GET(new Request("https://app.uredan.example/api/auth/get-session"), {
      params: Promise.resolve({ path: ["get-session"] })
    });

    expect(response.status).toBe(200);
    expect(authRouteMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(authRouteMocks.handlers.GET).toHaveBeenCalledOnce();
  });
});
