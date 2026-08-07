"use client";

import * as React from "react";

import { cn } from "../lib/utils";

type ShortcutPlatform = "apple" | "control";

type KeyboardNavigator = {
  keyboard?: unknown;
  maxTouchPoints?: number;
  platform?: string;
  userAgent?: string;
  userAgentData?: {
    mobile?: boolean;
    platform?: string;
  };
};

type KeyboardHintEnvironment = {
  coarsePointer: boolean;
  hasHover: boolean;
  keyboardApiAvailable: boolean;
  keyboardInputObserved: boolean;
  mobile: boolean;
};

type KeyboardShortcutEnvironment = {
  coarsePointer: boolean;
  hasHover: boolean;
  keyboardInputObserved: boolean;
  navigator?: KeyboardNavigator;
};

type KeyboardShortcutProps = Omit<React.ComponentPropsWithoutRef<"span">, "children"> & {
  keys: readonly string[];
};

const SERVER_SNAPSHOT = "control:visible";
const snapshotListeners = new Set<() => void>();
let keyboardInputObserved = false;
let removeEnvironmentListeners: (() => void) | null = null;

function resolveShortcutPlatform(navigatorValue?: KeyboardNavigator): ShortcutPlatform {
  const platform =
    navigatorValue?.userAgentData?.platform?.trim() || navigatorValue?.platform?.trim() || "";

  return /Mac|iPhone|iPad|iPod/i.test(platform) ? "apple" : "control";
}

function shouldShowKeyboardShortcut(environment: KeyboardHintEnvironment): boolean {
  if (environment.keyboardApiAvailable || environment.keyboardInputObserved) {
    return true;
  }

  return !(environment.mobile && environment.coarsePointer && !environment.hasHover);
}

function mediaQueryMatches(query: string): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

function isMobileNavigator(navigatorValue: KeyboardNavigator): boolean {
  if (typeof navigatorValue.userAgentData?.mobile === "boolean") {
    return navigatorValue.userAgentData.mobile;
  }

  const platform = navigatorValue.platform ?? "";
  const userAgent = navigatorValue.userAgent ?? "";
  const iPadUsingDesktopUserAgent =
    /Mac/i.test(platform) && (navigatorValue.maxTouchPoints ?? 0) > 1;

  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || iPadUsingDesktopUserAgent;
}

function resolveKeyboardShortcutPresentation(environment: KeyboardShortcutEnvironment) {
  const navigatorValue = environment.navigator ?? {};

  return {
    platform: resolveShortcutPlatform(navigatorValue),
    visible: shouldShowKeyboardShortcut({
      coarsePointer: environment.coarsePointer,
      hasHover: environment.hasHover,
      keyboardApiAvailable: navigatorValue.keyboard !== undefined,
      keyboardInputObserved: environment.keyboardInputObserved,
      mobile: isMobileNavigator(navigatorValue)
    })
  };
}

function getKeyboardShortcutSnapshot(): string {
  if (typeof window === "undefined") {
    return SERVER_SNAPSHOT;
  }

  const navigatorValue = window.navigator as KeyboardNavigator;
  const { platform, visible } = resolveKeyboardShortcutPresentation({
    coarsePointer: mediaQueryMatches("(pointer: coarse)"),
    hasHover: mediaQueryMatches("(hover: hover)"),
    keyboardInputObserved,
    navigator: navigatorValue
  });

  return `${platform}:${visible ? "visible" : "hidden"}`;
}

function notifySnapshotListeners() {
  snapshotListeners.forEach((listener) => listener());
}

function listenForEnvironmentChanges() {
  const onKeyDown = () => {
    if (keyboardInputObserved) {
      return;
    }

    keyboardInputObserved = true;
    notifySnapshotListeners();
  };
  const mediaQueries =
    typeof window.matchMedia === "function"
      ? ["(pointer: coarse)", "(hover: hover)"].map((query) => window.matchMedia(query))
      : [];

  window.addEventListener("keydown", onKeyDown, { capture: true });
  mediaQueries.forEach((query) => query.addEventListener("change", notifySnapshotListeners));

  return () => {
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    mediaQueries.forEach((query) => query.removeEventListener("change", notifySnapshotListeners));
  };
}

function subscribeToKeyboardShortcutEnvironment(listener: () => void) {
  snapshotListeners.add(listener);

  if (typeof window !== "undefined" && !removeEnvironmentListeners) {
    removeEnvironmentListeners = listenForEnvironmentChanges();
  }

  return () => {
    snapshotListeners.delete(listener);
    if (snapshotListeners.size === 0) {
      removeEnvironmentListeners?.();
      removeEnvironmentListeners = null;
    }
  };
}

function KeyboardShortcut({ keys, className, ...props }: KeyboardShortcutProps) {
  const snapshot = React.useSyncExternalStore(
    subscribeToKeyboardShortcutEnvironment,
    getKeyboardShortcutSnapshot,
    () => SERVER_SNAPSHOT
  );
  const [platform, visibility] = snapshot.split(":") as [ShortcutPlatform, "hidden" | "visible"];

  if (visibility === "hidden") {
    return null;
  }

  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex items-center gap-0.5 whitespace-nowrap", className)}
      {...props}
    >
      {keys.map((key, index) => {
        const normalizedKey = key.toLowerCase();
        const label =
          normalizedKey === "mod"
            ? platform === "apple"
              ? "⌘"
              : "Ctrl"
            : normalizedKey === "shift"
              ? "⇧"
              : key;

        return (
          <kbd
            key={`${normalizedKey}-${index}`}
            className={cn(
              "inline-flex min-w-4 items-center justify-center rounded-sm font-sans text-[0.6875rem] leading-none",
              label === "Ctrl" && "min-w-auto"
            )}
          >
            {label}
          </kbd>
        );
      })}
    </span>
  );
}

export {
  KeyboardShortcut,
  resolveKeyboardShortcutPresentation,
  resolveShortcutPlatform,
  shouldShowKeyboardShortcut,
  type KeyboardHintEnvironment,
  type KeyboardNavigator,
  type KeyboardShortcutEnvironment,
  type KeyboardShortcutProps,
  type ShortcutPlatform
};
