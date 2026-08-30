import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callbackMocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  session: vi.fn()
}));

vi.mock("@/lib/azure-devops-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-service")>();
  return {
    ...original,
    createAzureDevOpsIntegrationService: () => ({
      completeAuthorization: callbackMocks.completeAuthorization
    })
  };
});
vi.mock("@/lib/azure-devops-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-route")>();
  return { ...original, azureDevOpsSession: callbackMocks.session };
});
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: callbackMocks.enforceRateLimit };
});

import { GET } from "./route";

const origin = "https://app.uredan.test";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const accountId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";

describe("Azure DevOps OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    callbackMocks.session.mockResolvedValue({ ownerId, sessionId: "session", canWrite: true });
    callbackMocks.enforceRateLimit.mockResolvedValue(undefined);
    callbackMocks.completeAuthorization.mockResolvedValue({ kind: "connected", accountId });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("completes the owner/session-bound callback and returns to Integrations", async () => {
    const response = await GET(
      new Request(
        `${origin}/api/integrations/azure-devops/callback?code=opaque_code&state=${"s".repeat(43)}&session_state=discarded`
      )
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${origin}/settings/integrations?azureDevOpsOutcome=connected&azureDevOpsAccount=${accountId}`
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(callbackMocks.completeAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      canWrite: true,
      state: "s".repeat(43),
      code: "opaque_code",
      error: null
    });
  });

  it("forwards read-only access so the consumed callback fails before provider exchange", async () => {
    callbackMocks.session.mockResolvedValueOnce({
      ownerId,
      sessionId: "session",
      canWrite: false
    });
    callbackMocks.completeAuthorization.mockResolvedValueOnce({ kind: "error", accountId: null });

    const response = await GET(
      new Request(
        `${origin}/api/integrations/azure-devops/callback?code=opaque_code&state=${"s".repeat(43)}`
      )
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `${origin}/settings/integrations?azureDevOpsOutcome=error`
    );
    expect(callbackMocks.completeAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ canWrite: false })
    );
  });

  it.each([
    `code=code&state=${"s".repeat(43)}&unexpected=value`,
    `code=one&code=two&state=${"s".repeat(43)}`,
    `code=code&state=${"s".repeat(43)}&state=${"t".repeat(43)}`,
    `code=code&error=access_denied&state=${"s".repeat(43)}`,
    "code=code"
  ])("rejects malformed callback parameters without completing OAuth: %s", async (query) => {
    const response = await GET(
      new Request(`${origin}/api/integrations/azure-devops/callback?${query}`)
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("azureDevOpsOutcome=error");
    expect(callbackMocks.completeAuthorization).not.toHaveBeenCalled();
  });
});
