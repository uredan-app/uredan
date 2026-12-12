import { describe, expect, it } from "vitest";

import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { options, seededPlannerTask, task } from "@/lib/planner-replica-test-support";

import { assignTaskList, assignTasksToList } from "./fields";

const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const MISSING = "00000000-0000-4000-8000-000000000009";
const WORK = "00000000-0000-4000-8000-0000000000b1";
const HOME = "00000000-0000-4000-8000-0000000000b2";

async function openReplica(): Promise<PlannerReplica> {
  const replica = createPlannerReplica(
    options(`fields-${crypto.randomUUID()}`, {
      online: () => false,
      initialTasks: [
        task({ id: FIRST, title: "First", listId: WORK }),
        task({ id: SECOND, title: "Second" })
      ]
    })
  );
  await replica.initialize();
  return replica;
}

function listOf(replica: PlannerReplica, taskId: string): string | null {
  return replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.listId ?? null;
}

function queued(replica: PlannerReplica) {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => {
    const { kind, taskId, listId, previousListId, expectedListVersion } = mutation as Record<
      string,
      unknown
    >;
    return { kind, taskId, listId, previousListId, expectedListVersion };
  });
}

describe("task field commands", () => {
  it("assigns one task's List locally and clears the old List's status", async () => {
    const replica = await openReplica();

    const assigned = await assignTaskList(
      { replica },
      { taskId: FIRST, listId: HOME, listVersion: 5 }
    );

    expect(assigned).toMatchObject({ id: FIRST, listId: HOME });
    expect(assigned.status).toBeUndefined();
    expect(assigned.statusOptions).toBeUndefined();
    expect(listOf(replica, FIRST)).toBe(HOME);
    expect(queued(replica)).toEqual([
      {
        kind: "assign-list",
        taskId: FIRST,
        listId: HOME,
        previousListId: WORK,
        expectedListVersion: 5
      }
    ]);
  });

  it("assigns several tasks in one write and skips one already in the List", async () => {
    const replica = await openReplica();
    const snapshot = replica.getSnapshot().tasks;
    const first = seededPlannerTask({ ...snapshot.find(({ id }) => id === FIRST)! });
    const second = seededPlannerTask({ ...snapshot.find(({ id }) => id === SECOND)! });

    const assigned = await assignTasksToList(
      { replica },
      { tasks: [second, first], listId: WORK, listVersion: 3 }
    );

    expect(assigned.map(({ id, listId, status }) => ({ id, listId, status }))).toEqual([
      { id: SECOND, listId: WORK, status: undefined }
    ]);
    expect(queued(replica)).toEqual([
      {
        kind: "assign-list",
        taskId: SECOND,
        listId: WORK,
        previousListId: null,
        expectedListVersion: 3
      }
    ]);
  });

  it("keeps every task's List when one of them cannot be assigned", async () => {
    const replica = await openReplica();
    const second = seededPlannerTask({ id: SECOND, listId: null });
    const missing = seededPlannerTask({ id: MISSING, listId: null });

    await expect(
      assignTasksToList({ replica }, { tasks: [second, missing], listId: HOME, listVersion: 5 })
    ).rejects.toThrow();

    expect(listOf(replica, SECOND)).toBeNull();
    expect(queued(replica)).toEqual([]);
  });
});
