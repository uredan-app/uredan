"use client";

import {
  calendarEventsForDate,
  parseCalendarEventsListResponse
} from "@/lib/calendar-events-client";
import type { PlannerReplica, PlannerReplicaCalendarEventRange } from "@/lib/planner-replica";
import type { SyncActivityTracker } from "@/lib/sync-activity";
import type { DayTimelineEvent } from "@uredan/ui";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

type CalendarEventsStatus = "idle" | "loading" | "ready" | "error";

type UsePlannerCalendarOptions = {
  calendarEventsEnabled: boolean;
  dates: string[];
  offlineRestore: boolean;
  purgeRevision: number;
  replicaRef: RefObject<PlannerReplica | null>;
  startDate: string;
  storageReady: boolean;
  timeZone: string;
  usesReplica: boolean;
  syncActivity?: SyncActivityTracker;
};

export function usePlannerCalendar({
  calendarEventsEnabled,
  dates,
  offlineRestore,
  purgeRevision,
  replicaRef,
  startDate,
  storageReady,
  timeZone,
  usesReplica,
  syncActivity
}: UsePlannerCalendarOptions) {
  const [eventsByDate, setEventsByDate] = useState<Record<string, DayTimelineEvent[]>>({});
  const [statusByDate, setStatusByDate] = useState<Record<string, CalendarEventsStatus>>({});
  const [pendingEventIds, setPendingEventIds] = useState<Set<string>>(() => new Set());
  const initializedDatesRef = useRef(new Set<string>());
  const [refreshVersion, setRefreshVersion] = useState(0);
  const refreshCalendarEvents = useCallback(() => {
    setRefreshVersion((current) => current + 1);
  }, []);

  useEffect(() => {
    if (purgeRevision === 0) return;
    initializedDatesRef.current.clear();
    setEventsByDate({});
    setStatusByDate({});
  }, [purgeRevision]);

  useEffect(() => {
    if (!calendarEventsEnabled && !offlineRestore) return;
    const requestRefresh = () => {
      if (document.visibilityState === "visible") {
        setRefreshVersion((current) => current + 1);
      }
    };
    window.addEventListener("online", requestRefresh);
    window.addEventListener("focus", requestRefresh);
    document.addEventListener("visibilitychange", requestRefresh);
    const intervalId = window.setInterval(requestRefresh, 30_000);
    return () => {
      window.removeEventListener("online", requestRefresh);
      window.removeEventListener("focus", requestRefresh);
      document.removeEventListener("visibilitychange", requestRefresh);
      window.clearInterval(intervalId);
    };
  }, [calendarEventsEnabled, offlineRestore]);

  useEffect(() => {
    // Reading both revisions makes focus/online/interval refreshes and replica
    // purges explicit dependencies while preserving the selected projection.
    void refreshVersion;
    void purgeRevision;
    if ((!calendarEventsEnabled && !offlineRestore) || (usesReplica && !storageReady)) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    let activity: ReturnType<SyncActivityTracker["start"]> | undefined;
    const requestStartDate = startDate;
    const requestEndDate = dates.at(-1)!;
    const initialLoad = dates.some((date) => !initializedDatesRef.current.has(date));
    dates.forEach((date) => initializedDatesRef.current.add(date));
    if (initialLoad) {
      setStatusByDate((current) => ({
        ...current,
        ...Object.fromEntries(dates.map((date) => [date, "loading" as const]))
      }));
    }
    const projectRange = (
      events: Parameters<typeof calendarEventsForDate>[0],
      forceStale = false
    ) =>
      Object.fromEntries(
        dates.map((date) => [date, calendarEventsForDate(events, date, timeZone, { forceStale })])
      );
    void (async () => {
      let cachedRange: PlannerReplicaCalendarEventRange | null = null;
      const replica = usesReplica ? replicaRef.current : null;
      const browserOffline = typeof navigator !== "undefined" && !navigator.onLine;
      const cacheOnly = !calendarEventsEnabled || offlineRestore || browserOffline;
      if (replica) {
        try {
          cachedRange = await replica.loadCalendarEventRange(requestStartDate, requestEndDate);
          if (cancelled || controller.signal.aborted) return;
          if (cachedRange) {
            // Routine background reads keep the already-confirmed projection
            // stable. Only a restored/cache-only snapshot needs stale feedback.
            const cachedEvents = cachedRange.events;
            setEventsByDate((current) => {
              if (
                !initialLoad &&
                !cacheOnly &&
                dates.every((date) => current[date] !== undefined)
              ) {
                return current;
              }
              return { ...current, ...projectRange(cachedEvents, true) };
            });
          } else if (initialLoad) {
            setEventsByDate((current) => {
              const next = { ...current };
              dates.forEach((date) => delete next[date]);
              return next;
            });
          }
        } catch {
          if (initialLoad) {
            setEventsByDate((current) => {
              const next = { ...current };
              dates.forEach((date) => delete next[date]);
              return next;
            });
          }
        }
      }

      if (cacheOnly) {
        if (cancelled || controller.signal.aborted) return;
        setStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(
            dates.map((date) => [date, cachedRange ? ("ready" as const) : ("error" as const)])
          )
        }));
        return;
      }

      activity = syncActivity?.start("Calendar events");
      try {
        const response = await fetch(
          `/api/calendar/events/v3?start=${encodeURIComponent(requestStartDate)}&days=${dates.length}`,
          {
            method: "GET",
            headers: { accept: "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal
          }
        );
        if (!response.ok) throw new Error("Calendar events could not be loaded.");
        const { events, projectionEpoch } = parseCalendarEventsListResponse(await response.json());
        if (cancelled || controller.signal.aborted) return;
        if (replica) {
          const cached = await replica.cacheCalendarEventRange({
            startDate: requestStartDate,
            endDate: requestEndDate,
            projectionEpoch,
            events
          });
          if (!cached) throw new Error("An older calendar projection was ignored.");
        }
        if (cancelled || controller.signal.aborted) return;
        activity?.counts([{ label: "Events received", value: events.length }]);
        activity?.finish();
        setEventsByDate((current) => ({ ...current, ...projectRange(events) }));
        setStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(dates.map((date) => [date, "ready" as const]))
        }));
      } catch {
        activity?.finish(controller.signal.aborted ? "cancelled" : "failed");
        if (cancelled || controller.signal.aborted) return;
        if (cachedRange) {
          const retainedEvents = projectRange(cachedRange.events, true);
          setEventsByDate((current) => ({ ...current, ...retainedEvents }));
        }
        setStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(dates.map((date) => [date, "error" as const]))
        }));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      activity?.finish("cancelled");
    };
  }, [
    calendarEventsEnabled,
    dates,
    offlineRestore,
    purgeRevision,
    refreshVersion,
    replicaRef,
    startDate,
    storageReady,
    timeZone,
    usesReplica,
    syncActivity
  ]);

  const setEventPending = useCallback((eventId: string, pending: boolean): void => {
    setPendingEventIds((current) => {
      const next = new Set(current);
      if (pending) next.add(eventId);
      else next.delete(eventId);
      return next;
    });
  }, []);

  const setEventDisposition = useCallback(
    (eventId: string, plannerDisposition: "visible" | "dismissed" | "task_created"): void => {
      setEventsByDate((current) =>
        Object.fromEntries(
          Object.entries(current).map(([date, events]) => [
            date,
            events.map((event) => (event.id === eventId ? { ...event, plannerDisposition } : event))
          ])
        )
      );
    },
    []
  );

  const focusCalendarEvent = useCallback(function focusEvent(eventId: string, attempts = 12): void {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const control = document.querySelector<HTMLElement>(
          `[data-calendar-event-id="${eventId}"] button:not([disabled])`
        );
        if (control?.getClientRects().length) {
          control.focus();
          return;
        }
        if (attempts > 0) window.setTimeout(() => focusEvent(eventId, attempts - 1), 50);
      });
    });
  }, []);

  return {
    calendarEventPendingIds: pendingEventIds,
    calendarEventsByDate: eventsByDate,
    calendarEventsStatusByDate: statusByDate,
    focusCalendarEvent,
    refreshCalendarEvents,
    setCalendarEventDisposition: setEventDisposition,
    setCalendarEventPending: setEventPending
  };
}
