import type { McpOAuthGrant } from "@uredan/db";
import type { MockMcpConfig, WorkosMcpConfig } from "@uredan/mcp";
import { describe, expect, it, vi } from "vitest";

import {
  isSettingsMcpOwnerAllowed,
  listSettingsMcpConnections,
  providerSafeClientName,
  resolveSettingsMcpRevocationTarget,
  resolveSettingsMcpConfiguration,
  revokeMcpAccessForAccountDeletion,
  revokeSettingsMcpConnection,
  settingsMcpConnectionId
} from "./mcp-settings-server";

const ownerId = "00000000-0000-4000-8000-000000000000";
const now = new Date("2026-07-29T12:00:00.000Z");
const grant: McpOAuthGrant = {
  id: "11111111-1111-4111-8111-111111111111",
  ownerId,
  tokenSubjectHash: "a".repeat(64),
  clientId: "client_private_identifier",
  sessionIdHash: "b".repeat(64),
  scopes: ["tasks:read"],
  connectedAt: now,
  lastUsedAt: now,
  revokedAt: null,
  updatedAt: now
};
const mockConfig: MockMcpConfig = {
  appOrigin: "http://localhost:3000",
  authMode: "mock",
  enabled: true,
  grantHashSecret: "s".repeat(32),
  rolloutOwnerIds: null,
  resourceUrl: "http://localhost:3000/mcp"
};
const workosConfig: WorkosMcpConfig = {
  apiKey: "workos-api-key",
  appOrigin: "https://app.uredan.example",
  authKitDomain: "https://auth.uredan.example",
  authMode: "workos",
  enabled: true,
  grantHashSecret: "s".repeat(32),
  issuer: "https://auth.uredan.example",
  jwksUrl: "https://auth.uredan.example/oauth2/jwks",
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.example/mcp"
};

function repository(grants: McpOAuthGrant[] = [grant]) {
  return {
    list: vi.fn().mockResolvedValue(grants),
    revokeByClient: vi.fn().mockResolvedValue(grants.length),
    revokeAll: vi.fn().mockResolvedValue(grants.length)
  };
}

describe("Settings MCP configuration", () => {
  it("limits the Settings surface to the protected owner cohort", () => {
    expect(
      isSettingsMcpOwnerAllowed({ ...workosConfig, rolloutOwnerIds: [ownerId] }, ownerId)
    ).toBe(true);
    expect(
      isSettingsMcpOwnerAllowed(
        { ...workosConfig, rolloutOwnerIds: [ownerId] },
        "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6"
      )
    ).toBe(false);
  });

  it("keeps feature-off Settings independent from partial MCP configuration", () => {
    expect(
      resolveSettingsMcpConfiguration({
        NEXT_PUBLIC_APP_URL: "not-a-url",
        UREDAN_MCP_ENABLED: "false"
      })
    ).toMatchObject({ enabled: false, available: false });
  });

  it("fails closed without serializing partial configuration", () => {
    expect(
      resolveSettingsMcpConfiguration({
        NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "workos"
      })
    ).toEqual({
      enabled: true,
      available: false,
      endpoint: "https://unavailable.invalid/mcp",
      config: null
    });
  });

  it("accepts complete isolated mock configuration", () => {
    expect(
      resolveSettingsMcpConfiguration({
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        RATE_LIMIT_SECRET: "s".repeat(32)
      })
    ).toMatchObject({
      enabled: true,
      available: true,
      endpoint: "http://localhost:3000/mcp",
      config: { authMode: "mock" }
    });
  });
});

describe("Settings MCP connection projection", () => {
  it("uses the verified local grant for effective permission display and usage timestamps", async () => {
    const store = repository([
      grant,
      {
        ...grant,
        id: "22222222-2222-4222-8222-222222222222",
        sessionIdHash: "c".repeat(64)
      }
    ]);
    const connections = await listSettingsMcpConnections(ownerId, workosConfig, {
      repository: store,
      listAuthorized: vi.fn().mockResolvedValue([
        {
          applicationId: "provider-application-id",
          clientId: grant.clientId,
          name: "Planning assistant",
          scopes: ["openid", "tasks:read", "preferences:read", "offline_access"]
        }
      ])
    });

    expect(connections).toEqual([
      {
        id: settingsMcpConnectionId(ownerId, grant.clientId, workosConfig.grantHashSecret),
        name: "Planning assistant",
        scopes: ["tasks:read"],
        connectedAt: now.toISOString(),
        lastUsedAt: now.toISOString()
      }
    ]);
    expect(JSON.stringify(connections)).not.toContain(grant.clientId);
    expect(JSON.stringify(connections)).not.toContain("provider-application-id");
  });

  it("shows role-derived permissions after a standard-scope client initializes", async () => {
    const roleGrant = {
      ...grant,
      scopes: [
        "tasks:read",
        "tasks:write",
        "tasks:delete",
        "calendar:read",
        "calendar:write",
        "work-sources:read",
        "external-drafts:write",
        "preferences:read",
        "preferences:write"
      ]
    };
    const connections = await listSettingsMcpConnections(ownerId, workosConfig, {
      repository: repository([roleGrant]),
      listAuthorized: vi.fn().mockResolvedValue([
        {
          applicationId: "provider-application-id",
          clientId: grant.clientId,
          name: "ChatGPT",
          scopes: ["openid", "offline_access"]
        }
      ])
    });

    expect(connections).toEqual([
      expect.objectContaining({
        name: "ChatGPT",
        scopes: roleGrant.scopes
      })
    ]);
  });

  it("shows and resolves a provider-authorized client before its first MCP request", async () => {
    const store = repository([]);
    const listAuthorized = vi.fn().mockResolvedValue([
      {
        applicationId: "provider-application-id",
        clientId: grant.clientId,
        name: "Fresh client",
        scopes: ["openid", "tasks:read"]
      }
    ]);
    const connections = await listSettingsMcpConnections(ownerId, workosConfig, {
      repository: store,
      listAuthorized
    });

    expect(connections).toEqual([
      {
        id: expect.stringMatching(/^mcp_[A-Za-z0-9_-]{43}$/),
        name: "Fresh client",
        scopes: ["tasks:read"],
        connectedAt: null,
        lastUsedAt: null
      }
    ]);
    await expect(
      resolveSettingsMcpRevocationTarget(ownerId, connections[0]!.id, workosConfig, {
        repository: store,
        listAuthorized
      })
    ).resolves.toEqual({
      applicationId: "provider-application-id",
      clientId: grant.clientId
    });
  });

  it("does not fabricate Uredan authority for a standard-scope grant before first use", async () => {
    await expect(
      listSettingsMcpConnections(ownerId, workosConfig, {
        repository: repository([]),
        listAuthorized: vi.fn().mockResolvedValue([
          {
            applicationId: "provider-application-id",
            clientId: grant.clientId,
            name: "Fresh standard client",
            scopes: ["openid", "offline_access"]
          }
        ])
      })
    ).resolves.toEqual([]);
  });

  it("uses a generic name for unsafe provider display text", () => {
    expect(providerSafeClientName(`client\nidentifier`)).toBe("AI client");
    expect(providerSafeClientName("trusted\u202Emoc.elpmaxe")).toBe("AI client");
    expect(providerSafeClientName("client\u0085identifier")).toBe("AI client");
    expect(providerSafeClientName("a".repeat(161))).toBe("AI client");
  });
});

