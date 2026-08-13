"use client";

import { useActivePageRevalidation } from "@/hooks/use-active-page-revalidation";
import { PLANNER_WINDOW_DAYS } from "@/lib/planner";
import {
  appendPlannerRangePage,
  mergePlannerRange,
  type PlannerMutationState
} from "@/lib/planner-mutations";
import {
  canReuseInitialPlannerRange,
  plannerRangeLoadMoreNeedsRefresh
} from "@/lib/planner-range-pagination";
import { isTaskSystemConflict } from "@/lib/task-system-request";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction
} from "react";

import {
  addDates,
  capturePlannerBackgroundFocus,
  fetchPlannerRange,
  plannerRangeKey,
  removeDates,
  restorePlannerBackgroundFocus,
  type PlannerRangePageRequest,
  type PlannerRangePagination,
  type PlannerRangeRequest
} from "./planner-core";

type UsePlannerRangeOptions = {
  dateKey: string;
  dates: string[];
  initialDates: string[];
  initialNextCursor: string | null;
  initialWeekStart: string;
  mode: "mock" | "live";
  mutationRevisionRef: MutableRefObject<number>;
  offlineRestore: boolean;
  placementPending: boolean;
  pendingMutationCount: number;
  setActionAnnouncement: Dispatch<SetStateAction<string>>;
  setMutationState: (
    next: PlannerMutationState | ((current: PlannerMutationState) => PlannerMutationState)
  ) => void;
  setNotice: Dispatch<SetStateAction<string | null>>;
  startDate: string;
  usesReplica: boolean;
  visibleRangeKey: string;
};

