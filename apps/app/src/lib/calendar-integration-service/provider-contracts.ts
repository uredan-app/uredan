import type { CalendarConnection } from "@uredan/db";

export type CalendarProviderErrorCode =
  | "invalid_configuration"
  | "invalid_grant"
  | "invalid_identity"
  | "missing_scope"
  | "provider_response"
  | "rate_limited"
  | "sync_token_gone";

export type CalendarProviderIdentity = {
  issuer: string;
  subject: string;
  email: string;
};

export type CalendarProviderTokenGrant = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  grantedScopes: readonly string[];
  identity: CalendarProviderIdentity;
};

export type CalendarProviderCalendar = {
  externalId: string;
  label: string;
  accessLevel: "busy_only" | "reader" | "writer" | "owner";
  selectable: boolean;
  primary: boolean;
  providerColor?: string | null;
  sourceTimezone: string | null;
};

type CalendarProviderEventIdentity = {
  externalEventId: string;
  recurringEventId: string | null;
  originalStart: string | null;
};

export type CalendarProviderEvent = CalendarProviderEventIdentity &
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

export type CalendarProviderEventsPage = {
  events: readonly CalendarProviderEvent[];
  nextPageToken: string | null;
  nextSyncToken: string | null;
};

export type CalendarProviderWatchChannel = {
  channelId: string;
  channelToken: string;
  resourceId: string;
  resourceUri: string;
  expiresAt: Date | null;
};

export type CalendarProviderNotificationIdentity = {
  channelId: string;
  channelToken: string;
};

export type CalendarProviderNotification = {
  kind: "sync" | "change";
  messageNumber: string;
};

export interface CalendarProviderAdapter {
  readonly provider: CalendarConnection["provider"];
  readonly displayName: string;
  available(ownerId?: string): boolean;
  supportsWatches(): boolean;
  authorizationUrl(input: {
    state: string;
    nonce: string;
    codeVerifier: string;
    loginHint?: string | null;
  }): URL;
  exchange(input: {
    ownerId: string;
    code: string;
    codeVerifier: string;
    nonce: string;
    now: Date;
  }): Promise<CalendarProviderTokenGrant>;
  requireRefreshToken(grant: CalendarProviderTokenGrant): string;
  refresh(input: {
    refreshToken: string;
    now: Date;
    signal?: AbortSignal;
  }): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }>;
  calendars(input: {
    accessToken: string;
    fallbackTimeZone: string;
    purpose: "authorization" | "rediscovery";
  }): Promise<readonly CalendarProviderCalendar[] | null>;
  events(input: {
    accessToken: string;
    calendarExternalId: string;
    sourceCalendarTimezone: string | null;
    pageToken?: string | null;
    syncToken?: string | null;
    timeMin?: string;
    timeMax?: string;
  }): Promise<CalendarProviderEventsPage>;
  requireFinalSyncToken(page: CalendarProviderEventsPage): string;
  watch(input: {
    accessToken: string;
    calendarExternalId: string;
    channelId: string;
    channelToken: string;
    ttlSeconds?: number;
  }): Promise<CalendarProviderWatchChannel>;
  stopWatch(input: {
    accessToken: string;
    channelId: string;
    resourceId: string;
    signal?: AbortSignal;
  }): Promise<"stopped" | "already_stopped" | "unconfirmed">;
  revoke(input: {
    token: string;
    signal?: AbortSignal;
  }): Promise<"revoked" | "already_invalid" | "unconfirmed">;
  disconnect(input: {
    refreshToken: string;
    channels: readonly { channelId: string; resourceId: string }[];
    now: Date;
    signal?: AbortSignal;
  }): Promise<"confirmed" | "unconfirmed">;
  notificationIdentity(headers: Headers): CalendarProviderNotificationIdentity | null;
  validateNotification(
    headers: Headers,
    expected: {
      channelId: string;
      channelToken: string;
      resourceId: string;
      resourceUri: string;
    }
  ): CalendarProviderNotification;
  classifyError(error: unknown): CalendarProviderErrorCode | null;
}
