import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  indexedDB,
  instant,
  it,
  options,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation,
  type SyncTask
} from "./planner-sync-protocol";
import {
  addChecklistItemsCommand,
  removeChecklistItemCommand,
  reorderChecklistItemCommand,
  restoreChecklistItemCommand
} from "./task-commands/checklist";

/**
 * Conflict Retry for the checklist family (`CONFLICT_RETRY_REBUILDERS`, ADR 0034, 2026-11-08
 * amendment): the real replica against a scripted `/api/sync`. Retry must queue the owner's
 * change again, rebuilt over the parent the server returned, instead of resolving the conflict
 * and dropping it.
 */

const parentId = "00000000-0000-4000-8000-000000000001";
const listA = "a0000000-0000-4000-8000-00000000000a";
// The item kinds queue only together, so the server advertises all four.
const advertised = [
  "v1",
  "mutation:checklist-add",
  "mutation:checklist-reorder",
  "mutation:checklist-remove",
  "mutation:checklist-restore"
].join(", ");

function item(index: number, title: string) {
  const suffix = String(index).padStart(12, "0");
  return {
    id: `e0000000-0000-4000-8000-${suffix}`,
    taskId: `f0000000-0000-4000-8000-${suffix}`,
    title,
    completed: false,
    version: 1
  };
}

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica holding `seed` whose server advertises the item kinds. Every later upload settles as
 * a `changed-field` conflict on the checklist, carrying `serverTask`.
 */
async function conflictingReplica(seed: SyncTask) {
  let serverTask: SyncTask | null = null;
  let reason: "changed-field" | "deleted" = "changed-field";
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const reply =
      request.mutations.length > 0 && serverTask
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason,
              fields: ["checklist"],
              serverTask
            }))
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-checklist-retry-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const open = () =>
    createPlannerReplica(
      options(databaseName, {
        initialTasks: [seed],
        fetch: fetcher as typeof fetch,
        syncLeadership: false
      } as never)
    );
  const replica = open();
  await replica.initialize();
  // The first sync learns the advertisement.
  await replica.sync();
  return {
    replica,
    /** Closes the replica and opens its database again, as a reload does. */
    async reopen() {
      replica.close();
      const reopened = open();
      await reopened.initialize();
      return reopened;
    },
    /** Uploads the queue, which the server answers with a conflict carrying `current`. */
    async conflictOn(current: SyncTask, conflictReason: typeof reason = "changed-field") {
      serverTask = current;
      reason = conflictReason;
      await replica.sync();
      serverTask = null;
      reason = "changed-field";
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({
        status: "conflict",
        reason: conflictReason,
        fields: ["checklist"]
      });
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      return conflicts[0]!;
    }
  };
}

function queued(replica: PlannerReplica): SyncMutation[] {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation as SyncMutation);
}

/** The parent's checklist titles, and each child's List, as this device shows them. */
function shown(replica: PlannerReplica) {
  const tasks = replica.getSnapshot().tasks;
  const parent = tasks.find(({ id }) => id === parentId)!;
  return (parent.checklistItems ?? []).map(({ title, taskId }) => ({
    title,
    listId: tasks.find(({ id }) => id === taskId)?.listId
  }));
}

/** Adds `titles` at `index` of the parent's checklist on this device. */
async function add(replica: PlannerReplica, titles: string[], index?: number) {
  const result = await addChecklistItemsCommand(
    { replica, online: true },
    { parentId, titles, createId: () => crypto.randomUUID(), index }
  );
  expect(result.route).toBe("outbox");
  return queued(replica)[0] as Extract<SyncMutation, { kind: "checklist-add" }>;
}

