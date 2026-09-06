"use client";

import type { AvailableWorkDestination, AvailableWorkItem, TaskDayValue } from "@uredan/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";

export type AvailableWorkDestinationInput =
  | { kind: "braindump"; beforeTaskId?: string; afterTaskId?: string }
  | { kind: "planner_date"; plannedDate: string; beforeTaskId?: string; afterTaskId?: string }
  | {
      kind: "weekly_backlog";
      backlogWeekStart: string;
      beforeTaskId?: string;
      afterTaskId?: string;
    }
  | { kind: "today" }
  | { kind: "all_tasks" }
  | { kind: "important" }
  | { kind: "list"; listId: string }
  | { kind: "quick_add" };

export type AvailableWorkDestinationOption = AvailableWorkDestination & {
  destination: AvailableWorkDestinationInput;
};

export function plannerDateAvailableWorkDestination(
  selectedDate: string
): AvailableWorkDestinationInput {
  return { kind: "planner_date", plannedDate: selectedDate };
}

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const weeklyBacklogPrefix = "backlog:";

export function availableWorkPlanningDestination(
  value: TaskDayValue
): AvailableWorkDestinationInput | undefined {
  if (value === null) return { kind: "braindump" };
  if (value.startsWith(weeklyBacklogPrefix)) {
    const backlogWeekStart = value.slice(weeklyBacklogPrefix.length);
    return dateOnlyPattern.test(backlogWeekStart)
      ? { kind: "weekly_backlog", backlogWeekStart }
      : undefined;
  }
  return dateOnlyPattern.test(value) ? { kind: "planner_date", plannedDate: value } : undefined;
}

type AvailableWorkResponse = {
  items: AvailableWorkItem[];
  nextCursor: string | null;
  sourcesConfigured: boolean;
  facets: AvailableWorkFacets;
};

export type AvailableWorkFacets = Readonly<{
  organizations: readonly string[];
  repositories: readonly Readonly<{
    owner: string;
    name: string;
    sourceContainer: string;
  }>[];
}>;

export type AvailableWorkLifecycleFilter = "active" | AvailableWorkItem["lifecycleState"];
export type AvailableWorkUpdatedFilter = "any" | "day" | "week" | "month";

export type AvailableWorkFilters = Readonly<{
  query: string;
  itemKind: "all" | AvailableWorkItem["itemKind"];
  relationship: "all" | AvailableWorkItem["relationship"];
  organization: "all" | string;
  repository: "all" | string;
  lifecycle: AvailableWorkLifecycleFilter;
  updated: AvailableWorkUpdatedFilter;
}>;

const EMPTY_FACETS: AvailableWorkFacets = { organizations: [], repositories: [] };
const SEEN_ITEMS_VERSION = 1;
const MAX_SEEN_ITEM_IDS = 500;

const safeProviderText = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) =>
      [...value].every((character) => {
        const codePoint = character.codePointAt(0)!;
        return (
          codePoint > 31 &&
          (codePoint < 127 || codePoint > 159) &&
          (codePoint < 8_234 || codePoint > 8_238) &&
          (codePoint < 8_294 || codePoint > 8_297)
        );
      })
    );
const availableWorkResponseSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.uuid(),
            provider: z.literal("github"),
            title: safeProviderText(500),
            itemKind: z.enum(["issue", "pull_request", "discussion"]),
            lifecycleState: z.enum(["open", "draft", "closed", "merged"]),
            relationship: z.enum(["none", "assigned", "review_requested", "author"]),
            repository: z
              .object({
                owner: safeProviderText(100),
                name: safeProviderText(100),
                number: z.number().int().positive()
              })
              .strict(),
            accountLabels: z.array(safeProviderText(100)).max(25),
            externalUrl: z.url().max(2_048),
            providerUpdatedAt: z.iso.datetime({ offset: true }),
            lastConfirmedAt: z.iso.datetime({ offset: true }),
            stale: z.boolean()
          })
          .strict()
          .refine((item) => {
            const exact = exactGithubItemQuery(item.externalUrl);
            return (
              exact !== null &&
              exact.owner.toLowerCase() === item.repository.owner.toLowerCase() &&
              exact.repository.toLowerCase() === item.repository.name.toLowerCase() &&
              exact.number === item.repository.number &&
              exact.itemKind === item.itemKind
            );
          })
      )
      .max(100),
    nextCursor: z.string().min(1).max(2_048).nullable(),
    sourcesConfigured: z.boolean(),
    facets: z
      .object({
        organizations: z.array(safeProviderText(100)).max(250),
        repositories: z
          .array(
            z
              .object({
                owner: safeProviderText(100),
                name: safeProviderText(100),
                sourceContainer: safeProviderText(220)
              })
              .strict()
          )
          .max(1_000)
      })
      .strict()
  })
  .strict();
const createTaskResponseSchema = z
  .object({
    itemId: z.uuid(),
    taskId: z.uuid(),
    linkId: z.uuid(),
    result: z.enum(["created", "already_linked"]),
    destination: z.unknown()
  })
  .strict();

export function parseAvailableWorkResponse(value: unknown): AvailableWorkResponse {
  return availableWorkResponseSchema.parse(value) as AvailableWorkResponse;
}

function updatedAfterForFilter(filter: AvailableWorkUpdatedFilter, now: Date): string | undefined {
  const duration = {
    any: 0,
    day: 24 * 60 * 60_000,
    week: 7 * 24 * 60 * 60_000,
    month: 30 * 24 * 60 * 60_000
  }[filter];
  return duration === 0 ? undefined : new Date(now.getTime() - duration).toISOString();
}

export function createAvailableWorkSearchParams(
  filters: AvailableWorkFilters,
  options: { cursor?: string | null; pageSize?: number; now?: Date } = {}
): URLSearchParams {
  const search = new URLSearchParams({ pageSize: String(options.pageSize ?? 25) });
  if (options.cursor) search.set("cursor", options.cursor);
  if (filters.query.trim()) search.set("query", filters.query.trim());
  if (filters.itemKind !== "all") search.set("itemKind", filters.itemKind);
  if (filters.relationship !== "all") search.set("relationship", filters.relationship);
  if (filters.organization !== "all") {
    search.set("sourceOrganization", filters.organization);
  }
  if (filters.repository !== "all") search.set("sourceContainer", filters.repository);
  if (filters.lifecycle !== "active") search.set("lifecycleState", filters.lifecycle);
  const updatedAfter = updatedAfterForFilter(filters.updated, options.now ?? new Date());
  if (updatedAfter) search.set("updatedAfter", updatedAfter);
  return search;
}

function seenItemsStorageKey(identity: string): string {
  return `uredan:work-source-seen:v${SEEN_ITEMS_VERSION}:${encodeURIComponent(identity)}:github`;
}

export function parseSeenWorkItemIds(value: string | null): readonly string[] {
  if (!value) return [];
  try {
    const parsed = z
      .object({
        version: z.literal(SEEN_ITEMS_VERSION),
        itemIds: z.array(z.uuid()).max(MAX_SEEN_ITEM_IDS)
      })
      .strict()
      .parse(JSON.parse(value));
    return parsed.itemIds;
  } catch {
    return [];
  }
}

export function mergeSeenWorkItemIds(
  current: readonly string[],
  rendered: readonly string[]
): readonly string[] {
  return [...new Set([...rendered, ...current])].slice(0, MAX_SEEN_ITEM_IDS);
}

export function unseenRenderedWorkItemIds(
  seen: readonly string[],
  rendered: readonly string[]
): readonly string[] {
  const seenSet = new Set(seen);
  return [...new Set(rendered.filter((id) => !seenSet.has(id)))];
}

