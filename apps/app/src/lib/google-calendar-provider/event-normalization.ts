import { z } from "zod";

import { GoogleCalendarProviderError, type NormalizedGoogleCalendarEvent } from "./contracts";
import { providerDisplayText } from "./transport";

const googleEventDateTimeSchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    dateTime: z.iso.datetime({ offset: true }).optional(),
    timeZone: z.string().trim().min(1).max(100).optional()
  })
  .passthrough()
  .refine((value) => Boolean(value.date) !== Boolean(value.dateTime), {
    message: "Expected exactly one Google Calendar date representation."
  });

const googleEventAttendeeSchema = z
  .object({
    responseStatus: z.enum(["needsAction", "declined", "tentative", "accepted"]),
    self: z.boolean().optional()
  })
  .passthrough();

export const googleEventSchema = z
  .object({
    attendees: z.array(googleEventAttendeeSchema).max(10_000).optional(),
    end: googleEventDateTimeSchema.optional(),
    eventType: z.string().trim().min(1).max(100).optional(),
    htmlLink: z.url().max(4_096).optional(),
    id: z.string().trim().min(1).max(2_048),
    originalStartTime: googleEventDateTimeSchema.optional(),
    recurringEventId: z.string().trim().min(1).max(2_048).optional(),
    start: googleEventDateTimeSchema.optional(),
    status: z.enum(["confirmed", "tentative", "cancelled"]).optional(),
    summary: z.string().max(500).optional(),
    transparency: z.enum(["opaque", "transparent"]).optional(),
    visibility: z.enum(["default", "public", "private", "confidential"]).optional()
  })
  .passthrough();

function safeGoogleEventUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) ||
      url.pathname !== "/calendar/event"
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function normalizedOriginalStart(event: z.output<typeof googleEventSchema>): string | null {
  return event.originalStartTime?.dateTime ?? event.originalStartTime?.date ?? null;
}

export function normalizeGoogleCalendarEvent(
  input: unknown,
  sourceCalendarTimezone: string | null
): NormalizedGoogleCalendarEvent | null {
  const parsed = googleEventSchema.safeParse(input);
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar returned an invalid event.",
      { cause: parsed.error }
    );
  }
  const event = parsed.data;
  if (
    event.status === "cancelled" ||
    event.eventType === "workingLocation" ||
    event.attendees?.some((attendee) => attendee.self && attendee.responseStatus === "declined")
  ) {
    return {
      externalEventId: event.id,
      recurringEventId: event.recurringEventId ?? null,
      originalStart: normalizedOriginalStart(event),
      status: "cancelled",
      visibility: "busy",
      availability: "busy",
      title: "Busy",
      interval: null,
      externalUrl: null
    };
  }
  if (!event.start || !event.end) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar returned an event without a complete interval."
    );
  }
  const summary = event.summary ? providerDisplayText(event.summary, "") || null : null;
  const privateEvent =
    event.visibility === "private" || event.visibility === "confidential" || !summary;
  const interval = event.start.date
    ? {
        kind: "all_day" as const,
        startDate: event.start.date,
        endDateExclusive: event.end.date!
      }
    : {
        kind: "timed" as const,
        startsAt: event.start.dateTime!,
        endsAt: event.end.dateTime!,
        sourceTimezone: event.start.timeZone ?? sourceCalendarTimezone
      };
  return {
    externalEventId: event.id,
    recurringEventId: event.recurringEventId ?? null,
    originalStart: normalizedOriginalStart(event),
    status: "active",
    visibility: privateEvent ? "busy" : "details",
    availability: event.transparency === "transparent" ? "free" : "busy",
    title: privateEvent ? "Busy" : (summary ?? "Busy"),
    interval,
    externalUrl: safeGoogleEventUrl(event.htmlLink)
  };
}
