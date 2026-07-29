import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
// Stable cryptographic domain separator: changing it would invalidate active
// offline sync sessions during the rebrand rollout.
const TOKEN_SCOPE = "nunc:planner-sync-session:v1";

export class PlannerSyncScopeUnavailableError extends Error {
  constructor() {
    super("Planner synchronization safety checks are temporarily unavailable.");
    this.name = "PlannerSyncScopeUnavailableError";
  }
}

function scopeSecret(explicitSecret?: string): string {
  const secret = explicitSecret ?? process.env.RATE_LIMIT_SECRET;
  if (!secret || secret.length < 32) {
    throw new PlannerSyncScopeUnavailableError();
  }
  return secret;
}

export function createPlannerSyncScopeToken(
  ownerId: string,
  sessionId: string,
  secret?: string
): string {
  return createHmac("sha256", scopeSecret(secret))
    .update(TOKEN_SCOPE)
    .update("\0")
    .update(ownerId)
    .update("\0")
    .update(sessionId)
    .digest("hex");
}

export function validPlannerSyncScopeToken(
  ownerId: string,
  sessionId: string,
  token: string,
  secret?: string
): boolean {
  if (!TOKEN_PATTERN.test(token)) return false;
  const expected = Buffer.from(createPlannerSyncScopeToken(ownerId, sessionId, secret), "hex");
  const supplied = Buffer.from(token, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
