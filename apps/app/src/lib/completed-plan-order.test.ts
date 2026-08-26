import { describe, expect, it } from "vitest";

import { restackCompletedPlanTiming } from "./completed-plan-order";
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
});
