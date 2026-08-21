import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  beginAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  githubSession: vi.fn()
}));

vi.mock("@/lib/github-work-source-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/github-work-source-service")>();
  return {
    ...original,
    createGithubWorkSourceService: () => ({
      beginAuthorization: routeMocks.beginAuthorization
    })
  };
});

vi.mock("@/lib/github-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/github-integration-route")>();
  return { ...original, githubSession: routeMocks.githubSession };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { POST } from "./route";

const origin = "https://app.uredan.test";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";

describe("GitHub connect route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.githubSession.mockResolvedValue({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.beginAuthorization.mockResolvedValue({
      authorizationUrl: "https://github.com/login/oauth/authorize?state=opaque",
      setCookie: "uredan_github_oauth=opaque; Path=/; HttpOnly; Secure; SameSite=Lax"
    });
  });

  it("rejects cross-origin form submissions before starting authorization", async () => {
    const response = await POST(
      new Request(`${origin}/api/integrations/github/connect`, { method: "POST" })
    );

    expect(response.status).toBe(403);
    expect(routeMocks.githubSession).not.toHaveBeenCalled();
    expect(routeMocks.beginAuthorization).not.toHaveBeenCalled();
  });

  it("redirects an authenticated same-origin POST to the exact GitHub OAuth origin", async () => {
    const response = await POST(
      new Request(`${origin}/api/integrations/github/connect`, {
        method: "POST",
        headers: { origin }
      })
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://github.com/login/oauth/authorize?state=opaque"
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(expect.objectContaining({ ownerId }));
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
  });
});
