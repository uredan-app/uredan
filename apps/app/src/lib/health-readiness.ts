import { checkAuthReadiness } from "@uredan/auth/server";
import { checkDatabaseHealth } from "@uredan/db";

import { isMockAuthMode } from "./runtime";

/**
 * Bounded dependency readiness for operators and load balancers.
 *
 * Each dependency answers within its own timeout, and a result carries only a
 * coarse status word. Hostnames, connection strings, provider errors, migration
 * detail, and customer information are never disclosed.
 */

export const READINESS_TIMEOUT_MS = 2_500;
export const READINESS_CACHE_MS = 5_000;

export type DependencyStatus = "ok" | "skipped" | "timeout" | "unavailable";

export interface Readiness {
  status: "ok" | "unavailable";
  checks: {
    database: DependencyStatus;
    auth: DependencyStatus;
  };
}

let cached: { readiness: Readiness; expiresAt: number } | null = null;

async function bounded(check: () => Promise<DependencyStatus>): Promise<DependencyStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      check(),
      new Promise<DependencyStatus>((resolve) => {
        timer = setTimeout(() => resolve("timeout"), READINESS_TIMEOUT_MS);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function databaseStatus(): Promise<DependencyStatus> {
  try {
    await checkDatabaseHealth();
    return "ok";
  } catch {
    return "unavailable";
  }
}

async function authStatus(): Promise<DependencyStatus> {
  if (isMockAuthMode()) return "skipped";

  const readiness = await checkAuthReadiness({ timeoutMs: READINESS_TIMEOUT_MS });
  if (readiness === "ok") return "ok";
  return readiness === "unconfigured" ? "skipped" : "unavailable";
}

/**
 * A short shared result keeps an unauthenticated probe from fanning out to the
 * database and the auth provider once per request.
 */
export async function resolveReadiness(now = Date.now()): Promise<Readiness> {
  if (cached && cached.expiresAt > now) return cached.readiness;

  const [database, auth] = await Promise.all([bounded(databaseStatus), bounded(authStatus)]);
  const healthy = [database, auth].every((status) => status === "ok" || status === "skipped");
  const readiness: Readiness = {
    status: healthy ? "ok" : "unavailable",
    checks: { database, auth }
  };

  cached = { readiness, expiresAt: now + READINESS_CACHE_MS };
  return readiness;
}

export function resetReadinessCacheForTests(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("resetReadinessCacheForTests can only be called in a test process.");
  }
  cached = null;
}
