"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "uredan:desktop-braindump-collapsed:v1";
const listeners = new Set<() => void>();
let cachedCollapsed: boolean | undefined;

function readStoredCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getCollapsedSnapshot(): boolean {
  cachedCollapsed ??= readStoredCollapsed();
  return cachedCollapsed;
}

function getServerCollapsedSnapshot(): boolean {
  return false;
}

function handleStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY) return;
  cachedCollapsed = event.newValue === "true";
  listeners.forEach((listener) => listener());
}

function subscribeToCollapsed(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", handleStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", handleStorage);
  };
}

function setDesktopBraindumpCollapsed(collapsed: boolean): void {
  cachedCollapsed = collapsed;
  try {
    if (collapsed) window.localStorage.setItem(STORAGE_KEY, "true");
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Presentation state remains available for this client session.
  }
  listeners.forEach((listener) => listener());
}

function useDesktopBraindumpCollapsed(): readonly [boolean, (collapsed: boolean) => void] {
  return [
    useSyncExternalStore(subscribeToCollapsed, getCollapsedSnapshot, getServerCollapsedSnapshot),
    setDesktopBraindumpCollapsed
  ] as const;
}

export { setDesktopBraindumpCollapsed, useDesktopBraindumpCollapsed };
