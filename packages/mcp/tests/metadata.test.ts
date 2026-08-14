import { describe, expect, it } from "vitest";

import {
  protectedResourceMetadata,
  uredanMcpAuthorizationScopes,
  uredanMcpScopes
} from "../src/metadata";

describe("MCP protected-resource metadata", () => {
  it("advertises the provider-neutral calendar scopes", () => {
    expect(uredanMcpScopes).toContain("calendar:read");
    expect(uredanMcpScopes).toContain("calendar:write");
    expect(uredanMcpScopes).not.toContain("offline_access");
    expect(uredanMcpAuthorizationScopes).toContain("offline_access");
    const supported = protectedResourceMetadata({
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
    }).scopes_supported;
    expect(supported).toContain("calendar:read");
    expect(supported).toContain("calendar:write");
    expect(supported).toContain("offline_access");
  });
});
