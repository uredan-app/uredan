import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  gmailSession: vi.fn(),
  outcomeRedirect: vi.fn()
}));

vi.mock("@/lib/gmail-integration-route", () => ({
  gmailOutcomeRedirect: routeMocks.outcomeRedirect,
  gmailRouteError: (error: unknown) =>
    Response.json({ error: error instanceof Error ? error.name : "unknown" }, { status: 500 }),
  gmailSession: routeMocks.gmailSession
}));
vi.mock("@/lib/gmail-integration-service", () => ({
  createGmailIntegrationService: () => ({
    completeAuthorization: routeMocks.completeAuthorization
  })
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: { gmailAuthorization: { name: "gmailAuthorization" } }
}));
vi.mock("@/lib/route-telemetry", () => ({
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { GET } from "./route";

const session = {
  ownerId: "11111111-1111-4111-8111-111111111111",
  sessionId: "browser-session",
  canWrite: true
};
const state = "a".repeat(43);

describe("Gmail OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.gmailSession.mockResolvedValue(session);
    routeMocks.completeAuthorization.mockResolvedValue({ kind: "connected", accountId: null });
    routeMocks.outcomeRedirect.mockImplementation((outcome: unknown) => Response.json(outcome));
  });

  it("accepts only the exact Google issuer and one state/code tuple", async () => {
    const response = await GET(
      new Request(
        `https://app.uredan.example/api/integrations/gmail/callback?iss=https%3A%2F%2Faccounts.google.com&state=${state}&code=4%2Fcode`
      )
    );

    expect(response.status).toBe(200);
    expect(routeMocks.completeAuthorization).toHaveBeenCalledWith({
      ...session,
      state,
      code: "4/code",
      error: null
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: expect.any(Request),
      policy: { name: "gmailAuthorization" },
      ownerId: session.ownerId
    });
  });

  it.each([
    `?state=${state}&code=4%2Fcode`,
    `?iss=accounts.google.com&state=${state}&code=4%2Fcode`,
    `?iss=https%3A%2F%2Faccounts.google.com&state=${state}&state=${state}&code=4%2Fcode`,
    `?iss=https%3A%2F%2Faccounts.google.com&state=${state}&code=4%2Fcode&error=access_denied`,
    `?iss=https%3A%2F%2Faccounts.google.com&state=${state}&code=4%2Fcode&ownerId=attacker`
  ])("fails closed for a non-exact callback query: %s", async (query) => {
    const response = await GET(
      new Request(`https://app.uredan.example/api/integrations/gmail/callback${query}`)
    );

    await expect(response.json()).resolves.toEqual({ kind: "error", accountId: null });
    expect(routeMocks.completeAuthorization).not.toHaveBeenCalled();
  });
});
