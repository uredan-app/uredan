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

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const workosConfig: WorkosMcpConfig = {
  apiKey: "sk_test",
  appOrigin: "https://app.uredan.test",
  authKitDomain: "https://auth.uredan.test",
  authMode: "workos",
  enabled: true,
  grantHashSecret: "g".repeat(32),
  introspectionClientId: "client_introspection",
  introspectionClientSecret: "secret",
  issuer: "https://auth.uredan.test",
  jwksUrl: "https://auth.uredan.test/oauth2/jwks",
  resourceUrl: "https://app.uredan.test/mcp"
};
const mockConfig: MockMcpConfig = {
  appOrigin: "http://localhost:3000",
  authMode: "mock",
  enabled: true,
  grantHashSecret: "g".repeat(32),
  resourceUrl: "http://localhost:3000/mcp"
};

function grantStore(revoked = false): McpGrantStore {
  return {
    authorize: vi.fn(async () => ({ grantId: "grant-1", revoked }))
  };
}

function payload(overrides: JWTPayload = {}): JWTPayload {
  return {
    sub: "user_workos",
    sid: "app_consent_123",
    scope: "tasks:read tasks:write preferences:read",
    "urn:uredan:owner_id": ownerId,
    ...overrides
  };
}

function introspection(overrides = {}) {
  return {
    active: true,
    aud: "https://app.uredan.test/mcp",
    client_id: "client_123",
    exp: Math.floor(Date.now() / 1000) + 300,
    iss: "https://auth.uredan.test",
    sid: "app_consent_123",
    sub: "user_workos",
    token_type: "access_token",
    ...overrides
  };
}

describe("MCP bearer verification", () => {
  it("derives the principal only after JWT, introspection, and local grant checks", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      introspect: vi.fn(async () => introspection()),
      verifyJwt: vi.fn(async () => payload())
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

  it("resolves a missing custom owner claim from the verified WorkOS subject", async () => {
    const store = grantStore();
    const resolveOwnerId = vi.fn(async () => ownerId);
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      introspect: vi.fn(async () => introspection()),
      resolveOwnerId,
      verifyJwt: vi.fn(async () => payload({ "urn:uredan:owner_id": undefined }))
    });

    expect(resolveOwnerId).toHaveBeenCalledWith("user_workos");
    expect(result.ownerId).toBe(ownerId);
    expect(store.authorize).toHaveBeenCalledWith(expect.objectContaining({ ownerId }));
  });

  it("rejects an invalid provider owner mapping", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        introspect: vi.fn(async () => introspection()),
        resolveOwnerId: vi.fn(async () => "not-an-owner-uuid"),
        verifyJwt: vi.fn(async () => payload({ "urn:uredan:owner_id": undefined }))
      })
    ).rejects.toBeInstanceOf(McpAuthenticationError);
  });

  it("ignores standard OAuth scopes while retaining Uredan capabilities", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      introspect: vi.fn(async () => introspection()),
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

  it("retains the least-privilege calendar read scope", async () => {
    const store = grantStore();
    const result = await verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
      grantStore: store,
      introspect: vi.fn(async () => introspection()),
      verifyJwt: vi.fn(async () => payload({ scope: "openid calendar:read" }))
    });

    expect(result.scopes).toEqual(["calendar:read"]);
    expect(result.authInfo.scopes).toEqual(["calendar:read"]);
    expect(store.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ scopes: ["calendar:read"] })
    );
  });

  it("rejects a token without any Uredan capability scope", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        introspect: vi.fn(async () => introspection()),
        verifyJwt: vi.fn(async () => payload({ scope: "openid profile offline_access email" }))
      })
    ).rejects.toBeInstanceOf(McpAuthenticationError);
  });

  it.each([
    ["inactive", { active: false }],
    ["wrong issuer", { iss: "https://other.test" }],
    ["wrong audience", { aud: "https://other.test/mcp" }],
    ["wrong subject", { sub: "another_user" }],
    ["wrong session", { sid: "another_session" }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["ID token", { token_type: "id_token" }]
  ])("rejects %s introspection", async (_name, override) => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(),
        introspect: vi.fn(async () => introspection(override)),
        verifyJwt: vi.fn(async () => payload())
      })
    ).rejects.toBeInstanceOf(McpAuthenticationError);
  });

  it("rejects a locally revoked provider consent", async () => {
    await expect(
      verifyWorkosMcpToken("signed.jwt.value", workosConfig, {
        grantStore: grantStore(true),
        introspect: vi.fn(async () => introspection()),
        verifyJwt: vi.fn(async () => payload())
      })
    ).rejects.toBeInstanceOf(McpAuthenticationError);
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
