"use client";

import { notifications, type TaskComposerDraftValue } from "@uredan/ui";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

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

export type PlannerQuickLinksPreference = {
  version: 1;
  items: PlannerQuickLinkItem[];
  visible: boolean;
};

export type PlannerQuickLinksAccountState = {
  configured: boolean;
  preference: PlannerQuickLinksPreference;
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

export const DEFAULT_PLANNER_QUICK_LINKS_PREFERENCE: PlannerQuickLinksPreference = {
  version: 1,
  items: DEFAULT_PLANNER_QUICK_LINK_ITEMS.map((item) => ({ ...item })),
  visible: true
};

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

export function normalizePlannerQuickLinksPreference(
  value: unknown
): PlannerQuickLinksPreference | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { version?: unknown; items?: unknown; visible?: unknown };
  if (
    candidate.version !== 1 ||
    !Array.isArray(candidate.items) ||
    typeof candidate.visible !== "boolean"
  ) {
    return null;
  }
  const items = normalizePlannerQuickLinkItems(candidate.items);
  if (items.length !== candidate.items.length) return null;
  return { version: 1, items, visible: candidate.visible };
}

export function normalizePlannerQuickLinksAccountState(
  value: unknown
): PlannerQuickLinksAccountState | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { configured?: unknown; preference?: unknown };
  const preference = normalizePlannerQuickLinksPreference(candidate.preference);
  if (typeof candidate.configured !== "boolean" || !preference) return null;
  return { configured: candidate.configured, preference };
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

export function plannerQuickLinksOwnerStorageKey(ownerId: string): string {
  return `uredan:planner:quick-links:owner:${encodeURIComponent(ownerId)}:v1`;
}

function readOwnerPreference(ownerId: string): PlannerQuickLinksPreference | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(plannerQuickLinksOwnerStorageKey(ownerId));
    return stored ? normalizePlannerQuickLinksPreference(JSON.parse(stored)) : null;
  } catch {
    return null;
  }
}

function writeOwnerPreference(ownerId: string, preference: PlannerQuickLinksPreference): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      plannerQuickLinksOwnerStorageKey(ownerId),
      JSON.stringify(preference)
    );
  } catch {
    // The server remains authoritative when local cache storage is unavailable.
  }
}

async function requestPlannerQuickLinks(
  init?: RequestInit
): Promise<PlannerQuickLinksAccountState> {
  const response = await fetch("/api/preferences/planner-quick-links", {
    cache: "no-store",
    ...init,
    headers: { accept: "application/json", ...(init?.headers ?? {}) }
  });
  const body = await response.json().catch(() => undefined);
  const state = normalizePlannerQuickLinksAccountState(body);
  if (!response.ok || !state) {
    throw new Error("Planner quick links could not be synchronized.");
  }
  return state;
}

