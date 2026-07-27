import { describe, expect, it } from "vitest";

import {
  createTrialWindow,
  isTrialActive,
  TRIAL_DURATION_MS,
  trialMillisecondsRemaining
} from "../src/trial";

describe("trial window", () => {
  const startedAt = new Date("2026-07-27T10:00:00.000Z");

  it("lasts exactly 72 hours", () => {
    const trial = createTrialWindow(startedAt);
    expect(trial.endsAt.getTime() - trial.startedAt.getTime()).toBe(TRIAL_DURATION_MS);
  });

  it("expires at the exact end instant", () => {
    const { endsAt } = createTrialWindow(startedAt);
    expect(isTrialActive(endsAt, new Date(endsAt.getTime() - 1))).toBe(true);
    expect(isTrialActive(endsAt, endsAt)).toBe(false);
    expect(trialMillisecondsRemaining(endsAt, endsAt)).toBe(0);
  });
});
