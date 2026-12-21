"use client";

import type {
  AvailableWorkCaptureState,
  AzureDevOpsAvailableWorkFilters,
  AzureDevOpsAvailableWorkItem,
  TaskDayValue
} from "@uredan/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  azureDevOpsAvailableWorkClient,
  AzureDevOpsWorkRequestError,
  createAzureDevOpsCaptureRequest,
  type AzureDevOpsAvailableWorkPage,
  type AzureDevOpsCaptureRequest,
  type AzureDevOpsCaptureResult
} from "@/lib/azure-devops-available-work-client";
import {
  availableWorkPlanningDestination,
  mergeSeenWorkItemIds,
  parseSeenWorkItemIds,
  unseenRenderedWorkItemIds,
  type AvailableWorkDestinationInput,
  type AvailableWorkDestinationOption
} from "./use-available-work";

const DEFAULT_FILTERS: AzureDevOpsAvailableWorkFilters & { query: string } = {
  query: "",
  itemKind: "all",
  connectionId: "all",
  organizationId: "all",
  projectId: "all",
  repositoryId: "all",
  workItemType: "all",
  state: "active",
  relationship: "all",
  updated: "any"
};
/**
 * The items while no page is shown. One array for every render, so Planner's and Tasks' effects
 * that depend on `items` run only when the shown page changes, not on every render.
 */
const NO_ITEMS: AzureDevOpsAvailableWorkPage["items"] = [];
const EMPTY_FACETS: AzureDevOpsAvailableWorkPage["facets"] = {
  accounts: [],
  organizations: [],
  projects: [],
  repositories: [],
  workItemTypes: [],
  itemKinds: []
};
type Capture = {
  title: string;
  request: AzureDevOpsCaptureRequest;
  destinationLabel: string;
  running: boolean;
  error?: string;
  recovery?: boolean;
};
type Scope = {
  owner: string;
  active: boolean;
  operations: Map<string, Capture>;
  controllers: Set<AbortController>;
  captured: Map<string, { taskId: string; linkId: string }>;
};
type Query = {
  scope: Scope;
  key: string;
  filters: typeof DEFAULT_FILTERS;
  referenceTime: Date;
  controller: AbortController;
  active: boolean;
  loaded: boolean;
  loadingMore: boolean;
  page: AzureDevOpsAvailableWorkPage | null;
};
type Browse = {
  owner: string | null;
  key: string;
  page: AzureDevOpsAvailableWorkPage | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
};
type Mutation = {
  owner: string | null;
  busyItemIds: string[];
  rowErrors: Record<string, string>;
  recoveries: Record<string, { destinationLabel: string }>;
  captureStates: Record<string, AvailableWorkCaptureState>;
  refreshError: string | null;
};
const emptyMutation = (owner: string | null): Mutation => ({
  owner,
  busyItemIds: [],
  rowErrors: {},
  recoveries: {},
  captureStates: {},
  refreshError: null
});
const seenKey = (owner: string) =>
  `uredan:work-source-seen:v1:${encodeURIComponent(owner)}:azure_devops`;
const active = (scope: Scope) => scope.active;
const activeQuery = (query: Query) => active(query.scope) && query.active;

