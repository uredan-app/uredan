import { z } from "zod";

import {
  GoogleCalendarProviderError,
  type GoogleCalendarListItem,
  type GoogleEventsPage,
  type ProviderFetch
} from "./contracts";
import { googleEventSchema, normalizeGoogleCalendarEvent } from "./event-normalization";
import {
  providerDisplayText,
  providerJson,
  providerRequest,
  providerResponseError
} from "./transport";

const GOOGLE_CALENDAR_API_ORIGIN = "https://www.googleapis.com";
const GOOGLE_EVENT_PAGE_LIMIT = 2_500;
const GOOGLE_CALENDAR_LIST_LIMIT = 1_000;
const GOOGLE_CALENDAR_LIST_PAGE_LIMIT = 4;

const googleCalendarListItemSchema = z
  .object({
    accessRole: z.enum(["freeBusyReader", "reader", "writer", "owner"]),
    backgroundColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .optional(),
    deleted: z.boolean().optional(),
    id: z.string().trim().min(1).max(2_048),
    primary: z.boolean().optional(),
    selected: z.boolean().optional(),
    summary: z.string().trim().min(1).max(500),
    timeZone: z.string().trim().min(1).max(100).optional()
  })
  .passthrough();
const googleCalendarListPageSchema = z
  .object({
    items: z.array(googleCalendarListItemSchema).max(10_000).optional(),
    nextPageToken: z.string().trim().min(1).max(4_096).optional()
  })
  .passthrough();
const googleEventsPageSchema = z
  .object({
    items: z.array(googleEventSchema).max(GOOGLE_EVENT_PAGE_LIMIT).optional(),
    nextPageToken: z.string().trim().min(1).max(4_096).optional(),
    nextSyncToken: z.string().trim().min(1).max(8_192).optional(),
    timeZone: z.string().trim().min(1).max(100).optional()
  })
  .passthrough();

export async function listGoogleCalendars(input: {
  accessToken: string;
  fetch?: ProviderFetch;
  requestTimeoutMilliseconds?: number;
}): Promise<readonly GoogleCalendarListItem[]> {
  const calendars: GoogleCalendarListItem[] = [];
  const seenPageTokens = new Set<string>();
  let pageToken: string | null = null;
  let pages = 0;
  do {
    if (pages >= GOOGLE_CALENDAR_LIST_PAGE_LIMIT) {
      throw new GoogleCalendarProviderError(
        "provider_response",
        "Google Calendar discovery exceeded its page limit."
      );
    }
    const url = new URL("/calendar/v3/users/me/calendarList", GOOGLE_CALENDAR_API_ORIGIN);
    url.searchParams.set("maxResults", "250");
    url.searchParams.set("showDeleted", "false");
    url.searchParams.set("showHidden", "true");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await providerRequest(
      input.fetch ?? fetch,
      url,
      { headers: { authorization: `Bearer ${input.accessToken}` } },
      input.requestTimeoutMilliseconds
    );
    if (!response.ok) await providerResponseError(response, "Google Calendar discovery");
    const parsed = googleCalendarListPageSchema.safeParse(await providerJson(response));
    if (!parsed.success) {
      throw new GoogleCalendarProviderError(
        "provider_response",
        "Google Calendar discovery returned an invalid response.",
        { cause: parsed.error }
      );
    }
    pages += 1;
    for (const calendar of parsed.data.items ?? []) {
      if (calendar.deleted) continue;
      calendars.push({
        externalId: calendar.id,
        label: providerDisplayText(calendar.summary, "Calendar"),
        accessRole: calendar.accessRole,
        selectable: calendar.accessRole !== "freeBusyReader",
        primary: calendar.primary ?? false,
        providerSelected: calendar.selected ?? false,
        ...(calendar.backgroundColor
          ? { providerColor: calendar.backgroundColor.toUpperCase() }
          : {}),
        sourceTimezone: calendar.timeZone ?? null
      });
      if (calendars.length > GOOGLE_CALENDAR_LIST_LIMIT) {
        throw new GoogleCalendarProviderError(
          "provider_response",
          "Google Calendar discovery returned too many calendars."
        );
      }
    }
    const nextPageToken = parsed.data.nextPageToken ?? null;
    if (nextPageToken && seenPageTokens.has(nextPageToken)) {
      throw new GoogleCalendarProviderError(
        "provider_response",
        "Google Calendar discovery repeated a page token."
      );
    }
    if (nextPageToken) seenPageTokens.add(nextPageToken);
    pageToken = nextPageToken;
  } while (pageToken);
  return calendars;
}

export async function listGoogleCalendarEventsPage(input: {
  accessToken: string;
  calendarExternalId: string;
  sourceCalendarTimezone: string | null;
  pageToken?: string | null;
  syncToken?: string | null;
  timeMin?: string;
  timeMax?: string;
  fetch?: ProviderFetch;
}): Promise<GoogleEventsPage> {
  if (input.syncToken && (input.timeMin || input.timeMax)) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "Incremental Google Calendar reads cannot include a bounded time window."
    );
  }
  if (!input.syncToken && (!input.timeMin || !input.timeMax)) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "A full Google Calendar read requires a bounded time window."
    );
  }
  const calendarId = encodeURIComponent(input.calendarExternalId);
  const url = new URL(`/calendar/v3/calendars/${calendarId}/events`, GOOGLE_CALENDAR_API_ORIGIN);
  url.searchParams.set("maxResults", String(GOOGLE_EVENT_PAGE_LIMIT));
  url.searchParams.set("showDeleted", "true");
  url.searchParams.set("singleEvents", "true");
  if (input.pageToken) url.searchParams.set("pageToken", input.pageToken);
  if (input.syncToken) {
    url.searchParams.set("syncToken", input.syncToken);
  } else {
    url.searchParams.set("timeMin", input.timeMin!);
    url.searchParams.set("timeMax", input.timeMax!);
  }
  const response = await providerRequest(input.fetch ?? fetch, url, {
    headers: { authorization: `Bearer ${input.accessToken}` }
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar synchronization");
  const parsed = googleEventsPageSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar synchronization returned an invalid response.",
      { cause: parsed.error }
    );
  }
  return {
    events: (parsed.data.items ?? []).flatMap((event) => {
      const normalized = normalizeGoogleCalendarEvent(
        event,
        input.sourceCalendarTimezone ?? parsed.data.timeZone ?? null
      );
      return normalized ? [normalized] : [];
    }),
    nextPageToken: parsed.data.nextPageToken ?? null,
    nextSyncToken: parsed.data.nextSyncToken ?? null
  };
}
