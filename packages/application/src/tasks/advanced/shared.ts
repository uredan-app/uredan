import { z } from "zod";

import { dateOnlySchema } from "../schemas";

export { dateOnlySchema };

export const advancedEntityIdSchema = z.uuid();
export const entityVersionSchema = z.number().int().positive();
export const idempotencyKeySchema = z.string().trim().min(16).max(200);
export const normalizedTaskTitleSchema = z.string().trim().min(1).max(500);
export const normalizedShortNameSchema = z.string().trim().min(1).max(100);
export const localTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected a local time in HH:mm format.");
export const instantSchema = z.string().datetime({ offset: true });

// Semantic IANA support is decided by the timezone adapter. The domain keeps
// the identifier explicit and rejects values that cannot be IANA-style names.
export const timeZoneIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(
    /^(?:UTC|[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)+)$/,
    "Expected an IANA timezone identifier."
  );

export const advancedDomainErrorCodeSchema = z.enum([
  "CONFLICT",
  "DUPLICATE",
  "INVALID_INPUT",
  "INVALID_STATE",
  "LIMIT_REACHED",
  "NOT_FOUND",
  "REPLAY_CONFLICT",
  "UNAVAILABLE",
  "UNSUPPORTED"
]);

export type AdvancedDomainErrorCode = z.output<typeof advancedDomainErrorCodeSchema>;

export type AdvancedDomainError = Readonly<{
  code: AdvancedDomainErrorCode;
  message: string;
  details?: Readonly<Record<string, unknown>>;
}>;

export type AdvancedDomainResult<T> =
  Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: AdvancedDomainError }>;

export function domainSuccess<T>(value: T): AdvancedDomainResult<T> {
  return { ok: true, value };
}

export function domainFailure(
  code: AdvancedDomainErrorCode,
  message: string,
  details?: Readonly<Record<string, unknown>>
): AdvancedDomainResult<never> {
  return {
    ok: false,
    error: details ? { code, message, details } : { code, message }
  };
}

export function normalizePersonalName(value: string): string {
  return value.trim().normalize("NFKC").toLocaleLowerCase("en-US");
}

export function uniqueValues<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}

export function compareInstants(left: string, right: string): number {
  const leftTime = Date.parse(instantSchema.parse(left));
  const rightTime = Date.parse(instantSchema.parse(right));
  return Math.sign(leftTime - rightTime);
}

export function addDateOnlyDays(value: string, days: number): string {
  const parsed = dateOnlySchema.parse(value);
  const [year, month, day] = parsed.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + days));
  return [
    date.getUTCFullYear().toString().padStart(4, "0"),
    (date.getUTCMonth() + 1).toString().padStart(2, "0"),
    date.getUTCDate().toString().padStart(2, "0")
  ].join("-");
}

export function daysBetweenDateOnly(left: string, right: string): number {
  const leftDate = dateOnlySchema.parse(left);
  const rightDate = dateOnlySchema.parse(right);
  const [leftYear, leftMonth, leftDay] = leftDate.split("-").map(Number);
  const [rightYear, rightMonth, rightDay] = rightDate.split("-").map(Number);
  return Math.round(
    (Date.UTC(rightYear!, rightMonth! - 1, rightDay!) -
      Date.UTC(leftYear!, leftMonth! - 1, leftDay!)) /
      86_400_000
  );
}

export function compareDateOnly(left: string, right: string): number {
  return dateOnlySchema.parse(left).localeCompare(dateOnlySchema.parse(right));
}
