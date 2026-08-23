import {
  GoogleCalendarProviderError,
  buildGoogleCalendarAuthorizationUrl,
  createGoogleCalendarWatch,
  exchangeGoogleCalendarAuthorizationCode,
  googleCalendarPkceChallenge,
  listGoogleCalendarEventsPage,
  listGoogleCalendars,
  refreshGoogleCalendarAccessToken,
  revokeGoogleCalendarToken,
  stopGoogleCalendarWatch,
  validateGoogleCalendarNotification,
  type GoogleCalendarListItem,
  type GoogleCalendarTokenGrant
} from "../google-calendar-provider";
import type {
  CalendarIntegrationConfig,
  GoogleCalendarProviderConfig
} from "../calendar-integration-config";
import type {
  CalendarProviderAdapter,
  CalendarProviderCalendar,
  CalendarProviderEventsPage
} from "./provider-contracts";

export type ProviderOperations = {
  exchange(input: {
    config: GoogleCalendarProviderConfig;
    code: string;
    codeVerifier: string;
    nonce: string;
    now: Date;
  }): Promise<GoogleCalendarTokenGrant>;
  refresh(input: {
    config: GoogleCalendarProviderConfig;
    refreshToken: string;
    now: Date;
    signal?: AbortSignal;
  }): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }>;
  calendars(input: { accessToken: string }): Promise<readonly GoogleCalendarListItem[]>;
  events(
    input: Parameters<typeof listGoogleCalendarEventsPage>[0]
  ): ReturnType<typeof listGoogleCalendarEventsPage>;
  watch(
    input: Parameters<typeof createGoogleCalendarWatch>[0]
  ): ReturnType<typeof createGoogleCalendarWatch>;
  stopWatch(
    input: Parameters<typeof stopGoogleCalendarWatch>[0]
  ): ReturnType<typeof stopGoogleCalendarWatch>;
  revoke(
    input: Parameters<typeof revokeGoogleCalendarToken>[0]
  ): ReturnType<typeof revokeGoogleCalendarToken>;
};

const defaultTransport: ProviderOperations = {
  exchange: (input) =>
    exchangeGoogleCalendarAuthorizationCode({
      ...input,
      config: {
        clientId: input.config.clientId,
        clientSecret: input.config.clientSecret,
        redirectUri: input.config.callbackUrl
      }
    }),
  refresh: (input) =>
    refreshGoogleCalendarAccessToken({
      ...input,
      config: {
        clientId: input.config.clientId,
        clientSecret: input.config.clientSecret,
        redirectUri: input.config.callbackUrl
      }
    }),
  calendars: listGoogleCalendars,
  events: listGoogleCalendarEventsPage,
  watch: createGoogleCalendarWatch,
  stopWatch: stopGoogleCalendarWatch,
  revoke: revokeGoogleCalendarToken
};

function liveConfiguration(configuration: () => CalendarIntegrationConfig) {
  const config = configuration();
  if (!config.googleEnabled || config.google.mode !== "live") {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "Google Calendar authorization is temporarily unavailable."
    );
  }
  return config.google;
}

function calendar(calendar: GoogleCalendarListItem): CalendarProviderCalendar {
  return {
    externalId: calendar.externalId,
    label: calendar.label,
    accessLevel: calendar.accessRole === "freeBusyReader" ? "busy_only" : calendar.accessRole,
    selectable: calendar.selectable,
    primary: calendar.primary,
    ...(calendar.providerColor === undefined ? {} : { providerColor: calendar.providerColor }),
    sourceTimezone: calendar.sourceTimezone
  };
}

