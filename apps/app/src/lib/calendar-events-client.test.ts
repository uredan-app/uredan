import { describe, expect, it } from "vitest";

import {
  calendarEventsForDate,
  parseCalendarEventsListResponse,
  parseCalendarEventsResponse,
  safeGoogleCalendarEventUrl,
  type CalendarEventProjection
} from "./calendar-events-client";

const timedEvent: CalendarEventProjection = {
  id: "5a3d99c8-15a7-4df1-9d9c-f0f739baec45",
  provider: "google",
  title: "Planning call",
  visibility: "details",
  availability: "busy",
  plannerDisposition: "visible",
  interval: {
    kind: "timed",
    startsAt: "2026-08-09T07:30:00.000Z",
    endsAt: "2026-08-09T08:30:00.000Z",
    sourceTimezone: "Europe/Zagreb"
  },
  source: {
    calendarLabel: "Work",
    calendarColor: "#3B82F6",
    accountLabel: "work@example.com",
    availableViaAccounts: 1,
    externalUrl: "https://calendar.google.com/calendar/event?eid=safe"
  },
  stale: false,
  lastConfirmedAt: "2026-08-09T07:00:00.000Z"
};

describe("calendar event browser projection", () => {
  it("strictly parses privacy-minimal provider-neutral events", () => {
    expect(parseCalendarEventsResponse({ events: [timedEvent] })).toEqual([timedEvent]);
    expect(() =>
      parseCalendarEventsResponse({
        events: [{ ...timedEvent, attendees: ["private@example.com"] }]
      })
    ).toThrow();
    expect(() => parseCalendarEventsResponse({ events: [timedEvent, timedEvent] })).toThrow(
      "Duplicate calendar event"
    );
    expect(() =>
      parseCalendarEventsResponse({
        events: [{ ...timedEvent, source: { ...timedEvent.source, calendarColor: "red" } }]
      })
    ).toThrow();
  });

  it("requires one bounded ordered projection epoch on network responses", () => {
    expect(
      parseCalendarEventsListResponse({
        projectionEpoch: "12:33333333-3333-4333-8333-333333333333",
        events: [timedEvent]
      })
    ).toEqual({
      projectionEpoch: "12:33333333-3333-4333-8333-333333333333",
      events: [timedEvent]
    });
    for (const projectionEpoch of [
      "33333333-3333-4333-8333-333333333333",
      "01:33333333-3333-4333-8333-333333333333",
      "10000000000000000000:33333333-3333-4333-8333-333333333333"
    ]) {
      expect(() =>
        parseCalendarEventsListResponse({ projectionEpoch, events: [timedEvent] })
      ).toThrow();
    }
  });

  it("accepts Unicode joiners used by valid provider display text but rejects bidi overrides", () => {
    expect(
      parseCalendarEventsResponse({
        events: [{ ...timedEvent, title: "Pairing 👩‍💻" }]
      })[0]?.title
    ).toBe("Pairing 👩‍💻");
    expect(() =>
      parseCalendarEventsResponse({
        events: [{ ...timedEvent, title: "Trusted\u202Emoc.elpmaxe" }]
      })
    ).toThrow();
  });

  it("maps timed, cross-midnight, all-day, stale, and redacted events to one local day", () => {
    const events: CalendarEventProjection[] = [
      timedEvent,
      {
        ...timedEvent,
        id: "1b3b9b4c-65d5-4c19-89fd-0ca7b0dd37ac",
        title: "Private title that must not render",
        visibility: "busy",
        interval: {
          kind: "timed",
          startsAt: "2026-08-08T21:30:00.000Z",
          endsAt: "2026-08-09T01:00:00.000Z",
          sourceTimezone: null
        },
        stale: true
      },
      {
        ...timedEvent,
        id: "2cc63973-0874-4c1b-97ac-2102c4c9ed92",
        title: "Conference",
        interval: {
          kind: "all_day",
          startDate: "2026-08-08",
          endDateExclusive: "2026-08-11"
        }
      }
    ];

    expect(calendarEventsForDate(events, "2026-08-09", "Europe/Zagreb")).toEqual([
      expect.objectContaining({
        id: "2cc63973-0874-4c1b-97ac-2102c4c9ed92",
        kind: "all-day",
        calendarColor: "#3B82F6",
        continuesBefore: true,
        continuesAfter: true
      }),
      expect.objectContaining({
        id: "1b3b9b4c-65d5-4c19-89fd-0ca7b0dd37ac",
        kind: "timed",
        title: "Busy",
        startMinutes: 0,
        endMinutes: 180,
        continuesBefore: true,
        stale: true
      }),
      expect.objectContaining({
        id: timedEvent.id,
        kind: "timed",
        startMinutes: 570,
        endMinutes: 630,
        externalHref: "https://calendar.google.com/calendar/event?eid=safe"
      })
    ]);
  });

  it("omits unsafe or non-Calendar external URLs without hiding the event", () => {
    expect(safeGoogleCalendarEventUrl("https://calendar.google.com/calendar/event?eid=safe")).toBe(
      "https://calendar.google.com/calendar/event?eid=safe"
    );
    expect(safeGoogleCalendarEventUrl("https://example.com/calendar/event")).toBeNull();
    expect(safeGoogleCalendarEventUrl("https://calendar.google.com/calendar/settings")).toBeNull();
    expect(safeGoogleCalendarEventUrl("javascript:alert(1)")).toBeNull();

    const [event] = calendarEventsForDate(
      [
        {
          ...timedEvent,
          source: { ...timedEvent.source, externalUrl: "https://example.com/private" }
        }
      ],
      "2026-08-09",
      "Europe/Zagreb"
    );
    expect(event).toMatchObject({ title: "Planning call", externalHref: null });
  });

  it("marks restored projections stale while preserving their last-confirmed timestamp", () => {
    const [event] = calendarEventsForDate([timedEvent], "2026-08-09", "Europe/Zagreb", {
      forceStale: true
    });

    expect(event).toMatchObject({
      title: "Planning call",
      stale: true,
      staleLabel: expect.stringContaining("Last confirmed")
    });
  });
});
