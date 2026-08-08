"use client";

import { useEffect } from "react";

const SCROLLBAR_IDLE_DELAY_MS = 900;
const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp"
]);

function closestAppCanvas(target: EventTarget | null): HTMLElement | null {
  if (target instanceof Element) {
    return target.closest<HTMLElement>(".uredan-app-canvas");
  }
  if (target instanceof Document) {
    return target.querySelector<HTMLElement>(".uredan-app-canvas");
  }
  return null;
}

function AppScrollbarActivity() {
  useEffect(() => {
    const idleTimers = new Map<HTMLElement, number>();

    function showScrollbars(canvas: HTMLElement | null) {
      if (!canvas) return;
      canvas.dataset.scrollbarsActive = "true";
      const currentTimer = idleTimers.get(canvas);
      if (currentTimer !== undefined) window.clearTimeout(currentTimer);
      idleTimers.set(
        canvas,
        window.setTimeout(() => {
          delete canvas.dataset.scrollbarsActive;
          idleTimers.delete(canvas);
        }, SCROLLBAR_IDLE_DELAY_MS)
      );
    }

    function handleActivity(event: Event) {
      showScrollbars(closestAppCanvas(event.target));
    }

    function handlePointerActivity(event: PointerEvent) {
      if (event.pointerType !== "touch") handleActivity(event);
    }

    function handleKeyActivity(event: KeyboardEvent) {
      if (SCROLL_KEYS.has(event.key)) handleActivity(event);
    }

    const passiveCapture = { capture: true, passive: true } as const;
    document.addEventListener("scroll", handleActivity, passiveCapture);
    document.addEventListener("pointerdown", handlePointerActivity, passiveCapture);
    document.addEventListener("pointermove", handlePointerActivity, passiveCapture);
    document.addEventListener("keydown", handleKeyActivity, true);

    return () => {
      document.removeEventListener("scroll", handleActivity, passiveCapture);
      document.removeEventListener("pointerdown", handlePointerActivity, passiveCapture);
      document.removeEventListener("pointermove", handlePointerActivity, passiveCapture);
      document.removeEventListener("keydown", handleKeyActivity, true);
      for (const [canvas, timer] of idleTimers) {
        window.clearTimeout(timer);
        delete canvas.dataset.scrollbarsActive;
      }
    };
  }, []);

  return null;
}

export { AppScrollbarActivity, SCROLLBAR_IDLE_DELAY_MS };