/** Browser presentation state; all capture authority and placement remain server-owned. */
export function useAzureDevOpsAvailableWork(input: {
  enabled: boolean;
  ownerId: string | null;
  defaultDestination: AvailableWorkDestinationInput | null;
  destinations: readonly AvailableWorkDestinationOption[];
  onCaptureResult: (
    result: AzureDevOpsCaptureResult,
    destinationLabel: string
  ) => void | Promise<void>;
}) {
  const enabled = input.enabled && Boolean(input.ownerId);
  const owner = input.ownerId;
  const ownerReferenceTime = useMemo(() => new Date(), [owner]);
  const [selection, setSelection] = useState(() => ({
    owner,
    filters: DEFAULT_FILTERS,
    referenceTime: ownerReferenceTime
  }));
  const filters = selection.owner === owner ? selection.filters : DEFAULT_FILTERS;
  const referenceTime = selection.owner === owner ? selection.referenceTime : ownerReferenceTime;
  const key = JSON.stringify([filters, referenceTime.toISOString()]);
  const [revision, setRevision] = useState(0);
  const [browse, setBrowse] = useState<Browse>({
    owner: null,
    key: "",
    page: null,
    loading: false,
    loadingMore: false,
    error: null
  });
  const [mutation, setMutation] = useState<Mutation>(() => emptyMutation(owner));
  const [sourceContext, setSourceContext] = useState({
    owner: null as string | null,
    facets: EMPTY_FACETS,
    sourcesConfigured: false
  });
  const [seen, setSeen] = useState<{
    owner: string | null;
    ids: readonly string[];
    fresh: string[];
  }>({ owner: null, ids: [], fresh: [] });
  const scopeRef = useRef<Scope | null>(null);
  const queryRef = useRef<Query | null>(null);

  useEffect(() => {
    setSelection({ owner, filters: DEFAULT_FILTERS, referenceTime: ownerReferenceTime });
    setMutation(emptyMutation(owner));
    setSourceContext({ owner, facets: EMPTY_FACETS, sourcesConfigured: false });
    let ids: readonly string[] = [];
    if (owner) {
      try {
        ids = parseSeenWorkItemIds(window.localStorage.getItem(seenKey(owner)));
      } catch {
        /* The bounded presentation ledger can remain in memory. */
      }
    }
    setSeen({ owner, ids, fresh: [] });
  }, [owner, ownerReferenceTime]);

  useEffect(() => {
    if (!enabled || !owner || seen.owner !== owner || seen.ids.length === 0) return;
    try {
      window.localStorage.setItem(
        seenKey(owner),
        JSON.stringify({ version: 1, itemIds: seen.ids })
      );
    } catch {
      /* Storage failure must not change task authority or capture. */
    }
  }, [enabled, owner, seen.ids, seen.owner]);

  useEffect(() => {
    if (!enabled || !owner) return;
    const scope: Scope = {
      owner,
      active: true,
      operations: new Map(),
      controllers: new Set(),
      captured: new Map()
    };
    scopeRef.current = scope;
    setMutation(emptyMutation(owner));
    return () => {
      scope.active = false;
      for (const controller of scope.controllers) controller.abort();
      if (scopeRef.current === scope) scopeRef.current = null;
    };
  }, [enabled, owner]);

  useEffect(() => {
    const scope = scopeRef.current;
    if (!enabled || !scope || scope.owner !== owner) {
      setBrowse({ owner, key, page: null, loading: false, loadingMore: false, error: null });
      return;
    }
    const controller = new AbortController();
    const query: Query = {
      scope,
      key,
      filters,
      referenceTime,
      controller,
      active: true,
      loaded: false,
      loadingMore: false,
      page: null
    };
    queryRef.current = query;
    setBrowse({ owner, key, page: null, loading: true, loadingMore: false, error: null });
    const timer = window.setTimeout(() => {
      azureDevOpsAvailableWorkClient
        .list(filters, { referenceTime, signal: controller.signal })
        .then((page) => {
          if (!activeQuery(query)) return;
          query.loaded = true;
          setSourceContext({
            owner,
            facets: page.facets,
            sourcesConfigured: page.sourcesConfigured
          });
          query.page = { ...page, items: page.items.filter(({ id }) => !scope.captured.has(id)) };
          setBrowse({
            owner,
            key,
            page: query.page,
            loading: false,
            loadingMore: false,
            error: null
          });
        })
        .catch(() => {
          if (activeQuery(query))
            setBrowse({
              owner,
              key,
              page: null,
              loading: false,
              loadingMore: false,
              error: "Available Azure DevOps work could not be loaded. Try again."
            });
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      query.active = false;
      controller.abort();
      if (queryRef.current === query) queryRef.current = null;
    };
  }, [enabled, filters, key, owner, referenceTime, revision]);

  const changeFilters = useCallback(
    (patch: Partial<typeof DEFAULT_FILTERS>) => {
      setSelection((current) => {
        const previous = current.owner === owner ? current.filters : DEFAULT_FILTERS;
        return {
          owner,
          filters: { ...previous, ...patch },
          referenceTime:
            patch.updated !== undefined && patch.updated !== previous.updated
              ? new Date()
              : current.owner === owner
                ? current.referenceTime
                : ownerReferenceTime
        };
      });
    },
    [owner, ownerReferenceTime]
  );

  const loadMore = useCallback(async () => {
    const query = queryRef.current;
    if (
      !enabled ||
      !query ||
      query.scope.owner !== owner ||
      !activeQuery(query) ||
      !query.loaded ||
      query.loadingMore ||
      !query.page?.nextCursor
    )
      return;
    query.loadingMore = true;
    setBrowse((current) => ({ ...current, loadingMore: true, error: null }));
    try {
      const page = await azureDevOpsAvailableWorkClient.list(query.filters, {
        referenceTime: query.referenceTime,
        cursor: query.page.nextCursor,
        signal: query.controller.signal
      });
      if (!activeQuery(query)) return;
      setSourceContext({
        owner: query.scope.owner,
        facets: page.facets,
        sourcesConfigured: page.sourcesConfigured
      });
      const existing = new Map(query.page.items.map((item) => [item.id, item]));
      for (const item of page.items) if (!existing.has(item.id)) existing.set(item.id, item);
      query.page = {
        ...page,
        items: [...existing.values()].filter(({ id }) => !query.scope.captured.has(id))
      };
      setBrowse({
        owner: query.scope.owner,
        key: query.key,
        page: query.page,
        loading: false,
        loadingMore: false,
        error: null
      });
    } catch {
      if (activeQuery(query))
        setBrowse((current) => ({
          ...current,
          loadingMore: false,
          error: "More Azure DevOps work could not be loaded. Try again."
        }));
    } finally {
      query.loadingMore = false;
    }
  }, [enabled, owner]);

  const publishMutation = useCallback((scope: Scope) => {
    if (!active(scope)) return;
    const next = emptyMutation(scope.owner);
    for (const [id, operation] of scope.operations) {
      if (operation.running) next.busyItemIds.push(id);
      if (operation.error) next.rowErrors[id] = operation.error;
      if (operation.recovery)
        next.recoveries[id] = { destinationLabel: operation.destinationLabel };
      if (operation.running || operation.recovery)
        next.captureStates[id] = {
          title: operation.title,
          destinationLabel: operation.destinationLabel,
          status: operation.running ? (operation.recovery ? "checking" : "adding") : "unknown"
        };
    }
    setMutation((current) => ({
      ...next,
      refreshError: current.owner === scope.owner ? current.refreshError : null
    }));
  }, []);

  const dispatchCapture = useCallback(
    async (scope: Scope, itemId: string, operation: Capture) => {
      if (!active(scope) || operation.running) return null;
      operation.running = true;
      operation.error = undefined;
      publishMutation(scope);
      const controller = new AbortController();
      scope.controllers.add(controller);
      let result: AzureDevOpsCaptureResult;
      try {
        result = await azureDevOpsAvailableWorkClient.capture(operation.request, controller.signal);
      } catch (caught) {
        if (!active(scope)) return null;
        const status = caught instanceof AzureDevOpsWorkRequestError ? caught.status : 0;
        operation.running = false;
        // An authoritative 4xx rejects this attempt. Network/5xx/invalid success
        // responses retain the exact receipt intent until explicitly checked.
        operation.recovery = status === 0 || status >= 500;
        operation.error = operation.recovery
          ? "The capture result is unknown. Check the original request before adding again."
          : status === 409 || status === 404
            ? "This Azure DevOps item changed or is unavailable. Reload available work."
            : status === 403 || status === 401
              ? "Azure DevOps capture is unavailable. Check sign-in, access and connection settings."
              : status === 429
                ? `Azure DevOps capture is temporarily busy.${caught instanceof AzureDevOpsWorkRequestError && caught.retryAfterSeconds ? ` Try again in ${caught.retryAfterSeconds} seconds.` : " Try again later."}`
                : "The Azure DevOps item could not be added. Reload available work and try again.";
        publishMutation(scope);
        return null;
      } finally {
        scope.controllers.delete(controller);
      }
      if (!active(scope)) return null;
      scope.operations.delete(itemId);
      scope.captured.set(itemId, { taskId: result.taskId, linkId: result.linkId });
      const query = queryRef.current;
      if (query?.scope === scope && query.page)
        query.page = { ...query.page, items: query.page.items.filter(({ id }) => id !== itemId) };
      setBrowse((current) =>
        current.owner === scope.owner && current.page
          ? {
              ...current,
              page: { ...current.page, items: current.page.items.filter(({ id }) => id !== itemId) }
            }
          : current
      );
      publishMutation(scope);
      try {
        await input.onCaptureResult(result, operation.destinationLabel);
      } catch {
        if (active(scope))
          setMutation((current) => ({
            ...current,
            refreshError:
              "The task is linked, but the planner could not refresh. Reload the planner."
          }));
      }
      return result;
    },
    [input.onCaptureResult, publishMutation]
  );

  const createTask = useCallback(
    async (item: AzureDevOpsAvailableWorkItem, destination: AvailableWorkDestinationInput) => {
      const scope = scopeRef.current;
      const query = queryRef.current;
      if (
        !enabled ||
        !scope ||
        !active(scope) ||
        scope.owner !== owner ||
        !query ||
        !activeQuery(query) ||
        !query.page?.items.some(({ id }) => id === item.id)
      )
        return null;
      const previous = scope.operations.get(item.id);
      if (previous?.running || previous?.recovery) return null;
      const currentItem = query.page.items.find(({ id }) => id === item.id)!;
      let request: AzureDevOpsCaptureRequest;
      try {
        request = createAzureDevOpsCaptureRequest(currentItem, destination, crypto.randomUUID());
      } catch {
        setMutation((current) => ({
          ...current,
          rowErrors: {
            ...current.rowErrors,
            [item.id]: "This item or destination is unavailable. Reload available work."
          }
        }));
        return null;
      }
      const destinationLabel =
        destination.kind === "planner_date"
          ? destination.plannedDate
          : destination.kind === "weekly_backlog"
            ? `week of ${destination.backlogWeekStart}`
            : destination.kind === "braindump"
              ? "Braindump"
              : destination.kind === "today"
                ? "Today"
                : destination.kind === "all_tasks"
                  ? "Tasks"
                  : destination.kind === "important"
                    ? "Important"
                    : (input.destinations.find(
                        ({ destination: candidate }) =>
                          candidate.kind === "list" &&
                          destination.kind === "list" &&
                          candidate.listId === destination.listId
                      )?.label ?? "the selected destination");
      const operation: Capture = {
        request,
        title: currentItem.title,
        destinationLabel,
        running: false
      };
      scope.operations.set(item.id, operation);
      return dispatchCapture(scope, item.id, operation);
    },
    [dispatchCapture, enabled, input.destinations, owner]
  );

  const retryCapture = useCallback(
    (itemId: string) => {
      const scope = scopeRef.current;
      const operation = scope?.operations.get(itemId);
      return enabled && scope?.owner === owner && operation?.recovery
        ? dispatchCapture(scope, itemId, operation)
        : Promise.resolve(null);
    },
    [dispatchCapture, enabled, owner]
  );

  const visible = enabled && browse.owner === owner && browse.key === key;
  const page = visible ? browse.page : null;
  const items = page?.items ?? NO_ITEMS;
  const markRenderedItemsSeen = useCallback(
    (rendered: readonly AzureDevOpsAvailableWorkItem[]) => {
      if (!enabled || !owner) return;
      const query = queryRef.current;
      if (!query || !activeQuery(query) || query.scope.owner !== owner) return;
      const displayed = new Set(query.page?.items.map(({ id }) => id));
      const ids = rendered
        .filter((item) => item.provider === "azure_devops" && displayed.has(item.id))
        .map(({ id }) => id);
      if (!ids.length) return;
      setSeen((current) => {
        if (current.owner !== owner) return current;
        const fresh = unseenRenderedWorkItemIds(current.ids, ids);
        const nextIds = mergeSeenWorkItemIds(current.ids, ids);
        return {
          owner,
          ids: nextIds,
          fresh: [...new Set([...fresh, ...current.fresh])].slice(0, 500)
        };
      });
    },
    [enabled, owner]
  );
  const destinationById = useMemo(
    () => new Map(input.destinations.map((entry) => [entry.id, entry.destination])),
    [input.destinations]
  );
  const clearNewItemIndicators = useCallback(() => {
    setSeen((current) =>
      current.owner === owner && current.fresh.length > 0 ? { ...current, fresh: [] } : current
    );
  }, [owner]);
  const releaseCapturedLink = useCallback(
    (taskId: string, linkId: string) => {
      const scope = scopeRef.current;
      if (!enabled || !scope?.active || scope.owner !== owner) return;
      for (const [itemId, association] of scope.captured) {
        if (
          association.taskId.toLowerCase() === taskId.toLowerCase() &&
          association.linkId.toLowerCase() === linkId.toLowerCase()
        )
          scope.captured.delete(itemId);
      }
      // Only a fresh server page may expose work again. Different associations
      // and concurrently confirmed captures keep their independent suppression.
      setRevision((current) => current + 1);
    },
    [enabled, owner]
  );

  return {
    items,
    filters,
    query: filters.query,
    loading: enabled && (!visible || browse.loading),
    loadingMore: visible && browse.loadingMore,
    loaded: Boolean(page),
    error: visible ? browse.error : null,
    facets: enabled && sourceContext.owner === owner ? sourceContext.facets : EMPTY_FACETS,
    sourcesConfigured: enabled && sourceContext.owner === owner && sourceContext.sourcesConfigured,
    hasMore: Boolean(page?.nextCursor),
    busyItemIds: enabled && mutation.owner === owner ? mutation.busyItemIds : [],
    rowErrors: enabled && mutation.owner === owner ? mutation.rowErrors : {},
    recoveries: enabled && mutation.owner === owner ? mutation.recoveries : {},
    captureStates: enabled && mutation.owner === owner ? mutation.captureStates : {},
    hasPendingCaptures:
      enabled && mutation.owner === owner && Object.keys(mutation.captureStates).length > 0,
    captureRefreshError: enabled && mutation.owner === owner ? mutation.refreshError : null,
    newItemIds: enabled && seen.owner === owner ? seen.fresh : [],
    hasUnseenItems:
      enabled && seen.owner === owner && items.some(({ id }) => !seen.ids.includes(id)),
    changeFilters,
    setQuery: (query: string) => changeFilters({ query }),
    loadMore,
    createTask,
    retryCapture,
    markRenderedItemsSeen,
    clearNewItemIndicators,
    releaseCapturedLink,
    retry: () => setRevision((current) => current + 1),
    add: async (item: AzureDevOpsAvailableWorkItem) => {
      if (input.defaultDestination) await createTask(item, input.defaultDestination);
    },
    addTo: async (item: AzureDevOpsAvailableWorkItem, destinationId: string) => {
      const destination = destinationById.get(destinationId);
      if (destination) await createTask(item, destination);
    },
    addToPlanning: async (item: AzureDevOpsAvailableWorkItem, value: TaskDayValue) => {
      const destination = availableWorkPlanningDestination(value);
      if (destination) await createTask(item, destination);
    }
  };
}
