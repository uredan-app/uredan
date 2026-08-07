import { describe, expect, it } from "vitest";

import {
  normalizeTaskCompletionOrigin,
  shouldShowTaskCompletionCelebration,
  TASK_COMPLETION_CONFETTI_COUNT
} from "./task-completion-celebration";

describe("TaskCompletionCelebration", () => {
  it("uses a restrained, bounded number of pieces", () => {
    expect(TASK_COMPLETION_CONFETTI_COUNT).toBe(36);
  });

  it("respects disabled, empty, and reduced-motion states", () => {
    expect(
      shouldShowTaskCompletionCelebration({ burst: 1, enabled: true, reducedMotion: false })
    ).toBe(true);
    expect(
      shouldShowTaskCompletionCelebration({ burst: 0, enabled: true, reducedMotion: false })
    ).toBe(false);
    expect(
      shouldShowTaskCompletionCelebration({ burst: 1, enabled: false, reducedMotion: false })
    ).toBe(false);
    expect(
      shouldShowTaskCompletionCelebration({ burst: 1, enabled: true, reducedMotion: true })
    ).toBe(false);
  });

  it("normalizes and bounds the completion-button center to the viewport", () => {
    expect(normalizeTaskCompletionOrigin({ x: 320, y: 180 }, 1280, 720)).toEqual({
      x: 0.25,
      y: 0.25
    });
    expect(normalizeTaskCompletionOrigin({ x: -10, y: 900 }, 1280, 720)).toEqual({
      x: 0,
      y: 1
    });
    expect(normalizeTaskCompletionOrigin(undefined, 1280, 720)).toEqual({ x: 0.5, y: 0.5 });
  });
});
