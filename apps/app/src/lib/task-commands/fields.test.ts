import { describe, expect, it, vi } from "vitest";

import { DEFAULT_PLANNER_TASK_STATUSES } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { options, seededPlannerTask, task } from "@/lib/planner-replica-test-support";

import {
  addGlobalLabelToTasks,
  assignTaskList,
  assignTaskListLabelsOnline,
  assignTasksToList,
  catalogGlobalLabels,
  completedTimelineCorrection,
  correctCompletedTaskTimeline,
  labelChangeScope,
  orderedLabels,
  setTaskCompletion,
  setTaskDueDate,
  setTaskGlobalLabels,
  setTaskPlannedStart,
  taskFieldPatch,
  updateTaskFields
} from "./fields";

const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const MISSING = "00000000-0000-4000-8000-000000000009";
const WORK = "00000000-0000-4000-8000-0000000000b1";
const HOME = "00000000-0000-4000-8000-0000000000b2";
/** The status FIRST holds in its Work List's workflow. */
const TO_DO = DEFAULT_PLANNER_TASK_STATUSES[1]!;

async function openReplica(): Promise<PlannerReplica> {
  const replica = createPlannerReplica(
    options(`fields-${crypto.randomUUID()}`, {
      online: () => false,
      initialTasks: [
        task({
          id: FIRST,
          title: "First",
          listId: WORK,
          status: TO_DO,
          statusOptions: DEFAULT_PLANNER_TASK_STATUSES
        }),
        task({ id: SECOND, title: "Second", status: TO_DO })
      ]
    })
  );
  await replica.initialize();
  return replica;
}

function listOf(replica: PlannerReplica, taskId: string): string | null {
  return replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.listId ?? null;
}

function statusOf(replica: PlannerReplica, taskId: string): string | null {
  return replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.status?.name ?? null;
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
    // The replica row and the command's result both drop the old List's status. The result keeps
    // the keys present, so merging it over a page's row clears that row's old status too.
    expect(statusOf(replica, FIRST)).toBeNull();
    expect(assigned).toHaveProperty("status", undefined);
    expect(assigned).toHaveProperty("statusOptions", undefined);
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

    expect(assigned.map(({ id, listId }) => ({ id, listId }))).toEqual([
      { id: SECOND, listId: WORK }
    ]);
    expect(statusOf(replica, SECOND)).toBeNull();
    // The task already in the List is skipped, so it keeps its status.
    expect(statusOf(replica, FIRST)).toBe(TO_DO.name);
    expect(assigned[0]).toHaveProperty("status", undefined);
    expect(assigned[0]).toHaveProperty("statusOptions", undefined);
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

const FOCUS = { id: "00000000-0000-4000-8000-0000000000c1", name: "Focus", listId: null };
const ERRAND = { id: "00000000-0000-4000-8000-0000000000c2", name: "Errand" };
const CLIENT = { id: "00000000-0000-4000-8000-0000000000d1", name: "Client", listId: WORK };
const catalog = new Map([FOCUS, ERRAND, CLIENT].map((label) => [label.id, label] as const));

function queuedLabels(replica: PlannerReplica) {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => {
    const { kind, taskId, labels } = mutation as Record<string, unknown>;
    return { kind, taskId, labels };
  });
}

