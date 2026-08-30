"use client";

import { useMemo, useSyncExternalStore } from "react";

import type { PlannerTask } from "./planner";

export const PLANNER_QUICK_LINKS_STORAGE_KEY = "uredan:planner:quick-links:v2";
export const LEGACY_PLANNER_QUICK_LINKS_STORAGE_KEY = "uredan:planner:quick-links:v1";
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

export type PlannerQuickLinkItem = {
  id: PlannerQuickLinkId;
  dividerAbove: boolean;
  displayEmptyDays: boolean;
};

export const DEFAULT_PLANNER_QUICK_LINK_IDS: readonly PlannerQuickLinkId[] = [
  "smart:all",
  "smart:today",
  "smart:important",
  "source:braindump"
];

export const DEFAULT_PLANNER_QUICK_LINK_ITEMS: readonly PlannerQuickLinkItem[] =
  DEFAULT_PLANNER_QUICK_LINK_IDS.map((id) => ({
    id,
    dividerAbove: false,
    displayEmptyDays: true
  }));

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

function normalizePlannerQuickLinkItems(values: readonly unknown[]): PlannerQuickLinkItem[] {
  const seen = new Set<PlannerQuickLinkId>();
  const items: PlannerQuickLinkItem[] = [];
  for (const value of values) {
    const raw = typeof value === "string" ? { id: value } : value;
    if (!raw || typeof raw !== "object" || !("id" in raw) || !isPlannerQuickLinkId(raw.id)) {
      continue;
    }
    const id = raw.id;
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      dividerAbove: "dividerAbove" in raw && raw.dividerAbove === true,
      displayEmptyDays: !("displayEmptyDays" in raw) || raw.displayEmptyDays !== false
    });
    if (items.length === 32) break;
  }
  return items;
}

export function parsePlannerQuickLinkItems(value: string | null): PlannerQuickLinkItem[] {
  if (!value) return DEFAULT_PLANNER_QUICK_LINK_ITEMS.map((item) => ({ ...item }));
  try {
    const parsed = JSON.parse(value) as {
      version?: unknown;
      ids?: unknown;
      items?: unknown;
    };
    if (parsed.version === 1 && Array.isArray(parsed.ids)) {
      return normalizePlannerQuickLinkItems(parsed.ids);
    }
    if (parsed.version === 2 && Array.isArray(parsed.items)) {
      return normalizePlannerQuickLinkItems(parsed.items);
    }
    return DEFAULT_PLANNER_QUICK_LINK_ITEMS.map((item) => ({ ...item }));
  } catch {
    return DEFAULT_PLANNER_QUICK_LINK_ITEMS.map((item) => ({ ...item }));
  }
}

export function serializePlannerQuickLinkItems(items: readonly PlannerQuickLinkItem[]): string {
  return JSON.stringify({
    version: 2,
    items: normalizePlannerQuickLinkItems(items)
  });
}

let memoryQuickLinkItems = serializePlannerQuickLinkItems(DEFAULT_PLANNER_QUICK_LINK_ITEMS);
let memoryQuickLinksVisibility = "on";

function plannerQuickLinkItemsSnapshot(): string {
  if (typeof window === "undefined") return memoryQuickLinkItems;
  try {
    const stored = window.localStorage.getItem(PLANNER_QUICK_LINKS_STORAGE_KEY);
    if (stored) return serializePlannerQuickLinkItems(parsePlannerQuickLinkItems(stored));
    const legacy = window.localStorage.getItem(LEGACY_PLANNER_QUICK_LINKS_STORAGE_KEY);
    return legacy
      ? serializePlannerQuickLinkItems(parsePlannerQuickLinkItems(legacy))
      : memoryQuickLinkItems;
  } catch {
    return memoryQuickLinkItems;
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

function subscribeToPlannerQuickLinkItems(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === PLANNER_QUICK_LINKS_STORAGE_KEY ||
      event.key === LEGACY_PLANNER_QUICK_LINKS_STORAGE_KEY
    ) {
      onStoreChange();
    }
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

export function setPlannerQuickLinkItems(items: readonly PlannerQuickLinkItem[]): void {
  if (typeof window === "undefined") return;
  memoryQuickLinkItems = serializePlannerQuickLinkItems(items);
  try {
    window.localStorage.setItem(PLANNER_QUICK_LINKS_STORAGE_KEY, memoryQuickLinkItems);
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

export function usePlannerQuickLinkItems(): PlannerQuickLinkItem[] {
  const snapshot = useSyncExternalStore(
    subscribeToPlannerQuickLinkItems,
    plannerQuickLinkItemsSnapshot,
    () => memoryQuickLinkItems
  );
  return useMemo(() => parsePlannerQuickLinkItems(snapshot), [snapshot]);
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

export function isPlannerQuickLinkTodayOnly(
  filterId: PlannerQuickLinkTaskFilterId | null,
  displayEmptyDays: boolean,
  isNarrowViewport: boolean
): boolean {
  return !isNarrowViewport && filterId === "smart:today" && !displayEmptyDays;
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
