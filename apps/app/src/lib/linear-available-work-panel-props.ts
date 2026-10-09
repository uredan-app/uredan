import type { AvailableWorkPanelProps, LinearAvailableWorkItem } from "@uredan/ui";
import type { useLinearAvailableWork } from "@/hooks/use-linear-available-work";

/** Shared host bindings; capture authority remains in the versioned server use case. */
export function linearAvailableWorkPanelProps(
  work: ReturnType<typeof useLinearAvailableWork>
): Pick<
  AvailableWorkPanelProps<LinearAvailableWorkItem>,
  | "provider"
  | "items"
  | "newItemIds"
  | "linear"
  | "busyItemIds"
  | "rowErrors"
  | "captureStates"
  | "loading"
  | "loadingMore"
  | "error"
  | "query"
  | "hasMore"
  | "onAdd"
  | "onAddTo"
  | "onAddToPlanning"
  | "onRetry"
  | "onRetryCapture"
  | "onQueryChange"
  | "onLoadMore"
> {
  return {
    provider: "linear",
    items: work.items,
    newItemIds: work.newItemIds,
    linear: {
      filters: work.filters,
      ...work.facets,
      loading: work.loading,
      onChange: work.changeFilters
    },
    busyItemIds: work.busyItemIds,
    rowErrors: work.rowErrors,
    captureStates: work.captureStates,
    loading: work.loading,
    loadingMore: work.loadingMore,
    error: work.error ?? work.captureRefreshError,
    query: work.query,
    hasMore: work.hasMore,
    onAdd: work.add,
    onAddTo: work.addTo,
    onAddToPlanning: work.addToPlanning,
    onRetry: work.retry,
    onRetryCapture: async (id) => {
      await work.retryCapture(id);
    },
    onQueryChange: work.setQuery,
    onLoadMore: () => {
      void work.loadMore();
    }
  };
}
