import { IDBFactory } from "fake-indexeddb";
import { afterEach, vi } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  options,
  ownerId,
  positionKeyFromLegacySortKey,
  response,
  task,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncTask
} from "../planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  TestLockManager
} from "../planner-replica-tab-test-support";
import {
  CONFLICT_DISCARD_ONLY_KINDS,
  CONFLICT_RETRY_REBUILDERS
} from "../planner-replica/conflict-retry";
import {
  ReplicaDatabase,
  syncLockName,
  type ReplicaOutboxRecord
} from "../planner-replica/storage";
import { MULTI_ROW_MUTATION_EFFECTS } from "../planner-replica/task-materialization";
import { CHECKLIST_MUTATION_KINDS } from "../planner-sync-protocol/checklists";
import {
  addChecklistItemsCommand,
  CHECKLIST_ITEM_KINDS,
  checklistItemsSaveLocally,
  ChecklistRuleError,
  groupAsChecklistCommand,
  GROUP_NEEDS_CONNECTION,
  groupMenuState,
  removeChecklistItemCommand,
  reorderChecklistItemCommand,
  restoreChecklistItemCommand,
  splitTaskDurationCommand,
  undoChecklistRemoveCommand,
  type ChecklistCommandContext
} from "./checklist";
import { TaskCommandNeedsConnectionError } from "./context";

/**
 * Checklist item commands (ADR 0034, 2026-11-08 amendment; ADR 0055) through the real replica:
 * an advertised kind is one local write that queues one mutation; an unadvertised one sends the
 * caller to the online command, or needs a connection offline.
 */

afterEach(() => {
  resetTabCoordination();
});

const ALL_KINDS =
  "v1, mutation:checklist-add, mutation:checklist-reorder, mutation:checklist-remove, mutation:checklist-restore";

function id(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

const parentId = id(10);

function rows(): SyncTask[] {
  const child = (index: number, title: string) =>
    task({
      id: id(index),
      title,
      plannedDate: null,
      parentTaskId: parentId,
      positionKey: positionKeyFromLegacySortKey(index * 1024),
      revision: "3"
    });
  return [
    task({
      id: parentId,
      title: "Trip",
      revision: "4",
      version: 4,
      checklistItems: [
        { id: id(20), taskId: id(30), title: "Pack", completed: false, version: 1 },
        { id: id(21), taskId: id(31), title: "Book", completed: true, version: 1 }
      ],
      checklistProgress: { completed: 1, total: 2 }
    }),
    child(30, "Pack"),
    child(31, "Book"),
    task({ id: id(11), title: "Nested", parentTaskId: parentId, revision: "2" })
  ];
}

/** How the scripted server answers an upload; the default applies nothing and moves the cursor. */
type ScriptedReply = (
  mutations: PlannerSyncRequest["mutations"]
) => PlannerSyncResponse | Promise<PlannerSyncResponse>;

async function harness(
  features: string | null,
  online = true,
  initialTasks = rows(),
  script: { reply?: ScriptedReply } = {}
) {
  const locks = installTabCoordination(new TestLockManager());
  const uploads: PlannerSyncRequest["mutations"][] = [];
  const databaseName = `checklist-commands-${crypto.randomUUID()}`;
  const factory = new IDBFactory();
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const { mutations } = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    uploads.push(mutations);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (features !== null) headers["x-uredan-sync-features"] = features;
    const body = script.reply ? await script.reply(mutations) : response({ cursor: "10" });
    return new Response(JSON.stringify(body), { status: 200, headers });
  });
  const replica = createPlannerReplica({
    ...options(databaseName, {
      indexedDB: factory,
      IDBKeyRange,
      initialTasks,
      cursor: "10",
      fetch: fetcher as typeof fetch,
      sessionVerificationFetch: networkSessionVerification("owner-one")
    }),
    syncLeadership: false
  });
  await replica.initialize();
  await replica.sync();
  let next = 100;
  const context: ChecklistCommandContext = { replica, online };
  return {
    replica,
    context,
    uploads,
    createId: () => id(next++),
    databaseName,
    factory,
    locks,
    fetcher
  };
}

