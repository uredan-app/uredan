import { describe, expect, it } from "vitest";

import {
  completedTimelineDropCorrection,
  restackCompletedPlanTiming
} from "./completed-plan-order";
import { createDemoTasks } from "./planner";

describe("completed Plan timing", () => {
  it("restacks completed tasks in rail order while keeping each duration", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const corrections = restackCompletedPlanTiming(
      [
        {
          ...base,
          id: "second",
          completed: true,
          plannedDate: "2026-07-27",
          plannedMinutes: 30,
          plannedStartMinutes: 780
        },
        {
          ...base,
          id: "first",
          completed: true,
          plannedDate: "2026-07-27",
          plannedMinutes: 45,
          plannedStartMinutes: 600
        }
      ],
      "UTC"
    );

    expect(corrections).toEqual([
      {
        taskId: "second",
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt: "2026-07-27T10:30:00.000Z"
      },
      {
        taskId: "first",
        plannedStartMinutes: 630,
        plannedMinutes: 45,
        completedAt: "2026-07-27T11:15:00.000Z"
      }
    ]);
  });

  it("uses completedAt minus duration when automatic tasks have no scheduled start", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const corrections = restackCompletedPlanTiming(
      [
        {
          ...base,
          id: "review",
          completed: true,
          plannedDate: "2026-07-27",
          plannedMinutes: 25,
          plannedStartMinutes: null,
          completedAt: "2026-07-27T09:05:00.000Z"
        },
        {
          ...base,
          id: "focus",
          completed: true,
          plannedDate: "2026-07-27",
          plannedMinutes: 45,
          plannedStartMinutes: null,
          completedAt: "2026-07-27T09:03:00.000Z"
        }
      ],
      "UTC"
    );

    expect(corrections).toEqual([
      {
        taskId: "review",
        plannedStartMinutes: 498,
        plannedMinutes: 25,
        completedAt: "2026-07-27T08:43:00.000Z"
      },
      {
        taskId: "focus",
        plannedStartMinutes: 523,
        plannedMinutes: 45,
        completedAt: "2026-07-27T09:28:00.000Z"
      }
    ]);
  });
});

describe("completed Timeline drop correction", () => {
  it("keeps the dropped start and the existing estimate", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    expect(
      completedTimelineDropCorrection(
        { ...base, completed: true, plannedDate: "2026-07-27", plannedMinutes: 45 },
        600
      )
    ).toEqual({ plannedStartMinutes: 600, plannedMinutes: 45 });
  });

  it("falls back to the default estimate when a completed task has none", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    expect(
      completedTimelineDropCorrection(
        { ...base, completed: true, plannedDate: "2026-07-27", plannedMinutes: undefined },
        600
      )
    ).toEqual({ plannedStartMinutes: 600, plannedMinutes: 30 });
  });

  it("keeps the correction inside the planned local day", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    expect(
      completedTimelineDropCorrection(
        { ...base, completed: true, plannedDate: "2026-07-27", plannedMinutes: 90 },
        1425
      )
    ).toEqual({ plannedStartMinutes: 1350, plannedMinutes: 90 });
  });
});
