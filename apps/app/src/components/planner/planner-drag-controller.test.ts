import { createDemoTasks, type PlannerTask } from "@/lib/planner";
import type { DragEndEvent } from "@dnd-kit/react";
import { describe, expect, it, vi } from "vitest";

import { createPlannerDragHandlers } from "./planner-drag-controller";
import type { TaskGroups } from "./planner-core";

const PLANNED_DATE = "2026-07-27";

function plannerTask(overrides: Partial<PlannerTask>): PlannerTask {
  return {
    ...createDemoTasks(PLANNED_DATE)[0]!,
    id: "task",
    title: "Deliver the vegetables",
    plannedDate: PLANNED_DATE,
    ...overrides
  };
}

function timelineDropEvent(
  taskId: string,
  timelineStartMinutes: number,
  group: string = PLANNED_DATE
) {
  return {
    canceled: false,
    operation: {
      source: {
        data: {
          taskId,
          taskIds: [taskId],
          title: "Deliver the vegetables",
          group,
          dimension: "planning"
        }
      },
      target: {
        data: { timelineDate: PLANNED_DATE, timelineStartMinutes }
      }
    }
  } as unknown as DragEndEvent;
}

function createHandlers(groups: TaskGroups) {
  const scheduleTaskOnTimeline = vi.fn(async () => true);
  const correctCompletedTimeline = vi.fn(async () => {});
  const persistReorder = vi.fn(async () => true);
  const handlers = createPlannerDragHandlers({
    dates: [PLANNED_DATE],
    dragSnapshotRef: { current: groups },
    groupsRef: { current: groups },
    persistOrganizationReorder: vi.fn(async () => true),
    persistReorder,
    placementPendingRef: { current: false },
    plannerRangePlacementBlocked: false,
    readOnly: false,
    scheduleTaskOnTimeline,
    setDragAnnouncement: vi.fn(),
    setDragGroups: vi.fn(),
    setKeyboardDragActive: vi.fn(),
    correctCompletedTimeline
  });
  return { correctCompletedTimeline, handlers, persistReorder, scheduleTaskOnTimeline };
}

describe("planner Timeline drops", () => {
  it("corrects completed history so a completed task stays at the dropped time", () => {
    const task = plannerTask({
      id: "delivery",
      completed: true,
      completedAt: "2026-07-27T18:52:00.000Z",
      plannedMinutes: 120,
      plannedStartMinutes: 1120
    });
    const { correctCompletedTimeline, handlers, scheduleTaskOnTimeline } = createHandlers({
      [PLANNED_DATE]: [task]
    });

    handlers.handleDragEnd(timelineDropEvent("delivery", 600));

    expect(correctCompletedTimeline).toHaveBeenCalledWith("delivery", 600, 120, PLANNED_DATE);
    expect(scheduleTaskOnTimeline).not.toHaveBeenCalled();
  });

  it("keeps the dropped correction inside the planned local day", () => {
    const task = plannerTask({
      id: "delivery",
      completed: true,
      completedAt: "2026-07-27T18:52:00.000Z",
      plannedMinutes: 120,
      plannedStartMinutes: 1120
    });
    const { correctCompletedTimeline, handlers } = createHandlers({ [PLANNED_DATE]: [task] });

    handlers.handleDragEnd(timelineDropEvent("delivery", 1400));

    expect(correctCompletedTimeline).toHaveBeenCalledWith("delivery", 1320, 120, PLANNED_DATE);
  });

  it("still schedules an active task through the Timeline start patch", () => {
    const task = plannerTask({ id: "prep", completed: false, plannedMinutes: 45 });
    const { correctCompletedTimeline, handlers, scheduleTaskOnTimeline } = createHandlers({
      [PLANNED_DATE]: [task]
    });

    handlers.handleDragEnd(timelineDropEvent("prep", 600));

    expect(scheduleTaskOnTimeline).toHaveBeenCalledWith("prep", PLANNED_DATE, 600);
    expect(correctCompletedTimeline).not.toHaveBeenCalled();
  });

  it("schedules a task dropped from another list onto the target day", () => {
    const task = plannerTask({
      id: "thought",
      completed: false,
      plannedDate: null,
      plannedMinutes: 30
    });
    const { correctCompletedTimeline, handlers, scheduleTaskOnTimeline } = createHandlers({
      braindump: [task],
      [PLANNED_DATE]: []
    });

    handlers.handleDragEnd(timelineDropEvent("thought", 690, "braindump"));

    expect(scheduleTaskOnTimeline).toHaveBeenCalledWith("thought", PLANNED_DATE, 690);
    expect(correctCompletedTimeline).not.toHaveBeenCalled();
  });
});
