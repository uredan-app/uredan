import { describe, expect, it, vi } from "vitest";

import {
  BRAINDUMP_GROUP,
  DEFAULT_PLANNER_TASK_STATUSES,
  groupTasks,
  weeklyBacklogGroup,
  type PlannerTask
} from "./planner";
import {
  appendPlannerRangePage,
  beginPlannerMutation,
  confirmPlannerMutation,
  createPlannerMutationQueue,
  createPlannerMutationState,
  failPlannerMutation,
  materializePlannerMutations,
  mergePlannerDestinationRange,
  mergePlannerRange,
  mergePlannerReplicaSnapshotTask,
  plannerGroupsFromReplica,
  mergePlannerTaskMetadata,
  mergeReportedTaskValues,
  plannerListKey,
  plannerOrganizationKey,
  plannerTaskKey,
  preparePlannerTaskFromReplicaSnapshot,
  resolvePlannerTaskId,
  resolvePlannerTaskReference,
  waitForPlannerReplicaCreateAcknowledgement,
  PLANNER_TASK_CREATE_NEEDS_ATTENTION_MESSAGE,
  PLANNER_TASK_STILL_SAVING_MESSAGE
} from "./planner-mutations";

const dates = ["2026-07-27", "2026-07-28"];

function task(id: string, plannedDate: string | null, title = id): PlannerTask {
  return {
    id,
    title,
    priority: "none",
    plannedDate,
    backlogWeekStart: null,
    listId: plannedDate === null ? null : "test-list",
    organizationSortKey: 1024,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024
  };
}

