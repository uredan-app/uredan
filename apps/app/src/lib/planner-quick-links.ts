"use client";

import { useMemo, useSyncExternalStore } from "react";

import type { PlannerTask } from "./planner";

export const PLANNER_QUICK_LINKS_STORAGE_KEY = "uredan:planner:quick-links:v1";
export const PLANNER_QUICK_LINKS_VISIBILITY_STORAGE_KEY = "uredan:planner:quick-links-visible:v1";

const PLANNER_QUICK_LINKS_EVENT = "uredan:planner-quick-links-preference";
const PLANNER_QUICK_LINKS_VISIBILITY_EVENT = "uredan:planner-quick-links-visibility";

export const PLANNER_QUICK_LINK_SMART_VIEW_IDS = [
  "smart:all",
  "smart:today",
  "smart:upcoming",
  "smart:important",
  "smart:overdue",
  "smart:completed"
] as const;

export const PLANNER_QUICK_LINK_PRIORITY_IDS = [
  "priority:high",
  "priority:medium",
  "priority:low"
] as const;

export const PLANNER_QUICK_LINK_SOURCE_IDS = ["source:braindump", "source:github"] as const;

export type PlannerQuickLinkSmartViewId = (typeof PLANNER_QUICK_LINK_SMART_VIEW_IDS)[number];
export type PlannerQuickLinkPriorityId = (typeof PLANNER_QUICK_LINK_PRIORITY_IDS)[number];
export type PlannerQuickLinkSourceId = (typeof PLANNER_QUICK_LINK_SOURCE_IDS)[number];
export type PlannerQuickLinkListId = `list:${string}`;
export type PlannerQuickLinkId =
  | PlannerQuickLinkSmartViewId
  | PlannerQuickLinkPriorityId
  | PlannerQuickLinkSourceId
  | PlannerQuickLinkListId;
export type PlannerQuickLinkTaskFilterId = Exclude<PlannerQuickLinkId, PlannerQuickLinkSourceId>;

export const DEFAULT_PLANNER_QUICK_LINK_IDS: readonly PlannerQuickLinkId[] = [
  "smart:all",
  "smart:today",
  "smart:important",
  "source:braindump"
];

const knownQuickLinkIds = new Set<string>([
  ...PLANNER_QUICK_LINK_SMART_VIEW_IDS,
  ...PLANNER_QUICK_LINK_PRIORITY_IDS,
  ...PLANNER_QUICK_LINK_SOURCE_IDS
]);

function isPlannerQuickLinkId(value: unknown): value is PlannerQuickLinkId {
  return (
    typeof value === "string" &&
    (knownQuickLinkIds.has(value) ||
      (value.startsWith("list:") && value.length > "list:".length && value.length <= 256))
  );
}

