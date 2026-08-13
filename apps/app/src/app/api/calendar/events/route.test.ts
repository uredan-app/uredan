import { ApplicationError } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PlannerAuthenticationError } from "@/lib/planner-server";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserCalendarApplication: vi.fn(),
  rolloutState: vi.fn()
}));

vi.mock("@/lib/calendar-application-server", () => ({
  getBrowserCalendarApplication: routeMocks.getBrowserCalendarApplication
}));

vi.mock("@/lib/calendar-integration-config", () => ({
  resolveCalendarIntegrationRolloutState: routeMocks.rolloutState
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { GET } from "./route";
import { GET as GET_V2 } from "./v2/route";
import { GET as GET_V3 } from "./v3/route";

const output = {
  projectionEpoch: "7:33333333-3333-4333-8333-333333333333",
  events: [
    {
      id: "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16",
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
        accountLabel: "alex@example.test",
        availableViaAccounts: 1,
        externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
      },
      stale: false,
      lastConfirmedAt: "2026-08-09T10:00:00.000Z"
    }
  ]
};

function request(query = "start=2026-08-10&days=7"): Request {
  return new Request(`https://app.uredan.test/api/calendar/events?${query}`);
}

describe("GET /api/calendar/events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.rolloutState.mockReturnValue({ enabled: true, available: true });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.getBrowserCalendarApplication.mockResolvedValue({
      application: {
        listEvents: vi.fn(async () => output),
        listEventsV2: vi.fn(async () => ({
          ...output,
          events: output.events.map((event) => ({
            ...event,
            availability: "busy",
            plannerDisposition: "visible"
          }))
        })),
        listEventsV3: vi.fn(async () => ({
          ...output,
          events: output.events.map((event) => ({
            ...event,
            availability: "busy",
            plannerDisposition: "visible",
            source: { ...event.source, calendarColor: "#8B5CF6" }
          }))
        }))
      },
      ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      principal: { trusted: true }
    });
  });

  it("derives an inclusive application window and returns exactly the projection output", async () => {
    const response = await GET(request());
    const runtime = await routeMocks.getBrowserCalendarApplication.mock.results[0]!.value;

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(output);
    expect(runtime.application.listEvents).toHaveBeenCalledWith(runtime.principal, {
      startDate: "2026-08-10",
      endDate: "2026-08-16"
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: runtime.ownerId })
    );
  });

  it("serves availability and Planner disposition from the versioned route", async () => {
    const response = await GET_V2(request("start=2026-08-10&days=1"));
    const runtime = await routeMocks.getBrowserCalendarApplication.mock.results[0]!.value;

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      events: [expect.objectContaining({ availability: "busy", plannerDisposition: "visible" })]
    });
    expect(runtime.application.listEventsV2).toHaveBeenCalledWith(runtime.principal, {
      startDate: "2026-08-10",
      endDate: "2026-08-10"
    });
  });

  it("serves the effective calendar color from the v3 route", async () => {
    const response = await GET_V3(request("start=2026-08-10&days=1"));
    const runtime = await routeMocks.getBrowserCalendarApplication.mock.results[0]!.value;

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      events: [
        expect.objectContaining({ source: expect.objectContaining({ calendarColor: "#8B5CF6" }) })
      ]
    });
    expect(runtime.application.listEventsV3).toHaveBeenCalledWith(runtime.principal, {
      startDate: "2026-08-10",
      endDate: "2026-08-10"
    });
  });

  it.each([
    "start=2026-08-10&days=0",
    "start=2026-08-10&days=29",
    "start=2026-02-30&days=1",
    "start=2026-08-10&days=1&days=2",
    "start=2026-08-10&days=1&ownerId=private"
  ])("rejects invalid or ambiguous query boundaries: %s", async (query) => {
    const response = await GET(request(query));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getBrowserCalendarApplication).toHaveBeenCalledOnce();
  });

  it("authenticates and rate-limits before returning a disabled-platform 404", async () => {
    routeMocks.rolloutState.mockReturnValue({ enabled: false, available: false });
    const response = await GET(request());
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getBrowserCalendarApplication).toHaveBeenCalledOnce();
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledOnce();
  });

  it("requires the server-validated browser session", async () => {
    routeMocks.getBrowserCalendarApplication.mockRejectedValue(new PlannerAuthenticationError());
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("maps provider-neutral unavailability without leaking persistence details", async () => {
    routeMocks.getBrowserCalendarApplication.mockResolvedValue({
      application: {
        listEvents: vi.fn(async () => {
          throw new ApplicationError("UNAVAILABLE", "secret database detail");
        })
      },
      ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      principal: { trusted: true }
    });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("secret database detail");
  });
});
