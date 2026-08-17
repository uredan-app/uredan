"use client";

import {
  type FocusEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState
} from "react";

const PLANNER_VIRTUAL_OVERSCAN_PX = 320;
const ACTIVE_INTERACTION_SELECTOR = '[aria-expanded="true"], [data-popup-open], [data-open]';

function ownsActiveInteraction(item: HTMLElement): boolean {
  return (
    item.contains(document.activeElement) ||
    item.querySelector(ACTIVE_INTERACTION_SELECTOR) !== null
  );
}

type PlannerVirtualItemProps = {
  alignmentGroup?: string;
  children: ReactNode;
  className?: string;
  eager?: boolean;
  exclusive?: boolean;
  initiallyRendered?: boolean;
  itemKey: string;
  layoutKey?: string | boolean;
  placeholderGroup?: string;
  retainContent?: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  weekBacklogBoundary?: string;
  weekBacklogExpanded?: boolean;
};

export function PlannerVirtualItem({
  alignmentGroup,
  children,
  className,
  eager = false,
  exclusive = false,
  initiallyRendered = false,
  itemKey,
  layoutKey,
  placeholderGroup,
  retainContent = false,
  rootRef,
  weekBacklogBoundary,
  weekBacklogExpanded
}: PlannerVirtualItemProps) {
  const itemRef = useRef<HTMLDivElement>(null);
  const intersectingRef = useRef(false);
  const previousRetainContentRef = useRef(retainContent);
  const retainContentRef = useRef(retainContent);
  if (retainContent || !previousRetainContentRef.current) {
    retainContentRef.current = retainContent;
  }
  const [withinRenderWindow, setWithinRenderWindow] = useState(initiallyRendered);
  const renderContent = exclusive ? eager || retainContent : eager || withinRenderWindow;

  useEffect(() => {
    // Recalculate the observer margin after the pinned rail changes width.
    void layoutKey;
    if (exclusive) return;
    const item = itemRef.current;
    const root = rootRef.current;
    if (!item || !root) return;

    if (typeof IntersectionObserver === "undefined") {
      setWithinRenderWindow(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        const intersecting = entry?.isIntersecting ?? false;
        intersectingRef.current = intersecting;
        if (intersecting) {
          setWithinRenderWindow(true);
          return;
        }
        if (retainContentRef.current || ownsActiveInteraction(item)) return;
        setWithinRenderWindow(false);
      },
      {
        root,
        rootMargin: `0px ${PLANNER_VIRTUAL_OVERSCAN_PX}px 0px -${Math.max(
          0,
          (root.querySelector<HTMLElement>("[data-planner-left-rail]")?.getBoundingClientRect()
            .right ?? root.getBoundingClientRect().left) - root.getBoundingClientRect().left
        )}px`
      }
    );
    observer.observe(item);
    return () => observer.disconnect();
  }, [exclusive, layoutKey, rootRef]);

  useEffect(() => {
    const wasRetained = previousRetainContentRef.current;
    previousRetainContentRef.current = retainContent;
    if (exclusive || retainContent || !wasRetained || intersectingRef.current) return;

    const item = itemRef.current;
    if (!item) return;
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        retainContentRef.current = false;
        if (!intersectingRef.current && !ownsActiveInteraction(item)) {
          setWithinRenderWindow(false);
        }
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
    };
  }, [exclusive, retainContent]);

  function handleBlurCapture(event: FocusEvent<HTMLDivElement>) {
    if (exclusive || retainContent || intersectingRef.current) return;
    const item = event.currentTarget;
    queueMicrotask(() => {
      if (!ownsActiveInteraction(item)) setWithinRenderWindow(false);
    });
  }

  return (
    <div
      ref={itemRef}
      data-planner-alignment-group={alignmentGroup}
      data-planner-virtual-item={itemKey}
      data-planner-virtual-state={renderContent ? "mounted" : "placeholder"}
      data-task-group={!renderContent ? placeholderGroup : undefined}
      data-week-backlog-boundary={weekBacklogBoundary}
      data-week-backlog-expanded={
        weekBacklogBoundary ? String(weekBacklogExpanded ?? false) : undefined
      }
      aria-hidden={!renderContent || undefined}
      className={className}
      onFocusCapture={() => setWithinRenderWindow(true)}
      onBlurCapture={handleBlurCapture}
    >
      {renderContent ? children : null}
    </div>
  );
}
