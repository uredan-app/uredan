import type { JWTPayload } from "jose";
import { describe, expect, it, vi } from "vitest";

import {
  createMockMcpToken,
  McpAuthenticationError,
  type McpGrantStore,
  verifyMockMcpToken,
  verifyWorkosMcpToken
} from "../src/auth";
import type { MockMcpConfig, WorkosMcpConfig } from "../src/config";
import { McpProviderError } from "../src/workos";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const workosConfig: WorkosMcpConfig = {
  apiKey: "sk_test",
  appOrigin: "https://app.uredan.test",
  authKitDomain: "https://auth.uredan.test",
  authMode: "workos",
  enabled: true,
  grantHashSecret: "g".repeat(32),
  issuer: "https://auth.uredan.test",
  jwksUrl: "https://auth.uredan.test/oauth2/jwks",
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.test/mcp"
};
const mockConfig: MockMcpConfig = {
  appOrigin: "http://localhost:3000",
  authMode: "mock",
  enabled: true,
  grantHashSecret: "g".repeat(32),
  rolloutOwnerIds: null,
  resourceUrl: "http://localhost:3000/mcp"
};

function grantStore(revoked = false): McpGrantStore {
  return {
    authorize: vi.fn(async () => ({ grantId: "grant-1", revoked }))
  };
}

function payload(overrides: JWTPayload = {}): JWTPayload {
  return {
    client_id: "client_123",
    exp: Math.floor(Date.now() / 1000) + 300,
    sid: "app_consent_123",
    scope: "tasks:read tasks:write preferences:read",
    sub: ownerId,
    "urn:uredan:owner_id": ownerId,
    ...overrides
  };
}

function authorization(overrides: { ownerId?: string; scopes?: string[] } = {}) {
  return {
    ownerId,
    scopes: ["tasks:read", "tasks:write", "preferences:read"],
    ...overrides
  };
}