describe("planner optimistic mutation ledger", () => {
  it("refreshes an off-range destination without truncating the loaded Braindump", () => {
    const destinationDate = "2026-08-20";
    const braindump = task("braindump", null);
    const staleDestination = task("stale-destination", destinationDate);
    const freshDestination = task("fresh-destination", destinationDate);
    const state = createPlannerMutationState(
      [braindump, staleDestination],
      [...dates, destinationDate]
    );

    const merged = mergePlannerDestinationRange(
      state,
      [task("unloaded-braindump", null), freshDestination],
      [destinationDate]
    );

    expect(merged.authoritative[BRAINDUMP_GROUP]).toEqual([braindump]);
    expect(merged.authoritative[destinationDate]).toEqual([freshDestination]);
  });

  it("removes only a failed layer and reapplies newer work", () => {
    let state = createPlannerMutationState([task("one", dates[0]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "older" } }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { completed: true } }
    });

    state = failPlannerMutation(state, 1);
    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]?.[0]).toMatchObject({ title: "one", completed: true });
  });

  it("removes a failed create without undoing a newer edit", () => {
    let state = createPlannerMutationState([task("existing", dates[0]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("temporary"), plannerListKey(null)],
      change: { kind: "create", task: task("temporary", null) }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerTaskKey("existing")],
      change: {
        kind: "update",
        taskId: "existing",
        values: { title: "newer edit" }
      }
    });

    state = failPlannerMutation(state, 1);
    const visible = materializePlannerMutations(state);
    expect(visible[BRAINDUMP_GROUP]).toEqual([]);
    expect(visible[dates[0]!]?.[0]?.title).toBe("newer edit");
  });

  it("removes a failed completion without undoing a newer move", () => {
    let state = createPlannerMutationState([task("one", dates[0]!), task("two", dates[1]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { completed: true } }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerListKey(dates[0]!), plannerListKey(dates[1]!)],
      change: {
        kind: "reorder",
        lists: [
          { plannedDate: dates[0]!, backlogWeekStart: null, taskIds: [] },
          { plannedDate: dates[1]!, backlogWeekStart: null, taskIds: ["two", "one"] }
        ]
      }
    });

    state = failPlannerMutation(state, 1);
    expect(materializePlannerMutations(state)[dates[1]!]).toEqual([
      expect.objectContaining({ id: "two" }),
      expect.objectContaining({ id: "one", completed: false })
    ]);
  });

  it("materializes a weekly backlog move as a distinct optimistic list", () => {
    let state = createPlannerMutationState([task("one", dates[0]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: {
        kind: "update",
        taskId: "one",
        values: { plannedDate: null, backlogWeekStart: "2026-07-27" }
      }
    });

    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]).toEqual([]);
    expect(visible[weeklyBacklogGroup("2026-07-27")]).toEqual([
      expect.objectContaining({
        id: "one",
        plannedDate: null,
        backlogWeekStart: "2026-07-27"
      })
    ]);
    expect(visible[BRAINDUMP_GROUP]).toEqual([]);
  });

  it("removes a failed move without resurrecting a newer deletion", () => {
    let state = createPlannerMutationState([task("one", dates[0]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one"), plannerListKey(dates[0]!), plannerListKey(dates[1]!)],
      change: {
        kind: "reorder",
        lists: [
          { plannedDate: dates[0]!, backlogWeekStart: null, taskIds: [] },
          { plannedDate: dates[1]!, backlogWeekStart: null, taskIds: ["one"] }
        ]
      }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerTaskKey("one")],
      change: { kind: "delete", taskId: "one" }
    });

    state = failPlannerMutation(state, 1);
    expect(Object.values(materializePlannerMutations(state)).flat()).toEqual([]);
  });

  it("ignores a stale response after its layer has already settled", () => {
    const initial = createPlannerMutationState([task("one", dates[0]!)], dates);
    const unchanged = confirmPlannerMutation(initial, 99, [
      { ...task("one", dates[0]!), title: "stale" }
    ]);
    expect(unchanged).toBe(initial);
  });

  it("merges an authoritative response beneath a newer pending edit", () => {
    let state = createPlannerMutationState([task("one", dates[0]!)], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "saved" } }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "newest" } }
    });
    state = confirmPlannerMutation(state, 1, [
      { ...task("one", dates[0]!), title: "server saved" }
    ]);

    expect(materializePlannerMutations(state)[dates[0]!]?.[0]?.title).toBe("newest");
  });

  it("clears stale status metadata when a List move explicitly has no active workflow", () => {
    const current = {
      ...task("one", dates[0]!),
      status: DEFAULT_PLANNER_TASK_STATUSES[0],
      statusOptions: DEFAULT_PLANNER_TASK_STATUSES
    };
    let state = createPlannerMutationState([current], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: {
        kind: "update",
        taskId: "one",
        values: { listId: "another-list", status: undefined, statusOptions: undefined }
      }
    });
    state = confirmPlannerMutation(state, 1, [
      { ...current, listId: "another-list", status: undefined, statusOptions: undefined }
    ]);

    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      listId: "another-list",
      status: undefined,
      statusOptions: undefined
    });
  });

  it("retains status metadata when an unrelated response omits those fields", () => {
    const current = {
      ...task("one", dates[0]!),
      status: DEFAULT_PLANNER_TASK_STATUSES[0],
      statusOptions: DEFAULT_PLANNER_TASK_STATUSES
    };
    let state = createPlannerMutationState([current], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "Saved" } }
    });
    state = confirmPlannerMutation(state, 1, [task("one", dates[0]!, "Saved")]);

    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      title: "Saved",
      status: DEFAULT_PLANNER_TASK_STATUSES[0],
      statusOptions: DEFAULT_PLANNER_TASK_STATUSES
    });
  });

  it("keeps a confirmed details edit at its authoritative list position", () => {
    let state = createPlannerMutationState(
      [
        task("one", dates[0]!),
        { ...task("two", dates[0]!), sortKey: 2048 },
        { ...task("three", dates[0]!), sortKey: 3072 }
      ],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("two")],
      change: { kind: "update", taskId: "two", values: { title: "Two edited" } }
    });
    state = confirmPlannerMutation(state, 1, [
      { ...task("two", dates[0]!, "Two saved"), sortKey: 2048 }
    ]);

    expect(materializePlannerMutations(state)[dates[0]!]!.map(({ id }) => id)).toEqual([
      "one",
      "two",
      "three"
    ]);
  });

  it("reorders scheduled tasks immediately after an optimistic time change", () => {
    let state = createPlannerMutationState(
      [
        { ...task("scheduled-13", dates[0]!), plannedStartMinutes: 780 },
        {
          ...task("scheduled-15", dates[0]!),
          sortKey: 2048,
          plannedStartMinutes: 900
        },
        { ...task("flexible", dates[0]!), sortKey: 3072, plannedStartMinutes: null }
      ],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("scheduled-15")],
      change: {
        kind: "update",
        taskId: "scheduled-15",
        values: { plannedStartMinutes: 660 }
      }
    });

    expect(materializePlannerMutations(state)[dates[0]!]!.map(({ id }) => id)).toEqual([
      "scheduled-15",
      "scheduled-13",
      "flexible"
    ]);
  });

  it("keeps in-flight mutations when a range response arrives", () => {
    let state = createPlannerMutationState(
      [task("one", dates[0]!), task("outside", "2026-08-10")],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "typing" } }
    });
    state = mergePlannerRange(
      state,
      [task("one", dates[0]!, "stale server"), task("inbox", null)],
      dates
    );

    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]?.[0]?.title).toBe("typing");
    expect(visible["2026-08-10"]?.[0]?.id).toBe("outside");
    expect(visible[BRAINDUMP_GROUP]?.[0]?.id).toBe("inbox");
  });

  it("appends a planner page without discarding prior groups or optimistic work", () => {
    let state = createPlannerMutationState(
      [task("one", dates[0]!), task("inbox-one", null), task("outside", "2026-08-10")],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "typing" } }
    });
    state = appendPlannerRangePage(
      state,
      [task("inbox-one", null, "refreshed"), task("inbox-two", null)],
      dates
    );

    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]?.[0]?.title).toBe("typing");
    expect(visible["2026-08-10"]?.[0]?.id).toBe("outside");
    expect(visible[BRAINDUMP_GROUP]?.map(({ id }) => id)).toEqual(["inbox-one", "inbox-two"]);
    expect(visible[BRAINDUMP_GROUP]?.[0]?.title).toBe("refreshed");
    expect(state.pending).toHaveLength(1);
  });

  it("restores a failed delete without losing a newer reorder", () => {
    let state = createPlannerMutationState(
      [task("one", dates[0]!), task("two", dates[0]!), task("three", dates[0]!)],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("two"), plannerListKey(dates[0]!)],
      change: { kind: "delete", taskId: "two" }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerListKey(dates[0]!)],
      change: {
        kind: "reorder",
        lists: [{ plannedDate: dates[0]!, backlogWeekStart: null, taskIds: ["three", "one"] }]
      }
    });
    state = failPlannerMutation(state, 1);

    expect(materializePlannerMutations(state)[dates[0]!]!.map(({ id }) => id)).toEqual([
      "three",
      "two",
      "one"
    ]);
  });

  it("keeps the final list order returned by a reorder", () => {
    let state = createPlannerMutationState(
      [task("one", dates[0]!), { ...task("two", dates[0]!), sortKey: 2048 }],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerListKey(dates[0]!)],
      change: {
        kind: "reorder",
        lists: [{ plannedDate: dates[0]!, backlogWeekStart: null, taskIds: ["two", "one"] }]
      }
    });
    state = confirmPlannerMutation(state, 1, [
      { ...task("two", dates[0]!), sortKey: 1024 },
      { ...task("one", dates[0]!), sortKey: 2048 }
    ]);

    expect(materializePlannerMutations(state)[dates[0]!]!.map(({ id }) => id)).toEqual([
      "two",
      "one"
    ]);
  });

  it("reorders only no-placement work in Braindump", () => {
    const plannedUnassigned = {
      ...task("planned", dates[0]!),
      listId: null,
      organizationSortKey: 1024
    };
    const capture = {
      ...task("capture", null),
      organizationSortKey: 2048
    };
    const laterCapture = {
      ...task("later-capture", null),
      organizationSortKey: 3072,
      sortKey: 2048
    };
    let state = createPlannerMutationState([plannedUnassigned, capture, laterCapture], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerOrganizationKey()],
      change: {
        kind: "reorder-organization",
        order: { taskIds: ["later-capture", "capture"] }
      }
    });

    const visible = materializePlannerMutations(state);
    expect(visible[BRAINDUMP_GROUP]!.map(({ id }) => id)).toEqual(["later-capture", "capture"]);
    expect(visible[dates[0]!]).toEqual([
      expect.objectContaining({
        id: "planned",
        plannedDate: dates[0]
      })
    ]);
  });

  it("moves a task exclusively from Braindump into a day", () => {
    const capture = {
      ...task("capture", null),
      organizationSortKey: 1024
    };
    const laterCapture = {
      ...task("later-capture", null),
      organizationSortKey: 2048,
      sortKey: 2048
    };
    let state = createPlannerMutationState([capture, laterCapture], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerListKey(null), plannerListKey(dates[0]!)],
      change: {
        kind: "reorder",
        lists: [
          { plannedDate: null, backlogWeekStart: null, taskIds: ["later-capture"] },
          { plannedDate: dates[0]!, backlogWeekStart: null, taskIds: ["capture"] }
        ]
      }
    });

    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]).toEqual([
      expect.objectContaining({ id: "capture", plannedDate: dates[0] })
    ]);
    expect(visible[BRAINDUMP_GROUP]!.map(({ id }) => id)).toEqual(["later-capture"]);
  });

  it("moves a planned task back to Braindump without changing its List", () => {
    const planned = {
      ...task("planned", dates[0]!),
      listId: "personal-list"
    };
    const capture = {
      ...task("capture", null),
      sortKey: 1024
    };
    let state = createPlannerMutationState([planned, capture], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerListKey(dates[0]!), plannerListKey(null)],
      change: {
        kind: "reorder",
        lists: [
          { plannedDate: dates[0]!, backlogWeekStart: null, taskIds: [] },
          { plannedDate: null, backlogWeekStart: null, taskIds: ["capture", "planned"] }
        ]
      }
    });

    const visible = materializePlannerMutations(state);
    expect(visible[dates[0]!]).toEqual([]);
    expect(visible[BRAINDUMP_GROUP]!.map(({ id }) => id)).toEqual(["capture", "planned"]);
    expect(visible[BRAINDUMP_GROUP]![1]).toMatchObject({
      listId: "personal-list",
      plannedDate: null,
      backlogWeekStart: null
    });
  });

  it("reconciles a temporary create ID with the authoritative ID", () => {
    let state = createPlannerMutationState([], dates);
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("temporary"), plannerListKey(null)],
      change: { kind: "create", task: task("temporary", null) }
    });
    state = beginPlannerMutation(state, {
      id: 2,
      keys: [plannerTaskKey("temporary")],
      change: { kind: "update", taskId: "temporary", values: { title: "edited while saving" } }
    });
    state = confirmPlannerMutation(state, 1, [task("persisted", null)]);

    expect(materializePlannerMutations(state)[BRAINDUMP_GROUP]).toEqual([
      expect.objectContaining({ id: "persisted", title: "edited while saving" })
    ]);
    expect(state.pending[0]).toMatchObject({
      keys: ["task:persisted"],
      change: { kind: "update", taskId: "persisted" }
    });
  });

  it("canonicalizes a stale task reference before a later mutation begins", () => {
    const aliases = new Map([["temporary", "persisted"]]);
    const state = createPlannerMutationState([task("persisted", dates[0]!)], dates);
    const staleTask = task("temporary", dates[0]!);
    const currentTask = resolvePlannerTaskReference(
      materializePlannerMutations(state),
      staleTask,
      aliases
    );
    const deleting = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey(currentTask.id)],
      change: { kind: "delete", taskId: currentTask.id }
    });

    expect(currentTask.id).toBe("persisted");
    expect(materializePlannerMutations(deleting)[dates[0]!]).toEqual([]);
  });

  it("adopts canonical metadata when a just-created replica task finishes syncing", () => {
    const optimistic = { ...task("created", dates[0]!), version: undefined };
    const synced = {
      ...task("created", dates[0]!),
      version: 1,
      listId: "list-one",
      labels: ["Ready"],
      labelIds: ["label-ready"]
    };

    expect(mergePlannerReplicaSnapshotTask(synced, optimistic)).toEqual(synced);
  });

  it("protects newer direct property metadata from an older replica snapshot", () => {
    const current = {
      ...task("one", dates[0]!),
      version: 3,
      listId: "list-new",
      dueDate: "2026-08-12",
      labels: ["New"],
      labelIds: ["label-new"]
    };
    const olderReplica = {
      ...task("one", dates[0]!),
      version: 2,
      listId: null,
      dueDate: null,
      labels: [],
      labelIds: []
    };

    expect(mergePlannerReplicaSnapshotTask(olderReplica, current)).toMatchObject({
      version: 3,
      listId: "list-new",
      dueDate: "2026-08-12",
      labels: ["New"],
      labelIds: ["label-new"]
    });
  });

  it("merges advanced task metadata without discarding a newer optimistic edit", () => {
    let state = createPlannerMutationState(
      [{ ...task("one", dates[0]!), recurrenceStatus: "paused" }],
      dates
    );
    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "Editing" } }
    });
    state = mergePlannerTaskMetadata(state, "one", {
      version: 3,
      checklistProgress: { completed: 1, total: 2 },
      labels: ["Deep work"],
      labelIds: ["label-deep-work"]
    });

    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      title: "Editing",
      version: 3,
      checklistProgress: { completed: 1, total: 2 },
      labels: ["Deep work"],
      labelIds: ["label-deep-work"]
    });
    expect(state.pending).toHaveLength(1);

    state = confirmPlannerMutation(state, 1, [
      { ...task("one", dates[0]!, "Editing"), version: 4 }
    ]);
    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      version: 4,
      checklistProgress: { completed: 1, total: 2 },
      labels: ["Deep work"],
      recurrenceStatus: "paused"
    });
  });

  it("never moves a task's version back when a slow response reports an older one", () => {
    // A pull already brought version 5; the attachment response that left version 4 arrives
    // late. Its preview still applies, but the version stays at 5.
    let state = createPlannerMutationState([{ ...task("one", dates[0]!), version: 5 }], dates);
    const preview = { id: "photo", filename: "photo.png", contentType: "image/png" };
    state = mergePlannerTaskMetadata(state, "one", { version: 4, attachmentPreview: preview });
    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      version: 5,
      attachmentPreview: preview
    });
    state = mergePlannerTaskMetadata(state, "one", { version: 6, labels: ["Deep work"] });
    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      version: 6,
      labels: ["Deep work"]
    });

    // The Tasks view and task details merge the same way.
    const held = { ...task("two", dates[0]!), version: 5 };
    expect(mergeReportedTaskValues(held, { version: 3, labels: ["Errand"] })).toMatchObject({
      version: 5,
      labels: ["Errand"]
    });
    expect(mergeReportedTaskValues(held, { version: 7 })).toMatchObject({ version: 7 });
    expect(mergeReportedTaskValues(held, { labels: [] })).toMatchObject({ version: 5 });
  });

  it("keeps the checklist duration a mutation response did not report", () => {
    let state = createPlannerMutationState(
      [
        {
          ...task("one", dates[0]!),
          checklistProgress: { completed: 1, total: 3 },
          checklistPlannedMinutes: 65
        }
      ],
      dates
    );

    state = beginPlannerMutation(state, {
      id: 1,
      keys: [plannerTaskKey("one")],
      change: { kind: "update", taskId: "one", values: { title: "Renamed" } }
    });
    // A task PATCH response carries neither checklist field, so both must survive it.
    state = confirmPlannerMutation(state, 1, [
      { ...task("one", dates[0]!, "Renamed"), version: 4 }
    ]);

    expect(materializePlannerMutations(state)[dates[0]!]?.[0]).toMatchObject({
      title: "Renamed",
      version: 4,
      checklistProgress: { completed: 1, total: 3 },
      checklistPlannedMinutes: 65
    });
  });

  it("follows task ID aliases without looping on malformed cycles", () => {
    expect(
      resolvePlannerTaskId(
        "temporary",
        new Map([
          ["temporary", "intermediate"],
          ["intermediate", "persisted"]
        ])
      )
    ).toBe("persisted");
    expect(
      resolvePlannerTaskId(
        "one",
        new Map([
          ["one", "two"],
          ["two", "one"]
        ])
      )
    ).toBe("one");
  });
});

