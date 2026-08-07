import { describe, expect, it } from "vitest";

import {
  taskKeyboardShortcutAction,
  type TaskKeyboardShortcutEvent
} from "./task-keyboard-shortcuts";

function shortcut(
  key: string,
  overrides: Partial<TaskKeyboardShortcutEvent> = {},
  options: { duplicate?: boolean; nextWeekBacklog?: boolean } = {
    duplicate: true,
    nextWeekBacklog: true
  }
) {
  return taskKeyboardShortcutAction(
    {
      altKey: false,
      ctrlKey: false,
      defaultPrevented: false,
      key,
      metaKey: false,
      repeat: false,
      shiftKey: false,
      ...overrides
    },
    options
  );
}

describe("taskKeyboardShortcutAction", () => {
  it("recognizes the focused-task action set", () => {
    expect(shortcut(".")).toBe("open-actions");
    expect(shortcut("F10", { shiftKey: true })).toBe("open-actions");
    expect(shortcut("e")).toBe("toggle-completion");
    expect(shortcut("T")).toBe("move-tomorrow");
    expect(shortcut("B")).toBe("move-next-week-backlog");
    expect(shortcut("d", { shiftKey: true })).toBe("duplicate");
    expect(shortcut("c", { metaKey: true })).toBe("copy-markdown");
    expect(shortcut("C", { ctrlKey: true })).toBe("copy-markdown");
  });

  it("does not claim browser, modified, repeated, or consumed keys", () => {
    expect(shortcut("d", { metaKey: true })).toBeNull();
    expect(shortcut("t", { altKey: true })).toBeNull();
    expect(shortcut("b", { shiftKey: true })).toBeNull();
    expect(shortcut("e", { shiftKey: true })).toBeNull();
    expect(shortcut("e", { repeat: true })).toBeNull();
    expect(shortcut("e", { defaultPrevented: true })).toBeNull();
  });

  it("omits duplication where that task surface does not provide it", () => {
    expect(shortcut("d", { shiftKey: true }, { duplicate: false })).toBeNull();
  });

  it("omits the next-week Backlog command outside the Planner", () => {
    expect(shortcut("b", {}, { nextWeekBacklog: false })).toBeNull();
  });
});