type AvailableWorkTaskDraft = Readonly<{
  title: string;
  plannedMinutes?: number | null;
  plannedDate?: string | null;
  backlogWeekStart?: string | null;
  priority?: "none" | "low" | "medium" | "high";
  listId?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  labelIds?: string[];
}>;

function visibleAvailableWorkItems(
  items: readonly AvailableWorkItem[],
  discussionsEnabled: boolean
): AvailableWorkItem[] {
  return discussionsEnabled ? [...items] : items.filter((item) => item.itemKind !== "discussion");
}

function exactGithubItemQuery(value: string): {
  query: string;
  itemKind: "issue" | "pull_request" | "discussion";
  owner: string;
  repository: string;
  number: number;
} | null {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== "github.com" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      parts.length !== 4 ||
      !/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(parts[0]!) ||
      !/^[A-Za-z0-9._-]{1,100}$/.test(parts[1]!) ||
      !["issues", "pull", "discussions"].includes(parts[2]!) ||
      !/^[1-9]\d*$/.test(parts[3]!) ||
      url.pathname !== `/${parts.join("/")}`
    ) {
      return null;
    }
    return {
      query: `${parts[0]}/${parts[1]}`,
      itemKind:
        parts[2] === "issues" ? "issue" : parts[2] === "pull" ? "pull_request" : "discussion",
      owner: parts[0]!,
      repository: parts[1]!,
      number: Number(parts[3])
    };
  } catch {
    return null;
  }
}