describe("Settings MCP revocation", () => {
  it("confirms provider revocation before irreversible local revocation", async () => {
    const order: string[] = [];
    const store = repository();
    store.revokeByClient.mockImplementation(async () => {
      order.push("local");
      return 1;
    });

    await revokeSettingsMcpConnection(
      ownerId,
      {
        applicationId: "provider-application-id",
        clientId: grant.clientId
      },
      workosConfig,
      {
        repository: store,
        revokeAuthorized: vi.fn(async () => {
          order.push("provider");
        })
      }
    );

    expect(order).toEqual(["provider", "local"]);
    expect(store.revokeByClient).toHaveBeenCalledWith(ownerId, grant.clientId);
  });

  it("leaves all local sessions active when provider revocation fails", async () => {
    const store = repository();

    await expect(
      revokeSettingsMcpConnection(
        ownerId,
        {
          applicationId: "provider-application-id",
          clientId: grant.clientId
        },
        workosConfig,
        {
          repository: store,
          revokeAuthorized: vi.fn().mockRejectedValue(new Error("provider failed"))
        }
      )
    ).rejects.toThrow("provider failed");
    expect(store.revokeByClient).not.toHaveBeenCalled();
  });

  it("deletes the standalone identity before revoking all local grants", async () => {
    const order: string[] = [];
    const store = repository();
    store.revokeAll.mockImplementation(async () => {
      order.push("local");
      return 1;
    });

    await revokeMcpAccessForAccountDeletion(
      ownerId,
      {
        UREDAN_MCP_ENABLED: "false",
        UREDAN_MCP_AUTH_MODE: "workos",
        NEXT_PUBLIC_APP_URL: workosConfig.appOrigin,
        UREDAN_MCP_RESOURCE_URL: workosConfig.resourceUrl,
        RATE_LIMIT_SECRET: workosConfig.grantHashSecret,
        WORKOS_API_KEY: workosConfig.apiKey,
        WORKOS_AUTHKIT_DOMAIN: workosConfig.authKitDomain
      },
      {
        repository: store,
        deleteStandaloneUser: vi.fn(async () => {
          order.push("provider");
        })
      }
    );

    expect(order).toEqual(["provider", "local"]);
  });

  it("leaves local grants active when standalone identity deletion is not confirmed", async () => {
    const store = repository();

    await expect(
      revokeMcpAccessForAccountDeletion(
        ownerId,
        {
          UREDAN_MCP_ENABLED: "true",
          UREDAN_MCP_AUTH_MODE: "workos",
          NEXT_PUBLIC_APP_URL: workosConfig.appOrigin,
          UREDAN_MCP_RESOURCE_URL: workosConfig.resourceUrl,
          RATE_LIMIT_SECRET: workosConfig.grantHashSecret,
          WORKOS_API_KEY: workosConfig.apiKey,
          WORKOS_AUTHKIT_DOMAIN: workosConfig.authKitDomain
        },
        {
          repository: store,
          deleteStandaloneUser: vi.fn().mockRejectedValue(new Error("provider failed"))
        }
      )
    ).rejects.toThrow("provider failed");
    expect(store.revokeAll).not.toHaveBeenCalled();
  });

  it("preserves feature-off account deletion when MCP was never configured", async () => {
    const store = repository();

    await revokeMcpAccessForAccountDeletion(
      ownerId,
      { UREDAN_MCP_ENABLED: "false" },
      { repository: store }
    );

    expect(store.revokeAll).not.toHaveBeenCalled();
  });

  it("revokes local mock grants without calling a provider", async () => {
    const store = repository();
    await revokeMcpAccessForAccountDeletion(
      ownerId,
      {
        NEXT_PUBLIC_APP_URL: mockConfig.appOrigin,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        RATE_LIMIT_SECRET: mockConfig.grantHashSecret
      },
      { repository: store }
    );
    expect(store.revokeAll).toHaveBeenCalledWith(ownerId);
  });
});
