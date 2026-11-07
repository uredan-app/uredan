import { describe, expect, it } from "vitest";
import { alphaAccountAccess } from "../src/access";

describe("authenticated alpha access", () => {
  it("keeps the persisted timezone and grants access without a time or payment boundary", () => {
    expect(alphaAccountAccess("Europe/Zagreb")).toEqual({
      timezone: "Europe/Zagreb",
      canRead: true,
      canWrite: true,
      entitlementState: "active",
      entitlementReason: "alpha",
      expiresAt: null
    });
  });
});
