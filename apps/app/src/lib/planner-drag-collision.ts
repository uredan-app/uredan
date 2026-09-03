import type { useDroppable } from "@dnd-kit/react";

import { taskCardInsertionIndex } from "./task-card-insertion";

type DroppableCollisionDetector = NonNullable<
  Parameters<typeof useDroppable>[0]["collisionDetector"]
>;

type CollisionRectangle = {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

type LivePointerCollisionOptions = {
  keyboardLeftTarget?: boolean;
  ignoreSourceGroup?: string;
  pointerOnly?: boolean;
  verticalHitSlop?: number;
};

function isKeyboardActivator(event: Event | null | undefined): boolean {
  return typeof KeyboardEvent !== "undefined" && event instanceof KeyboardEvent;
}

export function createLivePointerCollisionDetector(
  priority: number,
  options: LivePointerCollisionOptions = {}
): DroppableCollisionDetector {
  return ({ dragOperation, droppable }) => {
    if (options.pointerOnly && isKeyboardActivator(dragOperation.activatorEvent)) return null;
    const point = dragOperation.position.current;
    const sourceData = dragOperation.source?.data;
    const sourceGroup =
      sourceData && typeof sourceData.group === "string" ? sourceData.group : null;
    if (sourceGroup === options.ignoreSourceGroup) return null;

    const rectangle = droppable.shape?.boundingRectangle;
    if (!point || !rectangle) return null;

    const hitSlop = options.verticalHitSlop ?? 0;
    const insideRectangle =
      point.x >= rectangle.left &&
      point.x <= rectangle.right &&
      point.y >= rectangle.top - hitSlop &&
      point.y <= rectangle.bottom + hitSlop;
    const keyboardMovingLeft =
      options.keyboardLeftTarget === true &&
      isKeyboardActivator(dragOperation.activatorEvent) &&
      dragOperation.position.direction === "left";
    if (!insideRectangle && !keyboardMovingLeft) return null;

    const collisionX = insideRectangle ? point.x : rectangle.right;
    const collisionY = insideRectangle
      ? point.y
      : Math.max(rectangle.top, Math.min(point.y, rectangle.bottom));
    const distance = Math.hypot(
      collisionX - (rectangle.left + rectangle.width / 2),
      collisionY - (rectangle.top + rectangle.height / 2)
    );

    return {
      id: droppable.id,
      priority,
      type: 2,
      value: 1 / Math.max(1, distance)
    };
  };
}

type CachedInsertionRectangle = {
  rectangle: CollisionRectangle;
  scrollContainers: readonly Element[];
  scrollTop: number;
};

const NO_SCROLL_CONTAINERS: readonly Element[] = [];

let taskCardInsertionRectangles = new WeakMap<object, CachedInsertionRectangle>();
let scrollContainerChains = new WeakMap<Element, readonly Element[]>();

export function resetTaskCardInsertionRectangles(): void {
  taskCardInsertionRectangles = new WeakMap<object, CachedInsertionRectangle>();
  scrollContainerChains = new WeakMap<Element, readonly Element[]>();
}

function isScrollContainer(element: Element): boolean {
  if (typeof window === "undefined") return false;
  // The scrolling element is already covered by the window offset below; counting it here too
  // would double the page scroll.
  if (element === element.ownerDocument.scrollingElement) return false;
  const { overflowX, overflowY } = window.getComputedStyle(element);
  return /auto|scroll|overlay/.test(`${overflowX} ${overflowY}`);
}

// Memoised per element so the whole planner tree is walked once per drag rather than once per
// droppable: sibling cards share every ancestor above the card itself.
function scrollContainersOf(element: Element | null | undefined): readonly Element[] {
  if (!element) return NO_SCROLL_CONTAINERS;
  const cached = scrollContainerChains.get(element);
  if (cached) return cached;
  const inherited = scrollContainersOf(element.parentElement);
  const chain = isScrollContainer(element) ? [element, ...inherited] : inherited;
  scrollContainerChains.set(element, chain);
  return chain;
}

function scrollTopOf(scrollContainers: readonly Element[]): number {
  let scrollTop = typeof window === "undefined" ? 0 : window.scrollY;
  for (const container of scrollContainers) {
    scrollTop += container.scrollTop;
  }
  return scrollTop;
}

// The collision detector signature only guarantees the abstract droppable, so the DOM element the
// `@dnd-kit/dom` implementation exposes has to be read defensively.
function droppableElement(droppable: unknown): Element | undefined {
  if (typeof Element === "undefined" || !droppable || typeof droppable !== "object") {
    return undefined;
  }
  const element = (droppable as { element?: unknown }).element;
  return element instanceof Element ? element : undefined;
}

function integerDataValue(data: unknown, key: string): number | null {
  if (!data || typeof data !== "object") return null;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export const taskCardInsertionCollisionDetector: DroppableCollisionDetector = ({
  dragOperation,
  droppable
}) => {
  if (isKeyboardActivator(dragOperation.activatorEvent)) return null;

  const point = dragOperation.position.current;
  const rectangle = droppable.shape?.boundingRectangle;
  const cardIndex = integerDataValue(droppable.data, "cardIndex");
  const insertionIndex = integerDataValue(droppable.data, "insertionIndex");
  if (!point || !rectangle || cardIndex === null || insertionIndex === null) return null;

  let cached = taskCardInsertionRectangles.get(droppable);
  if (!cached) {
    const scrollContainers = scrollContainersOf(droppableElement(droppable));
    cached = {
      rectangle: { ...rectangle },
      scrollContainers,
      scrollTop: scrollTopOf(scrollContainers)
    };
    taskCardInsertionRectangles.set(droppable, cached);
  }

  // The pointer is reported in viewport coordinates, so the frozen rectangle has to follow the
  // column as it scrolls. Without this the cached bounds keep pointing at the pre-scroll position
  // and the insertion target trails the cursor by the scrolled distance.
  const scrollShift = cached.scrollTop - scrollTopOf(cached.scrollContainers);
  const initialTop = cached.rectangle.top + scrollShift;
  const initialBottom = cached.rectangle.bottom + scrollShift;

  const insideHorizontalBounds = point.x >= rectangle.left && point.x <= rectangle.right;
  const insideCurrentCard = point.y >= rectangle.top && point.y <= rectangle.bottom;
  const insideInitialCard = point.y >= initialTop && point.y <= initialBottom;
  const collisionRectangle = insideInitialCard
    ? { top: initialTop, height: cached.rectangle.height }
    : insideCurrentCard
      ? { top: rectangle.top, height: rectangle.height }
      : null;
  if (
    !insideHorizontalBounds ||
    !collisionRectangle ||
    taskCardInsertionIndex({
      pointerY: point.y,
      cardTop: collisionRectangle.top,
      cardHeight: collisionRectangle.height,
      cardIndex
    }) !== insertionIndex
  ) {
    return null;
  }

  return {
    id: droppable.id,
    priority: 24,
    type: 2,
    value: 1
  };
};
