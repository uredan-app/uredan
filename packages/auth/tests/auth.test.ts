import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AuthConfigurationError,
  createMockAuthProvider,
  createMockAuthSession,
  readNeonAuthConfiguration
} from "../src";
import {
  deleteCurrentAuthUser,
  getAuthSession,
  getNeonAuth,
  requireAuthSession,
  resetNeonAuthForTests
} from "../src/server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetNeonAuthForTests();
});

describe("Neon Auth configuration", () => {
  it("is absent when neither variable is provided", () => {
    expect(readNeonAuthConfiguration({})).toBeNull();
  });

  it("requires both values and a strong cookie secret", () => {
    expect(() =>
      readNeonAuthConfiguration({
        NEON_AUTH_BASE_URL: "https://example.neonauth.dev/auth"
      })
    ).toThrow(AuthConfigurationError);
    expect(() =>
      readNeonAuthConfiguration({
        NEON_AUTH_BASE_URL: "https://example.neonauth.dev/auth",
        NEON_AUTH_COOKIE_SECRET: "too-short"
      })
    ).toThrow(AuthConfigurationError);
  });

  it("normalizes a valid configuration", () => {
    expect(
      readNeonAuthConfiguration({
        NEON_AUTH_BASE_URL: "https://example.neonauth.dev/auth",
        NEON_AUTH_COOKIE_SECRET: "x".repeat(32)
      })
    ).toEqual({
      baseUrl: "https://example.neonauth.dev/auth",
      cookieSecret: "x".repeat(32)
    });
  });
});

describe("auth provider boundary", () => {
  it("supports deterministic app and test sessions without Clerk", async () => {
    const session = createMockAuthSession({
      id: "user_123",
      email: "planner@example.com"
    });
    const provider = createMockAuthProvider(session);

    await expect(provider.getSession()).resolves.toEqual(session);
    await expect(getAuthSession({ provider })).resolves.toEqual(session);
    await expect(requireAuthSession({ provider })).resolves.toEqual(session);
  });

  it("supports signed-out mocks", async () => {
    const provider = createMockAuthProvider(null);
    await expect(provider.getSession()).resolves.toBeNull();
    await expect(requireAuthSession({ provider })).rejects.toThrow("Authentication is required.");
  });

  it("supports cancellation-first account deletion orchestration", async () => {
    let deleted = false;
    await deleteCurrentAuthUser({
      provider: {
        async deleteCurrentUser() {
          deleted = true;
        }
      }
    });
    expect(deleted).toBe(true);
  });

  it("proxies OAuth cookies without a cross-site Strict policy", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify({ url: "https://accounts.google.com" }), {
          headers: {
            "content-type": "application/json",
            "set-cookie":
              "__Secure-neon-auth.session_challenge=challenge; Domain=example.neonauth.dev; Path=/; Secure; HttpOnly; SameSite=None"
          }
        });
      })
    );

    const response = await getNeonAuth()
      .handler()
      .POST(
        new Request("https://app.uredan.example/api/auth/sign-in/social", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider: "google" })
        })
      );
    const cookie = response.headers.get("set-cookie");

    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Domain=");
  });

  it("derives the application origin for server-side session checks", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      Response.json({
        user: {
          id: "user_123",
          email: "planner@example.com",
          emailVerified: true
        },
        session: { id: "session_123" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await getNeonAuth().getSession(
      new Headers({
        host: "app.uredan.example",
        "x-forwarded-proto": "https"
      })
    );

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).get("origin")).toBe("https://app.uredan.example");
  });
});
