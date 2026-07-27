import { createHmac } from "node:crypto";

import {
  createRateLimitRepository,
  type ConsumeRateLimitInput,
  type RateLimitConsumption
} from "@nunc/db";

export interface RateLimitPolicy {
  scope: string;
  limit: number;
  windowMs: number;
}

export const rateLimitPolicies = {
  authMutation: {
    scope: "auth-mutation",
    limit: 10,
    windowMs: 60_000
  },
  taskMutation: {
    scope: "task-mutation",
    limit: 120,
    windowMs: 60_000
  },
  billingCheckout: {
    scope: "billing-checkout",
    limit: 10,
    windowMs: 10 * 60_000
  },
  billingPortal: {
    scope: "billing-portal",
    limit: 10,
    windowMs: 10 * 60_000
  },
  billingWebhook: {
    scope: "billing-webhook",
    limit: 120,
    windowMs: 60_000
  },
  accountDeletion: {
    scope: "account-deletion",
    limit: 3,
    windowMs: 60 * 60_000
  },
  subscriptionCron: {
    scope: "subscription-cron",
    limit: 10,
    windowMs: 10 * 60_000
  }
} as const satisfies Record<string, RateLimitPolicy>;

export interface RateLimitStore {
  consume(input: ConsumeRateLimitInput): Promise<RateLimitConsumption>;
}

export interface EnforceRateLimitInput {
  request: Request;
  policy: RateLimitPolicy;
  ownerId?: string;
  now?: Date;
  store?: RateLimitStore;
  secret?: string;
}

export class RateLimitExceededError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("Too many requests. Please try again later.");
    this.name = "RateLimitExceededError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class RateLimitUnavailableError extends Error {
  constructor() {
    super("Request safety checks are temporarily unavailable. Please try again later.");
    this.name = "RateLimitUnavailableError";
  }
}

function requestSource(request: Request): string {
  if (process.env.VERCEL !== "1") return "unknown";

  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const source = forwardedFor || realIp || "unknown";

  // Bound attacker-controlled header data before hashing it.
  return source.slice(0, 256);
}

function rateLimitSecret(explicitSecret?: string): string {
  const secret = explicitSecret ?? process.env.RATE_LIMIT_SECRET;
  if (!secret || secret.length < 32) {
    throw new RateLimitUnavailableError();
  }
  return secret;
}

function keyHash(scope: string, subject: string, secret: string): string {
  return createHmac("sha256", secret).update(scope).update("\0").update(subject).digest("hex");
}

function validatePolicy(policy: RateLimitPolicy): void {
  if (
    !policy.scope.trim() ||
    policy.scope.length > 100 ||
    !Number.isSafeInteger(policy.limit) ||
    policy.limit < 1 ||
    !Number.isSafeInteger(policy.windowMs) ||
    policy.windowMs < 1
  ) {
    throw new RateLimitUnavailableError();
  }
}

export async function enforceRateLimit(input: EnforceRateLimitInput): Promise<void> {
  validatePolicy(input.policy);
  const now = input.now ?? new Date();
  const secret = rateLimitSecret(input.secret);
  const subject = input.ownerId
    ? `owner:${input.ownerId}`
    : `source:${requestSource(input.request)}`;
  const hashedSubject = keyHash(input.policy.scope, subject, secret);

  let consumption: RateLimitConsumption;
  try {
    const store = input.store ?? createRateLimitRepository();
    consumption = await store.consume({
      scope: input.policy.scope,
      keyHash: hashedSubject,
      windowMs: input.policy.windowMs,
      now
    });
  } catch {
    throw new RateLimitUnavailableError();
  }

  if (consumption.requestCount > input.policy.limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((consumption.resetAt.getTime() - now.getTime()) / 1000)
    );
    throw new RateLimitExceededError(retryAfterSeconds);
  }
}