export function usePlannerQuickLinksPreference({
  configurationEnabled = true,
  initialAccountState = null,
  mode,
  ownerId
}: {
  configurationEnabled?: boolean;
  initialAccountState?: PlannerQuickLinksAccountState | null;
  mode: "mock" | "live";
  ownerId: string;
}): {
  canConfigure: boolean;
  items: PlannerQuickLinkItem[];
  pending: boolean;
  setItems(items: PlannerQuickLinkItem[]): Promise<boolean>;
  setVisible(visible: boolean): Promise<boolean>;
  visible: boolean;
} {
  const deviceItems = usePlannerQuickLinkItems();
  const deviceVisible = usePlannerQuickLinksVisible();
  const initialPreference =
    normalizePlannerQuickLinksAccountState(initialAccountState)?.preference ??
    DEFAULT_PLANNER_QUICK_LINKS_PREFERENCE;
  const [preference, setPreference] = useState<PlannerQuickLinksPreference>(() => ({
    ...initialPreference,
    items: initialPreference.items.map((item) => ({ ...item }))
  }));
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const preferenceRef = useRef(preference);
  const initializedRef = useRef(false);

  useEffect(() => {
    preferenceRef.current = preference;
  }, [preference]);

  const acceptAccountState = useCallback(
    (state: PlannerQuickLinksAccountState) => {
      const next = {
        ...state.preference,
        items: state.preference.items.map((item) => ({ ...item }))
      };
      preferenceRef.current = next;
      setPreference(next);
      writeOwnerPreference(ownerId, next);
    },
    [ownerId]
  );

  const saveAccountPreference = useCallback(
    async (next: PlannerQuickLinksPreference, initializeOnly = false): Promise<boolean> => {
      if (!configurationEnabled || pendingRef.current) return false;
      pendingRef.current = true;
      setPending(true);
      try {
        const state = await requestPlannerQuickLinks({
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ preference: next, initializeOnly })
        });
        acceptAccountState(state);
        return true;
      } catch {
        notifications.error("Quick links weren’t saved", {
          description: "Your last confirmed setup is still active. Try again when you’re online."
        });
        return false;
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [acceptAccountState, configurationEnabled]
  );

  useEffect(() => {
    if (mode !== "live" || initializedRef.current) return;
    initializedRef.current = true;
    const initialState = normalizePlannerQuickLinksAccountState(initialAccountState);
    if (initialState?.configured) {
      writeOwnerPreference(ownerId, initialState.preference);
      return;
    }
    if (!configurationEnabled) {
      const cached = readOwnerPreference(ownerId);
      if (cached) {
        preferenceRef.current = cached;
        setPreference(cached);
      }
      return;
    }
    const cached = readOwnerPreference(ownerId);
    const migrated: PlannerQuickLinksPreference = cached ?? {
      version: 1,
      items: deviceItems,
      visible: deviceVisible
    };
    void saveAccountPreference(migrated, true);
  }, [
    configurationEnabled,
    deviceItems,
    deviceVisible,
    initialAccountState,
    mode,
    ownerId,
    saveAccountPreference
  ]);

  useEffect(() => {
    if (mode !== "live" || !configurationEnabled) return;
    const refresh = async () => {
      if (pendingRef.current) return;
      try {
        const state = await requestPlannerQuickLinks();
        if (state.configured) acceptAccountState(state);
      } catch {
        // Keep the last confirmed snapshot during transient focus refresh failures.
      }
    };
    const handleFocus = () => void refresh();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const ownerStorageKey = plannerQuickLinksOwnerStorageKey(ownerId);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === ownerStorageKey) void refresh();
    };
    window.addEventListener("focus", handleFocus);
    window.addEventListener("storage", handleStorage);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [acceptAccountState, configurationEnabled, mode, ownerId]);

  const setItems = useCallback(
    async (items: PlannerQuickLinkItem[]): Promise<boolean> => {
      if (mode === "mock") {
        setPlannerQuickLinkItems(items);
        return true;
      }
      return saveAccountPreference({
        ...preferenceRef.current,
        items: normalizePlannerQuickLinkItems(items)
      });
    },
    [mode, saveAccountPreference]
  );

  const setVisible = useCallback(
    async (visible: boolean): Promise<boolean> => {
      if (mode === "mock") {
        setPlannerQuickLinksVisible(visible);
        return true;
      }
      return saveAccountPreference({ ...preferenceRef.current, visible });
    },
    [mode, saveAccountPreference]
  );

  return mode === "mock"
    ? {
        canConfigure: configurationEnabled,
        items: deviceItems,
        pending: false,
        setItems,
        setVisible,
        visible: deviceVisible
      }
    : {
        canConfigure: configurationEnabled && !pending,
        items: preference.items,
        pending,
        setItems,
        setVisible,
        visible: preference.visible
      };
}

export function isPlannerQuickLinkTodayOnly(
  filterId: PlannerQuickLinkTaskFilterId | null,
  displayEmptyDays: boolean,
  isNarrowViewport: boolean
): boolean {
  return !isNarrowViewport && filterId === "smart:today" && !displayEmptyDays;
}

function taskComposerDraftIsUntouched(value: TaskComposerDraftValue): boolean {
  return (
    value.title.trim().length === 0 &&
    value.priority === "none" &&
    value.plannedMinutes === null &&
    value.listId === null &&
    value.dueDate === null &&
    value.labelIds.length === 0
  );
}

export function inheritPlannerQuickLinkTaskDefaults(
  value: TaskComposerDraftValue,
  filterId: PlannerQuickLinkTaskFilterId | null,
  availableListIds: ReadonlySet<string>
): TaskComposerDraftValue {
  if (!filterId || !taskComposerDraftIsUntouched(value)) return value;

  if (filterId.startsWith("list:")) {
    const listId = filterId.slice("list:".length);
    return availableListIds.has(listId) ? { ...value, listId } : value;
  }

  if (filterId === "smart:important") return { ...value, priority: "high" };
  if (filterId === "priority:high") return { ...value, priority: "high" };
  if (filterId === "priority:medium") return { ...value, priority: "medium" };
  if (filterId === "priority:low") return { ...value, priority: "low" };
  return value;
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
