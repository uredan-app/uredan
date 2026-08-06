import { describe, expect, it } from "vitest";

import {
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
});