describe("planner mutation queue", () => {
  it("serializes overlapping keys while allowing disjoint work", async () => {
    const enqueue = createPlannerMutationQueue();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = enqueue(["task:one"], async () => {
      events.push("first:start");
      await firstGate;
      events.push("first:end");
    });
    const second = enqueue(["task:one"], async () => {
      events.push("second");
    });
    const disjoint = enqueue(["task:two"], async () => {
      events.push("disjoint");
    });

    await disjoint;
    expect(events).toEqual(["first:start", "disjoint"]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(["first:start", "disjoint", "first:end", "second"]);
  });

  it("lets an immediate property change consume the create acknowledgement", async () => {
    const enqueue = createPlannerMutationQueue();
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let canonicalVersion = 0;

    const create = enqueue([plannerTaskKey("new-task")], async () => {
      await createGate;
      canonicalVersion = 1;
    });
    const property = enqueue([plannerTaskKey("new-task")], async () => canonicalVersion);

    releaseCreate();
    await expect(property).resolves.toBe(1);
    await create;
  });

  it("waits for queued work without holding later commands behind the waiter", async () => {
    const enqueue = createPlannerMutationQueue();
    const events: string[] = [];
    let releaseLocal!: () => void;
    const localGate = new Promise<void>((resolve) => {
      releaseLocal = resolve;
    });
    let releaseNetwork!: () => void;
    const networkGate = new Promise<void>((resolve) => {
      releaseNetwork = resolve;
    });

    const local = enqueue([plannerTaskKey("task")], async () => {
      await localGate;
      events.push("local edit");
    });
    const canonical = enqueue.whenSettled([plannerTaskKey("task")]).then(async () => {
      events.push("canonical sync started");
      await networkGate;
      events.push("canonical sync finished");
    });
    releaseLocal();
    await local;
    await vi.waitFor(() => expect(events).toContain("canonical sync started"));

    await enqueue([plannerTaskKey("task")], async () => {
      events.push("later local edit");
    });
    expect(events).toEqual(["local edit", "canonical sync started", "later local edit"]);
    releaseNetwork();
    await canonical;
    await expect(enqueue.whenSettled(["task:idle"])).resolves.toBeUndefined();
  });

  it("normalizes a supplied task group fixture", () => {
    const state = {
      authoritative: groupTasks([task("one", dates[0]!)], dates),
      pending: []
    };
    expect(materializePlannerMutations(state)[dates[0]!]?.[0]?.sortKey).toBe(1024);
  });
});

describe("preparePlannerTaskFromReplicaSnapshot", () => {
  it("returns the replica task when it is already cached offline", () => {
    const current = task("cached", dates[0]!, "Current title");
    const replicaTask = { ...current, title: "Replica title", version: 4, notes: "Cached notes" };
    expect(
      preparePlannerTaskFromReplicaSnapshot(current, {
        tasks: [replicaTask],
        pendingCreates: []
      })
    ).toMatchObject({
      id: "cached",
      title: "Replica title",
      notes: "Cached notes",
      version: 4
    });
  });

  it("rejects a pending local create and a missing cached task", () => {
    const current = task("missing", dates[0]!);
    expect(() =>
      preparePlannerTaskFromReplicaSnapshot(current, {
        tasks: [],
        pendingCreates: [{ taskId: "missing" }]
      })
    ).toThrow("This task is still being saved. Try again when synchronization finishes.");
    expect(() =>
      preparePlannerTaskFromReplicaSnapshot(current, {
        tasks: [task("other", dates[0]!)],
        pendingCreates: []
      })
    ).toThrow("This task could not be prepared for the property change.");
  });
});

describe("waitForPlannerReplicaCreateAcknowledgement", () => {
  type Snapshot = {
    tasks: PlannerTask[];
    pendingCreates: Array<{ taskId: string; status?: string }>;
    conflicts: Array<{ taskId: string; status?: string; mutation?: { kind?: string } }>;
  };
  const created = task("created", dates[0]!, "Created offline");
  const pending: Snapshot = {
    tasks: [created],
    pendingCreates: [{ taskId: created.id, status: "waiting" }],
    conflicts: []
  };
  const acknowledged: Snapshot = { tasks: [created], pendingCreates: [], conflicts: [] };

  function replicaWith(results: Snapshot[], initial: Snapshot = results[0]!) {
    let current = initial;
    const listeners = new Set<() => void>();
    const sync = vi.fn(async () => {
      current = results.shift() ?? current;
      return current;
    });
    return {
      sync,
      getSnapshot: () => current,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      publish(next: Snapshot) {
        current = next;
        for (const listener of listeners) listener();
      }
    };
  }

  it("returns the synchronized snapshot when the create is already acknowledged", async () => {
    const replica = replicaWith([acknowledged]);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(replica, created.id, { retryDelaysMs: [0] })
    ).resolves.toBe(acknowledged);
    expect(replica.sync).toHaveBeenCalledOnce();
  });

  it("starts a fresh synchronization when a joined one predates the create", async () => {
    const replica = replicaWith([pending, acknowledged]);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(replica, created.id, {
        retryDelaysMs: [0, 0],
        online: () => true
      })
    ).resolves.toBe(acknowledged);
    expect(replica.sync).toHaveBeenCalledTimes(2);
  });

  it("continues as soon as another tab acknowledges the create", async () => {
    const replica = replicaWith([pending]);
    const waiting = waitForPlannerReplicaCreateAcknowledgement(replica, created.id, {
      retryDelaysMs: [60_000],
      online: () => true
    });
    await vi.waitFor(() => expect(replica.sync).toHaveBeenCalledOnce());
    replica.publish(acknowledged);
    await expect(waiting).resolves.toBe(acknowledged);
    expect(replica.sync).toHaveBeenCalledOnce();
  });

  it("fails without waiting when the create needs attention or the device is offline", async () => {
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(
        replicaWith([
          { ...pending, pendingCreates: [{ taskId: created.id, status: "needs_attention" }] }
        ]),
        created.id,
        { retryDelaysMs: [0], online: () => true }
      )
    ).rejects.toThrow(PLANNER_TASK_CREATE_NEEDS_ATTENTION_MESSAGE);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(
        replicaWith([
          {
            ...pending,
            conflicts: [{ taskId: created.id, status: "rejected", mutation: { kind: "create" } }]
          }
        ]),
        created.id,
        { retryDelaysMs: [0], online: () => true }
      )
    ).rejects.toThrow(PLANNER_TASK_CREATE_NEEDS_ATTENTION_MESSAGE);
    const offline = replicaWith([pending]);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(offline, created.id, {
        retryDelaysMs: [0],
        online: () => false
      })
    ).rejects.toThrow(PLANNER_TASK_STILL_SAVING_MESSAGE);
    expect(offline.sync).toHaveBeenCalledOnce();
  });

  it("reports the task as still saving after the bounded retries", async () => {
    const replica = replicaWith([pending, pending, pending]);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(replica, created.id, {
        retryDelaysMs: [0, 0],
        online: () => true
      })
    ).rejects.toThrow(PLANNER_TASK_STILL_SAVING_MESSAGE);
    expect(replica.sync).toHaveBeenCalledTimes(3);
  });

  it("waits out a deferred sync instead of treating it as done", async () => {
    const replica = replicaWith([pending]);
    const attempts = [
      { status: "deferred", snapshot: pending, retryInMs: 30 },
      { status: "synced", snapshot: acknowledged }
    ];
    const attemptSync = vi.fn(async () => attempts.shift()!);
    const started = Date.now();
    await expect(
      waitForPlannerReplicaCreateAcknowledgement({ ...replica, attemptSync }, created.id, {
        retryDelaysMs: [0, 60],
        online: () => true
      })
    ).resolves.toBe(acknowledged);
    expect(attemptSync).toHaveBeenCalledTimes(2);
    expect(replica.sync).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it("reports still saving when a deferral outlasts the wait budget or the device is offline", async () => {
    const replica = replicaWith([pending]);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(
        {
          ...replica,
          attemptSync: async () => ({ status: "deferred", snapshot: pending, retryInMs: 60_000 })
        },
        created.id,
        { retryDelaysMs: [0, 100], online: () => true }
      )
    ).rejects.toThrow(PLANNER_TASK_STILL_SAVING_MESSAGE);
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(
        { ...replica, attemptSync: async () => ({ status: "offline", snapshot: pending }) },
        created.id,
        { retryDelaysMs: [0, 100], online: () => true }
      )
    ).rejects.toThrow(PLANNER_TASK_STILL_SAVING_MESSAGE);
  });

  it("keeps waiting through a failed synchronization attempt", async () => {
    const replica = replicaWith([acknowledged], pending);
    replica.sync.mockRejectedValueOnce(new Error("offline"));
    await expect(
      waitForPlannerReplicaCreateAcknowledgement(replica, created.id, {
        retryDelaysMs: [0],
        online: () => true
      })
    ).resolves.toEqual(acknowledged);
  });
});

