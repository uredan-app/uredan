import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { options, seededPlannerTask, task } from "@/lib/planner-replica-test-support";
import { positionKeyFromLegacySortKey } from "@/lib/planner-position";

import {
  placementInsertionIndex,
  placeTask,
  placeTasks,
  reorderListGroup,
  reorderTaskWithinDay
} from "./placement";

const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const THIRD = "00000000-0000-4000-8000-000000000003";
const DAY = "2026-07-28";
const OTHER_DAY = "2026-07-29";

async function openReplica(): Promise<PlannerReplica> {
  const replica = createPlannerReplica(
    options(`placement-${crypto.randomUUID()}`, {
      online: () => false,
      initialTasks: [
        task({ id: FIRST, title: "First", positionKey: positionKeyFromLegacySortKey(1024) }),
        task({ id: SECOND, title: "Second", positionKey: positionKeyFromLegacySortKey(2048) }),
        task({
          id: THIRD,
          title: "Third",
          plannedDate: OTHER_DAY,
          positionKey: positionKeyFromLegacySortKey(1024)
        })
      ]
    })
  );
  await replica.initialize();
  return replica;
}

function dayOrder(replica: PlannerReplica, plannedDate: string | null): string[] {
  return replica
    .getSnapshot()
    .tasks.filter(
      (candidate) => candidate.plannedDate === plannedDate && candidate.backlogWeekStart === null
    )
    .toSorted((left, right) => left.sortKey - right.sortKey)
    .map(({ title }) => title);
}

describe("task placement commands", () => {
  it("names the planner group of a reorder list", () => {
    expect(reorderListGroup({ plannedDate: DAY, backlogWeekStart: null })).toBe(DAY);
    expect(reorderListGroup({ plannedDate: null, backlogWeekStart: "2026-07-29" })).toBe(
      "backlog:2026-07-27"
    );
    expect(reorderListGroup({ plannedDate: null, backlogWeekStart: null })).toBe("braindump");
  });

  it("appends to any group but tomorrow, which keeps its first fixed start reachable", () => {
    const fixed = seededPlannerTask({
      id: "fixed",
      plannedDate: "2026-07-29",
      plannedMinutes: 60,
      plannedStartMinutes: 9 * 60
    });
    const moving = [seededPlannerTask({ id: "moving", plannedMinutes: 30 })];
    const tomorrowOrder = { workdayStartMinutes: 8 * 60, planningIncrementMinutes: 15 } as const;

    expect(
      placementInsertionIndex({
        destinationGroup: "2026-07-30",
        today: DAY,
        destinationTasks: [fixed],
        movingTasks: moving,
        tomorrowOrder
      })
    ).toBe(1);
    expect(
      placementInsertionIndex({
        destinationGroup: "2026-07-29",
        today: DAY,
        destinationTasks: [fixed],
        movingTasks: moving,
        tomorrowOrder
      })
    ).toBe(0);
  });

  it("places every moved task at its list position in one replica write", async () => {
    const replica = await openReplica();
    const write = vi.spyOn(replica, "write");

    await placeTasks(
      { replica },
      {
        lists: [
          { plannedDate: DAY, backlogWeekStart: null, taskIds: [] },
          { plannedDate: OTHER_DAY, backlogWeekStart: null, taskIds: [SECOND, THIRD, FIRST] }
        ],
        taskIds: [FIRST, SECOND]
      }
    );

    expect(write).toHaveBeenCalledTimes(1);
    expect(dayOrder(replica, DAY)).toEqual([]);
    expect(dayOrder(replica, OTHER_DAY)).toEqual(["Second", "Third", "First"]);
    expect(replica.getSnapshot().pendingCount).toBe(2);
  });

  it("refuses a placement no list holds without writing", async () => {
    const replica = await openReplica();
    const write = vi.spyOn(replica, "write");
    const lists = [
      { plannedDate: DAY, backlogWeekStart: null, taskIds: [FIRST] },
      { plannedDate: OTHER_DAY, backlogWeekStart: null, taskIds: [SECOND, THIRD] }
    ];

    await expect(placeTasks({ replica }, { lists, taskIds: [FIRST, SECOND] })).rejects.toThrow(
      "The moved tasks could not be placed."
    );
    await expect(placeTasks({ replica }, { lists, taskIds: [] })).rejects.toThrow(
      "The moved tasks could not be placed."
    );
    expect(write).not.toHaveBeenCalled();
    expect(replica.getSnapshot().pendingCount).toBe(0);
  });

  it("places one task in a group at an index", async () => {
    const replica = await openReplica();

    const placed: PlannerTask = await placeTask(
      { replica },
      { taskId: SECOND, group: OTHER_DAY, index: 0 }
    );

    expect(placed).toMatchObject({ id: SECOND, plannedDate: OTHER_DAY, backlogWeekStart: null });
    expect(dayOrder(replica, OTHER_DAY)).toEqual(["Second", "Third"]);

    await placeTask({ replica }, { taskId: FIRST, group: "braindump", index: 0 });
    expect(dayOrder(replica, null)).toEqual(["First"]);
    expect(replica.getSnapshot().pendingCount).toBe(2);
  });

  it("reorders a task within its day, counting only replica rows", async () => {
    const replica = await openReplica();

    // A visible checklist child ("child") is not a replica row, so Second lands before First.
    await reorderTaskWithinDay(
      { replica },
      {
        dayLists: [{ plannedDate: DAY, backlogWeekStart: null, taskIds: ["child", SECOND, FIRST] }],
        taskId: SECOND
      }
    );
    expect(dayOrder(replica, DAY)).toEqual(["Second", "First"]);

    await expect(
      reorderTaskWithinDay({ replica }, { dayLists: [], taskId: FIRST })
    ).rejects.toThrow("The task is not in a planned day.");
    expect(replica.getSnapshot().pendingCount).toBe(1);
  });
});
