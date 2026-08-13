import { z } from "zod";

import type { CalendarProviderIdentityHash } from "./core";

const providerIdentityHashSchema = z
  .object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    keyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
  })
  .strict();

export function normalizeProviderIdentityHashes(
  values: readonly CalendarProviderIdentityHash[]
): CalendarProviderIdentityHash[] {
  const parsed = z.array(providerIdentityHashSchema).min(1).max(8).parse(values);
  if (
    new Set(parsed.map(({ hash }) => hash)).size !== parsed.length ||
    new Set(parsed.map(({ keyVersion }) => keyVersion)).size !== parsed.length
  ) {
    throw new RangeError("Calendar provider identity candidates must be unique.");
  }
  return parsed;
}

export function normalizeScopes(scopes: readonly string[]): string[] {
  const normalized = [...new Set(scopes.map((scope) => scope.trim()))].sort();
  if (
    normalized.length < 1 ||
    normalized.length > 16 ||
    normalized.some((scope) => scope.length < 1 || scope.length > 256)
  ) {
    throw new RangeError("Calendar scopes are not valid.");
  }
  return normalized;
}
