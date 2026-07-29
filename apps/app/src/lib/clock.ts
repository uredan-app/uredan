export const TEST_NOW_HEADER = "x-uredan-test-now";

function systemNow(): Date {
  return new Date();
}

/**
 * Returns the request clock used by server-side planner decisions.
 *
 * The header override is deliberately inert outside a Vitest process so a
 * deployed request can never influence entitlement or rollover time.
 */
export function requestNow(requestHeaders?: Headers): Date {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    return systemNow();
  }

  const override = requestHeaders?.get(TEST_NOW_HEADER);
  if (!override) {
    return systemNow();
  }

  const parsed = new Date(override);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== override) {
    throw new Error(`${TEST_NOW_HEADER} must contain a valid ISO timestamp.`);
  }

  return parsed;
}
