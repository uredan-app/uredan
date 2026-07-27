import { z } from "zod";

const IANA_TIMEZONE_PATTERN = /^(?:UTC|[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)+)$/;

function canonicalizeIanaTimezone(value: string): string {
  return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
}

export function isIanaTimezone(value: string): boolean {
  if (!IANA_TIMEZONE_PATTERN.test(value)) return false;

  try {
    canonicalizeIanaTimezone(value);
    return true;
  } catch {
    return false;
  }
}

export const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isIanaTimezone, {
    message: "Expected a valid IANA timezone, such as Europe/Zagreb."
  })
  .transform(canonicalizeIanaTimezone);

export type IanaTimezone = z.output<typeof ianaTimezoneSchema>;
