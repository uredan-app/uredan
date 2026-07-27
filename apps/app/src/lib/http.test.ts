import { afterEach, describe, expect, it } from "vitest";

import { assertSameOrigin, routeError, UnsafeRequestError } from "./http";
import { RateLimitExceededError, RateLimitUnavailableError } from "./rate-limit";

const previousVercel = process.env.VERCEL;

describe("assertSameOrigin", () => {
  afterEach(() => {
    if (previousVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = previousVercel;
    }
  });

  it("accepts the actual request origin, including a preview deployment", () => {
    delete process.env.VERCEL;
    const request = new Request("https://nunc-app-git-feature.vercel.app/api/tasks", {
      headers: { origin: "https://nunc-app-git-feature.vercel.app" }
    });

    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  it("rejects a browser origin that differs from the request origin", () => {
    const request = new Request("https://app.nunc.example/api/tasks", {
      headers: { origin: "https://attacker.example" }
    });

    expect(() => assertSameOrigin(request)).toThrow(UnsafeRequestError);
  });

  it("uses Vercel's trusted forwarded origin when the request URL is internal", () => {
    process.env.VERCEL = "1";
    const request = new Request("http://internal:3000/api/tasks", {
      headers: {
        origin: "https://nunc-app-git-feature.vercel.app",
        "x-forwarded-host": "nunc-app-git-feature.vercel.app",
        "x-forwarded-proto": "https"
      }
    });

    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  it("ignores spoofed forwarded headers outside Vercel", () => {
    delete process.env.VERCEL;
    const request = new Request("https://app.nunc.example/api/tasks", {
      headers: {
        origin: "https://attacker.example",
        "x-forwarded-host": "attacker.example",
        "x-forwarded-proto": "https"
      }
    });

    expect(() => assertSameOrigin(request)).toThrow(UnsafeRequestError);
  });
});

describe("routeError rate limit mapping", () => {
  it("returns an explicit 429 with Retry-After when a window is exhausted", async () => {
    const response = routeError(new RateLimitExceededError(37));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("37");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Too many requests. Please try again later."
    });
  });

  it("returns a non-logging 503 when rate limit storage is unavailable", async () => {
    const response = routeError(new RateLimitUnavailableError());

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Request safety checks are temporarily unavailable. Please try again later."
    });
  });
});
