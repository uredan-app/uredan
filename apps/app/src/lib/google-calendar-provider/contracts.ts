export const GOOGLE_CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly"
] as const;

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

export type ProviderFetch = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;
