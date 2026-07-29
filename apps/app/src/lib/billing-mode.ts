export type BillingMode = "mock" | "disabled" | "live";

type BillingEnvironment = {
  readonly NODE_ENV?: string;
  readonly UREDAN_BILLING_MODE?: string;
  readonly VERCEL_ENV?: string;
};

const billingModes = new Set<BillingMode>(["mock", "disabled", "live"]);

export function resolveBillingMode(environment: BillingEnvironment = process.env): BillingMode {
  const configuredMode = environment.UREDAN_BILLING_MODE;

  if (configuredMode && !billingModes.has(configuredMode as BillingMode)) {
    throw new Error("UREDAN_BILLING_MODE must be one of: mock, disabled, live.");
  }

  if (environment.VERCEL_ENV === "production" && configuredMode === "mock") {
    throw new Error("UREDAN_BILLING_MODE=mock is not allowed in production.");
  }

  if (configuredMode) return configuredMode as BillingMode;
  return environment.NODE_ENV === "production" ? "live" : "mock";
}
