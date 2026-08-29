import { describe, expect, it } from "vitest";

import { isMcpOwnerInRollout, resolveMcpConfig } from "../src/config";

const base = {
  NEXT_PUBLIC_APP_URL: "https://app.uredan.test",
  UREDAN_MCP_RESOURCE_URL: "https://app.uredan.test/mcp",
  RATE_LIMIT_SECRET: "r".repeat(32)
};

describe("resolveMcpConfig", () => {
  it("keeps MCP disabled without requiring provider credentials", () => {
    expect(
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "false",
        UREDAN_MCP_AUTH_MODE: "workos"
      })
    ).toEqual({
      appOrigin: "https://app.uredan.test",
      authMode: "disabled",
      enabled: false,
      resourceUrl: "https://app.uredan.test/mcp"
    });
  });

  it("permits deterministic mock auth only outside deployments", () => {
    expect(
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock"
      })
    ).toMatchObject({ authMode: "mock", enabled: true });
    expect(() =>
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        VERCEL_ENV: "preview"
      })
    ).toThrow("Mock MCP authentication is not allowed in deployed environments.");
  });

  it("treats NODE_ENV=production as deployed outside Vercel", () => {
    expect(() =>
      resolveMcpConfig({
        ...base,
        NODE_ENV: "production",
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock"
      })
    ).toThrow("Production MCP must use WorkOS authentication.");

    expect(() =>
      resolveMcpConfig({
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        NODE_ENV: "production",
        UREDAN_MCP_ENABLED: "false"
      })
    ).toThrow("Deployed UREDAN_MCP_RESOURCE_URL must use HTTPS.");
  });

  it("requires exact same-origin /mcp resource configuration", () => {
    expect(() =>
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        UREDAN_MCP_RESOURCE_URL: "https://other.uredan.test/mcp"
      })
    ).toThrow("UREDAN_MCP_RESOURCE_URL must use NEXT_PUBLIC_APP_URL origin.");
    expect(() =>
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "mock",
        UREDAN_MCP_RESOURCE_URL: "https://app.uredan.test/api/mcp"
      })
    ).toThrow("UREDAN_MCP_RESOURCE_URL must be the exact absolute /mcp URL.");
  });

  it("fails closed on partial WorkOS configuration", () => {
    expect(() =>
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "workos",
        WORKOS_AUTHKIT_DOMAIN: "https://auth.uredan.test"
      })
    ).toThrow("WORKOS_API_KEY");
  });

  it("resolves isolated WorkOS endpoints and credentials", () => {
    expect(
      resolveMcpConfig({
        ...base,
        UREDAN_MCP_ENABLED: "true",
        UREDAN_MCP_AUTH_MODE: "workos",
        WORKOS_API_KEY: "sk_test",
        WORKOS_AUTHKIT_DOMAIN: "https://auth.uredan.test"
      })
    ).toMatchObject({
      authKitDomain: "https://auth.uredan.test",
      issuer: "https://auth.uredan.test",
      jwksUrl: "https://auth.uredan.test/oauth2/jwks",
      resourceUrl: "https://app.uredan.test/mcp"
    });
  });

  it("requires and enforces a protected owner cohort in production", () => {
    const allowedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const otherOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const production = {
      ...base,
      VERCEL_ENV: "production",
      UREDAN_MCP_ENABLED: "true",
      UREDAN_MCP_AUTH_MODE: "workos",
      WORKOS_API_KEY: "sk_test",
      WORKOS_AUTHKIT_DOMAIN: "https://auth.uredan.test"
    };

    expect(() => resolveMcpConfig(production)).toThrow(
      "Production MCP requires an explicit protected owner rollout cohort."
    );

    const config = resolveMcpConfig({
      ...production,
      UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: allowedOwnerId
    });
    if (!config.enabled) throw new Error("Expected MCP to be enabled.");
    expect(config.rolloutOwnerIds).toEqual([allowedOwnerId]);
    expect(isMcpOwnerInRollout(config, allowedOwnerId)).toBe(true);
    expect(isMcpOwnerInRollout(config, otherOwnerId)).toBe(false);
  });

  it("intersects dedicated and Google verification cohorts and fails closed when disjoint", () => {
    const sharedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const mcpOnlyOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const googleOnlyOwnerId = "f8fb94c1-72d6-4506-a67d-7041f5be0cf9";
    const production = {
      ...base,
      VERCEL_ENV: "production",
      UREDAN_MCP_ENABLED: "true",
      UREDAN_MCP_AUTH_MODE: "workos",
      WORKOS_API_KEY: "sk_test",
      WORKOS_AUTHKIT_DOMAIN: "https://auth.uredan.test"
    };

    const config = resolveMcpConfig({
      ...production,
      UREDAN_MCP_ROLLOUT_OWNER_IDS: `${sharedOwnerId},${mcpOnlyOwnerId}`,
      UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: `${sharedOwnerId},${googleOnlyOwnerId}`
    });
    if (!config.enabled) throw new Error("Expected MCP to be enabled.");
    expect(config.rolloutOwnerIds).toEqual([sharedOwnerId]);

    expect(() =>
      resolveMcpConfig({
        ...production,
        UREDAN_MCP_ROLLOUT_OWNER_IDS: mcpOnlyOwnerId,
        UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: googleOnlyOwnerId
      })
    ).toThrow("Production MCP requires an explicit protected owner rollout cohort.");
  });
});
