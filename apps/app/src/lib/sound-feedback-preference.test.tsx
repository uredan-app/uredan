import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SOUND_FEEDBACK_STORAGE_KEY,
  setSoundFeedbackEnabled,
  soundFeedbackEnabled,
  subscribeToSoundFeedbackPreference
} from "./sound-feedback-preference";

describe("sound feedback preference", () => {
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

    expect(soundFeedbackEnabled()).toBe(true);
    const onStoreChange = vi.fn();
    const unsubscribe = subscribeToSoundFeedbackPreference(onStoreChange);

    setSoundFeedbackEnabled(false);
    expect(soundFeedbackEnabled()).toBe(false);
    expect(onStoreChange).toHaveBeenCalledTimes(1);

    setSoundFeedbackEnabled(true);
    expect(soundFeedbackEnabled()).toBe(true);
    expect(onStoreChange).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(values.get(SOUND_FEEDBACK_STORAGE_KEY)).toBe("on");
  });

  it("keeps feedback safe when local storage is unavailable", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new DOMException("Storage unavailable", "SecurityError");
        },
        setItem: () => {
          throw new DOMException("Storage unavailable", "SecurityError");
        }
      },
      dispatchEvent: vi.fn()
    });

    expect(soundFeedbackEnabled()).toBe(true);
    expect(() => setSoundFeedbackEnabled(false)).not.toThrow();
  });
});