export function parsePlannerQuickLinkIds(value: string | null): PlannerQuickLinkId[] {
  if (!value) return [...DEFAULT_PLANNER_QUICK_LINK_IDS];
  try {
    const parsed = JSON.parse(value) as { version?: unknown; ids?: unknown };
    if (parsed.version !== 1 || !Array.isArray(parsed.ids)) {
      return [...DEFAULT_PLANNER_QUICK_LINK_IDS];
    }
    const seen = new Set<PlannerQuickLinkId>();
    const ids: PlannerQuickLinkId[] = [];
    for (const id of parsed.ids) {
      if (!isPlannerQuickLinkId(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length === 32) break;
    }
    return ids;
  } catch {
    return [...DEFAULT_PLANNER_QUICK_LINK_IDS];
  }
}

export function serializePlannerQuickLinkIds(ids: readonly PlannerQuickLinkId[]): string {
  return JSON.stringify({
    version: 1,
    ids: parsePlannerQuickLinkIds(JSON.stringify({ version: 1, ids }))
  });
}

let memoryQuickLinkIds = serializePlannerQuickLinkIds(DEFAULT_PLANNER_QUICK_LINK_IDS);
let memoryQuickLinksVisibility = "on";

function plannerQuickLinkIdsSnapshot(): string {
  if (typeof window === "undefined") return memoryQuickLinkIds;
  try {
    const stored = window.localStorage.getItem(PLANNER_QUICK_LINKS_STORAGE_KEY);
    return stored
      ? serializePlannerQuickLinkIds(parsePlannerQuickLinkIds(stored))
      : memoryQuickLinkIds;
  } catch {
    return memoryQuickLinkIds;
  }
}

function plannerQuickLinksVisibilitySnapshot(): string {
  if (typeof window === "undefined") return memoryQuickLinksVisibility;
  try {
    const stored = window.localStorage.getItem(PLANNER_QUICK_LINKS_VISIBILITY_STORAGE_KEY);
    return stored === "off" ? "off" : stored === "on" ? "on" : memoryQuickLinksVisibility;
  } catch {
    return memoryQuickLinksVisibility;
  }
}

function subscribeToPlannerQuickLinkIds(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === PLANNER_QUICK_LINKS_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(PLANNER_QUICK_LINKS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(PLANNER_QUICK_LINKS_EVENT, onStoreChange);
  };
}

function subscribeToPlannerQuickLinksVisibility(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === PLANNER_QUICK_LINKS_VISIBILITY_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(PLANNER_QUICK_LINKS_VISIBILITY_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(PLANNER_QUICK_LINKS_VISIBILITY_EVENT, onStoreChange);
  };
}

export function setPlannerQuickLinkIds(ids: readonly PlannerQuickLinkId[]): void {
  if (typeof window === "undefined") return;
  memoryQuickLinkIds = serializePlannerQuickLinkIds(ids);
  try {
    window.localStorage.setItem(PLANNER_QUICK_LINKS_STORAGE_KEY, memoryQuickLinkIds);
  } catch {
    // Keep the in-memory session value when durable device storage is unavailable.
  }
  window.dispatchEvent(new Event(PLANNER_QUICK_LINKS_EVENT));
}

export function setPlannerQuickLinksVisible(visible: boolean): void {
  if (typeof window === "undefined") return;
  memoryQuickLinksVisibility = visible ? "on" : "off";
  try {
    window.localStorage.setItem(
      PLANNER_QUICK_LINKS_VISIBILITY_STORAGE_KEY,
      memoryQuickLinksVisibility
    );
  } catch {
    // Keep the in-memory session value when durable device storage is unavailable.
  }
  window.dispatchEvent(new Event(PLANNER_QUICK_LINKS_VISIBILITY_EVENT));
}

export function usePlannerQuickLinkIds(): PlannerQuickLinkId[] {
  const snapshot = useSyncExternalStore(
    subscribeToPlannerQuickLinkIds,
    plannerQuickLinkIdsSnapshot,
    () => memoryQuickLinkIds
  );
  return useMemo(() => parsePlannerQuickLinkIds(snapshot), [snapshot]);
}

export function usePlannerQuickLinksVisible(): boolean {
  return (
    useSyncExternalStore(
      subscribeToPlannerQuickLinksVisibility,
      plannerQuickLinksVisibilitySnapshot,
      () => memoryQuickLinksVisibility
    ) !== "off"
  );
}

export function plannerQuickLinkMatchesTask(
  task: Pick<PlannerTask, "completed" | "dueDate" | "listId" | "plannedDate" | "priority">,
  filterId: PlannerQuickLinkTaskFilterId | null,
  today: string
): boolean {
  if (!filterId || filterId === "smart:all") return true;
  if (filterId.startsWith("list:")) return task.listId === filterId.slice("list:".length);
  if (filterId.startsWith("priority:")) {
    return task.priority === filterId.slice("priority:".length);
  }
  if (filterId === "smart:completed") return task.completed;
  if (task.completed) return false;
  if (filterId === "smart:important") return task.priority === "high";
  if (filterId === "smart:overdue") return Boolean(task.dueDate && task.dueDate < today);
  if (filterId === "smart:today") {
    return Boolean((task.dueDate && task.dueDate <= today) || task.plannedDate === today);
  }
  if (filterId === "smart:upcoming") {
    return Boolean(
      (task.dueDate && task.dueDate > today) || (task.plannedDate && task.plannedDate > today)
    );
  }
  return true;
}
