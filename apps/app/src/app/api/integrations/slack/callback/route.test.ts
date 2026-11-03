import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  slackSession: vi.fn(),
  outcomeRedirect: vi.fn()
}));

vi.mock("@/lib/slack-integration-route", () => ({
  slackOutcomeRedirect: routeMocks.outcomeRedirect,
  slackRouteError: (error: unknown) =>
    Response.json({ error: error instanceof Error ? error.name : "unknown" }, { status: 500 }),
  slackSession: routeMocks.slackSession
}));
vi.mock("@/lib/slack-integration-service", () => ({
  createSlackIntegrationService: () => ({
    completeAuthorization: routeMocks.completeAuthorization
  })
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: { slackAuthorization: { name: "slackAuthorization" } }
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
const base = "https://app.uredan.example/api/integrations/slack/callback";

describe("Slack OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.slackSession.mockResolvedValue(session);
    routeMocks.completeAuthorization.mockResolvedValue({ kind: "connected", bindingId: null });
    routeMocks.outcomeRedirect.mockImplementation((outcome: unknown) => Response.json(outcome));
  });

  it("passes one state/code tuple with the server-derived session", async () => {
    await GET(new Request(`${base}?state=${state}&code=1234.5678.abcdef`));
    expect(routeMocks.completeAuthorization).toHaveBeenCalledWith({
      ...session,
      state,
      code: "1234.5678.abcdef",
      error: null
    });
  });

  it("forwards a cancelled install as a provider error code", async () => {
    await GET(new Request(`${base}?state=${state}&error=access_denied`));
    expect(routeMocks.completeAuthorization).toHaveBeenCalledWith({
      ...session,
      state,
      code: null,
      error: "access_denied"
    });
  });

  it("rejects unexpected, duplicate, or ambiguous parameters without calling the service", async () => {
    for (const query of [
      `state=${state}&code=x&owner=other`,
      `state=${state}&state=${state}&code=x`,
      `state=${state}&code=x&error=access_denied`,
      `state=${state}`
    ]) {
      const response = await GET(new Request(`${base}?${query}`));
      await expect(response.json()).resolves.toEqual({ kind: "error", bindingId: null });
    }
    expect(routeMocks.completeAuthorization).not.toHaveBeenCalled();
  });
});
