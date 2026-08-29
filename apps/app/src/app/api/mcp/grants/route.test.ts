import { McpProviderError } from "@uredan/mcp";
import type * as McpSettingsModule from "@/lib/mcp-settings-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const grantRouteMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  listSettingsMcpConnections: vi.fn(),
  resolveSettingsMcpRevocationTarget: vi.fn(),
  resolveSettingsMcpConfiguration: vi.fn(),
  revokeSettingsMcpConnection: vi.fn()
}));

vi.mock("@/lib/mcp-settings-server", async (importOriginal) => {
  const original = await importOriginal<typeof McpSettingsModule>();
  return {
    ...original,
    listSettingsMcpConnections: grantRouteMocks.listSettingsMcpConnections,
    resolveSettingsMcpRevocationTarget: grantRouteMocks.resolveSettingsMcpRevocationTarget,
    resolveSettingsMcpConfiguration: grantRouteMocks.resolveSettingsMcpConfiguration,
    revokeSettingsMcpConnection: grantRouteMocks.revokeSettingsMcpConnection
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: grantRouteMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: grantRouteMocks.getViewerSession,
    isMockAuthMode: grantRouteMocks.isMockAuthMode
  };
});

import { DELETE } from "./[grantId]/route";
import { GET } from "./route";

const routeUrl = "https://app.uredan.example/api/mcp/grants";
const ownerId = "00000000-0000-4000-8000-000000000000";
const grantId = `mcp_${"a".repeat(43)}`;
const clientId = "provider-client-id-that-must-stay-server-only";
const workosConfig = {
  apiKey: "workos-api-key",
  appOrigin: "https://app.uredan.example",
  authKitDomain: "https://auth.uredan.example",
  authMode: "workos" as const,
  enabled: true as const,
  grantHashSecret: "s".repeat(32),
  issuer: "https://auth.uredan.example",
  jwksUrl: "https://auth.uredan.example/oauth2/jwks",
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.example/mcp"
};
const activeTarget = {
  applicationId: "provider-application-id",
  clientId
};

function listRequest(
  headers: Record<string, string> = {
    "sec-fetch-site": "same-origin",
    "x-uredan-settings-request": "mcp-grants"
  }
): Request {
  return new Request(routeUrl, { headers });
}

function deleteRequest(
  headers: Record<string, string> = {
    origin: "https://app.uredan.example",
    "sec-fetch-site": "same-origin",
    "x-uredan-settings-request": "mcp-grants"
  }
): Request {
  return new Request(`${routeUrl}/${grantId}`, {
    method: "DELETE",
    headers
  });
}

