// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { restoreFocusAfterPendingAction } from "./pending-action-focus";

describe("pending action focus restoration", () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  function nextFrame() {
    frames.shift()?.(performance.now());
  }

  function trigger() {
    const button = document.createElement("button");
    document.body.append(button);
    return button;
  }

  it("waits for a pending control to become enabled before restoring focus", () => {
    const button = trigger();
    button.disabled = true;
    restoreFocusAfterPendingAction(button);
    nextFrame();
    expect(document.activeElement).not.toBe(button);

    button.disabled = false;
    nextFrame();
    expect(document.activeElement).toBe(button);
  });

  it("restores an enabled control on the next frame", () => {
    const button = trigger();
    restoreFocusAfterPendingAction(button);
    expect(document.activeElement).not.toBe(button);
    nextFrame();
    expect(document.activeElement).toBe(button);
    expect(frames).toHaveLength(0);
  });

  it("stops when navigation removes the original control", () => {
    const button = trigger();
    restoreFocusAfterPendingAction(button);
    button.remove();
    nextFrame();
    expect(document.activeElement).not.toBe(button);
    expect(frames).toHaveLength(0);
  });

  it("bounds retries when a control remains disabled", () => {
    const button = trigger();
    button.disabled = true;
    restoreFocusAfterPendingAction(button);
    let elapsedFrames = 0;
    while (frames.length && elapsedFrames < 100) {
      nextFrame();
      elapsedFrames += 1;
    }
    expect(frames).toHaveLength(0);
    expect(document.activeElement).not.toBe(button);
  });

  it("ignores an absent trigger", () => {
    restoreFocusAfterPendingAction(null);
    expect(frames).toHaveLength(0);
  });
});
