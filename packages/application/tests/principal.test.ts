import { describe, expect, it } from "vitest";

import { createTrustedApplicationPrincipal } from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";

function mcpPrincipal(clientId: string) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId,
    scopes: ["tasks:read"]
  });
}

describe("application principal", () => {
  it("accepts provider client identifiers at the 512-character storage boundary", () => {
    const clientId = "c".repeat(512);

    expect(mcpPrincipal(clientId).clientId).toBe(clientId);
  });

  it("rejects provider client identifiers beyond the storage boundary", () => {
    expect(() => mcpPrincipal("c".repeat(513))).toThrow();
  });
});
