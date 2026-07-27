import { lt, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { rateLimits } from "../schema";

export interface ConsumeRateLimitInput {
  scope: string;
  keyHash: string;
  windowMs: number;
  now?: Date;
}

export interface RateLimitConsumption {
  requestCount: number;
  windowStartedAt: Date;
  resetAt: Date;
}

function resultRows(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;

  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: unknown[] }).rows;
  }

  return [];
}

function parseConsumption(value: unknown): RateLimitConsumption {
  if (typeof value !== "object" || value === null) {
    throw new Error("Rate limit consumption did not return a record.");
  }

  const row = value as Record<string, unknown>;
  const requestCount = Number(row.requestCount);
  const windowStartedAt = new Date(String(row.windowStartedAt));
  const resetAt = new Date(String(row.resetAt));

  if (
    !Number.isSafeInteger(requestCount) ||
    requestCount < 1 ||
    Number.isNaN(windowStartedAt.getTime()) ||
    Number.isNaN(resetAt.getTime())
  ) {
    throw new Error("Rate limit consumption returned an invalid record.");
  }

  return { requestCount, windowStartedAt, resetAt };
}

export function createRateLimitRepository(database: Database = getDb()) {
  return {
    async consume(input: ConsumeRateLimitInput): Promise<RateLimitConsumption> {
      if (!input.scope.trim() || input.scope.length > 100) {
        throw new RangeError("Rate limit scope must contain between 1 and 100 characters.");
      }
      if (!/^[a-f0-9]{64}$/.test(input.keyHash)) {
        throw new RangeError("Rate limit key hash must be a SHA-256 hexadecimal digest.");
      }
      if (!Number.isSafeInteger(input.windowMs) || input.windowMs < 1) {
        throw new RangeError("Rate limit window must be a positive integer.");
      }

      const now = input.now ?? new Date();
      const staleBefore = new Date(now.getTime() - input.windowMs);
      const resetAt = new Date(now.getTime() + input.windowMs);
      const result = await database.execute(sql`
        insert into rate_limits (
          scope,
          key_hash,
          window_started_at,
          request_count,
          expires_at,
          updated_at
        )
        values (
          ${input.scope},
          ${input.keyHash},
          ${now},
          1,
          ${resetAt},
          ${now}
        )
        on conflict (scope, key_hash) do update
        set
          window_started_at = case
            when rate_limits.window_started_at <= ${staleBefore}
              then excluded.window_started_at
            else rate_limits.window_started_at
          end,
          request_count = case
            when rate_limits.window_started_at <= ${staleBefore}
              then 1
            else rate_limits.request_count + 1
          end,
          expires_at = case
            when rate_limits.window_started_at <= ${staleBefore}
              then excluded.expires_at
            else rate_limits.expires_at
          end,
          updated_at = excluded.updated_at
        returning
          request_count as "requestCount",
          window_started_at as "windowStartedAt",
          expires_at as "resetAt"
      `);

      const consumption = parseConsumption(resultRows(result)[0]);

      // HMAC output is uniformly distributed, so this bounds cleanup overhead
      // without letting a caller choose when a sweep runs.
      if (input.keyHash.startsWith("00")) {
        await database.delete(rateLimits).where(lt(rateLimits.expiresAt, now));
      }

      return consumption;
    }
  };
}

export type RateLimitRepository = ReturnType<typeof createRateLimitRepository>;
