import type { ApplicationAccessRecord } from "./ports";

/** Access for a validated owner; callers still enforce authentication and scopes. */
export function alphaAccountAccess(timezone: string): ApplicationAccessRecord {
  return {
    timezone,
    canRead: true,
    canWrite: true,
    entitlementState: "active",
    entitlementReason: "alpha",
    expiresAt: null
  };
}
