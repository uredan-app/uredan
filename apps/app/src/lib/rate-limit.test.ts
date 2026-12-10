import { afterEach, describe, expect, it, vi } from "vitest";

import {
  enforceRateLimit,
  rateLimitPolicies,
  RateLimitExceededError,
  RateLimitUnavailableError,
  type RateLimitPolicy,
  type RateLimitStore
} from "./rate-limit";

const policy: RateLimitPolicy = {
  scope: "test-mutation",
  limit: 2,
  windowMs: 60_000
};
const secret = "test-rate-limit-secret-with-at-least-32-characters";
const previousVercel = process.env.VERCEL;

afterEach(() => {
  if (previousVercel === undefined) {
    delete process.env.VERCEL;
  } else {
    process.env.VERCEL = previousVercel;
  }
});

function createMemoryStore(): RateLimitStore {
  const windows = new Map<string, { requestCount: number; windowStartedAt: Date; resetAt: Date }>();

  return {
    async consume(input) {
      const key = `${input.scope}:${input.keyHash}`;
      const now = input.now ?? new Date();
      const current = windows.get(key);
      const reset = !current || current.windowStartedAt.getTime() <= now.getTime() - input.windowMs;
      const value = reset
        ? {
            requestCount: 1,
            windowStartedAt: now,
            resetAt: new Date(now.getTime() + input.windowMs)
          }
        : {
            ...current,
            requestCount: current.requestCount + 1
          };
      windows.set(key, value);
      return value;
    }
  };
}

function request(source = "203.0.113.10"): Request {
  return new Request("https://app.uredan.example/api/test", {
    headers: { "x-forwarded-for": source }
  });
}

