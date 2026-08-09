import { describe, expect, it, vi } from "vitest";

import {
  ApplicationError,
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  calendarCapabilityRegistry,
  calendarEventProjectionSchema,
  calendarEventsListInputSchema,
  calendarEventsListOutputSchema,
  createCalendarApplication,
  createTrustedApplicationPrincipal,
  type CalendarApplicationPorts,
  type CalendarEventProjection
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const projectionEpoch = "7:33333333-3333-4333-8333-333333333333";
const event: CalendarEventProjection = {
  id: "22222222-2222-4222-8222-222222222222",
  provider: "google",
  title: "Planning review",
  visibility: "details",
  interval: {
    kind: "timed",
    startsAt: "2026-08-10T08:00:00.000Z",
    endsAt: "2026-08-10T08:30:00.000Z",
    sourceTimezone: "Europe/Zagreb"
  },
  source: {
    calendarLabel: "Work",
    accountLabel: null,
    availableViaAccounts: 1,
    externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
  },
  stale: false,
  lastConfirmedAt: "2026-08-09T10:00:00.000Z"
};

function principal(scopes: ("calendar:read" | "tasks:read")[] = ["calendar:read"]) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "calendar-test-client",
    scopes
  });
}

function createPorts(
  list = vi.fn(async () => ({ projectionEpoch, events: [event] }))
): CalendarApplicationPorts {
  return { projections: { list } };
}

describe("calendar application contract", () => {
  it("bounds local-date reads to an ordered inclusive 28-day window", () => {
    expect(
      calendarEventsListInputSchema.safeParse({
        startDate: "2026-08-01",
        endDate: "2026-08-01"
      }).success
    ).toBe(true);
    expect(
      calendarEventsListInputSchema.safeParse({
        startDate: "2026-08-01",
        endDate: "2026-08-28"
      }).success
    ).toBe(true);

    for (const invalid of [
      { startDate: "2026-08-01", endDate: "2026-08-29" },
      { startDate: "2026-08-10", endDate: "2026-08-09" },
      { startDate: "2026-02-30", endDate: "2026-03-01" },
      { startDate: "2026-08-10", endDate: "2026-08-10", ownerId }
    ]) {
      expect(calendarEventsListInputSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("denies calendar reads before invoking the projection port", async () => {
    const list = vi.fn(async () => ({ projectionEpoch, events: [event] }));
    const application = createCalendarApplication(createPorts(list));

    await expect(
      application.listEvents(principal(["tasks:read"]), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(list).not.toHaveBeenCalled();
  });

  it("propagates only the trusted owner and validated window to the projection port", async () => {
    const list = vi.fn(async () => ({ projectionEpoch, events: [event] }));
    const application = createCalendarApplication(createPorts(list));

    await expect(
      application.listEvents(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-12"
      })
    ).resolves.toEqual({ projectionEpoch, events: [event] });
    expect(list).toHaveBeenCalledExactlyOnceWith(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-12"
    });
  });

  it("normalizes port failures and rejects malformed projection output", async () => {
    const providerFailure = new Error("raw database and provider detail");
    const failed = createCalendarApplication(
      createPorts(
        vi.fn(async () => {
          throw providerFailure;
        })
      )
    );
    await expect(
      failed.listEvents(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: "Calendar events are temporarily unavailable."
    });

    const malformed = createCalendarApplication(
      createPorts(
        vi.fn(async () => ({
          projectionEpoch,
          events: [
            {
              ...event,
              id: "raw-provider-event-id",
              source: { ...event.source, externalUrl: "https://evil.example/event" }
            }
          ]
        })) as never
      )
    );
    await expect(
      malformed.listEvents(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: "Calendar events are temporarily unavailable."
    });
  });

  it("rejects multibyte projections above the canonical UTF-8 response budget", async () => {
    const encoder = new TextEncoder();
    const eventAt = (index: number): CalendarEventProjection => ({
      ...event,
      id: `22222222-2222-4222-8222-${index.toString(16).padStart(12, "0")}`,
      title: "界".repeat(500)
    });
    const outputAt = (count: number) => ({
      projectionEpoch,
      events: Array.from({ length: count }, (_, index) => eventAt(index))
    });
    let low = 0;
    let high = 5_000;
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      const bytes = encoder.encode(JSON.stringify(outputAt(middle))).byteLength;
      if (bytes <= CALENDAR_PROJECTION_UTF8_BYTE_LIMIT) low = middle;
      else high = middle;
    }
    const withinBudget = outputAt(low);
    const overBudget = outputAt(high);
    expect(encoder.encode(JSON.stringify(withinBudget)).byteLength).toBeLessThanOrEqual(
      CALENDAR_PROJECTION_UTF8_BYTE_LIMIT
    );
    expect(encoder.encode(JSON.stringify(overBudget)).byteLength).toBeGreaterThan(
      CALENDAR_PROJECTION_UTF8_BYTE_LIMIT
    );

    await expect(
      createCalendarApplication(createPorts(vi.fn(async () => withinBudget))).listEvents(
        principal(),
        { startDate: "2026-08-10", endDate: "2026-08-10" }
      )
    ).resolves.toEqual(withinBudget);
    await expect(
      createCalendarApplication(createPorts(vi.fn(async () => overBudget))).listEvents(
        principal(),
        { startDate: "2026-08-10", endDate: "2026-08-10" }
      )
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: "Calendar events are temporarily unavailable."
    });
  });

  it("enforces the canonical Busy projection and strips unsupported provider fields", () => {
    const busy = {
      ...event,
      title: "Busy",
      visibility: "busy" as const,
      source: { ...event.source, externalUrl: null }
    };
    expect(calendarEventProjectionSchema.safeParse(busy).success).toBe(true);
    expect(
      calendarEventProjectionSchema.safeParse({ ...busy, title: "Private appointment" }).success
    ).toBe(false);
    expect(
      calendarEventProjectionSchema.safeParse({ ...busy, providerEventId: "private-id" }).success
    ).toBe(false);
    expect(
      calendarEventProjectionSchema.safeParse({
        ...event,
        source: { ...event.source, externalUrl: "https://evil.example/calendar/event" }
      }).success
    ).toBe(false);
  });

  it("binds one canonical schema pair to the browser route and MCP tool", () => {
    const capability = calendarCapabilityRegistry["calendar.events.list"];

    expect(capability).toMatchObject({
      application: "calendar.events.list",
      inputSchema: "calendar.events.list.input.v1",
      outputSchema: "calendar.events.list.output.v1",
      browser: {
        kind: "route",
        entrypoint: "apps/app/src/app/api/calendar/events/route.ts",
        operation: "GET"
      },
      mcp: { tool: "calendar_events_list", scope: "calendar:read" },
      exemption: null
    });
    expect(capability.schemas.input).toBe(calendarEventsListInputSchema);
    expect(capability.schemas.output).toBe(calendarEventsListOutputSchema);
  });

  it("preserves already normalized application failures from the port", async () => {
    const expected = new ApplicationError("RATE_LIMITED", "Try later.", {
      retryAfterSeconds: 30
    });
    const application = createCalendarApplication(
      createPorts(
        vi.fn(async () => {
          throw expected;
        })
      )
    );

    await expect(
      application.listEvents(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).rejects.toBe(expected);
  });
});
