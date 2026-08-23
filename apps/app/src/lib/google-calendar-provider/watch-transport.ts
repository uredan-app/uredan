import { z } from "zod";

import {
  GoogleCalendarProviderError,
  type GoogleCalendarWatchChannel,
  type ProviderFetch
} from "./contracts";
import { equalTokenValue, providerJson, providerRequest, providerResponseError } from "./transport";

const GOOGLE_CALENDAR_API_ORIGIN = "https://www.googleapis.com";
const googleWatchResponseSchema = z
  .object({
    expiration: z
      .string()
      .regex(/^\d{10,17}$/)
      .optional(),
    id: z.string().uuid(),
    resourceId: z.string().trim().min(1).max(1_024),
    resourceUri: z.url().max(4_096),
    token: z.string().trim().min(1).max(256).optional()
  })
  .passthrough();

function expectedGoogleEventsResourcePath(calendarExternalId: string): string {
  return `/calendar/v3/calendars/${encodeURIComponent(calendarExternalId)}/events`;
}

function isExpectedGoogleEventsResourceUri(resourceUri: URL, calendarExternalId: string): boolean {
  const prefix = "/calendar/v3/calendars/";
  const suffix = "/events";
  const queryEntries = [...resourceUri.searchParams.entries()];
  const hasExpectedQuery =
    queryEntries.length === 0 ||
    (queryEntries.length === 1 &&
      queryEntries[0]?.[0] === "alt" &&
      queryEntries[0]?.[1] === "json");
  if (
    resourceUri.origin !== GOOGLE_CALENDAR_API_ORIGIN ||
    resourceUri.username ||
    resourceUri.password ||
    !hasExpectedQuery ||
    resourceUri.hash ||
    !resourceUri.pathname.startsWith(prefix) ||
    !resourceUri.pathname.endsWith(suffix)
  ) {
    return false;
  }
  const encodedSegment = resourceUri.pathname.slice(prefix.length, -suffix.length);
  if (!encodedSegment || encodedSegment.includes("/")) return false;
  try {
    return decodeURIComponent(encodedSegment) === calendarExternalId;
  } catch {
    return false;
  }
}

export async function createGoogleCalendarWatch(input: {
  accessToken: string;
  calendarExternalId: string;
  channelId: string;
  channelToken: string;
  webhookUrl: string;
  ttlSeconds?: number;
  fetch?: ProviderFetch;
}): Promise<GoogleCalendarWatchChannel> {
  if (!z.string().uuid().safeParse(input.channelId).success) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The watch channel ID is invalid."
    );
  }
  if (!input.channelToken || input.channelToken.length > 256) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The watch channel token is invalid."
    );
  }
  const webhook = new URL(input.webhookUrl);
  if (webhook.protocol !== "https:" || webhook.username || webhook.password || webhook.hash) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The Google Calendar webhook URL is invalid."
    );
  }
  const path = expectedGoogleEventsResourcePath(input.calendarExternalId);
  const url = new URL(`${path}/watch`, GOOGLE_CALENDAR_API_ORIGIN);
  const ttlSeconds = input.ttlSeconds ?? 6 * 24 * 60 * 60;
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 7 * 24 * 60 * 60) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The watch channel lifetime is invalid."
    );
  }
  const response = await providerRequest(input.fetch ?? fetch, url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.accessToken}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      id: input.channelId,
      type: "web_hook",
      address: webhook.toString(),
      token: input.channelToken,
      params: { ttl: String(ttlSeconds) }
    })
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar watch creation");
  const parsed = googleWatchResponseSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar watch creation returned an invalid response.",
      { cause: parsed.error }
    );
  }
  let resourceUri: URL;
  try {
    resourceUri = new URL(parsed.data.resourceUri);
  } catch (error) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar watch creation returned an invalid resource.",
      { cause: error }
    );
  }
  if (
    parsed.data.id !== input.channelId ||
    (parsed.data.token !== undefined && parsed.data.token !== input.channelToken) ||
    !isExpectedGoogleEventsResourceUri(resourceUri, input.calendarExternalId)
  ) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar watch creation returned an unexpected channel."
    );
  }
  const expiration = parsed.data.expiration ? Number(parsed.data.expiration) : null;
  return {
    channelId: parsed.data.id,
    channelToken: input.channelToken,
    resourceId: parsed.data.resourceId,
    resourceUri: resourceUri.toString(),
    expiresAt: expiration === null || !Number.isFinite(expiration) ? null : new Date(expiration)
  };
}

export async function stopGoogleCalendarWatch(input: {
  accessToken: string;
  channelId: string;
  resourceId: string;
  signal?: AbortSignal;
  fetch?: ProviderFetch;
}): Promise<"stopped" | "already_stopped" | "unconfirmed"> {
  try {
    const response = await providerRequest(
      input.fetch ?? fetch,
      new URL("/calendar/v3/channels/stop", GOOGLE_CALENDAR_API_ORIGIN),
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${input.accessToken}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({ id: input.channelId, resourceId: input.resourceId }),
        signal: input.signal
      }
    );
    if (response.ok) return "stopped";
    if (response.status === 400 || response.status === 404) return "already_stopped";
    return "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}

export function validateGoogleCalendarNotification(
  headers: Headers,
  expected: {
    channelId: string;
    channelToken: string;
    resourceId: string;
    resourceUri: string;
  }
): { kind: "sync" | "change"; messageNumber: string } {
  const channelId = headers.get("x-goog-channel-id");
  const channelToken = headers.get("x-goog-channel-token");
  const resourceId = headers.get("x-goog-resource-id");
  const resourceUri = headers.get("x-goog-resource-uri");
  const resourceState = headers.get("x-goog-resource-state");
  const messageNumber = headers.get("x-goog-message-number");
  if (
    !channelId ||
    !channelToken ||
    !resourceId ||
    !resourceUri ||
    !messageNumber ||
    !/^\d{1,30}$/.test(messageNumber) ||
    !equalTokenValue(channelId, expected.channelId) ||
    !equalTokenValue(channelToken, expected.channelToken) ||
    !equalTokenValue(resourceId, expected.resourceId) ||
    !equalTokenValue(resourceUri, expected.resourceUri) ||
    !["sync", "exists", "not_exists"].includes(resourceState ?? "")
  ) {
    throw new GoogleCalendarProviderError(
      "invalid_grant",
      "The Google Calendar notification could not be verified."
    );
  }
  return {
    kind: resourceState === "sync" ? "sync" : "change",
    messageNumber
  };
}
