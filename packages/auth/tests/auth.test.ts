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
  vi.restoreAllMocks();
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

  it("supports the canonical account deletion provider boundary", async () => {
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

  it.each([
    ["POST", "delete-user"],
    ["GET", "delete-user/callback"],
    ["DELETE", "delete-user"],
    ["POST", "%64elete-user"],
    ["POST", "%2564elete-user"],
    ["GET", "delete-user%2fcallback"],
    ["POST", "admin/remove-user"],
    ["POST", "admin%2fremove-user"]
  ] as const)("blocks %s %s from bypassing account cleanup", async (method, path) => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);

    for (const context of [undefined, { params: { path: path.split("/") } }]) {
      const response = await getNeonAuth()
        .handler()
        [method](new Request(`https://app.uredan.example/api/auth/${path}`, { method }), context);
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("keeps the canonical server deletion call and forwards only Neon session cookies", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const upstream = vi
      .fn()
      .mockResolvedValue(Response.json({ success: true, message: "User deleted" }));
    vi.stubGlobal("fetch", upstream);

    await expect(
      deleteCurrentAuthUser({
        requestHeaders: new Headers({
          cookie: "__Secure-neon-auth.session_token=owned-session; other=private",
          origin: "https://app.uredan.example"
        })
      })
    ).resolves.toBeUndefined();

    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe("https://example.neonauth.dev/auth/delete-user");
    expect(init).toMatchObject({ method: "POST", body: "{}", redirect: "manual" });
    expect(init.headers.get("cookie")).toBe("__Secure-neon-auth.session_token=owned-session");
    expect(init.headers.get("origin")).toBe("https://app.uredan.example");
  });

  it.each([
    { success: true, message: "Verification email sent" },
    { success: false, message: "User deleted" },
    { success: true },
    null
  ])("rejects an unconfirmed deletion acknowledgement %j", async (result) => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(result)));

    await expect(deleteCurrentAuthUser()).rejects.toThrow("deletion was not confirmed");
  });

  it.each([400, 401, 403, 500, 503])("propagates an Auth deletion failure (%s)", async (status) => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));

    await expect(deleteCurrentAuthUser()).rejects.toThrow(`user deletion failed (${status})`);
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
              "__Secure-neon-auth.session_challange=challenge; Domain=example.neonauth.dev; Path=/api/auth; Secure; HttpOnly; SameSite=None; Partitioned"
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
    expect(cookie).toMatch(/(?:^|;\s*)Path=\/(?:;|$)/);
    expect(cookie).not.toContain("Domain=");
    expect(cookie).not.toContain("Partitioned");
  });

  it("exchanges an OAuth verifier and admits the clean planner request", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const upstreamUrl = new URL(input instanceof Request ? input.url : input.toString());
      const forwardedHeaders = new Headers(init?.headers);

      if (upstreamUrl.searchParams.has("neon_auth_session_verifier")) {
        expect(upstreamUrl.pathname).toBe("/auth/get-session");
        expect(upstreamUrl.searchParams.get("neon_auth_session_verifier")).toBe("verifier_123");
        expect(upstreamUrl.searchParams.get("start")).toBe("2026-07-28");
        expect(forwardedHeaders.get("cookie")).toBe(
          "__Secure-neon-auth.session_challange=challenge_123"
        );

        const responseHeaders = new Headers({ "content-type": "application/json" });
        responseHeaders.append(
          "set-cookie",
          "__Secure-neon-auth.session_token=session_123; Domain=example.neonauth.dev; Path=/auth; Secure; HttpOnly; SameSite=None; Partitioned"
        );
        return new Response(
          JSON.stringify({
            user: {
              id: "user_123",
              email: "planner@example.com",
              emailVerified: true
            },
            session: { id: "session_123" }
          }),
          { headers: responseHeaders }
        );
      }

      expect(forwardedHeaders.get("cookie")).toBe("__Secure-neon-auth.session_token=session_123");
      return Response.json({
        user: {
          id: "user_123",
          email: "planner@example.com",
          emailVerified: true
        },
        session: { id: "session_123" }
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const middleware = getNeonAuth().middleware({ loginUrl: "/sign-in" });
    const callbackResponse = await middleware(
      new Request(
        "https://app.uredan.com/planner?neon_auth_session_verifier=verifier_123&start=2026-07-28",
        {
          headers: {
            cookie: "__Secure-neon-auth.session_challange=challenge_123"
          }
        }
      )
    );

    expect(callbackResponse?.status).toBe(302);
    expect(callbackResponse?.headers.get("location")).toBe(
      "https://app.uredan.com/planner?start=2026-07-28"
    );
    const sessionCookie = callbackResponse?.headers.get("set-cookie");
    expect(sessionCookie).toContain("__Secure-neon-auth.session_token=session_123");
    expect(sessionCookie).toContain("SameSite=Lax");
    expect(sessionCookie).toMatch(/(?:^|;\s*)Path=\/(?:;|$)/);
    expect(sessionCookie).not.toContain("Domain=");
    expect(sessionCookie).not.toContain("Partitioned");

    const sessionCookiePair = sessionCookie?.split(";")[0];
    expect(sessionCookiePair).toBe("__Secure-neon-auth.session_token=session_123");
    await expect(
      middleware(
        new Request("https://app.uredan.com/planner?start=2026-07-28", {
          headers: { cookie: sessionCookiePair ?? "" }
        })
      )
    ).resolves.toBeUndefined();
  });

  it("accepts refreshed session expiry and treats an upstream expiry as signed out", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            user: {
              id: "user_123",
              email: "planner@example.com",
              emailVerified: true
            },
            session: {
              id: "session_refreshed",
              expiresAt: "2026-07-28T12:00:00.000Z"
            }
          }
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const requestHeaders = new Headers({
      cookie: "__Secure-neon-auth.session_token=session_123; unrelated=private",
      host: "app.uredan.com",
      "x-forwarded-proto": "https"
    });

    await expect(getNeonAuth().getSession(requestHeaders)).resolves.toMatchObject({
      session: {
        id: "session_refreshed",
        expiresAt: new Date("2026-07-28T12:00:00.000Z")
      }
    });
    await expect(getNeonAuth().getSession(requestHeaders)).resolves.toBeNull();

    for (const [, init] of fetchMock.mock.calls) {
      const headers = new Headers((init as RequestInit | undefined)?.headers);
      expect(headers.get("cookie")).toBe("__Secure-neon-auth.session_token=session_123");
      expect(headers.get("origin")).toBe("https://app.uredan.com");
    }
  });

  it("forwards only Neon cookies and clears the session cookie on sign-out", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const upstreamUrl = new URL(input instanceof Request ? input.url : input.toString());
        const forwardedHeaders = new Headers(init?.headers);

        expect(upstreamUrl.pathname).toBe("/auth/sign-out");
        expect(init?.method).toBe("POST");
        expect(init?.body).toBe("{}");
        expect(forwardedHeaders.get("cookie")).toBe("__Secure-neon-auth.session_token=session_123");

        const responseHeaders = new Headers({ "content-type": "application/json" });
        responseHeaders.append(
          "set-cookie",
          "__Secure-neon-auth.session_token=; Domain=example.neonauth.dev; Path=/auth; Max-Age=0; Secure; HttpOnly; SameSite=None; Partitioned"
        );
        return new Response("{}", { headers: responseHeaders });
      })
    );

    const response = await getNeonAuth()
      .handler()
      .POST(
        new Request("https://app.uredan.com/api/auth/sign-out", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: "__Secure-neon-auth.session_token=session_123; unrelated=private"
          },
          body: "{}"
        })
      );
    const cookie = response.headers.get("set-cookie");

    expect(response.status).toBe(200);
    expect(cookie).toContain("__Secure-neon-auth.session_token=");
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toMatch(/(?:^|;\s*)Path=\/(?:;|$)/);
    expect(cookie).not.toContain("Domain=");
    expect(cookie).not.toContain("Partitioned");
  });

  it("reports an upstream session failure without exposing its response body", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ token: "secret_token", email: "private@example.com" }, { status: 503 })
      )
    );

    const error = await getNeonAuth()
      .getSession()
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Neon Auth session lookup failed (503).");
    expect((error as Error).message).not.toContain("secret_token");
    expect((error as Error).message).not.toContain("private@example.com");
  });

  it("does not retain a verifier in the sign-in return URL when the challenge is missing", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 }))
    );

    const response = await getNeonAuth().middleware({ loginUrl: "/sign-in" })(
      new Request(
        "https://app.uredan.com/planner?start=2026-07-28&neon_auth_session_verifier=verifier_123"
      )
    );
    const location = new URL(response?.headers.get("location") ?? "https://invalid.example");

    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("returnTo")).toBe("/planner?start=2026-07-28");
    expect(location.toString()).not.toContain("verifier_123");
    expect(console.warn).toHaveBeenCalledWith("[auth] OAuth callback exchange skipped", {
      reason: "missing_challenge"
    });
  });

  it("stays signed out without retaining a rejected OAuth verifier", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "https://example.neonauth.dev/auth");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 401 }))
    );

    const response = await getNeonAuth().middleware({ loginUrl: "/sign-in" })(
      new Request("https://app.uredan.com/planner?neon_auth_session_verifier=rejected_verifier", {
        headers: {
          cookie: "__Secure-neon-auth.session_challange=challenge_123"
        }
      })
    );
    const location = new URL(response?.headers.get("location") ?? "https://invalid.example");

    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("returnTo")).toBe("/planner");
    expect(location.toString()).not.toContain("rejected_verifier");
    expect(console.warn).toHaveBeenCalledWith("[auth] OAuth callback exchange failed", {
      status: 401
    });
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