/** One valid input per kind's command, against `rows()`. */
function commandInput(kind: string, createId: () => string): unknown {
  switch (kind) {
    case "checklist-add":
      return { parentId, titles: ["Charge"], createId };
    case "checklist-reorder":
      return { parentId, childTaskId: id(30), targetIndex: 1 };
    case "checklist-remove":
      return { parentId, childTaskId: id(30) };
    case "checklist-restore":
      return {
        parentId,
        undo: {
          item: { id: id(22), taskId: id(32), title: "Charge", completed: false, version: 1 },
          anchor: { afterItemId: id(21), beforeItemId: null }
        }
      };
    case "split-duration":
      return { taskId: parentId, originalPlannedMinutes: 30, createdPlannedMinutes: 15, createId };
    default:
      return { sourceIds: [id(30), id(31)], title: "Errands", createId };
  }
}

// A kind turned on without a local projection or command would queue nothing this device can
// show, so every kind of the family needs both before its turn-on PR. The record names each
// kind's exported command, so a kind without one fails to compile, and "maps each kind to the
// command that queues that kind" checks each command names the kind it is mapped to.
const commands: Readonly<
  Record<(typeof CHECKLIST_MUTATION_KINDS)[number], (...input: never[]) => Promise<unknown>>
> = {
  "checklist-add": addChecklistItemsCommand,
  "checklist-reorder": reorderChecklistItemCommand,
  "checklist-remove": removeChecklistItemCommand,
  "checklist-restore": restoreChecklistItemCommand,
  "split-duration": splitTaskDurationCommand,
  "group-as-checklist": groupAsChecklistCommand
};

