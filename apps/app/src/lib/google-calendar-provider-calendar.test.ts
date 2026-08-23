import { describe, expect, it, vi } from "vitest";

import {
  GoogleCalendarProviderError,
  listGoogleCalendarEventsPage,
  listGoogleCalendars,
  normalizeGoogleCalendarEvent
} from "./google-calendar-provider";
import { googleCalendarJsonResponse as jsonResponse } from "./google-calendar-provider.test-support";

describe("Google Calendar list, event transport, and normalization", () => {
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
});
