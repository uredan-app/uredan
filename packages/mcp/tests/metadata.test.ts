import { describe, expect, it } from "vitest";

import {
  protectedResourceMetadata,
  uredanMcpAuthorizationScopes,
  uredanMcpScopes,
  uredanMcpToolOAuthScopes
} from "../src/metadata";

describe("MCP protected-resource metadata", () => {
  it("keeps Uredan permissions separate from provider-supported OAuth scopes", () => {
    expect(uredanMcpScopes).toContain("calendar:read");
    expect(uredanMcpScopes).toContain("calendar:write");
    expect(uredanMcpScopes).toContain("external-drafts:write");
    expect(uredanMcpScopes).toContain("external-issue-reviews:read");
    expect(uredanMcpScopes).toContain("external-issues:write");
    expect(uredanMcpScopes).not.toContain("offline_access");
    expect(uredanMcpAuthorizationScopes).toEqual(["openid", "offline_access"]);
    expect(uredanMcpToolOAuthScopes).toEqual(["openid"]);
    expect(uredanMcpAuthorizationScopes).toContain("offline_access");
    const supported = protectedResourceMetadata({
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
    }).scopes_supported;
    expect(supported).toEqual(["openid", "offline_access"]);
    expect(supported).not.toContain("calendar:read");
  });
});
