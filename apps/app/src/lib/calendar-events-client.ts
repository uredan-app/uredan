import type { DayTimelineEvent } from "@uredan/ui";
import { addDays, format, parseISO } from "date-fns";
import { z } from "zod";

import { dateInTimeZone } from "./zoned-date";

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const safeDisplayTextSchema = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      ![...value].some((character) => {
        const codePoint = character.codePointAt(0)!;
        return (
          codePoint <= 0x1f ||
          (codePoint >= 0x7f && codePoint <= 0x9f) ||
          codePoint === 0x200b ||
          codePoint === 0x200e ||
          codePoint === 0x200f ||
          (codePoint >= 0x202a && codePoint <= 0x202e) ||
          (codePoint >= 0x2060 && codePoint <= 0x206f)
        );
      }),
    "Unsafe display text"
  );
const isoInstantSchema = z
  .string()
  .max(64)
  .refine((value) => /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)));
const timedIntervalSchema = z
  .object({
    kind: z.literal("timed"),
    startsAt: isoInstantSchema,
    endsAt: isoInstantSchema,
    sourceTimezone: safeDisplayTextSchema.max(100).nullable()
  })
  .strict()
  .refine((interval) => Date.parse(interval.startsAt) < Date.parse(interval.endsAt), {
    message: "Calendar event end must follow start"
  });
const allDayIntervalSchema = z
  .object({
    kind: z.literal("all_day"),
    startDate: dateOnlySchema,
    endDateExclusive: dateOnlySchema
  })
  .strict()
  .refine((interval) => interval.startDate < interval.endDateExclusive, {
    message: "All-day calendar event end must follow start"
  });
const projectionSchema = z
  .object({
    id: z.string().uuid(),
    provider: z.literal("google"),
    title: safeDisplayTextSchema,
    visibility: z.enum(["details", "busy"]),
    availability: z.enum(["busy", "free"]).default("busy"),
    plannerDisposition: z.enum(["visible", "dismissed", "task_created"]).default("visible"),
    interval: z.discriminatedUnion("kind", [timedIntervalSchema, allDayIntervalSchema]),
    source: z
      .object({
        calendarLabel: safeDisplayTextSchema,
        calendarColor: z.string().regex(/^#[0-9A-F]{6}$/),
        accountLabel: safeDisplayTextSchema.nullable(),
        availableViaAccounts: z.number().int().min(1).max(100),
        externalUrl: z.string().max(4_096).nullable()
      })
      .strict(),
    stale: z.boolean(),
    lastConfirmedAt: isoInstantSchema
  })
  .strict();
const eventsEnvelopeSchema = z.object({ events: z.array(projectionSchema).max(10_000) }).strict();
export const calendarProjectionEpochSchema = z
  .string()
  .max(56)
  .regex(
    /^(0|[1-9]\d{0,18}):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
const responseSchema = eventsEnvelopeSchema
  .extend({ projectionEpoch: calendarProjectionEpochSchema })
  .strict();

export type CalendarEventProjection = z.infer<typeof projectionSchema>;

export function parseCalendarEventsResponse(value: unknown): CalendarEventProjection[] {
  const events = eventsEnvelopeSchema.parse(value).events;
  if (new Set(events.map((event) => event.id)).size !== events.length) {
    throw new TypeError("Duplicate calendar event projection.");
  }
  return events;
}

export function parseCalendarEventsListResponse(value: unknown): {
  projectionEpoch: string;
  events: CalendarEventProjection[];
} {
  const parsed = responseSchema.parse(value);
  return {
    projectionEpoch: parsed.projectionEpoch,
    events: parseCalendarEventsResponse({ events: parsed.events })
  };
}

export function safeGoogleCalendarEventUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const acceptedHost =
      url.hostname === "calendar.google.com" || url.hostname === "www.google.com";
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !acceptedHost ||
      url.pathname !== "/calendar/event"
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function nextDate(date: string): string {
  return format(addDays(parseISO(date), 1), "yyyy-MM-dd");
}

function startOfDateInTimeZone(date: string, timeZone: string): number {
  const reference = Date.parse(`${date}T12:00:00.000Z`);
  let lower = reference - 48 * 60 * 60 * 1_000;
  let upper = reference + 48 * 60 * 60 * 1_000;
  while (lower < upper) {
    const midpoint = Math.floor((lower + upper) / 2);
    if (dateInTimeZone(new Date(midpoint), timeZone) < date) lower = midpoint + 1;
    else upper = midpoint;
  }
  if (dateInTimeZone(new Date(lower), timeZone) !== date) {
    throw new RangeError(`Unable to resolve ${date} in ${timeZone}.`);
  }
  return lower;
}

function wallClockMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(instant));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(values.hour);
  const minute = Number(values.minute);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new RangeError(`Unable to resolve a wall clock time in ${timeZone}.`);
  }
  return hour * 60 + minute;
}

