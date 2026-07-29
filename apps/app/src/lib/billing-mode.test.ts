import { describe, expect, it } from "vitest";

import { resolveBillingMode } from "./billing-mode";

describe("billing mode resolution", () => {
  it("allows disabled billing in production", () => {
    expect(
      resolveBillingMode({
        NODE_ENV: "production",
        UREDAN_BILLING_MODE: "disabled",
        VERCEL_ENV: "production"
      })
    ).toBe("disabled");
  });

  it("continues to reject mock billing in production", () => {
    expect(() =>
      resolveBillingMode({
        NODE_ENV: "production",
        UREDAN_BILLING_MODE: "mock",
        VERCEL_ENV: "production"
      })
    ).toThrow("UREDAN_BILLING_MODE=mock is not allowed in production.");
  });

  it("keeps mock as the local default and live as the production default", () => {
    expect(
      resolveBillingMode({
        NODE_ENV: "development",
        UREDAN_BILLING_MODE: undefined,
        VERCEL_ENV: undefined
      })
    ).toBe("mock");
    expect(
      resolveBillingMode({
        NODE_ENV: "production",
        UREDAN_BILLING_MODE: undefined,
        VERCEL_ENV: "production"
      })
    ).toBe("live");
  });

  it("rejects unknown values instead of silently enabling Stripe", () => {
    expect(() =>
      resolveBillingMode({
        NODE_ENV: "production",
        UREDAN_BILLING_MODE: "later",
        VERCEL_ENV: "production"
      })
    ).toThrow("UREDAN_BILLING_MODE must be one of: mock, disabled, live.");
  });
});
