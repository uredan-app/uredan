import { afterEach, describe, expect, it, vi } from "vitest";

import { checkAuthReadiness } from "../src/server";

const BASE_URL = "https://example.neonauth.dev/auth";
const COOKIE_SECRET = "a-local-cookie-secret-with-enough-entropy";

function configure(): void {
  vi.stubEnv("NEON_AUTH_BASE_URL", BASE_URL);
  vi.stubEnv("NEON_AUTH_COOKIE_SECRET", COOKIE_SECRET);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("auth readiness", () => {
  it("reports an unconfigured provider instead of failing", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "");
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "");

    await expect(checkAuthReadiness()).resolves.toBe("unconfigured");
  });

  it("treats a partially configured provider as unavailable", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", BASE_URL);
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "");

    await expect(checkAuthReadiness()).resolves.toBe("unavailable");
  });

  it("probes without cookies or customer data", async () => {
    configure();
    const fetchImplementation = vi.fn(async () => new Response(null, { status: 401 }));

    await expect(checkAuthReadiness({ fetchImplementation })).resolves.toBe("ok");

    const [url, init] = fetchImplementation.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/get-session`);
    expect(init.method).toBe("GET");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("accepts any provider answer as proof of reachability", async () => {
    configure();

    for (const status of [200, 302, 401, 404, 429]) {
      const fetchImplementation = vi.fn(async () => new Response(null, { status }));
      await expect(checkAuthReadiness({ fetchImplementation })).resolves.toBe("ok");
    }
  });

  it("reports an upstream server error as unavailable", async () => {
    configure();
    const fetchImplementation = vi.fn(async () => new Response(null, { status: 502 }));

    await expect(checkAuthReadiness({ fetchImplementation })).resolves.toBe("unavailable");
  });

  it("bounds a hanging provider and never surfaces its error", async () => {
    configure();
    const fetchImplementation = vi.fn(
      async (_input: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error(`request to ${BASE_URL} aborted`))
          );
        })
    );

    await expect(
      checkAuthReadiness({
        fetchImplementation: fetchImplementation as unknown as typeof fetch,
        timeoutMs: 20
      })
    ).resolves.toBe("unavailable");
  });
});
