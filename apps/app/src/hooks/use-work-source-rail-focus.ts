"use client";

import { useCallback, useLayoutEffect, useRef, type FocusEvent } from "react";

type Source = "braindump" | "github" | "linear" | "azure_devops";

/** Preserve focus when an unavailable source removes its last capture status. */
export function useWorkSourceRailFocus(host: "planner" | "tasks", activeSource: Source) {
  const previousSource = useRef(activeSource);
  const focusedSource = useRef<Source | null>(null);
  const sourceForTarget = useCallback(
    (target: EventTarget | null): Source | null => {
      if (!(target instanceof Element)) return null;
      if (target.closest(`#${host}-linear-available-work`)) return "linear";
      if (target.closest(`#${host}-azure-devops-available-work`)) return "azure_devops";
      if (target.closest(`#${host}-available-work`)) return "github";
      return null;
    },
    [host]
  );

  useLayoutEffect(() => {
    const previous = previousSource.current;
    previousSource.current = activeSource;
    if (previous === activeSource || activeSource !== "braindump") return;
    const ownedFocus = focusedSource.current === previous;
    focusedSource.current = null;
    if (ownedFocus && document.activeElement === document.body) {
      document
        .querySelector<HTMLElement>(`#${host}-desktop-braindump [data-work-source-tab="braindump"]`)
        ?.focus();
    }
  }, [activeSource, host]);

  return {
    onFocusCapture: useCallback(
      (event: FocusEvent<HTMLElement>) => {
        focusedSource.current = sourceForTarget(event.target);
      },
      [sourceForTarget]
    ),
    onBlurCapture: useCallback(
      (event: FocusEvent<HTMLElement>) => {
        // Removing a focused row/panel has no related target; keep that ownership
        // until the fallback commits. An explicit move elsewhere cancels recovery.
        if (event.relatedTarget) focusedSource.current = sourceForTarget(event.relatedTarget);
      },
      [sourceForTarget]
    )
  };
}