export function useAvailableWork(input: {
  enabled: boolean;
  discussionsEnabled?: boolean;
  seenStateIdentity?: string | null;
  defaultDestination: AvailableWorkDestinationInput;
  destinations: readonly AvailableWorkDestinationOption[];
  onTaskCreated: (taskId: string) => void | Promise<void>;
}) {
  const [items, setItems] = useState<AvailableWorkItem[]>([]);
  const [loading, setLoading] = useState(input.enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [sourcesConfigured, setSourcesConfigured] = useState(false);
  const [facets, setFacets] = useState<AvailableWorkFacets>(EMPTY_FACETS);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [itemKind, setItemKind] = useState<"all" | "issue" | "pull_request" | "discussion">("all");
  const [relationship, setRelationship] = useState<
    "all" | "none" | "assigned" | "review_requested" | "author"
  >("all");
  const [organization, setOrganizationState] = useState<"all" | string>("all");
  const [repository, setRepository] = useState<"all" | string>("all");
  const [lifecycle, setLifecycle] = useState<AvailableWorkLifecycleFilter>("active");
  const [updated, setUpdatedState] = useState<AvailableWorkUpdatedFilter>("any");
  const [updatedReferenceTime, setUpdatedReferenceTime] = useState(() => new Date());
  const [seenItemIds, setSeenItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const [newItemIds, setNewItemIds] = useState<ReadonlySet<string>>(() => new Set());
  const [seenStateReady, setSeenStateReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);

  const filters = useMemo<AvailableWorkFilters>(
    () => ({ query, itemKind, relationship, organization, repository, lifecycle, updated }),
    [itemKind, lifecycle, organization, query, relationship, repository, updated]
  );

  useEffect(() => {
    if (!input.discussionsEnabled && itemKind === "discussion") {
      setItemKind("all");
    }
  }, [input.discussionsEnabled, itemKind]);

  const setUpdated = useCallback((nextUpdated: AvailableWorkUpdatedFilter) => {
    setUpdatedReferenceTime(new Date());
    setUpdatedState(nextUpdated);
  }, []);

  useEffect(() => {
    setSeenStateReady(false);
    setNewItemIds(new Set());
    if (!input.seenStateIdentity) {
      setSeenItemIds(new Set());
      setSeenStateReady(true);
      return;
    }
    try {
      setSeenItemIds(
        new Set(
          parseSeenWorkItemIds(
            window.localStorage.getItem(seenItemsStorageKey(input.seenStateIdentity))
          )
        )
      );
    } catch {
      setSeenItemIds(new Set());
    }
    setSeenStateReady(true);
  }, [input.seenStateIdentity]);

  useEffect(() => {
    if (!input.enabled) {
      setItems([]);
      setNewItemIds(new Set());
      setSourcesConfigured(false);
      setFacets(EMPTY_FACETS);
      setNextCursor(null);
      setLoading(false);
      setLoaded(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoaded(false);
    setNextCursor(null);
    setError(null);
    const timer = window.setTimeout(() => {
      const search = createAvailableWorkSearchParams(filters, { now: updatedReferenceTime });
      fetch(`/api/work-sources/available/v2?${search.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
        headers: { Accept: "application/json" }
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Available GitHub work could not be loaded.");
          return parseAvailableWorkResponse(await response.json());
        })
        .then((page) => {
          setItems(visibleAvailableWorkItems(page.items, Boolean(input.discussionsEnabled)));
          setNextCursor(page.nextCursor);
          setSourcesConfigured(page.sourcesConfigured);
          setFacets(page.facets);
          setLoaded(true);
        })
        .catch((caught) => {
          if (controller.signal.aborted) return;
          setError(
            caught instanceof Error ? caught.message : "Available GitHub work could not be loaded."
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [filters, input.discussionsEnabled, input.enabled, revision, updatedReferenceTime]);

  const destinationById = useMemo(
    () => new Map(input.destinations.map((entry) => [entry.id, entry.destination])),
    [input.destinations]
  );

  const setOrganization = useCallback(
    (nextOrganization: "all" | string) => {
      setOrganizationState(nextOrganization);
      setRepository((currentRepository) => {
        if (currentRepository === "all" || nextOrganization === "all") return currentRepository;
        return facets.repositories.some(
          (candidate) =>
            candidate.sourceContainer === currentRepository && candidate.owner === nextOrganization
        )
          ? currentRepository
          : "all";
      });
    },
    [facets.repositories]
  );

  const markRenderedItemsSeen = useCallback(
    (renderedItems: readonly AvailableWorkItem[]) => {
      if (!seenStateReady || renderedItems.length === 0) return;
      const renderedIds = renderedItems.map(({ id }) => id);
      const newlyRenderedIds = unseenRenderedWorkItemIds([...seenItemIds], renderedIds);
      if (newlyRenderedIds.length === 0) return;

      setNewItemIds((currentSet) => new Set([...currentSet, ...newlyRenderedIds]));
      const nextIds = mergeSeenWorkItemIds([...seenItemIds], renderedIds);
      setSeenItemIds(new Set(nextIds));
      if (input.seenStateIdentity) {
        try {
          window.localStorage.setItem(
            seenItemsStorageKey(input.seenStateIdentity),
            JSON.stringify({ version: SEEN_ITEMS_VERSION, itemIds: nextIds })
          );
        } catch {
          // Presentation state stays in memory when browser storage is unavailable.
        }
      }
    },
    [input.seenStateIdentity, seenItemIds, seenStateReady]
  );

  const clearNewItemIndicators = useCallback(() => setNewItemIds(new Set()), []);

  const createTask = useCallback(
    async (item: AvailableWorkItem, destination: AvailableWorkDestinationInput) => {
      if (busyItemId) return;
      setBusyItemId(item.id);
      setError(null);
      try {
        const response = await fetch(
          `/api/work-sources/items/${encodeURIComponent(item.id)}/task`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ destination, idempotencyKey: crypto.randomUUID() })
          }
        );
        if (!response.ok) throw new Error("The GitHub item could not be added.");
        const output = createTaskResponseSchema.parse(await response.json());
        setItems((current) => current.filter((candidate) => candidate.id !== item.id));
        await input.onTaskCreated(output.taskId);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "The GitHub item could not be added.");
      } finally {
        setBusyItemId(null);
      }
    },
    [busyItemId, input]
  );

  const createTaskStrict = useCallback(
    async (
      item: AvailableWorkItem,
      destination: AvailableWorkDestinationInput,
      taskDraft: AvailableWorkTaskDraft,
      idempotencyKey: string
    ): Promise<{ taskId: string; result: "created" | "already_linked" }> => {
      const response = await fetch(`/api/work-sources/items/${encodeURIComponent(item.id)}/task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination, taskDraft, idempotencyKey })
      });
      if (!response.ok) throw new Error("The GitHub item could not be added.");
      const output = createTaskResponseSchema.parse(await response.json());
      setItems((current) => current.filter((candidate) => candidate.id !== item.id));
      await input.onTaskCreated(output.taskId);
      return output;
    },
    [input]
  );

  const resolveExactUrl = useCallback(
    async (value: string): Promise<AvailableWorkItem | null> => {
      const exact = exactGithubItemQuery(value.trim());
      if (!exact) return null;
      if (exact.itemKind === "discussion" && !input.discussionsEnabled) return null;
      const search = new URLSearchParams({
        query: exact.query,
        itemKind: exact.itemKind,
        pageSize: "100"
      });
      const response = await fetch(`/api/work-sources/available/v2?${search.toString()}`, {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) return null;
      const page = parseAvailableWorkResponse(await response.json());
      return (
        page.items.find(
          (item) =>
            item.repository.owner.toLowerCase() === exact.owner.toLowerCase() &&
            item.repository.name.toLowerCase() === exact.repository.toLowerCase() &&
            item.repository.number === exact.number &&
            item.itemKind === exact.itemKind
        ) ?? null
      );
    },
    [input.discussionsEnabled]
  );

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const search = createAvailableWorkSearchParams(filters, {
      cursor: nextCursor,
      now: updatedReferenceTime
    });
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(`/api/work-sources/available/v2?${search.toString()}`, {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("More GitHub work could not be loaded.");
      const page = parseAvailableWorkResponse(await response.json());
      setItems((current) => [
        ...current,
        ...visibleAvailableWorkItems(page.items, Boolean(input.discussionsEnabled)).filter(
          (item) => !current.some((existing) => existing.id === item.id)
        )
      ]);
      setNextCursor(page.nextCursor);
      setSourcesConfigured(page.sourcesConfigured);
      setFacets(page.facets);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "More GitHub work could not be loaded.");
    } finally {
      setLoadingMore(false);
    }
  }, [filters, input.discussionsEnabled, loadingMore, nextCursor, updatedReferenceTime]);

  return {
    items,
    loading,
    loadingMore,
    error,
    busyItemId,
    sourcesConfigured,
    facets,
    loaded,
    query,
    itemKind,
    discussionsEnabled: Boolean(input.discussionsEnabled),
    relationship,
    organization,
    repository,
    lifecycle,
    updated,
    newItemIds: [...newItemIds],
    hasUnseenItems: seenStateReady && items.some(({ id }) => !seenItemIds.has(id)),
    hasMore: Boolean(nextCursor),
    setQuery,
    setItemKind,
    setRelationship,
    setOrganization,
    setRepository,
    setLifecycle,
    setUpdated,
    markRenderedItemsSeen,
    clearNewItemIndicators,
    loadMore,
    resolveExactUrl,
    createTaskStrict,
    retry: () => setRevision((current) => current + 1),
    add: (item: AvailableWorkItem) => createTask(item, input.defaultDestination),
    addTo: (item: AvailableWorkItem, destinationId: string) => {
      const destination = destinationById.get(destinationId);
      if (destination) return createTask(item, destination);
    },
    addToPlanning: (item: AvailableWorkItem, value: TaskDayValue) => {
      const destination = availableWorkPlanningDestination(value);
      if (destination) return createTask(item, destination);
    },
    createTask
  };
}
