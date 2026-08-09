import { describe, expect, it } from "vitest";

import { protectedResourceMetadata, uredanMcpScopes } from "../src/metadata";

describe("MCP protected-resource metadata", () => {
  it("advertises the provider-neutral calendar read scope", () => {
    expect(uredanMcpScopes).toContain("calendar:read");
    expect(
      protectedResourceMetadata({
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
      }).scopes_supported
    ).toContain("calendar:read");
  });
});