describe("MCP Settings grant routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantRouteMocks.resolveSettingsMcpConfiguration.mockReturnValue({
      enabled: true,
      available: true,
      endpoint: workosConfig.resourceUrl,
      config: workosConfig
    });
    grantRouteMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "owner@example.com",
        name: "Owner",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    grantRouteMocks.isMockAuthMode.mockReturnValue(false);
    grantRouteMocks.enforceRateLimit.mockResolvedValue(undefined);
    grantRouteMocks.resolveSettingsMcpRevocationTarget.mockResolvedValue(activeTarget);
    grantRouteMocks.listSettingsMcpConnections.mockResolvedValue([
      {
        id: grantId,
        name: "Claude",
        scopes: ["tasks:read"],
        connectedAt: "2026-07-28T10:00:00.000Z",
        lastUsedAt: "2026-07-29T08:00:00.000Z"
      }
    ]);
    grantRouteMocks.revokeSettingsMcpConnection.mockResolvedValue(undefined);
  });

  it("lists only provider-safe connection metadata for the authenticated owner", async () => {
    const response = await GET(listRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      connections: [
        {
          id: grantId,
          name: "Claude",
          scopes: ["tasks:read"],
          connectedAt: "2026-07-28T10:00:00.000Z",
          lastUsedAt: "2026-07-29T08:00:00.000Z"
        }
      ]
    });
    expect(JSON.stringify(body)).not.toContain(clientId);
    expect(grantRouteMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: expect.any(Request),
      policy: expect.objectContaining({ scope: "mcp-read" }),
      ownerId,
      subjectSuffix: "settings-grants"
    });
    expect(grantRouteMocks.listSettingsMcpConnections).toHaveBeenCalledWith(ownerId, workosConfig);
  });

  it("rejects cross-site or unmarked reads before resolving the viewer session", async () => {
    const crossSite = await GET(
      listRequest({
        "sec-fetch-site": "cross-site",
        "x-uredan-settings-request": "mcp-grants"
      })
    );
    const unmarked = await GET(listRequest({ "sec-fetch-site": "same-origin" }));

    expect(crossSite.status).toBe(403);
    expect(unmarked.status).toBe(403);
    expect(grantRouteMocks.getViewerSession).not.toHaveBeenCalled();
    expect(crossSite.headers.get("cache-control")).toBe("no-store");
  });

  it("requires a session and rate limits live reads", async () => {
    grantRouteMocks.getViewerSession.mockResolvedValue(null);

    const response = await GET(listRequest());

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(grantRouteMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(grantRouteMocks.listSettingsMcpConnections).not.toHaveBeenCalled();
  });

  it("hides connection administration from an owner outside the protected cohort", async () => {
    grantRouteMocks.resolveSettingsMcpConfiguration.mockReturnValue({
      enabled: true,
      available: true,
      endpoint: workosConfig.resourceUrl,
      config: {
        ...workosConfig,
        rolloutOwnerIds: ["7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6"]
      }
    });

    const listResponse = await GET(listRequest());
    const deleteResponse = await DELETE(deleteRequest(), {
      params: Promise.resolve({ grantId })
    });

    expect(listResponse.status).toBe(404);
    expect(deleteResponse.status).toBe(404);
    expect(grantRouteMocks.listSettingsMcpConnections).not.toHaveBeenCalled();
    expect(grantRouteMocks.revokeSettingsMcpConnection).not.toHaveBeenCalled();
  });

  it("keeps feature-off independent from auth and provider configuration", async () => {
    grantRouteMocks.resolveSettingsMcpConfiguration.mockReturnValue({
      enabled: false,
      available: false,
      endpoint: "https://unavailable.invalid/mcp",
      config: null
    });

    const response = await GET(listRequest());

    expect(response.status).toBe(404);
    expect(grantRouteMocks.getViewerSession).not.toHaveBeenCalled();
    expect(grantRouteMocks.listSettingsMcpConnections).not.toHaveBeenCalled();
  });

  it("does not leak provider errors from a connection listing", async () => {
    grantRouteMocks.listSettingsMcpConnections.mockRejectedValue(
      new McpProviderError(`secret-${clientId}`, 502)
    );

    const response = await GET(listRequest());
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      error: "AI access is temporarily unavailable. Please try again later."
    });
    expect(JSON.stringify(body)).not.toContain(clientId);
  });

  it("revokes the provider-backed grant selected within the authenticated owner", async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ grantId })
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(grantRouteMocks.resolveSettingsMcpRevocationTarget).toHaveBeenCalledWith(
      ownerId,
      grantId,
      workosConfig
    );
    expect(grantRouteMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: expect.any(Request),
      policy: expect.objectContaining({ scope: "mcp-revocation" }),
      ownerId,
      subjectSuffix: "settings-revocation"
    });
    expect(grantRouteMocks.revokeSettingsMcpConnection).toHaveBeenCalledWith(
      ownerId,
      activeTarget,
      workosConfig
    );
  });

  it("requires an exact same-origin mutation request", async () => {
    const missingOrigin = await DELETE(
      deleteRequest({
        "sec-fetch-site": "same-origin",
        "x-uredan-settings-request": "mcp-grants"
      }),
      { params: Promise.resolve({ grantId }) }
    );
    const foreignOrigin = await DELETE(
      deleteRequest({
        origin: "https://attacker.example",
        "sec-fetch-site": "same-origin",
        "x-uredan-settings-request": "mcp-grants"
      }),
      { params: Promise.resolve({ grantId }) }
    );

    expect(missingOrigin.status).toBe(403);
    expect(foreignOrigin.status).toBe(403);
    expect(grantRouteMocks.getViewerSession).not.toHaveBeenCalled();
    expect(grantRouteMocks.revokeSettingsMcpConnection).not.toHaveBeenCalled();
  });

  it("returns an owner-scoped not-found result without invoking provider revocation", async () => {
    grantRouteMocks.resolveSettingsMcpRevocationTarget.mockResolvedValue(null);

    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ grantId })
    });

    expect(response.status).toBe(404);
    expect(grantRouteMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: expect.any(Request),
      policy: expect.objectContaining({ scope: "mcp-revocation" }),
      ownerId,
      subjectSuffix: "settings-revocation"
    });
    expect(grantRouteMocks.revokeSettingsMcpConnection).not.toHaveBeenCalled();
  });

  it("rejects malformed grant IDs before lookup or revocation", async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ grantId: "not-a-uuid" })
    });

    expect(response.status).toBe(400);
    expect(grantRouteMocks.resolveSettingsMcpRevocationTarget).not.toHaveBeenCalled();
    expect(grantRouteMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(grantRouteMocks.revokeSettingsMcpConnection).not.toHaveBeenCalled();
  });

  it("does not expose provider failures from revocation", async () => {
    grantRouteMocks.revokeSettingsMcpConnection.mockRejectedValue(
      new McpProviderError(`secret-${clientId}`, 502)
    );

    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ grantId })
    });
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      error: "AI access is temporarily unavailable. Please try again later."
    });
    expect(JSON.stringify(body)).not.toContain(clientId);
  });
});