describe("task label commands", () => {
  it("sets only global labels locally, leaving List labels to the server", async () => {
    const replica = await openReplica();

    await setTaskGlobalLabels({ replica }, { taskId: FIRST, labels: [FOCUS, CLIENT, ERRAND] });

    expect(queuedLabels(replica)).toEqual([
      {
        kind: "set-labels",
        taskId: FIRST,
        labels: [
          { id: FOCUS.id, name: "Focus" },
          { id: ERRAND.id, name: "Errand" }
        ]
      }
    ]);
  });

  it("classifies a task's labels from the catalog, or not at all", () => {
    expect(catalogGlobalLabels([FOCUS.id, CLIENT.id], catalog)).toEqual([
      { id: FOCUS.id, name: "Focus" }
    ]);
    expect(catalogGlobalLabels([FOCUS.id, MISSING], catalog)).toBeNull();
  });

  it("adds a label to several tasks in one write and skips a task that has it", async () => {
    const replica = await openReplica();
    const write = vi.spyOn(replica, "write");

    const labeled = await addGlobalLabelToTasks(
      { replica },
      {
        tasks: [
          { taskId: FIRST, globalLabels: [FOCUS] },
          { taskId: SECOND, globalLabels: [] }
        ],
        label: FOCUS
      }
    );

    expect(write).toHaveBeenCalledTimes(1);
    expect([...labeled.keys()]).toEqual([SECOND]);
    expect(queuedLabels(replica)).toEqual([
      { kind: "set-labels", taskId: SECOND, labels: [{ id: FOCUS.id, name: "Focus" }] }
    ]);
  });

  it("names the List of a label editor's change", () => {
    expect(labelChangeScope([FOCUS.id], [FOCUS, CLIENT], catalog, undefined)).toBe(WORK);
    expect(labelChangeScope([FOCUS.id, CLIENT.id], [CLIENT], catalog, undefined)).toBeNull();
    expect(labelChangeScope([FOCUS.id, CLIENT.id], [FOCUS], catalog, undefined)).toBe(WORK);
    expect(labelChangeScope([FOCUS.id], [FOCUS], catalog, undefined)).toBeNull();
    expect(labelChangeScope([FOCUS.id], [FOCUS, ERRAND], catalog, HOME)).toBe(HOME);
  });

  it("replaces a task's List labels through the server and reads its answer", async () => {
    const request = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ taskId: FIRST, taskVersion: 7, labels: [CLIENT] }))
    );
    let reads = 0;
    const readJson = <T>(response: Response) => {
      reads += 1;
      return response.json() as Promise<T>;
    };

    const payload = await assignTaskListLabelsOnline(
      { request, createId: () => "key-1", readJson },
      {
        taskId: FIRST,
        listId: WORK,
        expectedTaskVersion: 6,
        labelIds: [CLIENT.id]
      }
    );

    expect(payload).toEqual({ taskId: FIRST, taskVersion: 7, labels: [CLIENT] });
    expect(reads).toBe(1);
    const [path, init] = request.mock.calls[0]!;
    expect(path).toBe(`/api/task-system/tasks/${FIRST}/list-labels`);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({
      idempotencyKey: "key-1",
      expectedTaskVersion: 6,
      listId: WORK,
      labelIds: [CLIENT.id]
    });
  });

  it("orders labels by id, preferring the latest source", () => {
    const answered = { ...CLIENT, name: "Client (server)" };

    expect(orderedLabels([CLIENT.id, FOCUS.id, MISSING], [FOCUS, CLIENT], [answered])).toEqual([
      answered,
      FOCUS
    ]);
  });
});

describe("task field patches", () => {
  function queuedFields(replica: PlannerReplica) {
    return replica.getSnapshot().queuedChanges.map(({ mutation }) => {
      const { kind, taskId, values, completed } = mutation as Record<string, unknown>;
      return {
        kind,
        taskId,
        ...(values ? { values } : {}),
        ...(completed === undefined ? {} : { completed })
      };
    });
  }

  it("maps an edit's fields to one patch, where null clears notes and duration", () => {
    expect(
      taskFieldPatch({ title: "Renamed", notes: null, plannedMinutes: null, priority: "low" })
    ).toEqual({ title: "Renamed", notes: null, plannedMinutes: null, priority: "low" });
    // A key given without a value also clears, as the Planner mapping always did.
    expect(taskFieldPatch({ notes: undefined, plannedMinutes: undefined })).toEqual({
      notes: null,
      plannedMinutes: null
    });
    expect(taskFieldPatch({ completed: true })).toEqual({});
  });

  it("saves an edit as one patch and returns the saved task", async () => {
    const replica = await openReplica();

    const saved = await updateTaskFields(
      { replica },
      { taskId: FIRST, values: { title: "Renamed", plannedMinutes: 30 } }
    );

    expect(saved).toMatchObject({ id: FIRST, title: "Renamed", plannedMinutes: 30 });
    expect(queuedFields(replica)).toEqual([
      { kind: "patch", taskId: FIRST, values: { title: "Renamed", plannedMinutes: 30 } }
    ]);
  });

  it("writes nothing for an edit without fields or a completion", async () => {
    const replica = await openReplica();

    await expect(updateTaskFields({ replica }, { taskId: FIRST, values: {} })).resolves.toBeNull();
    expect(queuedFields(replica)).toEqual([]);
  });

  it("saves an edit's completion after its fields", async () => {
    const replica = await openReplica();

    const saved = await updateTaskFields(
      { replica },
      { taskId: FIRST, values: { priority: "low", completed: true } }
    );

    expect(saved).toMatchObject({ id: FIRST, priority: "low", completed: true });
    expect(queuedFields(replica)).toEqual([
      { kind: "patch", taskId: FIRST, values: { priority: "low" } },
      { kind: "set-completion", taskId: FIRST, completed: true }
    ]);
  });

  it("keeps a due time only with a due date", async () => {
    const replica = await openReplica();

    await setTaskDueDate({ replica }, { taskId: FIRST, dueDate: "2026-08-02", dueTime: "14:00" });
    const cleared = await setTaskDueDate(
      { replica },
      { taskId: FIRST, dueDate: null, dueTime: "14:00" }
    );

    expect(cleared).toMatchObject({ dueDate: null, dueTime: null });
    expect(queuedFields(replica)).toEqual([
      { kind: "patch", taskId: FIRST, values: { dueDate: "2026-08-02", dueTime: "14:00" } },
      { kind: "patch", taskId: FIRST, values: { dueDate: null, dueTime: null } }
    ]);
  });

  it("sets and clears a scheduled start", async () => {
    const replica = await openReplica();

    await setTaskPlannedStart({ replica }, { taskId: FIRST, plannedStartMinutes: 540 });
    const cleared = await setTaskPlannedStart(
      { replica },
      { taskId: FIRST, plannedStartMinutes: null }
    );

    expect(cleared.plannedStartMinutes ?? null).toBeNull();
    expect(queuedFields(replica)).toEqual([
      { kind: "patch", taskId: FIRST, values: { plannedStartMinutes: 540 } },
      { kind: "patch", taskId: FIRST, values: { plannedStartMinutes: null } }
    ]);
  });
});

