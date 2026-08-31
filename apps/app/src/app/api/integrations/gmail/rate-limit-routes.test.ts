import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  assertSameOrigin: vi.fn(),
  beginAuthorization: vi.fn(),
  disconnect: vi.fn(),
  enforceRateLimit: vi.fn(),
  gmailSession: vi.fn()
}));

vi.mock("@/lib/gmail-integration-route", () => ({
  gmailRouteError: () => Response.json({ error: "failed" }, { status: 500 }),
  gmailSession: routeMocks.gmailSession,
  noStoreGmailResponse: (response: Response) => response
}));
vi.mock("@/lib/gmail-integration-service", () => ({
  createGmailIntegrationService: () => ({
    accounts: routeMocks.accounts,
    beginAuthorization: routeMocks.beginAuthorization,
    disconnect: routeMocks.disconnect
  })
}));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  assertSameOrigin: routeMocks.assertSameOrigin
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: {
    gmailAuthorization: { name: "gmailAuthorization" },
    gmailMutation: { name: "gmailMutation" },
    gmailRead: { name: "gmailRead" }
  }
}));
vi.mock("@/lib/route-telemetry", () => ({
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { GET as listAccounts } from "./accounts/route";
import { DELETE as disconnectAccount } from "./accounts/[accountId]/route";
import { POST as enableDrafts } from "./accounts/[accountId]/draft-permission/route";
import { POST as reconnectAccount } from "./accounts/[accountId]/reconnect/route";
import { POST as connectAccount } from "./connect/route";

const ownerId = "11111111-1111-4111-8111-111111111111";
const accountId = "22222222-2222-4222-8222-222222222222";

function request(path: string, method = "GET"): Request {
  return new Request(`https://app.uredan.example${path}`, { method });
}

describe("Gmail route rate-limit isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.gmailSession.mockResolvedValue({ ownerId, canWrite: true });
    routeMocks.beginAuthorization.mockResolvedValue({
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth"
    });
    routeMocks.accounts.mockResolvedValue([]);
    routeMocks.disconnect.mockResolvedValue({ revocation: "revoked" });
  });

  it("uses Gmail-only authorization, read, and mutation buckets", async () => {
    await connectAccount(request("/api/integrations/gmail/connect", "POST"));
    await listAccounts(request("/api/integrations/gmail/accounts"));
    await enableDrafts(
      request(`/api/integrations/gmail/accounts/${accountId}/draft-permission`, "POST"),
      { params: Promise.resolve({ accountId }) }
    );
    await reconnectAccount(
      request(`/api/integrations/gmail/accounts/${accountId}/reconnect`, "POST"),
      { params: Promise.resolve({ accountId }) }
    );
    await disconnectAccount(request(`/api/integrations/gmail/accounts/${accountId}`, "DELETE"), {
      params: Promise.resolve({ accountId })
    });

    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(1, {
      request: expect.any(Request),
      policy: { name: "gmailAuthorization" },
      ownerId
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(2, {
      request: expect.any(Request),
      policy: { name: "gmailRead" },
      ownerId
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(3, {
      request: expect.any(Request),
      policy: { name: "gmailAuthorization" },
      ownerId
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(4, {
      request: expect.any(Request),
      policy: { name: "gmailAuthorization" },
      ownerId
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(5, {
      request: expect.any(Request),
      policy: { name: "gmailMutation" },
      ownerId
    });
  });
});