describe("plannerGroupsFromReplica (LF-37)", () => {
  function plannerTask(overrides: Partial<PlannerTask> & { id: string }): PlannerTask {
    return {
      title: overrides.id,
      priority: "none",
      plannedDate: "2026-07-28",
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024,
      ...overrides
    };
  }

  function replicaOf(tasks: PlannerTask[]) {
    const groups = new Map<string, PlannerTask[]>();
    for (const task of tasks) {
      const key = `${task.plannedDate}|${task.backlogWeekStart}`;
      groups.set(key, [...(groups.get(key) ?? []), task]);
    }
    return {
      tasks,
      group: ({
        plannedDate,
        backlogWeekStart
      }: {
        plannedDate: string | null;
        backlogWeekStart: string | null;
      }) => groups.get(`${plannedDate}|${backlogWeekStart}`) ?? []
    };
  }

  it("matches groupTasks and orders scheduled day tasks chronologically", () => {
    const tasks = [
      plannerTask({ id: "late", plannedStartMinutes: 600, sortKey: 1024 }),
      plannerTask({ id: "unscheduled", sortKey: 2048 }),
      plannerTask({ id: "early", plannedStartMinutes: 480, sortKey: 3072 }),
      plannerTask({ id: "inbox", plannedDate: null, sortKey: 1024 }),
      plannerTask({ id: "child", plannedDate: null, parentTaskId: "inbox", sortKey: 2048 }),
      plannerTask({ id: "backlog", plannedDate: null, backlogWeekStart: "2026-07-27" })
    ];
    const replica = replicaOf(tasks);
    const groups = plannerGroupsFromReplica(replica, ["2026-07-28", "2026-07-29"]);
    expect(groups).toEqual(groupTasks(tasks, ["2026-07-28", "2026-07-29"]));
    expect(groups["2026-07-28"]!.map(({ id }) => id)).toEqual(["early", "unscheduled", "late"]);
    expect(groups[BRAINDUMP_GROUP]!.map(({ id }) => id)).toEqual(["inbox"]);
  });

  it("returns the same group arrays while the replica's groups are unchanged", () => {
    const today = [plannerTask({ id: "a" })];
    const tomorrow = [plannerTask({ id: "b", plannedDate: "2026-07-29" })];
    const first = plannerGroupsFromReplica(replicaOf([...today, ...tomorrow]), [
      "2026-07-28",
      "2026-07-29"
    ]);
    const changedToday = [plannerTask({ id: "a", title: "Renamed" })];
    const replica = {
      tasks: [...changedToday, ...tomorrow],
      group: ({ plannedDate }: { plannedDate: string | null }) =>
        plannedDate === "2026-07-28" ? changedToday : plannedDate === "2026-07-29" ? tomorrow : []
    };
    const original = {
      tasks: [...today, ...tomorrow],
      group: ({ plannedDate }: { plannedDate: string | null }) =>
        plannedDate === "2026-07-28" ? today : plannedDate === "2026-07-29" ? tomorrow : []
    };
    const before = plannerGroupsFromReplica(original, ["2026-07-28", "2026-07-29"]);
    const after = plannerGroupsFromReplica(replica, ["2026-07-28", "2026-07-29"]);
    expect(after["2026-07-29"]).toBe(before["2026-07-29"]);
    expect(after["2026-07-28"]).not.toBe(before["2026-07-28"]);
    expect(first["2026-07-28"]!.map(({ id }) => id)).toEqual(["a"]);
  });
});
