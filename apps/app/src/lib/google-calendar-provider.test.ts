import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";

import {
  GOOGLE_CALENDAR_SCOPES,
  GoogleCalendarProviderError,
  buildGoogleCalendarAuthorizationUrl,
  createGoogleCalendarWatch,
  createGoogleCalendarIdTokenVerifier,
  exchangeGoogleCalendarAuthorizationCode,
  googleCalendarPkceChallenge,
  listGoogleCalendarEventsPage,
  listGoogleCalendars,
  normalizeGoogleCalendarEvent,
  refreshGoogleCalendarAccessToken,
  revokeGoogleCalendarToken,
  stopGoogleCalendarWatch,
  validateGoogleCalendarNotification
} from "./google-calendar-provider";

const config = {
  clientId: "google-client.apps.googleusercontent.com",
  clientSecret: "google-client-secret",
  redirectUri: "https://app.uredan.test/api/integrations/google-calendar/callback"
};

function jsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

describe("Google Calendar provider", () => {
  it("builds the exact least-privilege offline authorization request", () => {
    const verifier = "v".repeat(64);
    const url = buildGoogleCalendarAuthorizationUrl({
      config,
      state: "opaque-state",
      nonce: "opaque-nonce",
      codeChallenge: googleCalendarPkceChallenge(verifier)
    });

    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(GOOGLE_CALENDAR_SCOPES);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent select_account");
    expect(url.searchParams.get("include_granted_scopes")).toBeNull();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("verifies the local Google signature, audience, nonce, email, and token binding", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const accessToken = "access-token";
    const atHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
    const idToken = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce",
      at_hash: Buffer.from(atHash).subarray(0, 16).toString("base64url")
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const verifier = createGoogleCalendarIdTokenVerifier(async () => publicKey);

    await expect(
      verifier({ idToken, accessToken, clientId: config.clientId, nonce: "expected-nonce" })
    ).resolves.toEqual({
      issuer: "https://accounts.google.com",
      subject: "google-subject",
      email: "work@example.com"
    });
    await expect(
      verifier({ idToken, accessToken, clientId: config.clientId, nonce: "other-nonce" })
    ).rejects.toMatchObject({ code: "invalid_identity" });

    const issuerAliasToken = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce"
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(
      verifier({
        idToken: issuerAliasToken,
        accessToken,
        clientId: config.clientId,
        nonce: "expected-nonce"
      })
    ).resolves.toMatchObject({ issuer: "https://accounts.google.com" });

    const missingExpiration = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce"
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .sign(privateKey);
    await expect(
      verifier({
        idToken: missingExpiration,
        accessToken,
        clientId: config.clientId,
        nonce: "expected-nonce"
      })
    ).rejects.toMatchObject({ code: "invalid_identity" });
  });

  it("exchanges a code without logging or accepting partial scopes", async () => {
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({
        access_token: "access-token",
        expires_in: 3600,
        id_token: "signed-id-token",
        refresh_token: "refresh-token",
        scope: GOOGLE_CALENDAR_SCOPES.join(" "),
        token_type: "Bearer"
      })
    );
    const verifyIdToken = vi.fn(async () => ({
      issuer: "https://accounts.google.com" as const,
      subject: "subject",
      email: "personal@example.com"
    }));
    const grant = await exchangeGoogleCalendarAuthorizationCode({
      config,
      code: "authorization-code",
      codeVerifier: "v".repeat(64),
      nonce: "nonce",
      now: new Date("2026-08-09T10:00:00.000Z"),
      fetch: fetchProvider,
      verifyIdToken
    });

    expect(grant.refreshToken).toBe("refresh-token");
    expect(grant.expiresAt.toISOString()).toBe("2026-08-09T11:00:00.000Z");
    const request = fetchProvider.mock.calls[0];
    expect(String(request?.[0])).toBe("https://oauth2.googleapis.com/token");
    expect(String(request?.[1]?.body)).toContain("code_verifier=");

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: GOOGLE_CALENDAR_SCOPES.map((scope) =>
              scope === "email" ? "https://www.googleapis.com/auth/userinfo.email" : scope
            ).join(" "),
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).resolves.toMatchObject({ grantedScopes: GOOGLE_CALENDAR_SCOPES });

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: "openid email",
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).rejects.toMatchObject({ code: "missing_scope" });

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: `${GOOGLE_CALENDAR_SCOPES.join(" ")} https://www.googleapis.com/auth/calendar`,
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).rejects.toMatchObject({ code: "missing_scope" });
  });

  it("discovers every calendar page and leaves free-busy calendars unavailable", async () => {
    const fetchProvider = vi
      .fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "primary@example.com",
              summary: "Personal\n\u202eSpoof\u202c\u206a 👩‍💻",
              accessRole: "owner",
              primary: true,
              selected: true,
              timeZone: "Europe/Zagreb",
              backgroundColor: "#0b8043"
            }
          ],
          nextPageToken: "page-2"
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "busy@example.com",
              summary: "Busy only",
              accessRole: "freeBusyReader"
            }
          ]
        })
      );

    await expect(
      listGoogleCalendars({ accessToken: "token", fetch: fetchProvider })
    ).resolves.toEqual([
      expect.objectContaining({
        label: "Personal Spoof 👩‍💻",
        primary: true,
        providerColor: "#0B8043",
        selectable: true
      }),
      expect.objectContaining({ label: "Busy only", selectable: false })
    ]);
    expect(new URL(String(fetchProvider.mock.calls[1]?.[0])).searchParams.get("pageToken")).toBe(
      "page-2"
    );
  });

  it("bounds CalendarList totals and rejects repeated page tokens", async () => {
    const calendar = {
      id: "primary@example.com",
      summary: "Personal",
      accessRole: "owner" as const
    };
    await expect(
      listGoogleCalendars({
        accessToken: "token",
        fetch: async () => jsonResponse({ items: Array.from({ length: 1_001 }, () => calendar) })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    await expect(
      listGoogleCalendars({
        accessToken: "token",
        fetch: async () => jsonResponse({ items: [], nextPageToken: "same-page" })
      })
    ).rejects.toThrow("repeated a page token");

    let page = 0;
    const tooManyPages = vi.fn(async () =>
      jsonResponse({ items: [], nextPageToken: `page-${++page}` })
    );
    await expect(
      listGoogleCalendars({ accessToken: "token", fetch: tooManyPages })
    ).rejects.toThrow("exceeded its page limit");
    expect(tooManyPages).toHaveBeenCalledTimes(4);
  });

  it("aborts a stalled provider request at the deterministic request deadline", async () => {
    let observedSignal: AbortSignal | undefined;
    const stalled = listGoogleCalendars({
      accessToken: "token",
      requestTimeoutMilliseconds: 5,
      fetch: async (_input, init) => {
        observedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          observedSignal?.addEventListener(
            "abort",
            () => reject(observedSignal?.reason ?? new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        });
      }
    });

    await expect(stalled).rejects.toMatchObject({ name: "TimeoutError" });
    expect(observedSignal?.aborted).toBe(true);
  });

  it("applies privacy, availability, declined, working-location, and cancellation policy", () => {
    const interval = {
      start: { dateTime: "2026-08-09T10:00:00+02:00" },
      end: { dateTime: "2026-08-09T11:00:00+02:00" }
    };
    expect(
      normalizeGoogleCalendarEvent(
        { id: "private", summary: "Secret", visibility: "private", ...interval },
        "Europe/Zagreb"
      )
    ).toMatchObject({ title: "Busy", visibility: "busy" });
    expect(
      normalizeGoogleCalendarEvent(
        { id: "display", summary: "Review\n\u202eSpoof\u202c 👩‍💻", ...interval },
        "Europe/Zagreb"
      )
    ).toMatchObject({ title: "Review Spoof 👩‍💻", visibility: "details" });
    expect(
      normalizeGoogleCalendarEvent(
        { id: "free", summary: "Optional review", transparency: "transparent", ...interval },
        "Europe/Zagreb"
      )
    ).toMatchObject({ availability: "free" });
    expect(
      normalizeGoogleCalendarEvent(
        { id: "busy", summary: "Required review", transparency: "opaque", ...interval },
        "Europe/Zagreb"
      )
    ).toMatchObject({ availability: "busy" });
    expect(
      normalizeGoogleCalendarEvent(
        {
          id: "declined",
          summary: "No",
          attendees: [{ self: true, responseStatus: "declined" }],
          ...interval
        },
        "Europe/Zagreb"
      )
    ).toMatchObject({ externalEventId: "declined", status: "cancelled", interval: null });
    expect(
      normalizeGoogleCalendarEvent(
        { id: "location", summary: "Office", eventType: "workingLocation", ...interval },
        "Europe/Zagreb"
      )
    ).toMatchObject({ externalEventId: "location", status: "cancelled", interval: null });
    expect(
      normalizeGoogleCalendarEvent(
        {
          id: "cancelled-instance",
          status: "cancelled",
          recurringEventId: "series",
          originalStartTime: { dateTime: "2026-08-09T10:00:00+02:00" }
        },
        "Europe/Zagreb"
      )
    ).toEqual({
      externalEventId: "cancelled-instance",
      recurringEventId: "series",
      originalStart: "2026-08-09T10:00:00+02:00",
      status: "cancelled",
      visibility: "busy",
      availability: "busy",
      title: "Busy",
      interval: null,
      externalUrl: null
    });
  });

  it("keeps bounded full reads separate from token-based incremental reads", async () => {
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({
        items: [
          {
            id: "event",
            summary: "Focus",
            start: { dateTime: "2026-08-09T10:00:00+02:00" },
            end: { dateTime: "2026-08-09T11:00:00+02:00" }
          }
        ],
        nextSyncToken: "next-sync"
      })
    );
    await listGoogleCalendarEventsPage({
      accessToken: "token",
      calendarExternalId: "calendar@example.com",
      sourceCalendarTimezone: "Europe/Zagreb",
      timeMin: "2026-07-10T00:00:00Z",
      timeMax: "2027-08-10T00:00:00Z",
      fetch: fetchProvider
    });
    const fullUrl = new URL(String(fetchProvider.mock.calls[0]?.[0]));
    expect(fullUrl.searchParams.get("timeMin")).toBe("2026-07-10T00:00:00Z");
    expect(fullUrl.searchParams.get("syncToken")).toBeNull();

    await listGoogleCalendarEventsPage({
      accessToken: "token",
      calendarExternalId: "calendar@example.com",
      sourceCalendarTimezone: "Europe/Zagreb",
      syncToken: "sync-token",
      pageToken: "page-token",
      fetch: fetchProvider
    });
    const incrementalUrl = new URL(String(fetchProvider.mock.calls[1]?.[0]));
    expect(incrementalUrl.searchParams.get("syncToken")).toBe("sync-token");
    expect(incrementalUrl.searchParams.get("pageToken")).toBe("page-token");
    expect(incrementalUrl.searchParams.get("timeMin")).toBeNull();

    await expect(
      listGoogleCalendarEventsPage({
        accessToken: "token",
        calendarExternalId: "calendar@example.com",
        sourceCalendarTimezone: null,
        syncToken: "sync-token",
        timeMin: "2026-01-01T00:00:00Z"
      })
    ).rejects.toBeInstanceOf(GoogleCalendarProviderError);
  });

  it.each([
    ["authError", "invalid_grant"],
    ["insufficientPermissions", "invalid_grant"],
    ["rateLimitExceeded", "rate_limited"],
    ["userRateLimitExceeded", "rate_limited"],
    ["quotaExceeded", "rate_limited"]
  ])("classifies allowlisted Calendar API reason %s as %s", async (reason, code) => {
    await expect(
      listGoogleCalendarEventsPage({
        accessToken: "token",
        calendarExternalId: "calendar@example.com",
        sourceCalendarTimezone: "Europe/Zagreb",
        syncToken: "sync-token",
        fetch: async () => jsonResponse({ error: { errors: [{ reason }] } }, 403)
      })
    ).rejects.toMatchObject({ code });
  });

  it("does not infer revoked permission from an unclassified 400 or 403", async () => {
    for (const status of [400, 403]) {
      await expect(
        listGoogleCalendarEventsPage({
          accessToken: "token",
          calendarExternalId: "calendar@example.com",
          sourceCalendarTimezone: "Europe/Zagreb",
          syncToken: "sync-token",
          fetch: async () => jsonResponse({ error: { errors: [{ reason: "unknown" }] } }, status)
        })
      ).rejects.toMatchObject({ code: "provider_response" });
    }
  });

  it("emits identity-preserving removals when incremental policy excludes prior events", async () => {
    const interval = {
      start: { dateTime: "2026-08-09T10:00:00+02:00" },
      end: { dateTime: "2026-08-09T11:00:00+02:00" }
    };
    const page = await listGoogleCalendarEventsPage({
      accessToken: "token",
      calendarExternalId: "calendar@example.com",
      sourceCalendarTimezone: "Europe/Zagreb",
      syncToken: "sync-token",
      fetch: async () =>
        jsonResponse({
          items: [
            {
              id: "became-declined",
              attendees: [{ self: true, responseStatus: "declined" }],
              ...interval
            },
            { id: "became-working-location", eventType: "workingLocation", ...interval }
          ],
          nextSyncToken: "next-sync-token"
        })
    });

    expect(page.events).toEqual([
      expect.objectContaining({ externalEventId: "became-declined", status: "cancelled" }),
      expect.objectContaining({
        externalEventId: "became-working-location",
        status: "cancelled"
      })
    ]);
  });

  it("treats provider revocation failure as unconfirmed instead of trapping local cleanup", async () => {
    await expect(
      revokeGoogleCalendarToken({
        token: "secret",
        fetch: async () => new Response(null, { status: 503 })
      })
    ).resolves.toBe("unconfirmed");
    await expect(
      revokeGoogleCalendarToken({
        token: "secret",
        fetch: async () => new Response(null, { status: 400 })
      })
    ).resolves.toBe("already_invalid");
  });

  it("propagates one external cleanup abort signal through refresh, watch stop, and revocation", async () => {
    const controller = new AbortController();
    const observed: AbortSignal[] = [];
    const fetchProvider = vi
      .fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return jsonResponse({
          access_token: "access-token",
          expires_in: 3_600,
          token_type: "Bearer"
        });
      })
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return new Response(null, { status: 204 });
      })
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return new Response(null, { status: 200 });
      });

    await refreshGoogleCalendarAccessToken({
      config,
      refreshToken: "refresh-token",
      signal: controller.signal,
      fetch: fetchProvider
    });
    await stopGoogleCalendarWatch({
      accessToken: "access-token",
      channelId: "channel",
      resourceId: "resource",
      signal: controller.signal,
      fetch: fetchProvider
    });
    await revokeGoogleCalendarToken({
      token: "refresh-token",
      signal: controller.signal,
      fetch: fetchProvider
    });

    controller.abort();
    expect(observed).toHaveLength(3);
    expect(observed.every((signal) => signal.aborted)).toBe(true);
  });

  it("creates, validates, and stops a content-free watch channel", async () => {
    const channelId = "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58";
    const channelToken = "opaque-high-entropy-channel-token";
    const resourceId = "opaque-resource-id";
    const resourceUri =
      "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.com/events?alt=json";
    const fetchProvider = vi
      .fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        jsonResponse({
          id: channelId,
          token: channelToken,
          resourceId,
          resourceUri,
          expiration: "1786280400000"
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const channel = await createGoogleCalendarWatch({
      accessToken: "access-token",
      calendarExternalId: "calendar@example.com",
      channelId,
      channelToken,
      webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
      ttlSeconds: 518_400,
      fetch: fetchProvider
    });
    expect(channel).toMatchObject({ channelId, channelToken, resourceId });
    expect(JSON.parse(String(fetchProvider.mock.calls[0]?.[1]?.body))).toEqual({
      id: channelId,
      type: "web_hook",
      address: "https://app.uredan.test/api/integrations/calendar/google/notifications",
      token: channelToken,
      params: { ttl: "518400" }
    });
    expect(
      validateGoogleCalendarNotification(
        new Headers({
          "x-goog-channel-id": channelId,
          "x-goog-channel-token": channelToken,
          "x-goog-resource-id": resourceId,
          "x-goog-resource-uri": resourceUri,
          "x-goog-resource-state": "sync",
          "x-goog-message-number": "1"
        }),
        channel
      )
    ).toEqual({ kind: "sync", messageNumber: "1" });
    await expect(
      stopGoogleCalendarWatch({
        accessToken: "access-token",
        channelId,
        resourceId,
        fetch: fetchProvider
      })
    ).resolves.toBe("stopped");

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId,
            resourceUri:
              "https://www.googleapis.com/calendar/v3/calendars/calendar@example.com/events",
            expiration: "1786280400000"
          })
      })
    ).resolves.toMatchObject({ channelId, channelToken });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            token: "substituted-token",
            resourceId,
            resourceUri
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId,
            resourceUri:
              "https://www.googleapis.com/calendar/v3/calendars/calendar%2540example.com/events"
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId: "r".repeat(1_025),
            resourceUri
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });
  });

  it.each(["?alt=media", "?alt=json&alt=json", "?key=provider-key", "?alt=json#substituted"])(
    "rejects an unsafe watch resource URI suffix %s",
    async (suffix) => {
      const channelId = "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58";
      await expect(
        createGoogleCalendarWatch({
          accessToken: "access-token",
          calendarExternalId: "calendar@example.com",
          channelId,
          channelToken: "opaque-high-entropy-channel-token",
          webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
          fetch: async () =>
            jsonResponse({
              id: channelId,
              resourceId: "opaque-resource-id",
              resourceUri: `https://www.googleapis.com/calendar/v3/calendars/calendar%40example.com/events${suffix}`
            })
        })
      ).rejects.toMatchObject({ code: "provider_response" });
    }
  );

  it("rejects substituted watch notifications without parsing a body", () => {
    expect(() =>
      validateGoogleCalendarNotification(
        new Headers({
          "x-goog-channel-id": "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
          "x-goog-channel-token": "wrong-token",
          "x-goog-resource-id": "resource",
          "x-goog-resource-uri": "https://www.googleapis.com/calendar/v3/calendars/id/events",
          "x-goog-resource-state": "exists",
          "x-goog-message-number": "2"
        }),
        {
          channelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
          channelToken: "expected-token",
          resourceId: "resource",
          resourceUri: "https://www.googleapis.com/calendar/v3/calendars/id/events"
        }
      )
    ).toThrow("could not be verified");
  });
});