describe("checklist family coverage", () => {
  it("projects every kind and saves each through a command", () => {
    expect(Object.keys(commands).toSorted()).toEqual([...CHECKLIST_MUTATION_KINDS].toSorted());
    for (const kind of CHECKLIST_MUTATION_KINDS) {
      expect(commands[kind], kind).toBeTypeOf("function");
      expect(MULTI_ROW_MUTATION_EFFECTS[kind], kind).toBeDefined();
    }
    for (const kind of CHECKLIST_ITEM_KINDS) expect(Object.keys(commands)).toContain(kind);
  });

  // The record compiles with any command under any kind, so each command must also name the kind
  // it is mapped to: offline and unadvertised, it refuses before writing, naming its own kind.
  it("maps each kind to the command that queues that kind", async () => {
    const { replica, context, createId } = await harness("v1", false);
    try {
      for (const kind of CHECKLIST_MUTATION_KINDS) {
        const command = commands[kind] as (
          context: ChecklistCommandContext,
          input: unknown
        ) => Promise<unknown>;
        const refusal = await command(context, commandInput(kind, createId)).catch(
          (error: unknown) => error
        );
        expect(refusal, kind).toBeInstanceOf(TaskCommandNeedsConnectionError);
        expect((refusal as TaskCommandNeedsConnectionError).kind).toBe(kind);
      }
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });

  // Review's Retry deletes a conflicted change of a kind with no Retry rule instead of keeping
  // or queuing it, so a kind needs one before it is turned on: a rebuilder in
  // `CONFLICT_RETRY_REBUILDERS`, or Discard only (`CONFLICT_DISCARD_ONLY_KINDS`), where Retry
  // keeps the conflict. Each kind's turn-on change adds its rule and removes it from this list.
  // Every Track D kind has its rule now; a kind added to the family later waits here.
  const awaitingRetryRebuilder: readonly string[] = [];

  it("gives every kind exactly one Retry rule, or keeps it waiting for its turn-on change", () => {
    for (const kind of CHECKLIST_MUTATION_KINDS) {
      const rules = [
        Object.hasOwn(CONFLICT_RETRY_REBUILDERS, kind) && "rebuilder",
        CONFLICT_DISCARD_ONLY_KINDS.includes(kind) && "Discard only",
        awaitingRetryRebuilder.includes(kind) && "awaiting its turn-on change"
      ].filter(Boolean);
      expect(rules, kind).toHaveLength(1);
    }
    for (const kind of [...awaitingRetryRebuilder, ...CONFLICT_DISCARD_ONLY_KINDS]) {
      expect(CHECKLIST_MUTATION_KINDS as readonly string[], kind).toContain(kind);
    }
  });
});

describe("checklist item commands", () => {
  it("adds items in one local write that queues one mutation", async () => {
    const { replica, context, createId } = await harness(ALL_KINDS);
    try {
      expect(checklistItemsSaveLocally(context, parentId)).toBe(true);
      const result = await addChecklistItemsCommand(context, {
        parentId,
        titles: ["  Charge  ", "Print"],
        createId,
        index: 1
      });
      expect(result.route).toBe("outbox");
      if (result.route !== "outbox") return;
      expect(result.parent.checklistItems?.map(({ title }) => title)).toEqual([
        "Pack",
        "Charge",
        "Print",
        "Book"
      ]);
      expect(result.parent.checklistProgress).toEqual({ completed: 1, total: 4 });
      const queued = replica.getSnapshot().queuedChanges;
      expect(queued).toHaveLength(1);
      expect(queued[0]?.mutation).toMatchObject({
        kind: "checklist-add",
        taskId: parentId,
        baseRevision: "4",
        afterId: id(20),
        beforeId: id(21),
        childListId: null,
        items: [
          { itemId: id(100), taskId: id(101), title: "  Charge  " },
          { itemId: id(102), taskId: id(103), title: "Print" }
        ],
        affectedTaskIds: [id(101), id(103)]
      });
      expect(replica.getTask(id(101))).toMatchObject({ title: "Charge", parentTaskId: parentId });
    } finally {
      replica.close();
    }
  });

  it("reorders by the item's index after the move", async () => {
    const { replica, context } = await harness(ALL_KINDS);
    try {
      const result = await reorderChecklistItemCommand(context, {
        parentId,
        childTaskId: id(30),
        targetIndex: 1
      });
      expect(
        result.route === "outbox" && result.parent.checklistItems?.map(({ id }) => id)
      ).toEqual([id(21), id(20)]);
      expect(replica.getSnapshot().queuedChanges[0]?.mutation).toMatchObject({
        kind: "checklist-reorder",
        childTaskId: id(30),
        afterId: id(21),
        beforeId: null,
        previousAfterId: null,
        previousBeforeId: id(21)
      });
    } finally {
      replica.close();
    }
  });

  it("removes a child and restores it with the Undo the removal returned", async () => {
    const { replica, context } = await harness(ALL_KINDS);
    try {
      const removed = await removeChecklistItemCommand(context, {
        parentId,
        childTaskId: id(30)
      });
      if (removed.route !== "outbox") throw new Error("Expected a local removal.");
      expect(removed.parent.checklistItems?.map(({ id }) => id)).toEqual([id(21)]);
      expect(replica.getTask(id(30))).toBeUndefined();
      expect(removed.undo).toEqual({
        item: { id: id(20), taskId: id(30), title: "Pack", completed: false, version: 1 },
        anchor: { afterItemId: null, beforeItemId: id(21) },
        removalMutationId: replica.getSnapshot().queuedChanges[0]?.mutationId
      });

      const restored = await restoreChecklistItemCommand(context, {
        parentId,
        undo: removed.undo
      });
      expect(restored.route === "outbox" && restored.parent.checklistItems).toEqual([
        { id: id(20), taskId: id(30), title: "Pack", completed: false, version: 2 },
        { id: id(21), taskId: id(31), title: "Book", completed: true, version: 1 }
      ]);
      expect(replica.getTask(id(30))?.parentTaskId).toBe(parentId);
      expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
        "checklist-remove",
        "checklist-restore"
      ]);
    } finally {
      replica.close();
    }
  });

  it("refuses with the server's rule message and writes nothing", async () => {
    const { replica, context, createId } = await harness(ALL_KINDS);
    try {
      await expect(
        addChecklistItemsCommand(context, { parentId: id(11), titles: ["Deeper"], createId })
      ).rejects.toEqual(new ChecklistRuleError("nested-parent"));
      await expect(
        addChecklistItemsCommand(context, { parentId, titles: ["   "], createId })
      ).rejects.toThrow("Enter a task title.");
      await expect(
        addChecklistItemsCommand(context, {
          parentId,
          titles: Array.from({ length: 99 }, (_, index) => `Item ${index}`),
          createId
        })
      ).rejects.toThrow("A task can contain at most 100 checklist items.");
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });

  it("sends the caller online when the kinds are not advertised", async () => {
    const { replica, context, createId } = await harness("v1");
    try {
      expect(checklistItemsSaveLocally(context, parentId)).toBe(false);
      await expect(
        addChecklistItemsCommand(context, { parentId, titles: ["Charge"], createId })
      ).resolves.toEqual({ route: "online" });
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });

  it("keeps the online command for an unadvertised kind while the parent has queued changes", async () => {
    const { replica, context, createId } = await harness("v1");
    try {
      await replica.patch(parentId, { title: "Trip abroad" });
      expect(replica.getSnapshot().pendingCount).toBe(1);
      await expect(
        addChecklistItemsCommand(context, { parentId, titles: ["Charge"], createId })
      ).resolves.toEqual({ route: "online" });
      expect(replica.getSnapshot().pendingCount).toBe(1);
    } finally {
      replica.close();
    }
  });

  it("needs a connection offline when the kinds are not advertised", async () => {
    const { replica, context } = await harness("v1", false);
    try {
      await expect(
        removeChecklistItemCommand(context, { parentId, childTaskId: id(30) })
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
      expect(replica.getTask(id(30))).toBeDefined();
    } finally {
      replica.close();
    }
  });

  // The four item kinds queue only together (`syncMutationKindsQueueable`). Until all four are
  // advertised, the panel reads its items and children from the server, so an add queued
  // meanwhile would be read from the server before it synced.
  it.each([
    ["only checklist-add", "v1, mutation:checklist-add"],
    ...CHECKLIST_ITEM_KINDS.map((missing) => [
      `every item kind but ${missing}`,
      [
        "v1",
        ...CHECKLIST_ITEM_KINDS.filter((kind) => kind !== missing).map((kind) => `mutation:${kind}`)
      ].join(", ")
    ])
  ])(
    "keeps every item command on its online path while %s is advertised",
    async (_case, features) => {
      const online = await harness(features);
      try {
        expect(checklistItemsSaveLocally(online.context, parentId)).toBe(false);
        for (const kind of CHECKLIST_ITEM_KINDS) {
          const command = commands[kind] as (
            context: ChecklistCommandContext,
            input: unknown
          ) => Promise<unknown>;
          await expect(
            command(online.context, commandInput(kind, online.createId)),
            kind
          ).resolves.toEqual({ route: "online" });
        }
        expect(online.replica.getSnapshot().pendingCount).toBe(0);
      } finally {
        online.replica.close();
      }

      const offline = await harness(features, false);
      try {
        for (const kind of CHECKLIST_ITEM_KINDS) {
          const command = commands[kind] as (
            context: ChecklistCommandContext,
            input: unknown
          ) => Promise<unknown>;
          await expect(
            command(offline.context, commandInput(kind, offline.createId)),
            kind
          ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
        }
        expect(offline.replica.getSnapshot().pendingCount).toBe(0);
        expect(offline.replica.getTask(id(30))).toBeDefined();
      } finally {
        offline.replica.close();
      }
    }
  );

  it("never writes to a parent the replica does not hold", async () => {
    const online = await harness(ALL_KINDS);
    try {
      expect(checklistItemsSaveLocally(online.context, id(99))).toBe(false);
      await expect(
        reorderChecklistItemCommand(online.context, {
          parentId: id(99),
          childTaskId: id(30),
          targetIndex: 0
        })
      ).resolves.toEqual({ route: "online" });
      expect(online.replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      online.replica.close();
    }
    const offline = await harness(ALL_KINDS, false);
    try {
      await expect(
        removeChecklistItemCommand(offline.context, { parentId: id(99), childTaskId: id(30) })
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
      expect(offline.replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      offline.replica.close();
    }
  });
});

describe("Undo of a removal that never left this device", () => {
  const pack = { id: id(20), taskId: id(30), title: "Pack", completed: false, version: 1 };
  const book = { id: id(21), taskId: id(31), title: "Book", completed: true, version: 1 };

  async function removed(setup: Awaited<ReturnType<typeof harness>>) {
    const removal = await removeChecklistItemCommand(setup.context, {
      parentId,
      childTaskId: id(30)
    });
    if (removal.route !== "outbox") throw new Error("Expected a local removal.");
    return removal.undo;
  }

  function queuedKinds(setup: Awaited<ReturnType<typeof harness>>) {
    return setup.replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind);
  }

  /** Rewrites a queued record, as another tab's write or a sync would, behind this tab's back. */
  async function rewrite(
    setup: Awaited<ReturnType<typeof harness>>,
    mutationId: string,
    change: (record: ReplicaOutboxRecord) => ReplicaOutboxRecord
  ) {
    const database = new ReplicaDatabase(setup.databaseName, setup.factory, IDBKeyRange);
    const record = (await database.outbox.get([ownerId, mutationId])) as ReplicaOutboxRecord;
    await database.outbox.put(change(record));
    database.close();
  }

  it("cancels it there: the item is back as it was, and nothing is queued or uploaded", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const uploads = setup.uploads.length;
      const undo = await removed(setup);
      const result = await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      // The item keeps its version: the server never saw the removal.
      expect(result.route === "outbox" && result.parent.checklistItems).toEqual([pack, book]);
      expect(setup.replica.getTask(id(30))).toMatchObject({
        title: "Pack",
        parentTaskId: parentId
      });
      expect(queuedKinds(setup)).toEqual([]);
      expect(setup.uploads.length).toBe(uploads);
    } finally {
      setup.replica.close();
    }
  });

  it("cancels the removal of an item added on this device, which its add brings back", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const added = await addChecklistItemsCommand(setup.context, {
        parentId,
        titles: ["Charge"],
        createId: setup.createId
      });
      if (added.route !== "outbox") throw new Error("Expected a local add.");
      const charge = added.parent.checklistItems!.at(-1)!;
      const removal = await removeChecklistItemCommand(setup.context, {
        parentId,
        childTaskId: charge.taskId!
      });
      if (removal.route !== "outbox") throw new Error("Expected a local removal.");
      expect(setup.replica.getTask(charge.taskId!)).toBeUndefined();
      const result = await undoChecklistRemoveCommand(setup.context, {
        parentId,
        undo: removal.undo
      });
      expect(result.route === "outbox" && result.parent.checklistItems).toEqual([
        pack,
        book,
        charge
      ]);
      expect(setup.replica.getTask(charge.taskId!)).toMatchObject({ title: "Charge" });
      expect(queuedKinds(setup)).toEqual(["checklist-add"]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores through the queue, as before, when the removal has a delivery attempt", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      await rewrite(setup, undo.removalMutationId!, (record) => ({ ...record, attempts: 1 }));
      const result = await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      expect(
        result.route === "outbox" && result.parent.checklistItems?.map(({ id }) => id)
      ).toEqual([pack.id, book.id]);
      expect(queuedKinds(setup)).toEqual(["checklist-remove", "checklist-restore"]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores through the queue when a later change edits the parent", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      await addChecklistItemsCommand(setup.context, {
        parentId,
        titles: ["Charge"],
        createId: setup.createId
      });
      await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      expect(queuedKinds(setup)).toEqual([
        "checklist-remove",
        "checklist-add",
        "checklist-restore"
      ]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores through the queue when a later change edits the child", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      // A later edit of another row, which this test points at the removed child.
      await setup.replica.patch(id(31), { title: "Book flights" });
      const later = setup.replica.getSnapshot().queuedChanges.at(-1)!;
      await rewrite(setup, later.mutationId, (record) => ({
        ...record,
        taskId: id(30),
        mutation: { ...record.mutation, taskId: id(30) } as ReplicaOutboxRecord["mutation"]
      }));
      await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      expect(queuedKinds(setup)).toEqual(["checklist-remove", "patch", "checklist-restore"]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores through the queue when a later change names the child", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      // A later change of another task that names the child without writing its row.
      await setup.replica.patch(id(11), { notes: `Moved from ${id(30)}` });
      await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      expect(queuedKinds(setup)).toEqual(["checklist-remove", "patch", "checklist-restore"]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores through the queue when the cancel fails, leaving the removal queued", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      vi.spyOn(
        setup.replica as never as { cancelUnsentChecklistRemove: () => Promise<unknown> },
        "cancelUnsentChecklistRemove"
      ).mockRejectedValueOnce(new Error("The device's storage is full."));
      await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      expect(queuedKinds(setup)).toEqual(["checklist-remove", "checklist-restore"]);
    } finally {
      setup.replica.close();
    }
  });

  it("waits for a sync in another tab that did not send the removal, then cancels it", async () => {
    const setup = await harness(ALL_KINDS);
    try {
      const undo = await removed(setup);
      let release!: () => void;
      const held = setup.locks.request(
        syncLockName(`${setup.databaseName}:${ownerId}`),
        () => new Promise<void>((resolve) => (release = resolve))
      );
      let settled = false;
      const undoing = undoChecklistRemoveCommand(setup.context, { parentId, undo }).finally(() => {
        settled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(settled, "Undo waits for the sync").toBe(false);
      release();
      await held;
      await undoing;
      expect(queuedKinds(setup)).toEqual([]);
    } finally {
      setup.replica.close();
    }
  });

  it("restores after a sync that starts before Undo takes the lock and uploads the removal", async () => {
    const script: { reply?: ScriptedReply } = {};
    const setup = await harness(ALL_KINDS, true, rows(), script);
    try {
      const undo = await removed(setup);
      let uploading!: () => void;
      const reached = new Promise<void>((resolve) => (uploading = resolve));
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      script.reply = async (mutations) => {
        uploading();
        await answered;
        return response({
          cursor: "11",
          results: mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "11"
          }))
        });
      };
      const syncing = setup.replica.sync();
      await reached;
      let settled = false;
      const undoing = undoChecklistRemoveCommand(setup.context, { parentId, undo }).finally(() => {
        settled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(settled, "Undo waits for the upload").toBe(false);
      answer();
      await syncing;
      const result = await undoing;
      // The removal reached the server, so Undo restores after it, as before.
      expect(setup.uploads.flat().map(({ kind }) => kind)).toEqual(["checklist-remove"]);
      expect(queuedKinds(setup)).toEqual(["checklist-restore"]);
      expect(
        result.route === "outbox" && result.parent.checklistItems?.map(({ id }) => id)
      ).toEqual([pack.id, book.id]);
    } finally {
      setup.replica.close();
    }
  });

  it("shows another tab the rebuilt rows through the replica channel", async () => {
    const setup = await harness(ALL_KINDS);
    // Offline, so the removal's change notice does not make it sync and send the removal.
    const peer = createPlannerReplica({
      ...options(setup.databaseName, {
        indexedDB: setup.factory,
        IDBKeyRange,
        online: () => false,
        cursor: "10",
        fetch: setup.fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: false
    });
    try {
      await peer.initialize();
      const uploads = setup.uploads.length;
      const undo = await removed(setup);
      await expect.poll(() => peer.getTask(id(30))).toBeUndefined();
      await expect
        .poll(() => peer.getTask(parentId)?.checklistItems?.map(({ id }) => id))
        .toEqual([book.id]);
      await undoChecklistRemoveCommand(setup.context, { parentId, undo });
      await expect.poll(() => peer.getTask(id(30))?.parentTaskId).toBe(parentId);
      await expect.poll(() => peer.getTask(parentId)?.checklistItems).toEqual([pack, book]);
      expect(peer.getSnapshot().queuedChanges).toEqual([]);
      expect(setup.uploads.length).toBe(uploads);
    } finally {
      peer.close();
      setup.replica.close();
    }
  });
});

describe("split duration command", () => {
  const sourceId = id(40);
  const nextId = id(41);
  const day = "2026-07-29";

  function splitRows(): SyncTask[] {
    return [
      ...rows(),
      task({
        id: sourceId,
        title: "Write",
        notes: "Draft first",
        priority: "high",
        plannedDate: day,
        plannedMinutes: 90,
        plannedStartMinutes: 600,
        positionKey: positionKeyFromLegacySortKey(1024),
        organizationSortKey: 5000,
        dueDate: "2026-07-30",
        revision: "6",
        version: 6
      }),
      task({
        id: nextId,
        title: "Review",
        plannedDate: day,
        positionKey: positionKeyFromLegacySortKey(2048),
        organizationSortKey: 7000,
        revision: "2"
      })
    ];
  }

  it("splits in one local write that queues one mutation, the copy right after the source", async () => {
    const { replica, createId } = await harness("v1, mutation:split-duration", true, splitRows());
    try {
      const result = await splitTaskDurationCommand(
        { replica, online: true },
        { taskId: sourceId, originalPlannedMinutes: 60, createdPlannedMinutes: 30, createId }
      );
      expect(result.route).toBe("outbox");
      if (result.route !== "outbox") return;
      expect(result.source).toMatchObject({ id: sourceId, plannedMinutes: 60 });
      expect(result.created).toMatchObject({
        id: id(100),
        title: "Write",
        notes: "Draft first",
        priority: "high",
        plannedDate: day,
        plannedMinutes: 30,
        plannedStartMinutes: 660,
        dueDate: "2026-07-30"
      });
      expect(
        replica.getGroupTasks({ plannedDate: day, backlogWeekStart: null }).map(({ id }) => id)
      ).toEqual([sourceId, id(100), nextId]);
      const queued = replica.getSnapshot().queuedChanges;
      expect(queued).toHaveLength(1);
      const mutation = queued[0]?.mutation as Record<string, unknown> & {
        created: { positionKey: string };
      };
      expect(mutation).toMatchObject({
        kind: "split-duration",
        taskId: sourceId,
        baseRevision: "6",
        createdTaskId: id(100),
        originalPlannedMinutes: 60,
        createdPlannedMinutes: 30,
        expectedPlannedMinutes: 90,
        created: { plannedStartMinutes: 660, organizationSortKey: 6000, listId: null },
        affectedTaskIds: [id(100)]
      });
      const key = BigInt(mutation.created.positionKey);
      expect(key > BigInt(positionKeyFromLegacySortKey(1024))).toBe(true);
      expect(key < BigInt(positionKeyFromLegacySortKey(2048))).toBe(true);
    } finally {
      replica.close();
    }
  });

  it("refuses a source the server would refuse, writing nothing", async () => {
    const { replica, createId } = await harness("v1, mutation:split-duration", true, splitRows());
    try {
      await expect(
        splitTaskDurationCommand(
          { replica, online: true },
          { taskId: nextId, originalPlannedMinutes: 10, createdPlannedMinutes: 10, createId }
        )
      ).rejects.toBeInstanceOf(ChecklistRuleError);
      await expect(
        splitTaskDurationCommand(
          { replica, online: true },
          { taskId: id(30), originalPlannedMinutes: 10, createdPlannedMinutes: 10, createId }
        )
      ).rejects.toBeInstanceOf(ChecklistRuleError);
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });

  it("sends an unadvertised split online, and needs a connection for it offline", async () => {
    const online = await harness("v1", true, splitRows());
    try {
      await expect(
        splitTaskDurationCommand(
          { replica: online.replica, online: true },
          {
            taskId: sourceId,
            originalPlannedMinutes: 60,
            createdPlannedMinutes: 30,
            createId: online.createId
          }
        )
      ).resolves.toEqual({ route: "online" });
    } finally {
      online.replica.close();
    }
    const offline = await harness("v1", false, splitRows());
    try {
      await expect(
        splitTaskDurationCommand(
          { replica: offline.replica, online: false },
          {
            taskId: sourceId,
            originalPlannedMinutes: 60,
            createdPlannedMinutes: 30,
            createId: offline.createId
          }
        )
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
      expect(offline.replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      offline.replica.close();
    }
  });
});

describe("Group as checklist menu state", () => {
  const tasks = [{ parentTaskId: null }, {}];
  const withChecklistTask = [{ parentTaskId: null }, { parentTaskId: parentId }];
  it.each([
    [
      { tasks, unavailable: false, needsConnection: false },
      { disabled: false, disabledReason: undefined }
    ],
    [
      { tasks, unavailable: false, needsConnection: true },
      { disabled: true, disabledReason: GROUP_NEEDS_CONNECTION }
    ],
    // Read-only and the like: connecting would not enable it.
    [
      { tasks, unavailable: true, needsConnection: true },
      { disabled: true, disabledReason: undefined }
    ],
    [
      { tasks, unavailable: true, needsConnection: false },
      { disabled: true, disabledReason: undefined }
    ],
    // A checklist task cannot be grouped, online or off (ADR 0034).
    [
      { tasks: withChecklistTask, unavailable: false, needsConnection: true },
      { disabled: true, disabledReason: undefined }
    ],
    [
      { tasks: withChecklistTask, unavailable: false, needsConnection: false },
      { disabled: true, disabledReason: undefined }
    ]
  ])("is %j → %j", (input, state) => {
    expect(groupMenuState(input)).toEqual(state);
  });
});

describe("group as checklist command", () => {
  const firstId = id(50);
  const secondId = id(51);
  const day = "2026-07-30";

  function groupRows(secondDay = day): SyncTask[] {
    return [
      ...rows(),
      task({
        id: firstId,
        title: "Call bank",
        plannedDate: day,
        positionKey: positionKeyFromLegacySortKey(3072),
        organizationSortKey: 9000,
        revision: "5"
      }),
      task({
        id: secondId,
        title: "Pay rent",
        plannedDate: secondDay,
        completedAt: "2026-07-29T08:00:00.000Z",
        positionKey: positionKeyFromLegacySortKey(4096),
        organizationSortKey: 9500,
        revision: "7"
      })
    ];
  }

  it("groups in one local write: the parent takes the shared placement and the first source's place", async () => {
    const { replica, createId } = await harness(
      "v1, mutation:group-as-checklist",
      true,
      groupRows()
    );
    try {
      const result = await groupAsChecklistCommand(
        { replica, online: true },
        { sourceIds: [firstId, secondId], title: "Admin", createId }
      );
      expect(result.route).toBe("outbox");
      if (result.route !== "outbox") return;
      expect(result.parent).toMatchObject({ id: id(100), title: "Admin", plannedDate: day });
      expect(
        result.parent.checklistItems?.map(({ taskId, title, completed }) => ({
          taskId,
          title,
          completed
        }))
      ).toEqual([
        { taskId: firstId, title: "Call bank", completed: false },
        { taskId: secondId, title: "Pay rent", completed: true }
      ]);
      expect(
        result.sources.map(({ parentTaskId, plannedDate }) => ({ parentTaskId, plannedDate }))
      ).toEqual([
        { parentTaskId: id(100), plannedDate: null },
        { parentTaskId: id(100), plannedDate: null }
      ]);
      const queued = replica.getSnapshot().queuedChanges;
      expect(queued).toHaveLength(1);
      expect(queued[0]?.mutation).toMatchObject({
        kind: "group-as-checklist",
        taskId: id(100),
        baseRevision: null,
        title: "Admin",
        parent: {
          listId: null,
          plannedDate: day,
          backlogWeekStart: null,
          positionKey: positionKeyFromLegacySortKey(3072),
          organizationSortKey: 9000
        },
        sources: [
          { taskId: firstId, baseRevision: "5", itemId: id(101), completed: false },
          { taskId: secondId, baseRevision: "7", itemId: id(102), completed: true }
        ],
        affectedTaskIds: [firstId, secondId]
      });
    } finally {
      replica.close();
    }
  });

  it("puts the parent at the top of the unplaced tasks when the sources' placements differ", async () => {
    const { replica, createId } = await harness(
      "v1, mutation:group-as-checklist",
      true,
      groupRows("2026-07-31")
    );
    try {
      const result = await groupAsChecklistCommand(
        { replica, online: true },
        { sourceIds: [firstId, secondId], title: "Admin", createId }
      );
      expect(result.route === "outbox" && result.parent.plannedDate).toBeNull();
      // The tasks without a placement before grouping were the two checklist children.
      const [queued] = replica.getSnapshot().queuedChanges;
      const { parent } = queued!.mutation as unknown as {
        parent: { positionKey: string; organizationSortKey: number };
      };
      expect(BigInt(parent.positionKey) < BigInt(positionKeyFromLegacySortKey(30 * 1024))).toBe(
        true
      );
      expect(parent.organizationSortKey).toBe(9000);
    } finally {
      replica.close();
    }
  });

  it("refuses a source that is already a checklist item, writing nothing", async () => {
    const { replica, createId } = await harness(
      "v1, mutation:group-as-checklist",
      true,
      groupRows()
    );
    try {
      await expect(
        groupAsChecklistCommand(
          { replica, online: true },
          { sourceIds: [firstId, id(30)], title: "Admin", createId }
        )
      ).rejects.toBeInstanceOf(ChecklistRuleError);
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });

  it("needs a connection offline for a source the replica does not hold", async () => {
    const { replica, createId } = await harness(
      "v1, mutation:group-as-checklist",
      false,
      groupRows()
    );
    try {
      await expect(
        groupAsChecklistCommand(
          { replica, online: false },
          { sourceIds: [firstId, id(99)], title: "Admin", createId }
        )
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
      expect(replica.getSnapshot().pendingCount).toBe(0);
    } finally {
      replica.close();
    }
  });
});
