import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callbackMocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  githubSession: vi.fn()
}));

vi.mock("@/lib/github-work-source-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/github-work-source-service")>();
  return {
    ...original,
    createGithubWorkSourceService: () => ({
      completeAuthorization: callbackMocks.completeAuthorization
    })
  };
});

vi.mock("@/lib/github-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/github-integration-route")>();
  return { ...original, githubSession: callbackMocks.githubSession };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: callbackMocks.enforceRateLimit };
});

import { GET } from "./route";

const origin = "https://app.uredan.test";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const accountId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";

describe("GitHub OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    callbackMocks.githubSession.mockResolvedValue({ ownerId, sessionId: "session" });
    callbackMocks.enforceRateLimit.mockResolvedValue(undefined);
    callbackMocks.completeAuthorization.mockResolvedValue({ kind: "connected", accountId });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("accepts GitHub's exact OAuth issuer and completes the owner-bound connection", async () => {
    const response = await GET(
      new Request(
        `${origin}/api/integrations/github/callback?code=opaque_code&iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&state=opaque_state`
      )
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBe(
      `${origin}/settings/integrations?githubOutcome=connected&githubAccount=${accountId}`
    );
    expect(callbackMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId })
    );
    expect(callbackMocks.completeAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      state: "opaque_state",
      code: "opaque_code",
      error: null,
      oauthCookie: null
    });
  });

  it.each([
    "state=state&code=code",
    "iss=https%3A%2F%2Fevil.example&state=state&code=code",
    "iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&state=state&code=code",
    "iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&state=one&state=two&code=code",
    "iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth&state=state&code=code&unexpected=value"
  ])(
    "rejects an invalid callback query without dispatching OAuth completion: %s",
    async (query) => {
      const response = await GET(
        new Request(`${origin}/api/integrations/github/callback?${query}`)
      );

      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toContain("githubOutcome=error");
      expect(callbackMocks.completeAuthorization).not.toHaveBeenCalled();
    }
  );
});