export function usePlannerRange({
  dateKey,
  dates,
  initialDates,
  initialNextCursor,
  initialWeekStart,
  mode,
  mutationRevisionRef,
  offlineRestore,
  placementPending,
  pendingMutationCount,
  setActionAnnouncement,
  setMutationState,
  setNotice,
  startDate,
  usesReplica,
  visibleRangeKey
}: UsePlannerRangeOptions) {
  const rangeRequestRef = useRef(0);
  const plannerRangeRequestRef = useRef<PlannerRangeRequest | null>(null);
  const loadMorePlannerRangeRef = useRef<PlannerRangePageRequest | null>(null);
  const visibleRangeKeyRef = useRef(visibleRangeKey);
  const rangePaginationKeyRef = useRef(plannerRangeKey(initialWeekStart, PLANNER_WINDOW_DAYS));
  const loadMoreStatusRef = useRef<HTMLParagraphElement>(null);
  const [rangePagination, setRangePagination] = useState<PlannerRangePagination>(() => ({
    key: plannerRangeKey(initialWeekStart, PLANNER_WINDOW_DAYS),
    nextCursor: initialNextCursor,
    loading: false,
    exhaustedByUser: false
  }));
  const requestPlannerRevalidationRef = useRef<() => void>(() => undefined);
  const loadedDatesRef = useRef(new Set(initialDates));
  const [loadedDates, setLoadedDates] = useState<ReadonlySet<string>>(() => new Set(initialDates));
  const [loadingDates, setLoadingDates] = useState<ReadonlySet<string>>(() => new Set());
  const [failedDates, setFailedDates] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    visibleRangeKeyRef.current = visibleRangeKey;
    rangePaginationKeyRef.current = rangePagination.key;
  }, [rangePagination.key, visibleRangeKey]);

  const markDatesLoading = useCallback((nextDates: string[]) => {
    setLoadingDates((current) => addDates(current, nextDates));
    setFailedDates((current) => removeDates(current, nextDates));
  }, []);

  const markDatesLoaded = useCallback((nextDates: string[]) => {
    for (const date of nextDates) loadedDatesRef.current.add(date);
    setLoadedDates((current) => addDates(current, nextDates));
    setLoadingDates((current) => removeDates(current, nextDates));
    setFailedDates((current) => removeDates(current, nextDates));
  }, []);

  const markDatesFailed = useCallback((nextDates: string[]) => {
    const unloadedDates = nextDates.filter((date) => !loadedDatesRef.current.has(date));
    setLoadingDates((current) => removeDates(current, nextDates));
    setFailedDates((current) => addDates(current, unloadedDates));
  }, []);

  const loadVisiblePlannerRange = useCallback(
    async (options: { background?: boolean; force?: boolean } = {}): Promise<boolean> => {
      if (mode !== "live" || usesReplica || offlineRestore) return false;

      const unloadedDates = dates.filter((date) => !loadedDatesRef.current.has(date));
      if (
        !options.force &&
        canReuseInitialPlannerRange({
          startDate,
          initialWeekStart,
          unloadedDateCount: unloadedDates.length,
          visibleRangeKey: plannerRangeKey(startDate, PLANNER_WINDOW_DAYS),
          paginationRangeKey: rangePaginationKeyRef.current
        })
      ) {
        return true;
      }

      const requestKey = `${startDate}:${dateKey}`;
      const existingRequest = plannerRangeRequestRef.current;
      if (existingRequest?.key === requestKey) return existingRequest.promise;
      existingRequest?.controller.abort();
      loadMorePlannerRangeRef.current = null;

      const backgroundFocus = options.background ? capturePlannerBackgroundFocus() : null;
      const controller = new AbortController();
      const requestId = ++rangeRequestRef.current;
      if (!options.background || unloadedDates.length > 0) {
        markDatesLoading(unloadedDates);
      }
      const promise = (async () => {
        try {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const mutationRevision = mutationRevisionRef.current;
            const page = await fetchPlannerRange(startDate, PLANNER_WINDOW_DAYS, controller.signal);
            if (requestId !== rangeRequestRef.current) return false;
            if (mutationRevision !== mutationRevisionRef.current) continue;

            setMutationState((current) => mergePlannerRange(current, page.tasks, dates));
            setRangePagination({
              key: plannerRangeKey(startDate, PLANNER_WINDOW_DAYS),
              nextCursor: page.nextCursor,
              loading: false,
              exhaustedByUser: false
            });
            markDatesLoaded(dates);
            if (backgroundFocus) restorePlannerBackgroundFocus(backgroundFocus);
            if (!options.background) setNotice(null);
            return true;
          }

          throw new Error("The planner changed while the date range was loading.");
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return false;
          if (requestId !== rangeRequestRef.current) return false;
          if (!options.background || unloadedDates.length > 0) {
            markDatesFailed(unloadedDates);
            setNotice("This date range could not be loaded. Your current tasks are still visible.");
          }
          return false;
        }
      })();
      plannerRangeRequestRef.current = { key: requestKey, controller, promise };
      void promise.finally(() => {
        if (plannerRangeRequestRef.current?.promise === promise) {
          plannerRangeRequestRef.current = null;
        }
      });
      return promise;
    },
    [
      dateKey,
      dates,
      initialWeekStart,
      markDatesFailed,
      markDatesLoaded,
      markDatesLoading,
      mode,
      mutationRevisionRef,
      offlineRestore,
      setMutationState,
      setNotice,
      startDate,
      usesReplica
    ]
  );

  const loadMoreVisiblePlannerRange = useCallback(async (): Promise<void> => {
    const key = plannerRangeKey(startDate, PLANNER_WINDOW_DAYS);
    const cursor = rangePagination.key === key ? rangePagination.nextCursor : null;
    if (
      mode !== "live" ||
      offlineRestore ||
      cursor === null ||
      rangePagination.loading ||
      loadMorePlannerRangeRef.current !== null
    ) {
      return;
    }

    const request = { key, cursor };
    loadMorePlannerRangeRef.current = request;
    setRangePagination((current) =>
      current.key === key && current.nextCursor === cursor ? { ...current, loading: true } : current
    );

    try {
      const page = await fetchPlannerRange(startDate, PLANNER_WINDOW_DAYS, undefined, cursor);
      if (loadMorePlannerRangeRef.current !== request || visibleRangeKeyRef.current !== key) return;

      setMutationState((current) => appendPlannerRangePage(current, page.tasks, dates));
      setRangePagination((current) =>
        current.key === key && current.nextCursor === cursor
          ? {
              key,
              nextCursor: page.nextCursor,
              loading: false,
              exhaustedByUser: page.nextCursor === null
            }
          : current
      );
      setNotice(null);
      const message =
        page.nextCursor === null
          ? `Loaded ${page.tasks.length} more tasks. All tasks in this planner range are loaded.`
          : `Loaded ${page.tasks.length} more tasks.`;
      setActionAnnouncement(message);
      if (page.nextCursor === null) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => loadMoreStatusRef.current?.focus());
        });
      }
    } catch (error) {
      if (loadMorePlannerRangeRef.current !== request) return;
      if (plannerRangeLoadMoreNeedsRefresh(isTaskSystemConflict(error) ? error.status : null)) {
        setRangePagination((current) =>
          current.key === key && current.nextCursor === cursor
            ? { ...current, loading: false }
            : current
        );
        const refreshingMessage =
          "The planner changed while loading more tasks. Refreshing its first page…";
        setNotice(refreshingMessage);
        setActionAnnouncement(refreshingMessage);
        const refreshed = await loadVisiblePlannerRange({ background: true, force: true });
        const message = refreshed
          ? "The planner changed, so its first page was refreshed. Load more tasks again."
          : "The planner changed, but its first page could not be refreshed. Change weeks to retry.";
        setNotice(message);
        setActionAnnouncement(message);
        return;
      }
      const message =
        "More planner tasks could not be loaded. Your current tasks are still visible.";
      setRangePagination((current) =>
        current.key === key && current.nextCursor === cursor
          ? { ...current, loading: false }
          : current
      );
      setNotice(message);
      setActionAnnouncement(message);
    } finally {
      if (loadMorePlannerRangeRef.current === request) loadMorePlannerRangeRef.current = null;
    }
  }, [
    dates,
    loadVisiblePlannerRange,
    mode,
    offlineRestore,
    rangePagination.key,
    rangePagination.loading,
    rangePagination.nextCursor,
    setActionAnnouncement,
    setMutationState,
    setNotice,
    startDate
  ]);

  const requestPlannerRevalidation = useActivePageRevalidation({
    enabled: mode === "live" && !usesReplica && !offlineRestore,
    blocked: placementPending || pendingMutationCount > 0,
    onRevalidate: async () => {
      await loadVisiblePlannerRange({ background: true, force: true });
    }
  });

  useEffect(() => {
    requestPlannerRevalidationRef.current = requestPlannerRevalidation;
  }, [requestPlannerRevalidation]);

  useEffect(() => {
    if (mode !== "live" || usesReplica || offlineRestore) return;
    void loadVisiblePlannerRange();
    const requestKey = `${startDate}:${dateKey}`;
    return () => {
      const request = plannerRangeRequestRef.current;
      if (request?.key !== requestKey) return;
      request.controller.abort();
      plannerRangeRequestRef.current = null;
    };
  }, [dateKey, loadVisiblePlannerRange, mode, offlineRestore, startDate, usesReplica]);

  return {
    failedDates,
    loadMoreStatusRef,
    loadMoreVisiblePlannerRange,
    loadVisiblePlannerRange,
    loadedDates,
    loadedDatesRef,
    loadingDates,
    markDatesFailed,
    markDatesLoaded,
    markDatesLoading,
    rangePagination,
    requestPlannerRevalidation,
    requestPlannerRevalidationRef
  };
}