describe("conflict Retry for checklist-add (ADR 0034, 2026-11-08 amendment)", () => {
  it("queues the same items again under the parent the server shows now", async () => {
    const { replica, conflictOn } = await conflictingReplica(task({ id: parentId }));
    const change = await add(replica, ["Pack", "Print"]);

    // Another device moved the parent to List A and added an item first.
    const book = item(1, "Book");
    const conflict = await conflictOn(
      task({ id: parentId, listId: listA, checklistItems: [book], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-add",
        taskId: parentId,
        baseRevision: "4",
        items: change.items,
        afterId: null,
        beforeId: null,
        // The new children take the parent's current List.
        childListId: listA,
        affectedTaskIds: change.affectedTaskIds
      })
    ]);
    expect(shown(replica)).toEqual([
      { title: "Book", listId: undefined },
      { title: "Pack", listId: listA },
      { title: "Print", listId: listA }
    ]);
    replica.close();
  });

  it("places the items as a first sync would when their neighbours changed", async () => {
    const first = item(1, "First");
    const second = item(2, "Second");
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first, second] })
    );
    // Between First and Second.
    const change = await add(replica, ["Middle"], 1);
    expect(change).toMatchObject({ afterId: first.id, beforeId: second.id });

    // First was removed elsewhere, so Middle goes before Second, its other neighbour.
    const third = item(3, "Third");
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [second, third], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-add",
        baseRevision: "4",
        afterId: first.id,
        beforeId: second.id
      })
    ]);
    expect(shown(replica).map(({ title }) => title)).toEqual(["Middle", "Second", "Third"]);
    replica.close();
  });

  it("adds the items at the end when both of their neighbours are gone", async () => {
    const first = item(1, "First");
    const second = item(2, "Second");
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first, second] })
    );
    await add(replica, ["Middle"], 1);

    const third = item(3, "Third");
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [third], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({ kind: "checklist-add", baseRevision: "4" })
    ]);
    expect(shown(replica).map(({ title }) => title)).toEqual(["Third", "Middle"]);
    replica.close();
  });

  it("keeps the start when the item it was added before is gone", async () => {
    const first = item(1, "First");
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first] })
    );
    // At the start, before First.
    const change = await add(replica, ["Opening"], 0);
    expect(change).toMatchObject({ afterId: null, beforeId: first.id });

    const third = item(3, "Third");
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [third], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({ kind: "checklist-add", afterId: null, beforeId: first.id })
    ]);
    expect(shown(replica).map(({ title }) => title)).toEqual(["Opening", "Third"]);
    replica.close();
  });

  it("sends every item of the add, including one the checklist already holds", async () => {
    const { replica, conflictOn } = await conflictingReplica(task({ id: parentId }));
    const change = await add(replica, ["Pack", "Print"]);

    // The server holds Pack, with the add's own IDs, but not Print.
    const [pack] = change.items;
    const conflict = await conflictOn(
      task({
        id: parentId,
        checklistItems: [
          { id: pack!.itemId, taskId: pack!.taskId, title: "Pack", completed: false, version: 1 }
        ],
        revision: "4"
      })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    // The server skips an item it holds, so Retry never narrows the change itself.
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-add",
        items: change.items,
        affectedTaskIds: change.affectedTaskIds
      })
    ]);
    expect(shown(replica).map(({ title }) => title)).toEqual(["Pack", "Print"]);
    replica.close();
  });

  it("keeps the conflict for Discard when the add would pass the 100-item limit", async () => {
    const { replica, conflictOn } = await conflictingReplica(task({ id: parentId }));
    await add(replica, ["Pack", "Print"]);

    // Another device filled the checklist to 99 items, so both additions no longer fit.
    const full = Array.from({ length: 99 }, (_, index) => item(index + 1, `Item ${index + 1}`));
    const conflict = await conflictOn(task({ id: parentId, checklistItems: full, revision: "4" }));
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(queued(replica)).toEqual([]);
    expect(shown(replica)).toHaveLength(99);
    replica.close();
  });

  it("keeps the conflict for Discard when the parent now breaks a rule", async () => {
    const { replica, conflictOn } = await conflictingReplica(task({ id: parentId }));
    await add(replica, ["Pack", "Print"]);

    // The parent became recurring elsewhere, and a recurring task cannot hold checklist tasks.
    const conflict = await conflictOn(
      task({ id: parentId, recurrenceStatus: "active", revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(queued(replica)).toEqual([]);
    expect(shown(replica)).toEqual([]);
    replica.close();
  });

  it("resolves with nothing queued when the checklist already has the items", async () => {
    const { replica, conflictOn } = await conflictingReplica(task({ id: parentId }));
    const change = await add(replica, ["Pack"]);

    const [pack] = change.items;
    const conflict = await conflictOn(
      task({
        id: parentId,
        checklistItems: [
          { id: pack!.itemId, taskId: pack!.taskId, title: "Pack", completed: false, version: 1 }
        ],
        revision: "4"
      })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

/** Moves the item for `childTaskId` to `targetIndex` of the parent's checklist on this device. */
async function move(replica: PlannerReplica, childTaskId: string, targetIndex: number) {
  const result = await reorderChecklistItemCommand(
    { replica, online: true },
    { parentId, childTaskId, targetIndex }
  );
  expect(result.route).toBe("outbox");
  return queued(replica)[0] as Extract<SyncMutation, { kind: "checklist-reorder" }>;
}

function titles(replica: PlannerReplica) {
  return shown(replica).map(({ title }) => title);
}

describe("conflict Retry for checklist-reorder (ADR 0034, 2026-11-08 amendment)", () => {
  const [first, second, third, fourth] = [
    item(1, "First"),
    item(2, "Second"),
    item(3, "Third"),
    item(4, "Fourth")
  ];

  it("queues the same move again under the parent the server shows now", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    // Third goes between First and Second.
    const change = await move(replica, third!.taskId, 1);
    expect(change).toMatchObject({ afterId: first!.id, beforeId: second!.id });
    expect(titles(replica)).toEqual(["First", "Third", "Second"]);

    // Another device added Fourth at the start.
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [fourth!, first!, second!, third!], revision: "4" })
    );
    expect(titles(replica)).toEqual(["Fourth", "First", "Second", "Third"]);
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-reorder",
        taskId: parentId,
        baseRevision: "4",
        childTaskId: third!.taskId,
        afterId: first!.id,
        beforeId: second!.id,
        // Its neighbours in the order this move changes.
        previousAfterId: second!.id,
        previousBeforeId: null,
        affectedTaskIds: []
      })
    ]);
    expect(queued(replica)[0]!.mutationId).not.toBe(change.mutationId);
    expect(titles(replica)).toEqual(["Fourth", "First", "Third", "Second"]);
    replica.close();
  });

  it("places the item as a first sync would when one neighbour is gone", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    await move(replica, third!.taskId, 1);

    // First is gone; the move still goes before Second.
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [fourth!, second!, third!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(titles(replica)).toEqual(["Fourth", "Third", "Second"]);
    replica.close();
  });

  it("moves the item to the end when both of its neighbours are gone", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    await move(replica, third!.taskId, 1);

    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [third!, fourth!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-reorder",
        afterId: first!.id,
        beforeId: second!.id
      })
    ]);
    expect(titles(replica)).toEqual(["Fourth", "Third"]);
    replica.close();
  });

  it("keeps the start when the item it was moved before is gone", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    const change = await move(replica, third!.taskId, 0);
    expect(change).toMatchObject({ afterId: null, beforeId: first!.id });

    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [second!, fourth!, third!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(titles(replica)).toEqual(["Third", "Second", "Fourth"]);
    replica.close();
  });

  it("resolves with nothing queued when the item left the checklist", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    await move(replica, third!.taskId, 0);

    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [first!, second!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([]);
    expect(titles(replica)).toEqual(["First", "Second"]);
    replica.close();
  });

  it("resolves with nothing queued when the item is already in place", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    await move(replica, third!.taskId, 0);

    // Another device made the same move.
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [third!, first!, second!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([]);
    expect(titles(replica)).toEqual(["Third", "First", "Second"]);
    replica.close();
  });
});