describe("enforceRateLimit", () => {
  it("keeps Gmail account and provider-draft buckets independent from Calendar", () => {
    expect(rateLimitPolicies.gmailAuthorization).toMatchObject({
      limit: rateLimitPolicies.calendarAuthorization.limit,
      windowMs: rateLimitPolicies.calendarAuthorization.windowMs
    });
    expect(rateLimitPolicies.gmailRead).toMatchObject({
      limit: rateLimitPolicies.calendarRead.limit,
      windowMs: rateLimitPolicies.calendarRead.windowMs
    });
    expect(rateLimitPolicies.gmailMutation).toMatchObject({
      limit: rateLimitPolicies.calendarMutation.limit,
      windowMs: rateLimitPolicies.calendarMutation.windowMs
    });
    expect(rateLimitPolicies.externalDraftMutation).toMatchObject({
      limit: rateLimitPolicies.gmailMutation.limit,
      windowMs: rateLimitPolicies.gmailMutation.windowMs
    });
    expect(
      new Set([
        rateLimitPolicies.gmailAuthorization.scope,
        rateLimitPolicies.gmailRead.scope,
        rateLimitPolicies.gmailMutation.scope,
        rateLimitPolicies.externalDraftMutation.scope,
        rateLimitPolicies.calendarAuthorization.scope,
        rateLimitPolicies.calendarRead.scope,
        rateLimitPolicies.calendarMutation.scope
      ]).size
    ).toBe(7);
  });

  it("allows requests through the configured limit without persisting a raw owner ID", async () => {
    const consume = vi.fn<RateLimitStore["consume"]>(async (input) => ({
      requestCount: 1,
      windowStartedAt: input.now ?? new Date(),
      resetAt: new Date((input.now ?? new Date()).getTime() + input.windowMs)
    }));
    const store = { consume };

    await enforceRateLimit({
      request: request(),
      ownerId: "sensitive-owner-id",
      policy,
      secret,
      store
    });

    const input = consume.mock.calls[0]?.[0];
    expect(input?.scope).toBe("test-mutation");
    expect(input?.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(input?.keyHash).not.toContain("sensitive-owner-id");
  });

  it("isolates owner allowances by a bounded secondary subject without storing it", async () => {
    const consume = vi.fn<RateLimitStore["consume"]>(async (input) => ({
      requestCount: 1,
      windowStartedAt: input.now ?? new Date(),
      resetAt: new Date((input.now ?? new Date()).getTime() + input.windowMs)
    }));

    await enforceRateLimit({
      request: request(),
      ownerId: "owner-1",
      subjectSuffix: "provider-client-a",
      policy,
      secret,
      store: { consume }
    });
    await enforceRateLimit({
      request: request(),
      ownerId: "owner-1",
      subjectSuffix: "provider-client-b",
      policy,
      secret,
      store: { consume }
    });

    const first = consume.mock.calls[0]?.[0].keyHash;
    const second = consume.mock.calls[1]?.[0].keyHash;
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain("provider-client-a");
  });

  it("fails closed for an invalid secondary subject", async () => {
    const store: RateLimitStore = { consume: vi.fn() };

    await expect(
      enforceRateLimit({
        request: request(),
        subjectSuffix: "provider-client-without-owner",
        policy,
        secret,
        store
      })
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(store.consume).not.toHaveBeenCalled();
  });

  it("hashes a Vercel-trusted request source before storage", async () => {
    process.env.VERCEL = "1";
    const consume = vi.fn<RateLimitStore["consume"]>(async (input) => ({
      requestCount: 1,
      windowStartedAt: input.now ?? new Date(),
      resetAt: new Date((input.now ?? new Date()).getTime() + input.windowMs)
    }));

    await enforceRateLimit({
      request: request("203.0.113.42"),
      policy,
      secret,
      store: { consume }
    });

    const input = consume.mock.calls[0]?.[0];
    expect(input?.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(input?.keyHash).not.toContain("203.0.113.42");
  });

  it("rejects the first request beyond the limit with the remaining window", async () => {
    const store = createMemoryStore();
    const now = new Date("2026-07-27T10:00:00.000Z");
    const input = {
      request: request(),
      ownerId: "owner-1",
      policy,
      secret,
      store,
      now
    };

    await enforceRateLimit(input);
    await enforceRateLimit(input);

    const exhausted = enforceRateLimit(input);
    await expect(exhausted).rejects.toBeInstanceOf(RateLimitExceededError);
    await expect(exhausted).rejects.toMatchObject({ retryAfterSeconds: 60 });
  });

  it("starts a new allowance after the fixed window resets", async () => {
    const store = createMemoryStore();
    const initial = new Date("2026-07-27T10:00:00.000Z");
    const base = {
      request: request(),
      ownerId: "owner-1",
      policy,
      secret,
      store
    };

    await enforceRateLimit({ ...base, now: initial });
    await enforceRateLimit({ ...base, now: initial });
    await expect(enforceRateLimit({ ...base, now: initial })).rejects.toBeInstanceOf(
      RateLimitExceededError
    );

    await expect(
      enforceRateLimit({
        ...base,
        now: new Date(initial.getTime() + policy.windowMs)
      })
    ).resolves.toBeUndefined();
  });

  it("admits 240 costly pulls per owner each minute, apart from uploads (ADR 0057 B3)", async () => {
    const pullPolicy = rateLimitPolicies.taskSyncPull;
    expect(pullPolicy).toEqual({ scope: "task-sync-pull", limit: 240, windowMs: 60_000 });
    expect(pullPolicy.scope).not.toBe(rateLimitPolicies.taskMutation.scope);
    // The steadiest adaptive cadence (one 15-second poll) is far inside the allowance.
    expect(60_000 / 15_000).toBeLessThan(pullPolicy.limit / 10);

    const store = createMemoryStore();
    const now = new Date("2026-07-27T10:00:00.000Z");
    const pull = (ownerId: string, at = now) =>
      enforceRateLimit({ request: request(), ownerId, policy: pullPolicy, secret, store, now: at });
    for (let index = 0; index < pullPolicy.limit; index += 1) await pull("owner-1");

    const exhausted = pull("owner-1", new Date(now.getTime() + 15_000));
    await expect(exhausted).rejects.toBeInstanceOf(RateLimitExceededError);
    await expect(exhausted).rejects.toMatchObject({ retryAfterSeconds: 45 });
    // Another owner and the upload allowance are separate buckets.
    await expect(pull("owner-2")).resolves.toBeUndefined();
    await expect(
      enforceRateLimit({
        request: request(),
        ownerId: "owner-1",
        policy: rateLimitPolicies.taskMutation,
        secret,
        store,
        now
      })
    ).resolves.toBeUndefined();
    await expect(pull("owner-1", new Date(now.getTime() + 60_000))).resolves.toBeUndefined();
  });

  it("fails closed when the database store is unavailable", async () => {
    const store: RateLimitStore = {
      consume: vi.fn().mockRejectedValue(new Error("database unavailable"))
    };

    await expect(
      enforceRateLimit({
        request: request(),
        policy,
        secret,
        store
      })
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });

  it("fails closed before storage when the HMAC secret is missing or too short", async () => {
    const store: RateLimitStore = {
      consume: vi.fn()
    };

    await expect(
      enforceRateLimit({
        request: request(),
        policy,
        secret: "too-short",
        store
      })
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(store.consume).not.toHaveBeenCalled();
  });
});
