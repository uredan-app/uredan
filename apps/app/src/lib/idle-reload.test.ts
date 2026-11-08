import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  IDLE_RELOAD_INACTIVITY_MS,
  hasBlockingSurface,
  idleReloadReady,
  isEditableElement,
  scheduleIdleReload,
  type IdleReloadState
} from "./idle-reload";

const idle: IdleReloadState = {
  visibility: "visible",
  online: true,
  editing: false,
  blockingSurfaceOpen: false,
  inactiveForMs: IDLE_RELOAD_INACTIVITY_MS
};

function element(tagName: string, attributes: Record<string, string> = {}, editable = false) {
  return {
    tagName: tagName.toUpperCase(),
    isContentEditable: editable,
    getAttribute: (name: string) => attributes[name] ?? null
  } as unknown as Element;
}

describe("idle reload readiness", () => {
  it("reloads a hidden page or a visible page after a minute without input", () => {
    expect(idleReloadReady({ ...idle, visibility: "hidden", inactiveForMs: 0 })).toBe(true);
    expect(idleReloadReady(idle)).toBe(true);
    expect(idleReloadReady({ ...idle, inactiveForMs: IDLE_RELOAD_INACTIVITY_MS - 1 })).toBe(false);
  });

  it("never reloads while editing, behind a modal dialog, or offline", () => {
    for (const visibility of ["visible", "hidden"] as const) {
      expect(idleReloadReady({ ...idle, visibility, editing: true })).toBe(false);
      expect(idleReloadReady({ ...idle, visibility, blockingSurfaceOpen: true })).toBe(false);
      expect(idleReloadReady({ ...idle, visibility, online: false })).toBe(false);
    }
  });

  it("treats text entry as editing and buttons as safe", () => {
    expect(isEditableElement(element("textarea"))).toBe(true);
    expect(isEditableElement(element("select"))).toBe(true);
    expect(isEditableElement(element("input"))).toBe(true);
    expect(isEditableElement(element("input", { type: "search" }))).toBe(true);
    expect(isEditableElement(element("div", {}, true))).toBe(true);
    expect(isEditableElement(element("input", { type: "checkbox" }))).toBe(false);
    expect(isEditableElement(element("button"))).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });

  it("detects modal dialogs but not hover popovers that can stay open", () => {
    const selectors: string[] = [];
    const found = hasBlockingSurface({
      querySelector: ((selector: string) => {
        selectors.push(selector);
        return null;
      }) as Document["querySelector"]
    });
    expect(found).toBe(false);
    expect(selectors[0]).toContain('[aria-modal="true"]');
    expect(selectors[0]).toContain("dialog[open]");
    expect(selectors[0]).not.toContain("[data-popup-open]");
  });
});

describe("scheduled idle reloads", () => {
  let visibility: DocumentVisibilityState;
  let activeElement: Element | null;
  let listeners: Map<string, Set<() => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    activeElement = null;
    listeners = new Map();
    const target = {
      addEventListener: (type: string, listener: () => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, listener: () => void) => {
        listeners.get(type)?.delete(listener);
      }
    };
    vi.stubGlobal("window", {
      ...target,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      location: { reload: vi.fn() }
    });
    vi.stubGlobal("document", {
      ...target,
      get visibilityState() {
        return visibility;
      },
      get activeElement() {
        return activeElement;
      },
      querySelector: () => null
    });
    vi.stubGlobal("navigator", { onLine: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function dispatch(type: string) {
    for (const listener of listeners.get(type) ?? []) listener();
  }

  it("waits for focus to leave a text field, then reloads once hidden", async () => {
    const reload = vi.fn();
    activeElement = element("textarea");
    const cancel = scheduleIdleReload({ reload, checkIntervalMs: 1_000 });

    visibility = "hidden";
    dispatch("visibilitychange");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).not.toHaveBeenCalled();

    activeElement = null;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).toHaveBeenCalledTimes(1);
    cancel();
  });

  it("restarts the inactivity window on input and shares one pending reload", async () => {
    const reload = vi.fn();
    const cancel = scheduleIdleReload({ reload, checkIntervalMs: 1_000, inactivityMs: 10_000 });
    expect(scheduleIdleReload({ reload })).toBe(cancel);

    await vi.advanceTimersByTimeAsync(8_000);
    dispatch("keydown");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(reload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(3_000);
    expect(reload).toHaveBeenCalledTimes(1);
    cancel();
  });

  it("can be cancelled", async () => {
    const reload = vi.fn();
    const cancel = scheduleIdleReload({ reload, checkIntervalMs: 1_000 });
    cancel();
    visibility = "hidden";
    dispatch("visibilitychange");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reload).not.toHaveBeenCalled();
  });
});
