import { createHash, timingSafeEqual } from "node:crypto";

import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

export const GOOGLE_CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly"
] as const;

const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_CALENDAR_API_ORIGIN = "https://www.googleapis.com";
const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs");
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
const GOOGLE_PAGE_LIMIT = 2_500;
const GOOGLE_CALENDAR_LIST_LIMIT = 1_000;
const GOOGLE_CALENDAR_LIST_PAGE_LIMIT = 4;
const GOOGLE_RESPONSE_LIMIT_BYTES = 10 * 1024 * 1024;
const GOOGLE_REQUEST_TIMEOUT_MILLISECONDS = 4_000;

const nonEmptyBoundedString = z.string().trim().min(1).max(4_096);

const googleTokenResponseSchema = z
  .object({
    access_token: nonEmptyBoundedString,
    expires_in: z.number().int().positive().max(86_400),
    id_token: nonEmptyBoundedString,
    refresh_token: nonEmptyBoundedString.optional(),
    scope: nonEmptyBoundedString,
    token_type: z.literal("Bearer")
  })
  .passthrough();

const googleRefreshResponseSchema = z
  .object({
    access_token: nonEmptyBoundedString,
    expires_in: z.number().int().positive().max(86_400),
    scope: nonEmptyBoundedString.optional(),
    token_type: z.literal("Bearer")
  })
  .passthrough();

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

const googleEventSchema = z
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

const googleEventsPageSchema = z
  .object({
    items: z.array(googleEventSchema).max(GOOGLE_PAGE_LIMIT).optional(),
    nextPageToken: z.string().trim().min(1).max(4_096).optional(),
    nextSyncToken: z.string().trim().min(1).max(8_192).optional(),
    timeZone: z.string().trim().min(1).max(100).optional()
  })
  .passthrough();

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

const googleProviderErrorSchema = z
  .object({
    error: z.union([
      z.string().trim().min(1).max(100),
      z
        .object({
          errors: z
            .array(z.object({ reason: z.string().trim().min(1).max(100) }).passthrough())
            .max(10)
            .optional()
        })
        .passthrough()
    ])
  })
  .passthrough();

const verifiedIdentitySchema = z
  .object({
    at_hash: z.string().trim().min(1).max(512).optional(),
    email: z.email().max(320),
    email_verified: z.literal(true),
    nonce: z.string().trim().min(1).max(512),
    sub: z.string().trim().min(1).max(255)
  })
  .passthrough();

export class GoogleCalendarProviderError extends Error {
  constructor(
    readonly code:
      | "invalid_configuration"
      | "invalid_grant"
      | "invalid_identity"
      | "missing_scope"
      | "provider_response"
      | "rate_limited"
      | "sync_token_gone",
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GoogleCalendarProviderError";
  }
}

export type GoogleCalendarOAuthConfiguration = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type GoogleCalendarIdentity = {
  issuer: "https://accounts.google.com" | "accounts.google.com";
  subject: string;
  email: string;
};

export type GoogleCalendarTokenGrant = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  grantedScopes: readonly string[];
  identity: GoogleCalendarIdentity;
};

export type GoogleCalendarListItem = {
  externalId: string;
  label: string;
  accessRole: "freeBusyReader" | "reader" | "writer" | "owner";
  selectable: boolean;
  primary: boolean;
  providerSelected: boolean;
  providerColor?: string | null;
  sourceTimezone: string | null;
};

type NormalizedGoogleCalendarEventIdentity = {
  externalEventId: string;
  recurringEventId: string | null;
  originalStart: string | null;
};

export type NormalizedGoogleCalendarEvent = NormalizedGoogleCalendarEventIdentity &
  (
    | {
        status: "cancelled";
        visibility: "busy";
        availability: "busy";
        title: "Busy";
        interval: null;
        externalUrl: null;
      }
    | {
        status: "active";
        visibility: "details" | "busy";
        availability: "busy" | "free";
        title: string;
        interval:
          | {
              kind: "timed";
              startsAt: string;
              endsAt: string;
              sourceTimezone: string | null;
            }
          | {
              kind: "all_day";
              startDate: string;
              endDateExclusive: string;
            };
        externalUrl: string | null;
      }
  );

export type GoogleEventsPage = {
  events: readonly NormalizedGoogleCalendarEvent[];
  nextPageToken: string | null;
  nextSyncToken: string | null;
};

