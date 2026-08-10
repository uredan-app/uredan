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

let taskCardInsertionRectangles = new WeakMap<object, CollisionRectangle>();

export function resetTaskCardInsertionRectangles(): void {
  taskCardInsertionRectangles = new WeakMap<object, CollisionRectangle>();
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

  let initialRectangle = taskCardInsertionRectangles.get(droppable);
  if (!initialRectangle) {
    initialRectangle = { ...rectangle };
    taskCardInsertionRectangles.set(droppable, initialRectangle);
  }

  const insideHorizontalBounds = point.x >= rectangle.left && point.x <= rectangle.right;
  const insideCurrentCard = point.y >= rectangle.top && point.y <= rectangle.bottom;
  const insideInitialCard = point.y >= initialRectangle.top && point.y <= initialRectangle.bottom;
  const collisionRectangle = insideInitialCard
    ? initialRectangle
    : insideCurrentCard
      ? rectangle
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
