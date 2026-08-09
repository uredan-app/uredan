import { createTrustedBrowserPrincipal, type CalendarEventProjection } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calendarRuntimeMocks = vi.hoisted(() => ({
  getViewerSession: vi.fn()
}));

vi.mock("./runtime", () => ({
  getViewerSession: calendarRuntimeMocks.getViewerSession
}));

import {
  createCalendarApplicationRuntime,
  getBrowserCalendarApplication,
  type CalendarEventProjectionRepository
} from "./calendar-application-server";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const projectionEpoch = "7:33333333-3333-4333-8333-333333333333";
const projection: CalendarEventProjection = {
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
};

function repository(): CalendarEventProjectionRepository {
  return { listEvents: vi.fn(async () => ({ projectionEpoch, events: [projection] })) };
}

describe("calendar application server runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards only the trusted owner and bounded provider-neutral query", async () => {
    const projections = repository();
    calendarRuntimeMocks.getViewerSession.mockResolvedValue({
      user: { id: ownerId },
      session: { id: "session_123" }
    });
    const runtime = await getBrowserCalendarApplication(new Headers(), projections, {
      providerAvailable: true
    });

    await expect(
      runtime.application.listEvents(runtime.principal, {
        startDate: "2026-08-10",
        endDate: "2026-08-16"
      })
    ).resolves.toEqual({ projectionEpoch, events: [projection] });
    expect(projections.listEvents).toHaveBeenCalledWith(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-16"
    });
  });

  it("requires a server-validated browser session", async () => {
    calendarRuntimeMocks.getViewerSession.mockResolvedValue(null);
    await expect(getBrowserCalendarApplication(new Headers(), repository())).rejects.toMatchObject({
      name: "PlannerAuthenticationError"
    });
  });

  it("keeps MCP and other adapters injectable without browser auth dependencies", async () => {
    const projections = repository();
    const runtime = createCalendarApplicationRuntime(projections);
    expect(runtime.application).toBeDefined();
    expect(runtime.projections).toBeDefined();
  });

  it("forces retained projections stale when the provider rollout is unavailable", async () => {
    const runtime = createCalendarApplicationRuntime(repository(), { providerAvailable: false });

    await expect(
      runtime.application.listEvents(createTrustedBrowserPrincipal(ownerId), {
        startDate: "2026-08-10",
        endDate: "2026-08-10"
      })
    ).resolves.toEqual({ projectionEpoch, events: [{ ...projection, stale: true }] });
  });
});