export type GoogleCalendarWatchChannel = {
  channelId: string;
  channelToken: string;
  resourceId: string;
  resourceUri: string;
  expiresAt: Date | null;
};

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function providerRequest(
  fetchProvider: ProviderFetch,
  input: string | URL | Request,
  init?: RequestInit,
  timeoutMilliseconds = GOOGLE_REQUEST_TIMEOUT_MILLISECONDS
): Promise<Response> {
  if (
    !Number.isSafeInteger(timeoutMilliseconds) ||
    timeoutMilliseconds < 1 ||
    timeoutMilliseconds > 30_000
  ) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The provider request timeout is invalid."
    );
  }
  const timeout = AbortSignal.timeout(timeoutMilliseconds);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetchProvider(input, { ...init, signal });
}

function requiredScopeSet(value: string): ReadonlySet<string> {
  return new Set(
    value
      .split(/\s+/)
      .filter(Boolean)
      .map((scope) =>
        scope === "https://www.googleapis.com/auth/userinfo.email" ? "email" : scope
      )
  );
}

function assertRequiredScopes(value: string): readonly string[] {
  const granted = requiredScopeSet(value);
  const missing = GOOGLE_CALENDAR_SCOPES.filter((scope) => !granted.has(scope));
  const unexpected = [...granted].filter(
    (scope) => !(GOOGLE_CALENDAR_SCOPES as readonly string[]).includes(scope)
  );
  if (missing.length > 0 || unexpected.length > 0) {
    throw new GoogleCalendarProviderError(
      "missing_scope",
      "Google did not return the exact required read-only Calendar permissions."
    );
  }
  return [...GOOGLE_CALENDAR_SCOPES];
}

function formBody(values: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return body;
}

async function providerJson(response: Response): Promise<unknown> {
  try {
    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > GOOGLE_RESPONSE_LIMIT_BYTES) {
      throw new Error("Provider response exceeded the accepted size.");
    }
    if (!response.body) throw new Error("Provider response did not contain a body.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > GOOGLE_RESPONSE_LIMIT_BYTES) {
        await reader.cancel();
        throw new Error("Provider response exceeded the accepted size.");
      }
      chunks.push(result.value);
    }
    const value = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      value.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(value)) as unknown;
  } catch (error) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar returned an unreadable response.",
      { cause: error }
    );
  }
}

async function providerResponseError(response: Response, operation: string): Promise<never> {
  if (response.status === 410) {
    throw new GoogleCalendarProviderError(
      "sync_token_gone",
      "The Google Calendar sync token is no longer valid."
    );
  }
  if (response.status === 429) {
    throw new GoogleCalendarProviderError(
      "rate_limited",
      "Google Calendar temporarily limited synchronization."
    );
  }
  let reasons: string[] = [];
  try {
    const parsed = googleProviderErrorSchema.safeParse(await providerJson(response));
    if (parsed.success) {
      reasons =
        typeof parsed.data.error === "string"
          ? [parsed.data.error]
          : (parsed.data.error.errors ?? []).map(({ reason }) => reason);
    }
  } catch {
    // Status plus an allowlisted reason is the only accepted error classification input.
  }
  if (
    reasons.some((reason) =>
      ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].includes(reason)
    )
  ) {
    throw new GoogleCalendarProviderError(
      "rate_limited",
      "Google Calendar temporarily limited synchronization."
    );
  }
  if (
    response.status === 401 ||
    reasons.some((reason) =>
      ["invalid_grant", "authError", "insufficientPermissions"].includes(reason)
    )
  ) {
    throw new GoogleCalendarProviderError("invalid_grant", `${operation} could not be completed.`);
  }
  throw new GoogleCalendarProviderError(
    "provider_response",
    `${operation} could not be completed.`
  );
}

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

function providerDisplayText(value: string, fallback: string): string {
  let accepted = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
      accepted += " ";
      continue;
    }
    if (
      codePoint === 0x061c ||
      codePoint === 0x200b ||
      codePoint === 0x200e ||
      codePoint === 0x200f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2060 && codePoint <= 0x206f) ||
      codePoint === 0xfeff
    ) {
      continue;
    }
    accepted += character;
  }
  const normalized = accepted.replace(/\s+/g, " ").trim();
  return normalized || fallback;
}

function accessTokenHash(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest().subarray(0, 16).toString("base64url");
}

