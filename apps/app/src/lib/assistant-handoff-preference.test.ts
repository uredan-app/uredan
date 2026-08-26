import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH,
  ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY,
  assistantHandoffMessages,
  setAssistantHandoffMessages,
  subscribeToAssistantHandoffMessages
} from "./assistant-handoff-preference";

describe("assistant handoff messages preference", () => {
  const values = new Map<string, string>();
  const listeners = new Map<string, Set<EventListener>>();

  afterEach(() => {
    vi.unstubAllGlobals();
    values.clear();
    listeners.clear();
  });

  function stubWindow() {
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
  }

  it("defaults to empty messages and updates subscribers immediately", () => {
    stubWindow();
    expect(assistantHandoffMessages()).toBe(assistantHandoffMessages());
    expect(assistantHandoffMessages()).toEqual({ prefix: "", suffix: "" });
    const onStoreChange = vi.fn();
    const unsubscribe = subscribeToAssistantHandoffMessages(onStoreChange);

    expect(
      setAssistantHandoffMessages({
        prefix: "  Use the product UI guidelines.  ",
        suffix: "Ask before changing billing.\n"
      })
    ).toEqual({
      prefix: "Use the product UI guidelines.",
      suffix: "Ask before changing billing."
    });
    const saved = assistantHandoffMessages();
    expect(saved).toEqual({
      prefix: "Use the product UI guidelines.",
      suffix: "Ask before changing billing."
    });
    expect(assistantHandoffMessages()).toBe(saved);
    expect(onStoreChange).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(JSON.parse(values.get(ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY) ?? "{}")).toEqual({
      prefix: "Use the product UI guidelines.",
      suffix: "Ask before changing billing."
    });
  });

  it("clamps oversized messages and ignores invalid stored JSON", () => {
    stubWindow();
    const prefix = `${"Keep going. ".repeat(300)}end`;
    expect(setAssistantHandoffMessages({ prefix, suffix: "ok" }).prefix.length).toBe(
      ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH
    );
    values.set(ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY, "not-json");
    expect(assistantHandoffMessages()).toEqual({ prefix: "", suffix: "" });
  });
});
