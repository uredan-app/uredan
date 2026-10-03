// @vitest-environment happy-dom

import { act, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CalendarEventProjection } from "@/lib/calendar-events-client";
import type {
  PlannerReplica,
  PlannerReplicaCalendarEventRange,
  PlannerReplicaCalendarEventRangeInput
} from "@/lib/planner-replica";
import type { DayTimelineEvent } from "@uredan/ui";
import { usePlannerCalendar } from "./use-planner-calendar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const date = "2026-10-05";
const dates = [date];
const projectionEpoch = "1:00000000-0000-4000-8000-000000000301";
const event: CalendarEventProjection = {
  id: "00000000-0000-4000-8000-000000000201",
  provider: "google",
  title: "Planning call",
  visibility: "details",
  availability: "busy",
  plannerDisposition: "visible",
  interval: {
    kind: "timed",
    startsAt: "2026-10-05T10:00:00.000Z",
    endsAt: "2026-10-05T11:00:00.000Z",
    sourceTimezone: "UTC"
  },
  source: {
    calendarLabel: "Work",
    calendarColor: "#0B8043",
    accountLabel: "work@example.com",
    availableViaAccounts: 1,
    externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
  },
  stale: false,
  lastConfirmedAt: "2026-10-05T09:55:00.000Z"
};

let root: Root | null = null;
let calendar: ReturnType<typeof usePlannerCalendar>;
let renderedEvents: DayTimelineEvent[][];
let cachedRange: PlannerReplicaCalendarEventRange | null;
const fetchMock = vi.fn<typeof fetch>();
const loadCalendarEventRange = vi.fn(async () => cachedRange);
const cacheCalendarEventRange = vi.fn(async (input: PlannerReplicaCalendarEventRangeInput) => {
  cachedRange = { ...input, cachedAt: "2026-10-05T09:56:00.000Z" };
  return cachedRange;
});

function response(events: CalendarEventProjection[] = [event]) {
  return new Response(JSON.stringify({ events, projectionEpoch }), {
    headers: { "content-type": "application/json" }
  });
}

function heldResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

async function mount(overrides: Partial<Parameters<typeof usePlannerCalendar>[0]> = {}) {
  const options = {
    calendarEventsEnabled: true,
    dates,
    offlineRestore: false,
    purgeRevision: 0,
    replicaRef: {
      current: { loadCalendarEventRange, cacheCalendarEventRange } as unknown as PlannerReplica
    },
    startDate: date,
    storageReady: true,
    timeZone: "UTC",
    usesReplica: true,
    ...overrides
  };
  function Harness() {
    calendar = usePlannerCalendar(options);
    const events = calendar.calendarEventsByDate[date];
    useEffect(() => {
      renderedEvents.push(events ?? []);
    }, [events]);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root?.render(
      <StrictMode>
        <Harness />
      </StrictMode>
    )
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  renderedEvents = [];
  cachedRange = {
    startDate: date,
    endDate: date,
    projectionEpoch,
    events: [event],
    cachedAt: "2026-10-05T09:56:00.000Z"
  };
  fetchMock.mockReset().mockResolvedValue(response());
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Planner calendar refresh", () => {
  it.each(["focus", "visibilitychange", "online", "interval"])(
    "keeps confirmed events stable during a held %s refresh",
    async (trigger) => {
      await mount();
      const held = heldResponse();
      fetchMock.mockReturnValueOnce(held.promise);
      renderedEvents = [];

      await act(async () => {
        if (trigger === "interval") await vi.advanceTimersByTimeAsync(30_000);
        else if (trigger === "visibilitychange") document.dispatchEvent(new Event(trigger));
        else window.dispatchEvent(new Event(trigger));
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(calendar.calendarEventsStatusByDate[date]).toBe("ready");
      expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
        title: "Planning call",
        stale: false,
        staleLabel: null
      });
      expect(renderedEvents.flat().some((entry) => entry.stale)).toBe(false);

      await act(async () => held.resolve(response([{ ...event, title: "Updated planning call" }])));
      expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
        title: "Updated planning call",
        stale: false
      });
    }
  );

  it("marks the initial saved range stale until its first server response", async () => {
    const held = heldResponse();
    fetchMock.mockReturnValueOnce(held.promise);
    await mount();

    expect(calendar.calendarEventsStatusByDate[date]).toBe("loading");
    expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
      stale: true,
      staleLabel: expect.stringContaining("Last confirmed")
    });

    await act(async () => held.resolve(response()));
    expect(calendar.calendarEventsByDate[date]?.[0]?.stale).toBe(false);
  });

  it.each(["offline", "offline restore"])(
    "keeps %s cache-only events visibly stale",
    async (mode) => {
      if (mode === "offline") {
        Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      }
      await mount({ offlineRestore: mode === "offline restore" });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(calendar.calendarEventsStatusByDate[date]).toBe("ready");
      expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
        title: "Planning call",
        stale: true,
        staleLabel: expect.stringContaining("Last confirmed")
      });
    }
  );

  it("marks a failed background read stale and clears it only after successful recovery", async () => {
    await mount();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await act(async () => window.dispatchEvent(new Event("focus")));

    expect(calendar.calendarEventsStatusByDate[date]).toBe("error");
    expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
      title: "Planning call",
      stale: true,
      staleLabel: expect.stringContaining("Last confirmed")
    });

    const held = heldResponse();
    fetchMock.mockReturnValueOnce(held.promise);
    await act(async () => calendar.refreshCalendarEvents());
    expect(calendar.calendarEventsByDate[date]?.[0]?.stale).toBe(true);
    await act(async () => held.resolve(response()));
    expect(calendar.calendarEventsStatusByDate[date]).toBe("ready");
    expect(calendar.calendarEventsByDate[date]?.[0]?.stale).toBe(false);
  });

  it("marks the current range stale when a refresh resumes offline", async () => {
    await mount();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    await act(async () => window.dispatchEvent(new Event("focus")));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
      title: "Planning call",
      stale: true,
      staleLabel: expect.stringContaining("Last confirmed")
    });
  });

  it("preserves server-reported stale state after a successful refresh", async () => {
    await mount();
    fetchMock.mockResolvedValueOnce(response([{ ...event, stale: true }]));
    await act(async () => calendar.refreshCalendarEvents());

    expect(calendar.calendarEventsStatusByDate[date]).toBe("ready");
    expect(calendar.calendarEventsByDate[date]?.[0]).toMatchObject({
      stale: true,
      staleLabel: expect.stringContaining("Last confirmed")
    });
  });

  it("does not publish a cancelled background response", async () => {
    await mount();
    const held = heldResponse();
    fetchMock.mockReturnValueOnce(held.promise);
    await act(async () => calendar.refreshCalendarEvents());
    await act(async () => calendar.refreshCalendarEvents());
    renderedEvents = [];

    await act(async () => held.resolve(response([{ ...event, title: "Cancelled update" }])));

    expect(calendar.calendarEventsByDate[date]?.[0]?.title).toBe("Planning call");
    expect(renderedEvents).toEqual([]);
  });
});
