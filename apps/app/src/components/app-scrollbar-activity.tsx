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

function isScrollContainer(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element);
  return [style.overflow, style.overflowX, style.overflowY].some((value) =>
    /^(auto|overlay|scroll)$/.test(value)
  );
}

function closestScrollContainer(target: EventTarget | null): HTMLElement | null {
  let element = target instanceof Element ? target : null;
  const canvas = element?.closest<HTMLElement>(".uredan-app-canvas") ?? null;
  if (!canvas) return null;

  while (element && canvas.contains(element)) {
    if (element instanceof HTMLElement && isScrollContainer(element)) return element;
    if (element === canvas) break;
    element = element.parentElement;
  }
  return isScrollContainer(canvas) ? canvas : null;
}

function AppScrollbarActivity() {
  useEffect(() => {
    const idleTimers = new Map<HTMLElement, number>();
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    let hoveredScroller: HTMLElement | null = null;

    function showScrollbars(scroller: HTMLElement | null) {
      if (!scroller) return;
      scroller.dataset.scrollbarsActive = "true";
      const currentTimer = idleTimers.get(scroller);
      if (currentTimer !== undefined) window.clearTimeout(currentTimer);
      idleTimers.set(
        scroller,
        window.setTimeout(() => {
          delete scroller.dataset.scrollbarsActive;
          idleTimers.delete(scroller);
        }, SCROLLBAR_IDLE_DELAY_MS)
      );
    }

    function handleActivity(event: Event) {
      showScrollbars(closestScrollContainer(event.target));
    }

    function handleScrollActivity(event: Event) {
      if (finePointer.matches) handleActivity(event);
    }

    function handlePointerActivity(event: PointerEvent) {
      if (!finePointer.matches || event.pointerType === "touch") return;
      const nextScroller = closestScrollContainer(event.target);
      if (nextScroller === hoveredScroller) return;
      if (hoveredScroller) delete hoveredScroller.dataset.scrollbarHovered;
      hoveredScroller = nextScroller;
      if (hoveredScroller) hoveredScroller.dataset.scrollbarHovered = "true";
    }

    function handlePointerExit(event: PointerEvent) {
      if (event.relatedTarget || !hoveredScroller) return;
      delete hoveredScroller.dataset.scrollbarHovered;
      hoveredScroller = null;
    }

    function handleKeyActivity(event: KeyboardEvent) {
      if (SCROLL_KEYS.has(event.key)) handleActivity(event);
    }

    const passiveCapture = { capture: true, passive: true } as const;
    document.addEventListener("scroll", handleScrollActivity, passiveCapture);
    document.addEventListener("pointerdown", handlePointerActivity, passiveCapture);
    document.addEventListener("pointermove", handlePointerActivity, passiveCapture);
    document.addEventListener("pointerout", handlePointerExit, passiveCapture);
    document.addEventListener("keydown", handleKeyActivity, true);

    return () => {
      document.removeEventListener("scroll", handleScrollActivity, passiveCapture);
      document.removeEventListener("pointerdown", handlePointerActivity, passiveCapture);
      document.removeEventListener("pointermove", handlePointerActivity, passiveCapture);
      document.removeEventListener("pointerout", handlePointerExit, passiveCapture);
      document.removeEventListener("keydown", handleKeyActivity, true);
      if (hoveredScroller) delete hoveredScroller.dataset.scrollbarHovered;
      for (const [scroller, timer] of idleTimers) {
        window.clearTimeout(timer);
        delete scroller.dataset.scrollbarsActive;
      }
    };
  }, []);

  return null;
}

export { AppScrollbarActivity, SCROLLBAR_IDLE_DELAY_MS };