describe("MCP bearer verification", () => {
  it("rejects a valid token before provider lookup when its owner is outside the rollout", async () => {
    const resolveAuthorization = vi.fn(async () => authorization());
    await expect(
      verifyWorkosMcpToken(
        "signed.jwt.value",
        {
          ...workosConfig,
          rolloutOwnerIds: ["7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6"]
        },
        {
          grantStore: grantStore(),
          resolveAuthorization,
          verifyJwt: vi.fn(async () => payload())
        }
      )
    ).rejects.toMatchObject({ reason: "rollout_denied" });
    expect(resolveAuthorization).not.toHaveBeenCalled();
  });

  it("derives the principal only after JWT, exact provider authorization, and local grant checks", async () => {
    const store = grantStore();
    const resolveAuthorization = vi.fn(async () => authorization());
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      resolveAuthorization,
      verifyJwt: vi.fn(async () => payload())
    });

    expect(resolveAuthorization).toHaveBeenCalledWith({
      clientId: "client_123",
      ownerId
    });
    expect(result).toMatchObject({
      clientId: "client_123",
      grantId: "grant-1",
      ownerId,
      scopes: ["tasks:read", "tasks:write", "preferences:read"]
    });
    expect(store.authorize).toHaveBeenCalledWith({
      clientId: "client_123",
      ownerId,
      scopes: ["tasks:read", "tasks:write", "preferences:read"],
      sessionIdHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      tokenSubjectHash: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
  });

  it("resolves a missing custom owner claim from the signed Standalone owner subject", async () => {
    const store = grantStore();
    const resolveAuthorization = vi.fn(async () => authorization());
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      resolveAuthorization,
      verifyJwt: vi.fn(async () => payload({ "urn:uredan:owner_id": undefined }))
    });

    expect(resolveAuthorization).toHaveBeenCalledWith({
      clientId: "client_123",
      ownerId
    });
    expect(result.ownerId).toBe(ownerId);
    expect(store.authorize).toHaveBeenCalledWith(expect.objectContaining({ ownerId }));
  });

  it("rejects an invalid provider authorization response", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => authorization({ ownerId: "not-an-owner-uuid" })),
        verifyJwt: vi.fn(async () => payload({ "urn:uredan:owner_id": undefined }))
      })
    ).rejects.toMatchObject({
      reason: "provider_authorization_failed",
      providerOperation: null,
      providerStatus: null
    });
  });

  it("ignores standard OAuth scopes while retaining Uredan capabilities", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      resolveAuthorization: vi.fn(async () => authorization()),
      verifyJwt: vi.fn(async () =>
        payload({ scope: "openid profile tasks:read offline_access email tasks:read" })
      )
    });

    expect(result.scopes).toEqual(["tasks:read"]);
    expect(result.authInfo.scopes).toEqual(["tasks:read"]);
    expect(store.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        scopes: ["tasks:read"]
      })
    );
  });

  it("retains only scopes asserted by both the token and active provider authorization", async () => {
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization: vi.fn(async () =>
        authorization({ scopes: ["tasks:read", "preferences:read", "calendar:read"] })
      ),
      verifyJwt: vi.fn(async () => payload({ scope: "tasks:read tasks:write" }))
    });

    expect(result.scopes).toEqual(["tasks:read"]);
  });

  it("retains the least-privilege calendar read scope", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      resolveAuthorization: vi.fn(async () => authorization({ scopes: ["calendar:read"] })),
      verifyJwt: vi.fn(async () => payload({ scope: "openid calendar:read" }))
    });

    expect(result.scopes).toEqual(["calendar:read"]);
    expect(result.authInfo.scopes).toEqual(["calendar:read"]);
    expect(store.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ scopes: ["calendar:read"] })
    );
  });

  it("resolves omitted Uredan scope claims from the exact provider authorization", async () => {
    const resolveAuthorization = vi.fn(async () => ({
      ownerId,
      scopes: ["openid", "tasks:read", "offline_access", "tasks:read"]
    }));
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization,
      verifyJwt: vi.fn(async () =>
        payload({
          scope: "openid profile offline_access email",
          "urn:uredan:owner_id": undefined
        })
      )
    });

    expect(resolveAuthorization).toHaveBeenCalledWith({
      clientId: "client_123",
      ownerId
    });
    expect(result).toMatchObject({ ownerId, scopes: ["tasks:read"] });
  });

  it("derives capabilities from signed permissions for a standard WorkOS OAuth grant", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      resolveAuthorization: vi.fn(async () => ({
        ownerId,
        scopes: ["openid", "profile", "offline_access", "email"]
      })),
      verifyJwt: vi.fn(async () =>
        payload({
          scope: "openid profile offline_access email",
          permissions: ["tasks:read", "tasks:write", "unknown:permission"]
        })
      )
    });

    expect(result.scopes).toEqual(["tasks:read", "tasks:write"]);
    expect(store.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ scopes: ["tasks:read", "tasks:write"] })
    );
  });

  it("accepts the namespaced signed permission claim", async () => {
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization: vi.fn(async () => ({
        ownerId,
        scopes: ["openid", "offline_access"]
      })),
      verifyJwt: vi.fn(async () =>
        payload({
          scope: "openid offline_access",
          "urn:uredan:permissions": "calendar:read preferences:read"
        })
      )
    });

    expect(result.scopes).toEqual(["calendar:read", "preferences:read"]);
  });

  it("intersects generic and namespaced signed permission claims", async () => {
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization: vi.fn(async () => ({
        ownerId,
        scopes: ["openid", "offline_access"]
      })),
      verifyJwt: vi.fn(async () =>
        payload({
          scope: "openid offline_access",
          permissions: ["tasks:read", "tasks:write"],
          "urn:uredan:permissions": ["tasks:read", "preferences:read"]
        })
      )
    });

    expect(result.scopes).toEqual(["tasks:read"]);
  });

  it("lets signed permissions narrow an explicit provider capability grant", async () => {
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization: vi.fn(async () =>
        authorization({ scopes: ["tasks:read", "tasks:write", "tasks:delete"] })
      ),
      verifyJwt: vi.fn(async () =>
        payload({
          scope: "openid offline_access",
          permissions: ["tasks:read", "tasks:write"]
        })
      )
    });

    expect(result.scopes).toEqual(["tasks:read", "tasks:write"]);
  });

  it("admits work-source discovery only from an explicit provider capability grant", async () => {
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: grantStore(),
      resolveAuthorization: vi.fn(async () => ({
        ownerId,
        scopes: ["work-sources:read"]
      })),
      verifyJwt: vi.fn(async () => payload({ scope: "work-sources:read" }))
    });

    expect(result.scopes).toEqual(["work-sources:read"]);
  });

  it("rejects a token-only Uredan capability over a standard provider grant", async () => {
    const store = grantStore();
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: store,
        resolveAuthorization: vi.fn(async () => ({
          ownerId,
          scopes: ["openid", "profile", "offline_access", "email"]
        })),
        verifyJwt: vi.fn(async () => payload({ scope: "openid tasks:read offline_access" }))
      })
    ).rejects.toMatchObject({ reason: "provider_permission_missing" });

    expect(store.authorize).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", []],
    ["standard without openid", ["profile", "email", "offline_access"]],
    ["unknown only", ["unknown:scope"]],
    ["mixed unknown", ["openid", "unknown:scope"]]
  ])(
    "rejects a %s provider authorization without a valid capability policy",
    async (_name, scopes) => {
      await expect(
        verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
          grantStore: grantStore(),
          resolveAuthorization: vi.fn(async () => ({ ownerId, scopes })),
          verifyJwt: vi.fn(async () => payload({ scope: "openid profile offline_access email" }))
        })
      ).rejects.toMatchObject({ reason: "provider_permission_missing" });
    }
  );

  it.each([
    ["empty", []],
    ["unknown", ["unknown:permission"]],
    ["disagreeing", ["tasks:read"]]
  ])("rejects %s signed permissions for a standard OAuth grant", async (name, permissions) => {
    const claims =
      name === "disagreeing"
        ? { permissions, "urn:uredan:permissions": ["tasks:write"] }
        : { permissions };
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => ({
          ownerId,
          scopes: ["openid", "offline_access"]
        })),
        verifyJwt: vi.fn(async () => payload({ scope: "openid offline_access", ...claims }))
      })
    ).rejects.toMatchObject({ reason: "scope_mismatch" });
  });

  it("rejects a provider authorization that disagrees with the token owner claim", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => ({
          ownerId: "71de2008-c053-40c2-8543-993544f0c588",
          scopes: ["tasks:read"]
        })),
        verifyJwt: vi.fn(async () => payload({ scope: "openid offline_access" }))
      })
    ).rejects.toBeInstanceOf(McpAuthenticationError);
  });

  it("fails closed when provider authorization lookup is unavailable", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => {
          throw new McpProviderError("list-authorized-applications", 503);
        }),
        verifyJwt: vi.fn(async () => payload({ scope: "openid offline_access" }))
      })
    ).rejects.toMatchObject({
      message: "Invalid bearer token.",
      reason: "provider_authorization_failed",
      providerOperation: "list-authorized-applications",
      providerStatus: 503
    });
  });

  it.each([
    ["missing client", { client_id: undefined }],
    ["missing subject", { sub: undefined }],
    ["non-owner subject", { sub: "user_workos" }],
    ["missing session", { sid: undefined }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 1 }]
  ])("rejects JWT claims with %s", async (_name, override) => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => authorization()),
        verifyJwt: vi.fn(async () => payload(override))
      })
    ).rejects.toMatchObject({ reason: "jwt_rejected" });
  });

  it("rejects a JWT that fails cryptographic or issuer/resource verification", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        resolveAuthorization: vi.fn(async () => authorization()),
        verifyJwt: vi.fn(async () => {
          throw new Error("JWT verification failed.");
        })
      })
    ).rejects.toMatchObject({ reason: "jwt_rejected" });
  });

  it("rejects a locally revoked provider consent", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(true),
        resolveAuthorization: vi.fn(async () => authorization()),
        verifyJwt: vi.fn(async () => payload())
      })
    ).rejects.toMatchObject({ reason: "local_grant_revoked" });
  });

  it("supports deterministic mock tokens only through mock config", async () => {
    const token = createMockMcpToken(mockConfig, {
      clientId: "mock-client",
      exp: Math.floor(Date.now() / 1000) + 300,
      ownerId,
      scopes: ["tasks:read"],
      sessionId: "mock-session"
    });
    await expect(verifyMockMcpToken(token, mockConfig, grantStore())).resolves.toMatchObject({
      clientId: "mock-client",
      ownerId,
      scopes: ["tasks:read"]
    });
  });
});