describe("task completion", () => {
  function queuedMutations(replica: PlannerReplica) {
    return replica
      .getSnapshot()
      .queuedChanges.map(({ mutation }) => mutation as Record<string, unknown>);
  }

  it("marks a task complete, then incomplete, as one queued set-completion each", async () => {
    const replica = await openReplica();

    const completed = await setTaskCompletion({ replica }, { taskId: FIRST, completed: true });
    const reopened = await setTaskCompletion({ replica }, { taskId: FIRST, completed: false });

    expect(completed).toMatchObject({ id: FIRST, completed: true });
    expect(reopened).toMatchObject({ id: FIRST, completed: false });
    // Status choice and conflict Retry (Track C) read exactly this kind and shape.
    expect(
      queuedMutations(replica).map(({ kind, taskId, completed: value }) => ({
        kind,
        taskId,
        completed: value
      }))
    ).toEqual([
      { kind: "set-completion", taskId: FIRST, completed: true },
      { kind: "set-completion", taskId: FIRST, completed: false }
    ]);
  });

  it("refuses a task the replica does not hold, writing nothing", async () => {
    const replica = await openReplica();

    await expect(
      setTaskCompletion({ replica }, { taskId: MISSING, completed: true })
    ).rejects.toThrow();
    expect(queuedMutations(replica)).toEqual([]);
  });

  it("finds a completed task's corrected timing in the owner's timezone", () => {
    const completedTask = { completed: true, plannedDate: "2026-07-27" };

    // 10:00 for 30 minutes ends at 10:30: 08:30 UTC in Zagreb, 14:30 UTC in New York.
    expect(completedTimelineCorrection(completedTask, 600, 30, "Europe/Zagreb")).toEqual({
      plannedStartMinutes: 600,
      plannedMinutes: 30,
      completedAt: "2026-07-27T08:30:00.000Z"
    });
    expect(completedTimelineCorrection(completedTask, 600, 30, "America/New_York")).toEqual({
      plannedStartMinutes: 600,
      plannedMinutes: 30,
      completedAt: "2026-07-27T14:30:00.000Z"
    });
    // An open task, or one with no day, has no completed timing to correct.
    expect(
      completedTimelineCorrection({ ...completedTask, completed: false }, 600, 30, "Europe/Zagreb")
    ).toBeNull();
    expect(
      completedTimelineCorrection({ ...completedTask, plannedDate: null }, 600, 30, "Europe/Zagreb")
    ).toBeNull();
  });

  it("saves a corrected timing as one queued correction that keeps the previous timing", async () => {
    const replica = createPlannerReplica(
      options(`fields-${crypto.randomUUID()}`, {
        online: () => false,
        initialTasks: [
          task({
            id: FIRST,
            title: "First",
            plannedDate: "2026-07-27",
            plannedStartMinutes: 540,
            plannedMinutes: 45,
            completedAt: "2026-07-27T07:45:00.000Z"
          })
        ]
      })
    );
    await replica.initialize();
    const correction = completedTimelineCorrection(
      { completed: true, plannedDate: "2026-07-27" },
      600,
      30,
      "Europe/Zagreb"
    )!;

    const saved = await correctCompletedTaskTimeline({ replica }, { taskId: FIRST, correction });

    expect(saved).toMatchObject({
      plannedStartMinutes: 600,
      plannedMinutes: 30,
      completedAt: "2026-07-27T08:30:00.000Z"
    });
    expect(queuedMutations(replica)).toEqual([
      expect.objectContaining({
        kind: "correct-completed-timeline",
        taskId: FIRST,
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt: "2026-07-27T08:30:00.000Z",
        previousPlannedStartMinutes: 540,
        previousPlannedMinutes: 45,
        previousCompletedAt: "2026-07-27T07:45:00.000Z"
      })
    ]);
  });
});
