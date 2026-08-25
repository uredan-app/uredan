"use client";

import type { AvailableWorkDestination, AvailableWorkItem } from "@uredan/ui";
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

type AvailableWorkResponse = {
  items: AvailableWorkItem[];
  nextCursor: string | null;
  sourcesConfigured: boolean;
};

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
            itemKind: z.enum(["issue", "pull_request"]),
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
    sourcesConfigured: z.boolean()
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

function exactGithubItemQuery(value: string): {
  query: string;
  itemKind: "issue" | "pull_request";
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
      !["issues", "pull"].includes(parts[2]!) ||
      !/^[1-9]\d*$/.test(parts[3]!) ||
      url.pathname !== `/${parts.join("/")}`
    ) {
      return null;
    }
    return {
      query: `${parts[0]}/${parts[1]}`,
      itemKind: parts[2] === "issues" ? "issue" : "pull_request",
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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [itemKind, setItemKind] = useState<"all" | "issue" | "pull_request">("all");
  const [relationship, setRelationship] = useState<
    "all" | "none" | "assigned" | "review_requested" | "author"
  >("all");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!input.enabled) {
      setItems([]);
      setSourcesConfigured(false);
      setNextCursor(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const search = new URLSearchParams({ pageSize: "25" });
      if (query.trim()) search.set("query", query.trim());
      if (itemKind !== "all") search.set("itemKind", itemKind);
      if (relationship !== "all") search.set("relationship", relationship);
      setLoading(true);
      setError(null);
      fetch(`/api/work-sources/available?${search.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
        headers: { Accept: "application/json" }
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Available GitHub work could not be loaded.");
          return parseAvailableWorkResponse(await response.json());
        })
        .then((page) => {
          setItems(page.items);
          setNextCursor(page.nextCursor);
          setSourcesConfigured(page.sourcesConfigured);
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
  }, [input.enabled, itemKind, query, relationship, revision]);

  const destinationById = useMemo(
    () => new Map(input.destinations.map((entry) => [entry.id, entry.destination])),
    [input.destinations]
  );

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

  const resolveExactUrl = useCallback(async (value: string): Promise<AvailableWorkItem | null> => {
    const exact = exactGithubItemQuery(value.trim());
    if (!exact) return null;
    const search = new URLSearchParams({
      query: exact.query,
      itemKind: exact.itemKind,
      pageSize: "100"
    });
    const response = await fetch(`/api/work-sources/available?${search.toString()}`, {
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
  }, []);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const search = new URLSearchParams({ pageSize: "25", cursor: nextCursor });
    if (query.trim()) search.set("query", query.trim());
    if (itemKind !== "all") search.set("itemKind", itemKind);
    if (relationship !== "all") search.set("relationship", relationship);
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(`/api/work-sources/available?${search.toString()}`, {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("More GitHub work could not be loaded.");
      const page = parseAvailableWorkResponse(await response.json());
      setItems((current) => [
        ...current,
        ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))
      ]);
      setNextCursor(page.nextCursor);
      setSourcesConfigured(page.sourcesConfigured);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "More GitHub work could not be loaded.");
    } finally {
      setLoadingMore(false);
    }
  }, [itemKind, loadingMore, nextCursor, query, relationship]);

  return {
    items,
    loading,
    loadingMore,
    error,
    busyItemId,
    sourcesConfigured,
    query,
    itemKind,
    relationship,
    hasMore: Boolean(nextCursor),
    setQuery,
    setItemKind,
    setRelationship,
    loadMore,
    resolveExactUrl,
    createTaskStrict,
    retry: () => setRevision((current) => current + 1),
    add: (item: AvailableWorkItem) => createTask(item, input.defaultDestination),
    addTo: (item: AvailableWorkItem, destinationId: string) => {
      const destination = destinationById.get(destinationId);
      if (destination) return createTask(item, destination);
    },
    createTask
  };
}
