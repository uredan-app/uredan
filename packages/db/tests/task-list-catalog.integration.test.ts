import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createTaskListRepository,
  TaskListAlreadyExistsError,
  TaskListFieldConflictError,
  TaskListNotFoundError,
  TaskListParentError,
  type TaskList
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

/**
 * ADR 0055 catalog writes for Lists: a caller-generated create, field-level compare-and-set,
 * and the anchor-based move. Each write records its entity change in one owner revision.
 */

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000000b1";
const otherOwnerId = "10000000-0000-4000-8000-0000000000b2";

let harness: PostgresTestHarness;

function id(suffix: number): string {
  return `20000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
}

async function entityChanges(owner = ownerId) {
  return harness.queryRows<{ revision: string; entityId: string; changeKind: string }>(
    `select revision::text as "revision", entity_id::text as "entityId",
            change_kind as "changeKind"
       from owner_entity_changes
      where owner_id = $1 and entity_kind = 'list'
      order by revision, entity_id`,
    [owner]
  );
}

function order(lists: readonly TaskList[], parentListId: string | null = null): string[] {
  return lists
    .filter((list) => list.parentListId === parentListId && list.archivedAt === null)
    .sort((left, right) => left.sortKey - right.sortKey)
    .map(({ name }) => name);
}

describePostgres("List catalog writes (ADR 0055) with disposable PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({
        userId,
        now: new Date("2026-12-07T08:00:00.000Z")
      });
    }
  });

  it("creates a List with its caller ID at the end of its parent, and refuses a taken ID", async () => {
    const lists = createTaskListRepository(harness.database);
    const work = await lists.createWithId(ownerId, { id: id(1), name: "Work" });
    const home = await lists.createWithId(ownerId, { id: id(2), name: "Home", icon: "home" });
    const nested = await lists.createWithId(ownerId, {
      id: id(3),
      name: "Launch",
      colorToken: "teal",
      parentListId: work.id
    });
    expect(work).toMatchObject({ id: id(1), version: 1, parentListId: null });
    expect(home.sortKey).toBeGreaterThan(work.sortKey);
    expect(nested).toMatchObject({ parentListId: work.id, colorToken: "teal", icon: null });
    expect((await entityChanges()).map(({ entityId }) => entityId)).toEqual([id(1), id(2), id(3)]);

    await expect(lists.createWithId(ownerId, { id: id(1), name: "Again" })).rejects.toBeInstanceOf(
      TaskListAlreadyExistsError
    );
    // Another owner's ID is reported the same way, without saying whose it is.
    await expect(
      lists.createWithId(otherOwnerId, { id: id(2), name: "Mine" })
    ).rejects.toBeInstanceOf(TaskListAlreadyExistsError);
    expect(await entityChanges(otherOwnerId)).toEqual([]);
  });

  it("refuses a removed List's ID, because an entity ID is final", async () => {
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(1), name: "Work" });
    await lists.remove(ownerId, id(1), {});
    const changesBefore = await entityChanges();
    expect(changesBefore.at(-1)).toMatchObject({ entityId: id(1), changeKind: "delete" });

    await expect(
      lists.createWithId(ownerId, { id: id(1), name: "Work again" })
    ).rejects.toBeInstanceOf(TaskListAlreadyExistsError);
    expect(await lists.getById(ownerId, id(1))).toBeNull();
    expect(await entityChanges()).toEqual(changesBefore);
  });

  it("treats another owner's List as missing: as parent, anchor, or target, it stays unchanged", async () => {
    const lists = createTaskListRepository(harness.database);
    const theirs = async () =>
      harness.queryRows(
        `select id::text, name, parent_list_id::text, sort_key, version, archived_at
           from task_lists where owner_id = $1 order by id`,
        [otherOwnerId]
      );
    // The other owner's root Lists sit at 1024 and 2048, between this owner's own root keys.
    await lists.createWithId(otherOwnerId, { id: id(21), name: "Theirs" });
    await lists.createWithId(otherOwnerId, { id: id(22), name: "Theirs too" });
    for (const [index, name] of ["A", "B", "C"].entries()) {
      await lists.createWithId(ownerId, { id: id(index + 1), name });
    }
    const theirsBefore = await theirs();
    const theirChangesBefore = await entityChanges(otherOwnerId);

    // As a parent, for a create and for a move.
    await expect(
      lists.createWithId(ownerId, { id: id(10), name: "Under theirs", parentListId: id(21) })
    ).rejects.toMatchObject({ reason: "missing" });
    expect(await lists.getById(ownerId, id(10))).toBeNull();
    await expect(
      lists.move(ownerId, id(1), { parentListId: id(21), afterId: null, beforeId: null })
    ).rejects.toMatchObject({ reason: "missing" });

    // As anchors: both are absent among this owner's Lists, so the move falls back to the end
    // instead of landing between the other owner's keys.
    await lists.move(ownerId, id(1), { parentListId: null, afterId: id(21), beforeId: id(22) });
    expect(order(await lists.list(ownerId))).toEqual(["B", "C", "A"]);

    // As the target of an update, a move, an archive, or a restore.
    await expect(
      lists.updateFields(ownerId, id(21), { values: { name: "Mine now" } })
    ).rejects.toBeInstanceOf(TaskListNotFoundError);
    await expect(
      lists.move(ownerId, id(21), { parentListId: null, afterId: id(1), beforeId: null })
    ).rejects.toBeInstanceOf(TaskListNotFoundError);
    await expect(lists.archive(ownerId, id(21))).rejects.toBeInstanceOf(TaskListNotFoundError);
    await expect(lists.restore(ownerId, id(22))).rejects.toBeInstanceOf(TaskListNotFoundError);

    expect(await theirs()).toEqual(theirsBefore);
    expect(await entityChanges(otherOwnerId)).toEqual(theirChangesBefore);
    expect((await entityChanges()).map(({ entityId }) => entityId)).not.toContain(id(21));
  });

  it("names a missing parent, an archived parent, and nesting past four levels apart", async () => {
    const lists = createTaskListRepository(harness.database);
    const missing = lists.createWithId(ownerId, { id: id(1), name: "Orphan", parentListId: id(9) });
    await expect(missing).rejects.toMatchObject({ reason: "missing" });
    await expect(missing).rejects.toBeInstanceOf(TaskListParentError);

    const archived = await lists.createWithId(ownerId, { id: id(2), name: "Old" });
    await lists.archive(ownerId, archived.id);
    await expect(
      lists.createWithId(ownerId, { id: id(3), name: "Under old", parentListId: archived.id })
    ).rejects.toMatchObject({ reason: "archived" });

    let parentListId: string | null = null;
    // A root and four nested levels are allowed; a fifth nested level is not.
    for (const level of [10, 11, 12, 13, 14]) {
      parentListId = (
        await lists.createWithId(ownerId, { id: id(level), name: `L${level}`, parentListId })
      ).id;
    }
    await expect(
      lists.createWithId(ownerId, { id: id(15), name: "Too deep", parentListId })
    ).rejects.toMatchObject({ reason: "hierarchy" });
  });

  it("merges different fields, ignores an update that already holds, and names conflicting fields", async () => {
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(1), name: "Work", icon: "briefcase" });
    // Another device changed the icon; this one renames with the old icon unchanged.
    await lists.updateFields(ownerId, id(1), {
      values: { icon: "laptop" },
      expected: { icon: "briefcase" }
    });
    const renamed = await lists.updateFields(ownerId, id(1), {
      values: { name: "Office" },
      expected: { name: "Work" }
    });
    expect(renamed).toMatchObject({ name: "Office", icon: "laptop", version: 3 });

    const changesBefore = await entityChanges();
    const unchanged = await lists.updateFields(ownerId, id(1), {
      values: { name: "Office" },
      expected: { name: "Work" }
    });
    expect(unchanged.version).toBe(3);
    expect(await entityChanges()).toEqual(changesBefore);

    const conflict = lists.updateFields(ownerId, id(1), {
      values: { name: "Studio", icon: "palette", colorToken: "rose" },
      expected: { name: "Work", icon: "laptop", colorToken: null }
    });
    await expect(conflict).rejects.toBeInstanceOf(TaskListFieldConflictError);
    await expect(conflict).rejects.toMatchObject({ fields: ["name"] });
    expect((await lists.getById(ownerId, id(1)))?.name).toBe("Office");

    await expect(
      lists.updateFields(ownerId, id(9), { values: { name: "Nothing" } })
    ).rejects.toBeInstanceOf(TaskListNotFoundError);
  });

  it("moves a List between its anchors, with the LF-39 fallbacks", async () => {
    const lists = createTaskListRepository(harness.database);
    for (const [index, name] of ["A", "B", "C", "D"].entries()) {
      await lists.createWithId(ownerId, { id: id(index + 1), name });
    }
    const moved = await lists.move(ownerId, id(4), {
      parentListId: null,
      afterId: id(1),
      beforeId: id(2)
    });
    expect(moved.version).toBe(2);
    expect(order(await lists.list(ownerId))).toEqual(["A", "D", "B", "C"]);
    // Only the moved List changed.
    expect((await entityChanges()).at(-1)?.entityId).toBe(id(4));

    // The predecessor anchor is gone: the successor anchor places it.
    await lists.move(ownerId, id(1), { parentListId: null, afterId: id(9), beforeId: id(3) });
    expect(order(await lists.list(ownerId))).toEqual(["D", "B", "A", "C"]);
    // Both anchors are gone and the move named the start.
    await lists.move(ownerId, id(3), { parentListId: null, afterId: null, beforeId: id(9) });
    expect(order(await lists.list(ownerId))).toEqual(["C", "D", "B", "A"]);
    // Both anchors are gone otherwise: the end.
    await lists.move(ownerId, id(3), { parentListId: null, afterId: id(8), beforeId: id(9) });
    expect(order(await lists.list(ownerId))).toEqual(["D", "B", "A", "C"]);

    const revisions = (await entityChanges()).length;
    const same = await lists.move(ownerId, id(3), {
      parentListId: null,
      afterId: id(1),
      beforeId: null
    });
    expect(same.version).toBe(3);
    expect(await entityChanges()).toHaveLength(revisions);
  });

  it("renumbers the destination in the same revision when no midpoint fits", async () => {
    const lists = createTaskListRepository(harness.database);
    for (const [index, name] of ["A", "B", "C"].entries()) {
      await lists.createWithId(ownerId, { id: id(index + 1), name });
    }
    await harness.queryRows(`update task_lists set sort_key = 7 where owner_id = $1`, [ownerId]);
    await lists.move(ownerId, id(3), { parentListId: null, afterId: id(1), beforeId: id(2) });
    const current = await lists.list(ownerId);
    expect(order(current)).toEqual(["A", "C", "B"]);
    expect(current.map(({ sortKey }) => sortKey).sort((a, b) => a - b)).toEqual([1024, 2048, 3072]);
    const changes = await entityChanges();
    const last = changes.at(-1)!.revision;
    expect(
      changes.filter(({ revision }) => revision === last).map(({ entityId }) => entityId)
    ).toEqual([id(1), id(2), id(3)]);
  });

  it("changes the parent with a move and refuses a cycle or an unusable parent", async () => {
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(1), name: "Work" });
    await lists.createWithId(ownerId, { id: id(2), name: "Launch", parentListId: id(1) });
    await lists.createWithId(ownerId, { id: id(3), name: "Home" });

    const nested = await lists.move(ownerId, id(3), {
      parentListId: id(1),
      afterId: id(2),
      beforeId: null
    });
    expect(nested.parentListId).toBe(id(1));
    expect(order(await lists.list(ownerId), id(1))).toEqual(["Launch", "Home"]);

    await expect(
      lists.move(ownerId, id(1), { parentListId: id(2), afterId: null, beforeId: null })
    ).rejects.toMatchObject({ reason: "hierarchy" });
    await expect(
      lists.move(ownerId, id(3), { parentListId: id(9), afterId: null, beforeId: null })
    ).rejects.toMatchObject({ reason: "missing" });
    await lists.archive(ownerId, id(2));
    await expect(
      lists.move(ownerId, id(3), { parentListId: id(2), afterId: null, beforeId: null })
    ).rejects.toMatchObject({ reason: "archived" });
  });
});
