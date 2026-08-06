import { afterEach, describe, expect, it, vi } from "vitest";

import {
  COMPLETION_CELEBRATION_STORAGE_KEY,
  completionCelebrationEnabled,
  setCompletionCelebrationEnabled,
  subscribeToCompletionCelebrationPreference
} from "./completion-celebration-preference";

describe("completion celebration preference", () => {
  const values = new Map<string, string>();
  const listeners = new Map<string, Set<EventListener>>();

  afterEach(() => {
    vi.unstubAllGlobals();
    values.clear();
    listeners.clear();
  });

  it("defaults to enabled and updates subscribers immediately", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value)
      },
      addEventListener: (type: string, listener: EventListener) => {
        const registered = listeners.get(type) ?? new Set<EventListener>();
        registered.add(listener);
        listeners.set(type, registered);
      },
      removeEventListener: (type: string, listener: EventListener) =>
        listeners.get(type)?.delete(listener),
      dispatchEvent: (event: Event) => {
        for (const listener of listeners.get(event.type) ?? []) listener(event);
        return true;
      }
    });

    expect(completionCelebrationEnabled()).toBe(true);
    const onStoreChange = vi.fn();
    const unsubscribe = subscribeToCompletionCelebrationPreference(onStoreChange);

    setCompletionCelebrationEnabled(false);
    expect(completionCelebrationEnabled()).toBe(false);
    expect(onStoreChange).toHaveBeenCalledTimes(1);

    setCompletionCelebrationEnabled(true);
    expect(completionCelebrationEnabled()).toBe(true);
    expect(onStoreChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(values.get(COMPLETION_CELEBRATION_STORAGE_KEY)).toBe("on");
  });
});
