"use client";

import { useSyncExternalStore } from "react";

export const COMPLETION_CELEBRATION_STORAGE_KEY = "uredan_task_completion_confetti";
const COMPLETION_CELEBRATION_EVENT = "uredan:completion-celebration-preference";

export function completionCelebrationEnabled(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(COMPLETION_CELEBRATION_STORAGE_KEY) !== "off";
}

export function setCompletionCelebrationEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(COMPLETION_CELEBRATION_STORAGE_KEY, enabled ? "on" : "off");
  window.dispatchEvent(new Event(COMPLETION_CELEBRATION_EVENT));
}

export function subscribeToCompletionCelebrationPreference(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === COMPLETION_CELEBRATION_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(COMPLETION_CELEBRATION_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(COMPLETION_CELEBRATION_EVENT, onStoreChange);
  };
}

export function useCompletionCelebrationPreference(): boolean {
  return useSyncExternalStore(
    subscribeToCompletionCelebrationPreference,
    completionCelebrationEnabled,
    () => true
  );
}