function staleLabel(lastConfirmedAt: string, timeZone: string): string {
  try {
    return `Last confirmed ${new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone
    }).format(new Date(lastConfirmedAt))}`;
  } catch {
    return "Last confirmed event";
  }
}

export function calendarEventsForDate(
  events: CalendarEventProjection[],
  selectedDate: string,
  timeZone: string,
  options: { forceStale?: boolean } = {}
): DayTimelineEvent[] {
  const dayStart = startOfDateInTimeZone(selectedDate, timeZone);
  const dayEnd = startOfDateInTimeZone(nextDate(selectedDate), timeZone);
  const result: DayTimelineEvent[] = [];

  for (const event of events) {
    const stale = event.stale || options.forceStale === true;
    const base = {
      id: event.id,
      title: event.visibility === "busy" ? "Busy" : event.title,
      availability: event.availability,
      plannerDisposition: event.plannerDisposition,
      providerLabel: "Google Calendar",
      calendarLabel: event.source.calendarLabel,
      calendarColor: event.source.calendarColor,
      accountLabel: event.source.accountLabel,
      sourceCount: event.source.availableViaAccounts,
      externalHref: safeGoogleCalendarEventUrl(event.source.externalUrl),
      stale,
      staleLabel: stale ? staleLabel(event.lastConfirmedAt, timeZone) : null
    };
    if (event.interval.kind === "all_day") {
      if (
        selectedDate < event.interval.startDate ||
        selectedDate >= event.interval.endDateExclusive
      ) {
        continue;
      }
      result.push({
        ...base,
        kind: "all-day",
        continuesBefore: selectedDate > event.interval.startDate,
        continuesAfter: nextDate(selectedDate) < event.interval.endDateExclusive
      });
      continue;
    }

    const eventStart = Date.parse(event.interval.startsAt);
    const eventEnd = Date.parse(event.interval.endsAt);
    if (eventEnd <= dayStart || eventStart >= dayEnd) continue;
    const clippedStart = Math.max(dayStart, eventStart);
    const clippedEnd = Math.min(dayEnd, eventEnd);
    const startMinutes = eventStart <= dayStart ? 0 : wallClockMinutes(clippedStart, timeZone);
    let endMinutes = eventEnd >= dayEnd ? 1_440 : wallClockMinutes(clippedEnd, timeZone);
    if (endMinutes <= startMinutes) {
      endMinutes = Math.min(
        1_440,
        startMinutes + Math.max(1, Math.round((clippedEnd - clippedStart) / 60_000))
      );
    }
    result.push({
      ...base,
      kind: "timed",
      startMinutes,
      endMinutes,
      continuesBefore: eventStart < dayStart,
      continuesAfter: eventEnd > dayEnd
    });
  }

  return result.toSorted((left, right) => {
    if (left.kind !== right.kind) return left.kind === "all-day" ? -1 : 1;
    if (left.kind === "timed" && right.kind === "timed") {
      return left.startMinutes - right.startMinutes || left.id.localeCompare(right.id);
    }
    return left.id.localeCompare(right.id);
  });
}
