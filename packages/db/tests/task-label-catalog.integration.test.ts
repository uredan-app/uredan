import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  AdvancedEntityNotFoundError,
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  TaskLabelAlreadyExistsError,
  TaskLabelFieldConflictError,
  TaskLabelLimitError,
  TaskLabelScopeError,
  type TaskLabel
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

/**
 * ADR 0055 catalog writes for labels, global and List-scoped (Track B step B2): a
 * caller-generated create, field-level compare-and-set, and the anchor-based move. Each write
 * records its entity change in one owner revision, and every query is scoped to the owner.
 */

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000000c1";
const otherOwnerId = "10000000-0000-4000-8000-0000000000c2";

let harness: PostgresTestHarness;

function id(suffix: number): string {
  return `20000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
}

async function entityChanges(owner = ownerId) {
  return harness.queryRows<{ revision: string; entityId: string; changeKind: string }>(
    `select revision::text as "revision", entity_id::text as "entityId",
            change_kind as "changeKind"
       from owner_entity_changes
      where owner_id = $1 and entity_kind = 'label'
      order by revision, entity_id`,
    [owner]
  );
}

async function labelRows(owner: string) {
  return harness.queryRows(
    `select id::text, list_id::text, name, normalized_name, icon, color_token, sort_key,
            version, archived_at
       from task_labels where owner_id = $1 order by id`,
    [owner]
  );
}

/** The scope's active labels in display order: keyed first, then by name. */
function order(labels: readonly TaskLabel[], listId: string | null = null): string[] {
  return labels
    .filter((label) => (label.listId ?? null) === listId && label.archivedAt === null)
    .sort(
      (left, right) =>
        (left.sortKey ?? Number.POSITIVE_INFINITY) - (right.sortKey ?? Number.POSITIVE_INFINITY) ||
        left.normalizedName.localeCompare(right.normalizedName) ||
        left.id.localeCompare(right.id)
    )
    .map(({ name }) => name);
}

describePostgres("label catalog writes (ADR 0055) with disposable PostgreSQL", () => {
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

  it("creates global and List-scoped labels with their caller IDs and no key, and refuses a taken ID or name", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(100), name: "Work" });

    const global = await labels.createWithId(ownerId, {
      id: id(1),
      listId: null,
      name: "Deep work",
      icon: "star",
      colorToken: "teal"
    });
    const scoped = await labels.createWithId(ownerId, {
      id: id(2),
      listId: id(100),
      name: "Waiting"
    });
    expect(global).toMatchObject({
      id: id(1),
      listId: null,
      name: "Deep work",
      normalizedName: "deep work",
      icon: "star",
      colorToken: "teal",
      sortKey: null,
      archivedAt: null,
      version: 1
    });
    expect(scoped).toMatchObject({ id: id(2), listId: id(100), colorToken: "stone", icon: null });
    const changes = await entityChanges();
    expect(changes.map(({ entityId, changeKind }) => [entityId, changeKind])).toEqual([
      [id(1), "upsert"],
      [id(2), "upsert"]
    ]);
    expect(changes[0]!.revision).not.toBe(changes[1]!.revision);

    await expect(
      labels.createWithId(ownerId, { id: id(1), listId: null, name: "Other" })
    ).rejects.toMatchObject({ field: "id" });
    // Names are unique per owner across every scope, ignoring case and width.
    for (const [listId, name] of [
      [null, "WAITING"],
      [id(100), "ｄeep work"]
    ] as const) {
      await expect(labels.createWithId(ownerId, { id: id(3), listId, name })).rejects.toEqual(
        new TaskLabelAlreadyExistsError("name")
      );
    }
    // Another owner's label with the ID fails the insert, and theirs stays as it was.
    await labels.createWithId(otherOwnerId, { id: id(50), listId: null, name: "Theirs" });
    const theirs = await labelRows(otherOwnerId);
    await expect(
      labels.createWithId(ownerId, { id: id(50), listId: null, name: "Mine" })
    ).rejects.toMatchObject({ field: "id" });
    expect(await labelRows(otherOwnerId)).toEqual(theirs);
    expect(await entityChanges()).toEqual(changes);
  });

  it("refuses a removed label's ID, because an entity ID is final", async () => {
    const labels = createTaskLabelRepository(harness.database);
    await labels.createWithId(ownerId, { id: id(1), listId: null, name: "Calls" });
    // A label is archived before it is removed.
    await labels.setArchived(ownerId, id(1), true, 1);
    await labels.remove(ownerId, id(1), { expectedVersion: 2 });
    const changesBefore = await entityChanges();
    expect(changesBefore.at(-1)).toMatchObject({ entityId: id(1), changeKind: "delete" });

    await expect(
      labels.createWithId(ownerId, { id: id(1), listId: null, name: "Calls again" })
    ).rejects.toMatchObject({ field: "id" });
    expect(await labels.getById(ownerId, id(1))).toBeNull();
    expect(await entityChanges()).toEqual(changesBefore);
  });

  it("treats another owner's label and List as missing: as scope, anchor, or target, they stay unchanged", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(otherOwnerId, { id: id(200), name: "Their List" });
    await labels.createWithId(otherOwnerId, { id: id(21), listId: null, name: "Theirs" });
    await labels.createWithId(otherOwnerId, { id: id(22), listId: id(200), name: "Theirs too" });
    for (const [index, name] of ["A", "B", "C"].entries()) {
      await labels.createWithId(ownerId, { id: id(index + 1), listId: null, name });
    }
    // Key this owner's labels at 1024, 2048, and 3072.
    await labels.move(ownerId, id(1), { afterId: null, beforeId: id(2) }, { listId: null });
    expect(order(await labels.list(ownerId, { archived: "all" }))).toEqual(["A", "B", "C"]);
    const theirsBefore = await labelRows(otherOwnerId);
    const theirChangesBefore = await entityChanges(otherOwnerId);

    // Their List as the scope of a create.
    await expect(
      labels.createWithId(ownerId, { id: id(10), listId: id(200), name: "In theirs" })
    ).rejects.toEqual(new TaskLabelScopeError("missing"));
    expect(await labels.getById(ownerId, id(10))).toBeNull();

    // As anchors: both are absent among this owner's labels, so the move falls back to the end.
    await labels.move(ownerId, id(1), { afterId: id(21), beforeId: id(22) }, { listId: null });
    expect(order(await labels.list(ownerId, { archived: "all" }))).toEqual(["B", "C", "A"]);

    // As the target of an update, a move, an archive, or a restore, in either scope.
    for (const [labelId, listId] of [
      [id(21), null],
      [id(22), id(200)]
    ] as const) {
      await expect(
        labels.updateFields(ownerId, labelId, { values: { name: "Mine now" } }, { listId })
      ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);
      await expect(
        labels.move(ownerId, labelId, { afterId: id(1), beforeId: null }, { listId })
      ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);
      await expect(labels.setArchived(ownerId, labelId, true, 1)).rejects.toBeInstanceOf(
        AdvancedEntityNotFoundError
      );
    }

    expect(await labelRows(otherOwnerId)).toEqual(theirsBefore);
    expect(await entityChanges(otherOwnerId)).toEqual(theirChangesBefore);
    const mine = (await entityChanges()).map(({ entityId }) => entityId);
    expect(mine).not.toContain(id(21));
    expect(mine).not.toContain(id(22));
  });

  it("names a missing or archived List, and finds a label only in its own scope", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(100), name: "Work" });
    await lists.createWithId(ownerId, { id: id(101), name: "Home" });
    await labels.createWithId(ownerId, { id: id(1), listId: id(100), name: "Waiting" });
    await labels.createWithId(ownerId, { id: id(2), listId: null, name: "Calls" });

    await expect(
      labels.createWithId(ownerId, { id: id(3), listId: id(999), name: "Nowhere" })
    ).rejects.toEqual(new TaskLabelScopeError("missing"));
    // A label's List is fixed: a command for another scope does not find it.
    await expect(
      labels.updateFields(ownerId, id(1), { values: { name: "Moved" } }, { listId: id(101) })
    ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);
    await expect(
      labels.move(ownerId, id(2), { afterId: null, beforeId: null }, { listId: id(100) })
    ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);

    await lists.archive(ownerId, id(100));
    const changesBefore = await entityChanges();
    await expect(
      labels.createWithId(ownerId, { id: id(3), listId: id(100), name: "Later" })
    ).rejects.toEqual(new TaskLabelScopeError("archived"));
    await expect(
      labels.updateFields(ownerId, id(1), { values: { name: "Blocked" } }, { listId: id(100) })
    ).rejects.toEqual(new TaskLabelScopeError("archived"));
    await expect(
      labels.move(ownerId, id(1), { afterId: null, beforeId: null }, { listId: id(100) })
    ).rejects.toEqual(new TaskLabelScopeError("archived"));
    expect(await entityChanges()).toEqual(changesBefore);
  });

  it("refuses a create once a scope holds 500 labels, archived ones included", async () => {
    const labels = createTaskLabelRepository(harness.database);
    await harness.queryRows(
      `insert into task_labels (id, owner_id, name, normalized_name, archived_at)
       select ('30000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, $1,
              'Label ' || n, 'label ' || n,
              case when n = 1 then now() else null end
         from generate_series(1, 500) as n`,
      [ownerId]
    );
    await expect(
      labels.createWithId(ownerId, { id: id(1), listId: null, name: "One more" })
    ).rejects.toBeInstanceOf(TaskLabelLimitError);
    expect(await labels.getById(ownerId, id(1))).toBeNull();

    // The bound is per scope: a List still has room.
    await createTaskListRepository(harness.database).createWithId(ownerId, {
      id: id(100),
      name: "Work"
    });
    await expect(
      labels.createWithId(ownerId, { id: id(1), listId: id(100), name: "One more" })
    ).resolves.toMatchObject({ listId: id(100) });
  });

  it("merges different fields, ignores an update that already holds, and names conflicting fields", async () => {
    const labels = createTaskLabelRepository(harness.database);
    await labels.createWithId(ownerId, {
      id: id(1),
      listId: null,
      name: "Deep work",
      icon: "star",
      colorToken: "teal"
    });

    // Another device changed the colour; this one renames from the same base.
    await labels.updateFields(
      ownerId,
      id(1),
      { values: { colorToken: "rose" }, expected: { colorToken: "teal" } },
      { listId: null }
    );
    const renamed = await labels.updateFields(
      ownerId,
      id(1),
      { values: { name: "Focus" }, expected: { name: "Deep work" } },
      { listId: null }
    );
    expect(renamed).toMatchObject({
      name: "Focus",
      normalizedName: "focus",
      colorToken: "rose",
      icon: "star",
      version: 3
    });

    // Already holding the attempted value is not a conflict, and changes nothing.
    const changesBefore = await entityChanges();
    await expect(
      labels.updateFields(
        ownerId,
        id(1),
        { values: { name: "Focus" }, expected: { name: "Deep work" } },
        { listId: null }
      )
    ).resolves.toMatchObject({ version: 3 });
    expect(await entityChanges()).toEqual(changesBefore);

    // Neither the expected nor the attempted value: the whole update fails and names the field.
    await expect(
      labels.updateFields(
        ownerId,
        id(1),
        {
          values: { icon: "flag", colorToken: "amber" },
          expected: { icon: "star", colorToken: "teal" }
        },
        { listId: null }
      )
    ).rejects.toEqual(new TaskLabelFieldConflictError(["colorToken"]));
    expect(await labels.getById(ownerId, id(1))).toMatchObject({ icon: "star", version: 3 });

    // A rename to a name another label uses is refused.
    await labels.createWithId(ownerId, { id: id(2), listId: null, name: "Calls" });
    await expect(
      labels.updateFields(ownerId, id(1), { values: { name: "CALLS" } }, { listId: null })
    ).rejects.toEqual(new TaskLabelAlreadyExistsError("name"));
  });

  it("bumps every task showing the label in the label's revision", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const tasks = createTaskRepository(harness.database);
    await labels.createWithId(ownerId, { id: id(1), listId: null, name: "Calls" });
    const first = await tasks.create(ownerId, { title: "Call the bank", plannedDate: null });
    const second = await tasks.create(ownerId, { title: "Call the school", plannedDate: null });
    for (const task of [first, second]) {
      await labels.setTaskLabels(ownerId, task.id, {
        expectedTaskVersion: task.version,
        labelIds: [id(1)]
      });
    }
    const versions = async () =>
      Promise.all([first.id, second.id].map(async (taskId) => tasks.getById(ownerId, taskId)));
    const before = await versions();

    await labels.updateFields(ownerId, id(1), { values: { name: "Phone" } }, { listId: null });

    const after = await versions();
    for (const [index, task] of after.entries()) {
      expect(task!.version).toBe(before[index]!.version + 1);
    }
    const [labelChange] = (await entityChanges()).slice(-1);
    const taskRevisions = await harness.queryRows<{ revision: string }>(
      `select distinct revision::text as "revision" from task_changes
        where owner_id = $1 and task_id in ($2::uuid, $3::uuid)
          and revision = (select max(revision) from task_changes where owner_id = $1)`,
      [ownerId, first.id, second.id]
    );
    expect(taskRevisions).toEqual([{ revision: labelChange!.revision }]);
  });

  it("keys a scope on its first move, then moves between anchors at the integer midpoint", async () => {
    const labels = createTaskLabelRepository(harness.database);
    for (const [index, name] of ["A", "B", "C", "D"].entries()) {
      await labels.createWithId(ownerId, { id: id(index + 1), listId: null, name });
    }
    // No label has a key yet, so the first move renumbers the scope in one revision.
    const changesBefore = await entityChanges();
    await labels.move(ownerId, id(4), { afterId: id(1), beforeId: id(2) }, { listId: null });
    const keyed = await labels.list(ownerId, { archived: "all" });
    expect(order(keyed)).toEqual(["A", "D", "B", "C"]);
    expect(keyed.map(({ name, sortKey }) => [name, sortKey]).sort()).toEqual([
      ["A", 1024],
      ["B", 3072],
      ["C", 4096],
      ["D", 2048]
    ]);
    const renumbered = (await entityChanges()).slice(changesBefore.length);
    expect(renumbered).toHaveLength(4);
    expect(new Set(renumbered.map(({ revision }) => revision)).size).toBe(1);

    // Keyed siblings: only the moved label changes, to the anchors' integer midpoint.
    const versions = Object.fromEntries(keyed.map(({ id, version }) => [id, version]));
    const moved = await labels.move(
      ownerId,
      id(3),
      { afterId: id(1), beforeId: id(4) },
      { listId: null }
    );
    expect(moved.sortKey).toBe(1536);
    const after = await labels.list(ownerId, { archived: "all" });
    expect(order(after)).toEqual(["A", "C", "D", "B"]);
    for (const label of after) {
      expect(label.version).toBe(versions[label.id]! + (label.id === id(3) ? 1 : 0));
    }

    // A move to where the label already is changes nothing.
    const changesAt = await entityChanges();
    await expect(
      labels.move(ownerId, id(3), { afterId: id(1), beforeId: id(4) }, { listId: null })
    ).resolves.toMatchObject({ sortKey: 1536, version: moved.version });
    expect(await entityChanges()).toEqual(changesAt);
  });

  it("renumbers the scope in the same revision when no midpoint fits, and leaves other scopes alone", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    await lists.createWithId(ownerId, { id: id(100), name: "Work" });
    await labels.createWithId(ownerId, { id: id(1), listId: null, name: "A" });
    await labels.createWithId(ownerId, { id: id(2), listId: null, name: "B" });
    await labels.createWithId(ownerId, { id: id(3), listId: null, name: "C" });
    await labels.createWithId(ownerId, { id: id(4), listId: id(100), name: "Scoped" });
    await harness.queryRows(
      `update task_labels set sort_key = case id when $2::uuid then 10 when $3::uuid then 11
                                               when $4::uuid then 12 else 7 end
        where owner_id = $1`,
      [ownerId, id(1), id(2), id(3)]
    );
    const changesBefore = await entityChanges();
    await labels.move(ownerId, id(3), { afterId: id(1), beforeId: id(2) }, { listId: null });
    const after = await labels.list(ownerId, { archived: "all", listId: "all" });
    expect(order(after)).toEqual(["A", "C", "B"]);
    expect(after.find(({ id: labelId }) => labelId === id(4))!.sortKey).toBe(7);
    const written = (await entityChanges()).slice(changesBefore.length);
    expect(written.map(({ entityId }) => entityId).sort()).toEqual([id(1), id(2), id(3)]);
    expect(new Set(written.map(({ revision }) => revision)).size).toBe(1);
  });
});
