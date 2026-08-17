// @vitest-environment happy-dom

import { act, createRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlannerVirtualItem } from "./planner-virtual-item";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type ObserverEntry = Pick<IntersectionObserverEntry, "isIntersecting">;

let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function installIntersectionObserver() {
  let callback: IntersectionObserverCallback | null = null;
  const disconnect = vi.fn();
  const observe = vi.fn();
  class MockIntersectionObserver {
    constructor(nextCallback: IntersectionObserverCallback) {
      callback = nextCallback;
    }

    disconnect = disconnect;
    observe = observe;
    takeRecords = () => [];
    unobserve = vi.fn();
    root = null;
    rootMargin = "0px";
    thresholds = [0];
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  return {
    disconnect,
    emit(isIntersecting: boolean) {
      act(() =>
        callback?.(
          [{ isIntersecting } as ObserverEntry as IntersectionObserverEntry],
          {} as IntersectionObserver
        )
      );
    },
    observe
  };
}

function renderItem(
  scrollRootRef: RefObject<HTMLDivElement | null>,
  options: {
    alignmentGroup?: string;
    eager?: boolean;
    exclusive?: boolean;
    initiallyRendered?: boolean;
  } = {}
) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <div ref={scrollRootRef}>
        <PlannerVirtualItem
          rootRef={scrollRootRef}
          itemKey="2026-08-16"
          placeholderGroup="2026-08-16"
          {...options}
        >
          <button type="button">Task action</button>
        </PlannerVirtualItem>
        <button type="button">Outside</button>
      </div>
    );
  });
  return container;
}

describe("PlannerVirtualItem", () => {
  it("mounts content only when the item enters the render window", () => {
    const observer = installIntersectionObserver();
    const scrollRootRef = createRef<HTMLDivElement>();
    const container = renderItem(scrollRootRef, { alignmentGroup: "backlog:2026-08-16" });
    const item = container.querySelector<HTMLElement>("[data-planner-virtual-item]");

    expect(item?.dataset.plannerVirtualState).toBe("placeholder");
    expect(item?.dataset.plannerAlignmentGroup).toBe("backlog:2026-08-16");
    expect(item?.dataset.taskGroup).toBe("2026-08-16");
    expect(container.querySelector("button")?.textContent).toBe("Outside");
    expect(observer.observe).toHaveBeenCalledWith(item);

    observer.emit(true);
    expect(item?.dataset.plannerVirtualState).toBe("mounted");
    expect(item?.dataset.taskGroup).toBeUndefined();
    expect(container.querySelector("button")?.textContent).toBe("Task action");

    observer.emit(false);
    expect(item?.dataset.plannerVirtualState).toBe("placeholder");
    expect(container.querySelector("button")?.textContent).toBe("Outside");
  });

  it("renders the selected item immediately and retains focused content off-screen", async () => {
    const observer = installIntersectionObserver();
    const scrollRootRef = createRef<HTMLDivElement>();
    const container = renderItem(scrollRootRef, { initiallyRendered: true });
    const taskAction = container.querySelector<HTMLButtonElement>("button");

    expect(taskAction?.textContent).toBe("Task action");
    taskAction?.focus();
    observer.emit(false);
    expect(container.querySelector("button")?.textContent).toBe("Task action");

    container.querySelectorAll<HTMLButtonElement>("button")[1]?.focus();
    await act(async () => await Promise.resolve());
    expect(container.querySelector("button")?.textContent).toBe("Outside");
  });

  it("renders only the eager item in exclusive mobile mode", () => {
    installIntersectionObserver();
    const scrollRootRef = createRef<HTMLDivElement>();
    const container = renderItem(scrollRootRef, {
      eager: true,
      exclusive: true,
      initiallyRendered: true
    });
    expect(container.querySelector("button")?.textContent).toBe("Task action");

    act(() => {
      root?.render(
        <div ref={scrollRootRef}>
          <PlannerVirtualItem
            rootRef={scrollRootRef}
            itemKey="2026-08-16"
            placeholderGroup="2026-08-16"
            exclusive
          >
            <button type="button">Task action</button>
          </PlannerVirtualItem>
          <button type="button">Outside</button>
        </div>
      );
    });
    expect(container.querySelector("button")?.textContent).toBe("Outside");
  });

  it("falls back to the bounded complete render without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const scrollRootRef = createRef<HTMLDivElement>();
    const container = renderItem(scrollRootRef);

    expect(container.querySelector("button")?.textContent).toBe("Task action");
  });
});