/** Removes the item for `childTaskId` from the parent's checklist on this device. */
async function remove(replica: PlannerReplica, childTaskId: string) {
  const result = await removeChecklistItemCommand(
    { replica, online: true },
    { parentId, childTaskId }
  );
  expect(result.route).toBe("outbox");
  return queued(replica)[0] as Extract<SyncMutation, { kind: "checklist-remove" }>;
}

describe("conflict Retry for checklist-remove (ADR 0034, 2026-11-08 amendment)", () => {
  const [first, second, third, fourth] = [
    item(1, "First"),
    item(2, "Second"),
    item(3, "Third"),
    item(4, "Fourth")
  ];

  it("removes the same item again under the parent the server shows now", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    const change = await remove(replica, second!.taskId);
    expect(titles(replica)).toEqual(["First", "Third"]);

    // Another device added Fourth at the start.
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [fourth!, first!, second!, third!], revision: "4" })
    );
    expect(titles(replica)).toEqual(["Fourth", "First", "Second", "Third"]);
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "checklist-remove",
        taskId: parentId,
        baseRevision: "4",
        childTaskId: second!.taskId,
        affectedTaskIds: [second!.taskId]
      })
    ]);
    expect(queued(replica)[0]!.mutationId).not.toBe(change.mutationId);
    expect(titles(replica)).toEqual(["Fourth", "First", "Third"]);
    replica.close();
  });

  it("resolves with nothing queued when the item left the checklist", async () => {
    const { replica, conflictOn } = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, second!, third!] })
    );
    await remove(replica, second!.taskId);

    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [first!, third!], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([]);
    expect(titles(replica)).toEqual(["First", "Third"]);
    replica.close();
  });
});

