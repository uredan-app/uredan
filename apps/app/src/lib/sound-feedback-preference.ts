"use client";

import { useSyncExternalStore } from "react";

export const SOUND_FEEDBACK_STORAGE_KEY = "uredan_sound_feedback";
const SOUND_FEEDBACK_EVENT = "uredan:sound-feedback-preference";

export function soundFeedbackEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SOUND_FEEDBACK_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundFeedbackEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_FEEDBACK_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    return;
  }
  window.dispatchEvent(new Event(SOUND_FEEDBACK_EVENT));
}

export function subscribeToSoundFeedbackPreference(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SOUND_FEEDBACK_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(SOUND_FEEDBACK_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(SOUND_FEEDBACK_EVENT, onStoreChange);
  };
}

export function useSoundFeedbackPreference(): boolean {
  return useSyncExternalStore(subscribeToSoundFeedbackPreference, soundFeedbackEnabled, () => true);
}
