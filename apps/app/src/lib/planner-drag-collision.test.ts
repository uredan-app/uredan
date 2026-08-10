import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createLivePointerCollisionDetector,
  resetTaskCardInsertionRectangles,
  taskCardInsertionCollisionDetector
} from "./planner-drag-collision";

type DetectorInput = Parameters<typeof taskCardInsertionCollisionDetector>[0];

type TestRectangle = {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function rectangle(left: number, top: number, width: number, height: number): TestRectangle {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height
  };
}

function collisionInput({
  point = { x: 50, y: 120 },
  bounds = rectangle(0, 100, 100, 40),
  data = {},
  sourceData = {},
  activatorEvent = null,
  direction
}: {
  point?: { x: number; y: number } | null;
  bounds?: TestRectangle | null;
  data?: Record<string, unknown>;
  sourceData?: Record<string, unknown>;
  activatorEvent?: object | null;
  direction?: string;
} = {}) {
  const input = {
    dragOperation: {
      activatorEvent,
      position: { current: point, direction },
      source: { data: sourceData }
    },
    droppable: {
      id: "target",
      data,
      shape: bounds ? { boundingRectangle: bounds } : undefined
    }
  };

  return {
    input: input as unknown as DetectorInput,
    raw: input
  };
}

afterEach(() => {
  resetTaskCardInsertionRectangles();
  vi.unstubAllGlobals();
});

describe("createLivePointerCollisionDetector", () => {
  it("uses the registered droppable shape without querying the document", () => {
    const detector = createLivePointerCollisionDetector(22, { verticalHitSlop: 6 });
    const { input } = collisionInput({ point: { x: 50, y: 95 } });

    expect(detector(input)).toMatchObject({ id: "target", priority: 22, type: 2 });
  });

  it("ignores the configured source group", () => {
    const detector = createLivePointerCollisionDetector(20, {
      ignoreSourceGroup: "braindump"
    });
    const { input } = collisionInput({ sourceData: { group: "braindump" } });

    expect(detector(input)).toBeNull();
  });

  it("preserves pointer-only targets and keyboard movement to the left rail", () => {
    class TestKeyboardEvent {}
    vi.stubGlobal("KeyboardEvent", TestKeyboardEvent);
    const keyboardEvent = new TestKeyboardEvent();
    const { input } = collisionInput({
      point: { x: 150, y: 120 },
      activatorEvent: keyboardEvent,
      direction: "left"
    });

    expect(createLivePointerCollisionDetector(22, { pointerOnly: true })(input)).toBeNull();
    expect(
      createLivePointerCollisionDetector(20, { keyboardLeftTarget: true })(input)
    ).toMatchObject({ id: "target", priority: 20 });
  });
});

describe("taskCardInsertionCollisionDetector", () => {
  it("selects the exact upper and lower card boundaries from registered data", () => {
    const upper = collisionInput({
      point: { x: 50, y: 119 },
      data: { cardIndex: 3, insertionIndex: 3 }
    });
    const lower = collisionInput({
      point: { x: 50, y: 120 },
      data: { cardIndex: 3, insertionIndex: 4 }
    });

    expect(taskCardInsertionCollisionDetector(upper.input)).toMatchObject({
      id: "target",
      priority: 24
    });
    expect(taskCardInsertionCollisionDetector(lower.input)).toMatchObject({
      id: "target",
      priority: 24
    });
  });

  it("retains the initial card bounds while a mirrored insertion gap shifts the card", () => {
    const { input, raw } = collisionInput({
      point: { x: 50, y: 110 },
      data: { cardIndex: 3, insertionIndex: 3 }
    });
    expect(taskCardInsertionCollisionDetector(input)).not.toBeNull();

    raw.droppable.shape = { boundingRectangle: rectangle(0, 140, 100, 40) };
    expect(taskCardInsertionCollisionDetector(input)).not.toBeNull();

    resetTaskCardInsertionRectangles();
    expect(taskCardInsertionCollisionDetector(input)).toBeNull();
  });

  it("rejects missing geometry and malformed insertion metadata", () => {
    expect(taskCardInsertionCollisionDetector(collisionInput({ bounds: null }).input)).toBeNull();
    expect(
      taskCardInsertionCollisionDetector(
        collisionInput({ data: { cardIndex: 3, insertionIndex: "4" } }).input
      )
    ).toBeNull();
  });
});
