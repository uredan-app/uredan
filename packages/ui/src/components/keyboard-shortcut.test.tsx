import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  KeyboardShortcut,
  resolveKeyboardShortcutPresentation,
  resolveShortcutPlatform,
  shouldShowKeyboardShortcut
} from "./keyboard-shortcut";

describe("KeyboardShortcut", () => {
  it("uses the platform-native modifier and defaults unknown platforms to Ctrl", () => {
    expect(resolveShortcutPlatform({ platform: "MacIntel" })).toBe("apple");
    expect(resolveShortcutPlatform({ userAgentData: { platform: "macOS" } })).toBe("apple");
    expect(resolveShortcutPlatform({ platform: "Win32" })).toBe("control");
    expect(resolveShortcutPlatform()).toBe("control");
  });

  it("only hides hints on a clearly touch-only mobile profile", () => {
    expect(
      resolveKeyboardShortcutPresentation({
        coarsePointer: true,
        hasHover: false,
        keyboardInputObserved: false,
        navigator: { userAgentData: { mobile: true, platform: "Android" } }
      })
    ).toEqual({ platform: "control", visible: false });
    expect(
      shouldShowKeyboardShortcut({
        coarsePointer: true,
        hasHover: false,
        keyboardApiAvailable: false,
        keyboardInputObserved: false,
        mobile: true
      })
    ).toBe(false);
    expect(
      shouldShowKeyboardShortcut({
        coarsePointer: true,
        hasHover: false,
        keyboardApiAvailable: false,
        keyboardInputObserved: false,
        mobile: false
      })
    ).toBe(true);
  });

  it("shows a hint once a keyboard API or keyboard event is available", () => {
    expect(
      shouldShowKeyboardShortcut({
        coarsePointer: true,
        hasHover: false,
        keyboardApiAvailable: true,
        keyboardInputObserved: false,
        mobile: true
      })
    ).toBe(true);
    expect(
      shouldShowKeyboardShortcut({
        coarsePointer: true,
        hasHover: false,
        keyboardApiAvailable: false,
        keyboardInputObserved: true,
        mobile: true
      })
    ).toBe(true);
  });

  it("server-renders a single Ctrl fallback without exposing decorative keys", () => {
    const html = renderToStaticMarkup(<KeyboardShortcut keys={["mod", "C"]} />);

    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("Ctrl");
    expect(html).not.toContain("⌘");
    expect(html).not.toContain("/Ctrl");
  });
});
