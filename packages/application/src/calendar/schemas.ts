import { z } from "zod";

import { dateOnlySchema, ianaTimezoneSchema } from "../schemas";

const MAX_CALENDAR_QUERY_DAYS = 28;
export const CALENDAR_PROJECTION_UTF8_BYTE_LIMIT = 2 * 1_024 * 1_024;

export const calendarProjectionEpochSchema = z
  .string()
  .max(56)
  .regex(
    /^(0|[1-9]\d{0,18}):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );

function utcDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day));
}

function inclusiveDayCount(startDate: string, endDate: string): number {
  return (utcDate(endDate).getTime() - utcDate(startDate).getTime()) / 86_400_000 + 1;
}

export const calendarEventsListInputSchema = z
  .object({
    startDate: dateOnlySchema,
    endDate: dateOnlySchema
  })
  .strict()
  .superRefine(({ startDate, endDate }, context) => {
    const days = inclusiveDayCount(startDate, endDate);
    if (days < 1 || days > MAX_CALENDAR_QUERY_DAYS) {
      context.addIssue({
        code: "custom",
        message: "A calendar event query must contain between 1 and 28 inclusive days.",
        path: ["endDate"]
      });
    }
  });

const calendarTimedIntervalSchema = z
  .object({
    kind: z.literal("timed"),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    sourceTimezone: ianaTimezoneSchema.nullable()
  })
  .strict()
  .refine(({ startsAt, endsAt }) => Date.parse(endsAt) > Date.parse(startsAt), {
    message: "A timed calendar event must end after it starts.",
    path: ["endsAt"]
  });

const calendarAllDayIntervalSchema = z
  .object({
    kind: z.literal("all_day"),
    startDate: dateOnlySchema,
    endDateExclusive: dateOnlySchema
  })
  .strict()
  .refine(({ startDate, endDateExclusive }) => utcDate(endDateExclusive) > utcDate(startDate), {
    message: "An all-day calendar event must have a later exclusive end date.",
    path: ["endDateExclusive"]
  });

export const calendarEventIntervalSchema = z.discriminatedUnion("kind", [
  calendarTimedIntervalSchema,
  calendarAllDayIntervalSchema
]);

function isSafeGoogleCalendarUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      ["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname === "/calendar/event"
    );
  } catch {
    return false;
  }
}

export const calendarExternalUrlSchema = z
  .url()
  .max(4_096)
  .refine(isSafeGoogleCalendarUrl, "Expected a supported Google Calendar event URL.");

export const calendarEventProjectionSchema = z
  .object({
    id: z.uuid(),
    provider: z.literal("google"),
    title: z.string().trim().min(1).max(500),
    visibility: z.enum(["details", "busy"]),
    interval: calendarEventIntervalSchema,
    source: z
      .object({
        calendarLabel: z.string().trim().min(1).max(500),
        accountLabel: z.string().trim().min(1).max(320).nullable(),
        availableViaAccounts: z.number().int().min(1).max(100),
        externalUrl: calendarExternalUrlSchema.nullable()
      })
      .strict(),
    stale: z.boolean(),
    lastConfirmedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .superRefine(({ title, visibility }, context) => {
    if (visibility === "busy" && title !== "Busy") {
      context.addIssue({
        code: "custom",
        message: "A redacted calendar event must use the canonical Busy title.",
        path: ["title"]
      });
    }
  });

export const calendarEventsListOutputSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    events: z.array(calendarEventProjectionSchema).max(5_000)
  })
  .strict();

export const calendarCapabilitySchemasById = {
  "calendar.events.list": {
    input: calendarEventsListInputSchema,
    output: calendarEventsListOutputSchema
  }
} as const;

export type CalendarEventsListInput = z.output<typeof calendarEventsListInputSchema>;
export type CalendarEventInterval = z.output<typeof calendarEventIntervalSchema>;
export type CalendarEventProjection = z.output<typeof calendarEventProjectionSchema>;
export type CalendarEventsListOutput = z.output<typeof calendarEventsListOutputSchema>;
export type CalendarCapabilityId = keyof typeof calendarCapabilitySchemasById;
