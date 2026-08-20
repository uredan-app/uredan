import { describe, expect, it } from "vitest";

import {
  AUTOMATIC_DURATION_PROGRESS_TIMEOUT_MS,
  beginAutomaticDurationProgress,
  cancelAutomaticDurationProgress,
  resolveAutomaticDurationProgress
} from "./automatic-duration-progress";

const started = 1_000;

describe("automatic duration progress", () => {
  it("starts progress once per task and keeps the original start time", () => {
    const first = beginAutomaticDurationProgress(new Map(), "task-1", started);
    const repeated = beginAutomaticDurationProgress(first, "task-1", started + 5_000);

    expect([...first]).toEqual([["task-1", started]]);
    expect(repeated).toBe(first);
  });

  it("clears progress once the authoritative task carries a planned time", () => {
    const progress = beginAutomaticDurationProgress(new Map(), "task-1", started);

    const waiting = resolveAutomaticDurationProgress(progress, {
      tasks: [{ id: "task-1", plannedMinutes: null }],
      now: started + 1_000
    });
    expect(waiting).toBe(progress);

    const settled = resolveAutomaticDurationProgress(progress, {
      tasks: [{ id: "task-1", plannedMinutes: 60 }],
      now: started + 1_000
    });
    expect(settled.size).toBe(0);
  });

  it("keeps waiting while a task is missing from the visible collection", () => {
    const progress = beginAutomaticDurationProgress(new Map(), "task-1", started);

    expect(
      resolveAutomaticDurationProgress(progress, {
        tasks: [{ id: "task-2", plannedMinutes: 30 }],
        now: started + 1_000
      })
    ).toBe(progress);
  });

  it("stops progress after the bounded wait expires", () => {
    const progress = beginAutomaticDurationProgress(new Map(), "task-1", started);

    expect(
      resolveAutomaticDurationProgress(progress, {
        tasks: [{ id: "task-1", plannedMinutes: null }],
        now: started + AUTOMATIC_DURATION_PROGRESS_TIMEOUT_MS
      }).size
    ).toBe(0);
  });

  it("cancels requested tasks and ignores unknown ones", () => {
    const progress = beginAutomaticDurationProgress(
      beginAutomaticDurationProgress(new Map(), "task-1", started),
      "task-2",
      started
    );

    expect([...cancelAutomaticDurationProgress(progress, "task-1").keys()]).toEqual(["task-2"]);
    expect(cancelAutomaticDurationProgress(progress, ["task-3"])).toBe(progress);
    expect(cancelAutomaticDurationProgress(progress, ["task-1", "task-2"]).size).toBe(0);
  });
});