describe("conflict Discard for checklist-restore (ADR 0034, 2026-11-08 amendment)", () => {
  const [first, second, third] = [item(1, "First"), item(2, "Second"), item(3, "Third")];

  /** A replica whose parent no longer holds Second, and Second's Undo, queued on this device. */
  async function restoredSecond() {
    const setup = await conflictingReplica(
      task({ id: parentId, checklistItems: [first!, third!] })
    );
    const result = await restoreChecklistItemCommand(
      { replica: setup.replica, online: true },
      {
        parentId,
        undo: { item: second!, anchor: { afterItemId: first!.id, beforeItemId: third!.id } }
      }
    );
    expect(result.route).toBe("outbox");
    expect(titles(setup.replica)).toEqual(["First", "Second", "Third"]);
    expect(setup.replica.getTask(second!.taskId)).toBeDefined();
    return setup;
  }

  it("keeps the conflict on Retry, which it does not offer", async () => {
    const { replica, conflictOn } = await restoredSecond();
    const conflict = await conflictOn(
      task({ id: parentId, checklistItems: [first!, third!], revision: "4" })
    );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it.each(["changed-field", "deleted"] as const)(
    "shows the server's checklist after a %s conflict, and keeps it so on Discard and reopening",
    async (reason) => {
      const { replica, conflictOn, reopen } = await restoredSecond();
      expect(replica.getTask(parentId)?.checklistProgress).toEqual({ completed: 0, total: 3 });
      const conflict = await conflictOn(
        task({
          id: parentId,
          checklistItems: [first!, third!],
          checklistProgress: { completed: 0, total: 2 },
          revision: "4"
        }),
        reason
      );

      const atServer = (shownBy: PlannerReplica) => {
        expect(queued(shownBy)).toEqual([]);
        expect(titles(shownBy)).toEqual(["First", "Third"]);
        expect(shownBy.getTask(parentId)?.checklistProgress).toEqual({ completed: 0, total: 2 });
        // The conflict already drops the child's row that the Undo restored, since this device
        // held none before; the Undo stays only in Review. On the server the child is not in
        // Trash: deleted for good or elsewhere now.
        expect(shownBy.getTask(second!.taskId)).toBeUndefined();
      };
      atServer(replica);
      await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

      expect(replica.getSnapshot().conflicts).toEqual([]);
      atServer(replica);
      const reopened = await reopen();
      atServer(reopened);
      reopened.close();
    }
  );
});
