/**
 * The build that produced this bundle. `next.config.ts` inlines it from the
 * Vercel deployment ID, falling back to the commit SHA, then `local`.
 */
export const SERVICE_WORKER_BUILD_ID: string = process.env.uredanServiceWorkerBuildId || "local";

export const SERVICE_WORKER_BUILD_HEADER = "x-uredan-build";
export const NAVIGATION_RECOVERED_MESSAGE = "uredan:navigation-recovered";
export const NAVIGATION_STATUS_MESSAGE = "uredan:navigation-status";
export const NAVIGATION_PROBE_MESSAGE = "uredan:navigation-probe";

const BUILD_ID_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;

export function isServiceWorkerBuildId(value: string | null | undefined): value is string {
  return typeof value === "string" && BUILD_ID_PATTERN.test(value);
}

export function serviceWorkerScriptUrl(buildId: string): string {
  return `/sw.js?build=${encodeURIComponent(buildId)}`;
}

/** Reads the build a registered worker was installed for, or null for a legacy worker. */
export function serviceWorkerBuildFromScriptUrl(
  scriptUrl: string | null | undefined
): string | null {
  if (!scriptUrl) return null;
  try {
    const build = new URL(scriptUrl, "https://uredan.invalid").searchParams.get("build");
    return isServiceWorkerBuildId(build) ? build : null;
  } catch {
    return null;
  }
}