export function createGoogleCalendarProviderAdapter(input: {
  configuration: () => CalendarIntegrationConfig;
  availability: (ownerId?: string) => boolean;
  transport?: ProviderOperations;
}): CalendarProviderAdapter {
  const transport = input.transport ?? defaultTransport;
  const usesBuiltInMock = () => {
    const config = input.configuration();
    return config.googleEnabled && config.google.mode === "mock" && input.transport === undefined;
  };

  return {
    provider: "google",
    displayName: "Google Calendar",
    available: input.availability,
    supportsWatches: () => {
      const config = input.configuration();
      return config.googleEnabled && config.google.mode === "live";
    },
    authorizationUrl: ({ state, nonce, codeVerifier, loginHint }) => {
      const config = input.configuration();
      if (!config.googleEnabled) {
        throw new GoogleCalendarProviderError(
          "invalid_configuration",
          "Google Calendar authorization is temporarily unavailable."
        );
      }
      if (config.google.mode === "mock") {
        const callback = new URL(config.google.callbackUrl);
        callback.searchParams.set("state", state);
        callback.searchParams.set("code", "mock-calendar-code");
        return callback;
      }
      return buildGoogleCalendarAuthorizationUrl({
        config: {
          clientId: config.google.clientId,
          clientSecret: config.google.clientSecret,
          redirectUri: config.google.callbackUrl
        },
        state,
        nonce,
        codeChallenge: googleCalendarPkceChallenge(codeVerifier),
        loginHint
      });
    },
    exchange: async ({ ownerId, ...authorization }) => {
      if (usesBuiltInMock()) {
        return {
          accessToken: "mock-calendar-access-token",
          refreshToken: "mock-calendar-refresh-token",
          expiresAt: new Date(authorization.now.getTime() + 60 * 60_000),
          grantedScopes: [
            "openid",
            "email",
            "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
            "https://www.googleapis.com/auth/calendar.events.readonly"
          ],
          identity: {
            issuer: "https://accounts.google.com",
            subject: `mock-${ownerId}`,
            email: "calendar-mock@example.test"
          }
        };
      }
      return transport.exchange({
        ...authorization,
        config: liveConfiguration(input.configuration)
      });
    },
    requireRefreshToken: (grant) => {
      if (!grant.refreshToken) {
        throw new GoogleCalendarProviderError("invalid_grant", "Offline access missing.");
      }
      return grant.refreshToken;
    },
    refresh: async (refresh) => {
      if (usesBuiltInMock()) {
        return {
          accessToken: "mock-calendar-access-token",
          expiresAt: new Date(refresh.now.getTime() + 60 * 60_000),
          grantedScopes: null
        };
      }
      return transport.refresh({
        ...refresh,
        config: liveConfiguration(input.configuration)
      });
    },
    calendars: async ({ accessToken, fallbackTimeZone, purpose }) => {
      if (usesBuiltInMock()) {
        if (purpose === "rediscovery") return null;
        return [
          {
            externalId: "mock-primary-calendar",
            label: "Personal",
            accessLevel: "owner",
            selectable: true,
            primary: true,
            sourceTimezone: fallbackTimeZone
          }
        ];
      }
      return (await transport.calendars({ accessToken })).map(calendar);
    },
    events: async (events): Promise<CalendarProviderEventsPage> => {
      if (usesBuiltInMock()) {
        return { events: [], nextPageToken: null, nextSyncToken: "mock-sync-token" };
      }
      return transport.events(events);
    },
    requireFinalSyncToken: (page) => {
      if (!page.nextSyncToken) {
        throw new Error("Google Calendar omitted the final sync token.");
      }
      return page.nextSyncToken;
    },
    watch: (watch) => {
      const config = liveConfiguration(input.configuration);
      return transport.watch({ ...watch, webhookUrl: config.webhookUrl });
    },
    stopWatch: (watch) => transport.stopWatch(watch),
    revoke: (token) => transport.revoke(token),
    disconnect: async ({ refreshToken, channels, now, signal }) => {
      if (signal?.aborted) return "unconfirmed";
      if (usesBuiltInMock()) return "confirmed";
      const config = input.configuration();
      let confirmed = true;
      if (config.googleEnabled) {
        try {
          signal?.throwIfAborted();
          const accessToken = (
            await transport.refresh({
              config: liveConfiguration(input.configuration),
              refreshToken,
              now,
              signal
            })
          ).accessToken;
          signal?.throwIfAborted();
          const stopped = await Promise.allSettled(
            channels.map((channel) => transport.stopWatch({ accessToken, ...channel, signal }))
          );
          if (
            stopped.some((result) => result.status === "rejected" || result.value === "unconfirmed")
          ) {
            confirmed = false;
          }
        } catch {
          // Revoking the refresh token is still required when watch cleanup cannot be confirmed.
          confirmed = false;
        }
      } else if (channels.length > 0) {
        confirmed = false;
      }
      if (signal?.aborted) return "unconfirmed";
      try {
        if ((await transport.revoke({ token: refreshToken, signal })) === "unconfirmed") {
          confirmed = false;
        }
      } catch {
        confirmed = false;
      }
      return confirmed ? "confirmed" : "unconfirmed";
    },
    notificationIdentity: (headers) => {
      const channelId = headers.get("x-goog-channel-id");
      if (!channelId || channelId.length > 256) return null;
      return { channelId, channelToken: headers.get("x-goog-channel-token") ?? "" };
    },
    validateNotification: validateGoogleCalendarNotification,
    classifyError: (error) => (error instanceof GoogleCalendarProviderError ? error.code : null)
  };
}