function equalTokenValue(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function googleCalendarPkceChallenge(verifier: string): string {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
    throw new GoogleCalendarProviderError("invalid_configuration", "The PKCE verifier is invalid.");
  }
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildGoogleCalendarAuthorizationUrl(input: {
  config: GoogleCalendarOAuthConfiguration;
  state: string;
  nonce: string;
  codeChallenge: string;
  loginHint?: string | null;
}): URL {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", input.config.clientId);
  url.searchParams.set("redirect_uri", input.config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("scope", GOOGLE_CALENDAR_SCOPES.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "consent select_account");
  if (input.loginHint) url.searchParams.set("login_hint", input.loginHint);
  return url;
}

export function createGoogleCalendarIdTokenVerifier(
  jwks: JWTVerifyGetKey = createRemoteJWKSet(GOOGLE_JWKS_URL)
): (input: {
  idToken: string;
  accessToken: string;
  clientId: string;
  nonce: string;
}) => Promise<GoogleCalendarIdentity> {
  return async ({ idToken, accessToken, clientId, nonce }) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(idToken, jwks, {
        algorithms: ["RS256"],
        audience: clientId,
        issuer: [...GOOGLE_ISSUERS],
        requiredClaims: ["sub", "email", "email_verified", "nonce", "iat", "exp"]
      }));
    } catch (error) {
      throw new GoogleCalendarProviderError(
        "invalid_identity",
        "The Google account identity could not be verified.",
        { cause: error }
      );
    }
    const identity = verifiedIdentitySchema.safeParse(payload);
    if (!identity.success || !equalTokenValue(identity.data.nonce, nonce)) {
      throw new GoogleCalendarProviderError(
        "invalid_identity",
        "The Google account identity could not be verified."
      );
    }
    if (
      identity.data.at_hash &&
      !equalTokenValue(identity.data.at_hash, accessTokenHash(accessToken))
    ) {
      throw new GoogleCalendarProviderError(
        "invalid_identity",
        "The Google account identity could not be verified."
      );
    }
    return {
      issuer: "https://accounts.google.com",
      subject: identity.data.sub,
      email: identity.data.email
    };
  };
}

export async function exchangeGoogleCalendarAuthorizationCode(input: {
  config: GoogleCalendarOAuthConfiguration;
  code: string;
  codeVerifier: string;
  nonce: string;
  now?: Date;
  requireRefreshToken?: boolean;
  fetch?: ProviderFetch;
  verifyIdToken?: ReturnType<typeof createGoogleCalendarIdTokenVerifier>;
}): Promise<GoogleCalendarTokenGrant> {
  const response = await providerRequest(input.fetch ?? fetch, GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: input.config.redirectUri
    })
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar authorization");
  const parsed = googleTokenResponseSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar authorization returned an invalid response.",
      { cause: parsed.error }
    );
  }
  if (input.requireRefreshToken !== false && !parsed.data.refresh_token) {
    throw new GoogleCalendarProviderError(
      "invalid_grant",
      "Google did not provide offline Calendar access."
    );
  }
  const grantedScopes = assertRequiredScopes(parsed.data.scope);
  const verifyIdToken = input.verifyIdToken ?? createGoogleCalendarIdTokenVerifier();
  const identity = await verifyIdToken({
    accessToken: parsed.data.access_token,
    clientId: input.config.clientId,
    idToken: parsed.data.id_token,
    nonce: input.nonce
  });
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes,
    identity
  };
}

export async function refreshGoogleCalendarAccessToken(input: {
  config: GoogleCalendarOAuthConfiguration;
  refreshToken: string;
  now?: Date;
  signal?: AbortSignal;
  fetch?: ProviderFetch;
}): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }> {
  const response = await providerRequest(input.fetch ?? fetch, GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: input.refreshToken
    }),
    signal: input.signal
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar token refresh");
  const parsed = googleRefreshResponseSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar token refresh returned an invalid response.",
      { cause: parsed.error }
    );
  }
  return {
    accessToken: parsed.data.access_token,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes: parsed.data.scope ? assertRequiredScopes(parsed.data.scope) : null
  };
}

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
  url.searchParams.set("maxResults", String(GOOGLE_PAGE_LIMIT));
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

export async function revokeGoogleCalendarToken(input: {
  token: string;
  signal?: AbortSignal;
  fetch?: ProviderFetch;
}): Promise<"revoked" | "already_invalid" | "unconfirmed"> {
  try {
    const response = await providerRequest(input.fetch ?? fetch, GOOGLE_REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: formBody({ token: input.token }),
      signal: input.signal
    });
    if (response.ok) return "revoked";
    if (response.status === 400 || response.status === 401) return "already_invalid";
    return "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
