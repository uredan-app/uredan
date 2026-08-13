import { describe, expect, it, vi } from "vitest";

import {
  ApplicationError,
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  calendarCapabilityRegistry,
  calendarEventCreateTaskInputSchema,
  calendarEventPlannerVisibilityInputSchema,
  calendarEventProjectionSchema,
  calendarEventsListInputSchema,
  calendarEventsListOutputSchema,
  createCalendarApplication,
  createTrustedApplicationPrincipal,
  type CalendarApplicationPorts,
  type CalendarEventProjection,
  type CalendarEventProjectionV2,
  type CalendarEventProjectionV3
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

function principal(
  scopes: ("calendar:read" | "calendar:write" | "tasks:read" | "tasks:write")[] = ["calendar:read"]
) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "calendar-test-client",
    scopes
  });
}

const eventV2: CalendarEventProjectionV2 = {
  ...event,
  availability: "busy",
  plannerDisposition: "visible"
};

const eventV3: CalendarEventProjectionV3 = {
  ...eventV2,
  source: { ...eventV2.source, calendarColor: "#8B5CF6" }
};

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

  it("lists availability and Planner disposition only through the versioned projection", async () => {
    const listV2 = vi.fn(async () => ({ projectionEpoch, events: [eventV2] }));
    const application = createCalendarApplication({
      projections: { list: createPorts().projections.list, listV2 }
    });

    await expect(
      application.listEventsV2(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).resolves.toEqual({ projectionEpoch, events: [eventV2] });
    expect(listV2).toHaveBeenCalledExactlyOnceWith(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10"
    });
  });

  it("lists the effective calendar color only through the v3 projection", async () => {
    const listV3 = vi.fn(async () => ({ projectionEpoch, events: [eventV3] }));
    const application = createCalendarApplication({
      projections: { list: createPorts().projections.list, listV3 }
    });

    await expect(
      application.listEventsV3(principal(), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).resolves.toEqual({ projectionEpoch, events: [eventV3] });
    expect(listV3).toHaveBeenCalledExactlyOnceWith(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10"
    });
  });

  it("enforces scopes and writable entitlement for Planner calendar actions", async () => {
    const now = new Date("2026-08-10T09:00:00.000Z");
    const setPlannerVisibility = vi.fn(async () => ({
      eventId: event.id,
      plannerDisposition: "dismissed" as const
    }));
    const createTask = vi.fn(async () => ({
      eventId: event.id,
      plannerDisposition: "task_created" as const,
      taskId: "44444444-4444-4444-8444-444444444444"
    }));
    const canWrite = vi.fn(async () => true);
    const application = createCalendarApplication({
      projections: createPorts().projections,
      mutations: { setPlannerVisibility, createTask },
      entitlements: { canWrite },
      clock: () => now
    });
    const visibilityInput = calendarEventPlannerVisibilityInputSchema.parse({
      mutationId: "55555555-5555-4555-8555-555555555555",
      eventId: event.id,
      visible: false
    });
    const createInput = calendarEventCreateTaskInputSchema.parse({
      mutationId: "66666666-6666-4666-8666-666666666666",
      eventId: event.id,
      plannedDate: "2026-08-10"
    });

    await expect(
      application.setPlannerVisibility(principal(["calendar:write"]), visibilityInput)
    ).resolves.toMatchObject({ plannerDisposition: "dismissed" });
    await expect(
      application.createTask(principal(["tasks:write"]), createInput)
    ).resolves.toMatchObject({ plannerDisposition: "task_created" });
    await expect(
      application.createTask(principal(["calendar:read"]), createInput)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(canWrite).toHaveBeenCalledWith(ownerId, now);
    expect(setPlannerVisibility).toHaveBeenCalledWith(ownerId, visibilityInput);
    expect(createTask).toHaveBeenCalledWith(ownerId, createInput);
  });

  it("rejects calendar mutations when the planner is read-only", async () => {
    const setPlannerVisibility = vi.fn();
    const application = createCalendarApplication({
      projections: createPorts().projections,
      mutations: { setPlannerVisibility, createTask: vi.fn() },
      entitlements: { canWrite: vi.fn(async () => false) }
    });

    await expect(
      application.setPlannerVisibility(principal(["calendar:write"]), {
        mutationId: "77777777-7777-4777-8777-777777777777",
        eventId: event.id,
        visible: false
      })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(setPlannerVisibility).not.toHaveBeenCalled();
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
