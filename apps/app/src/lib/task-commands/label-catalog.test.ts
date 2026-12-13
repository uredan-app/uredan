import { afterEach } from "vitest";

import type { PlannerReplica } from "../planner-replica";
import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  indexedDB,
  instant,
  it,
  options,
  vi
} from "../planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncEntityPayloads } from "../planner-sync-protocol";
import { TaskCommandNeedsConnectionError } from "./context";
import {
  createLabelCommand,
  LabelCommandError,
  labelEditsSaveOnDevice,
  moveLabelCommand,
  setLabelArchivedCommand,
  sidebarLabelCommand,
  singleLabelMove,
  updateLabelCommand
} from "./label-catalog";

/**
 * The Tasks sidebar's label commands (ADR 0055, Track B; offline catalog UX amendment "label edits
 * in the Tasks sidebar") against the real replica and a scripted `/api/sync` that serves labels,
 * and Lists where a test needs them.
 */

const [errands, home, urgent, later, someday, fresh, work, archivedList] = [
  1, 2, 3, 4, 5, 6, 7, 8
].map((suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string
];

const LABEL_KINDS = [
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived"
];
const ADVERTISED = ["v1", "entity:label", ...LABEL_KINDS].join(", ");
const WITH_LISTS = ["v1", "entity:label", "entity:list", ...LABEL_KINDS].join(", ");

type Label = SyncEntityPayloads["label"];
type List = SyncEntityPayloads["list"];

function label(id: string, name: string, overrides: Partial<Label> = {}): Label {
  return {
    id,
    listId: null,
    name,
    normalizedName: name.toLocaleLowerCase("en-US"),
    icon: null,
    colorToken: "stone",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

function list(id: string, name: string, overrides: Partial<List> = {}): List {
  return {
    id,
    name,
    icon: null,
    colorToken: "teal",
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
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
 * A replica whose server advertises `advertised` and serves `labels` (and `lists`, when it
 * advertises them) at revision 3, after the two syncs that learn the advertisement and take the
 * snapshot. `snapshot: false` never sends it.
 */
async function labelReplica(
  labels: Label[],
  {
    advertised = ADVERTISED,
    snapshot = true,
    lists = []
  }: { advertised?: string; snapshot?: boolean; lists?: List[] } = {}
) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const reply =
      snapshot && headers["x-uredan-sync-entity-snapshot"]
        ? body({
            entitySnapshots: [
              {
                entityKind: "label",
                revision: "5",
                entities: labels.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
                next: null
              },
              ...(advertised.includes("entity:list")
                ? [
                    {
                      entityKind: "list",
                      revision: "5",
                      entities: lists.map((entity) => ({
                        entityId: entity.id,
                        revision: "3",
                        entity
                      })),
                      next: null
                    }
                  ]
                : [])
            ]
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `label-commands-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  await replica.sync();
  await replica.sync();
  return replica;
}

const context = (replica: PlannerReplica, online = false) => ({ replica, online });

function queued(replica: PlannerReplica): Record<string, unknown>[] {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => mutation as unknown as Record<string, unknown>);
}

const create = (name: string, listId: string | null = null) => ({
  id: fresh,
  listId,
  name,
  icon: null,
  colorToken: "teal"
});

describe("createLabelCommand", () => {
  it("saves a global label on this device, offline, after the keyed labels", async () => {
    const replica = await labelReplica([
      label(home, "Home", { sortKey: 1024 }),
      label(urgent, "Urgent"),
      label(work, "Work", { listId: archivedList })
    ]);
    const result = await createLabelCommand(context(replica), {
      ...create("  Errands "),
      icon: "cart"
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-create",
        entityKind: "label",
        entityId: fresh,
        baseRevision: null,
        label: { listId: null, name: "Errands", icon: "cart", colorToken: "teal" }
      })
    ]);
    expect(result.route).toBe("outbox");
    expect(
      result.route === "outbox" &&
        result.labels.filter(({ listId }) => listId === null).map(({ id }) => id)
    ).toEqual([home, fresh, urgent]);
    expect(result.route === "outbox" && result.labels.find(({ id }) => id === fresh)).toMatchObject(
      { name: "Errands", sortKey: null, pending: true, revision: null }
    );
    replica.close();
  });

  it("keeps the online request until the kinds are advertised, and needs a connection offline", async () => {
    const replica = await labelReplica([label(home, "Home")], { advertised: "v1" });
    await expect(createLabelCommand(context(replica, true), create("Errands"))).resolves.toEqual({
      route: "online"
    });
    await expect(createLabelCommand(context(replica), create("Errands"))).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect(queued(replica)).toEqual([]);
    expect(labelEditsSaveOnDevice(context(replica), [])).toBe(false);
    replica.close();
  });

  it("keeps every label command online while only some label kinds are advertised", async () => {
    // A rollout that advertises one label kind at a time: the sidebar still shows the server's
    // labels, so no label edit may queue, whichever kind it writes.
    const replica = await labelReplica([label(home, "Home"), label(urgent, "Urgent")], {
      advertised: ["v1", "entity:label", "mutation:label-create"].join(", ")
    });
    expect(await replica.readProjectedEntities("label")).not.toBeNull();
    const online = context(replica, true);
    await expect(createLabelCommand(online, create("Errands"))).resolves.toEqual({
      route: "online"
    });
    await expect(updateLabelCommand(online, home, { name: "House" })).resolves.toEqual({
      route: "online"
    });
    await expect(setLabelArchivedCommand(online, home, true)).resolves.toEqual({
      route: "online"
    });
    await expect(
      moveLabelCommand(online, { labelId: urgent, afterId: null, beforeId: home })
    ).resolves.toEqual({ route: "online" });
    expect(queued(replica)).toEqual([]);
    expect(labelEditsSaveOnDevice(online, [])).toBe(false);
    replica.close();
  });

  it("needs a connection for every label command offline while only some kinds are advertised", async () => {
    const replica = await labelReplica([label(home, "Home"), label(urgent, "Urgent")], {
      advertised: [
        "v1",
        "entity:label",
        "mutation:label-create",
        "mutation:label-update",
        "mutation:label-set-archived"
      ].join(", ")
    });
    const offline = context(replica);
    for (const command of [
      createLabelCommand(offline, create("Errands")),
      updateLabelCommand(offline, home, { colorToken: "rose" }),
      setLabelArchivedCommand(offline, home, true),
      moveLabelCommand(offline, { labelId: urgent, afterId: null, beforeId: home })
    ]) {
      await expect(command).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    }
    expect(queued(replica)).toEqual([]);
    expect(labelEditsSaveOnDevice(offline, [])).toBe(false);
    replica.close();
  });

  it("keeps the online request until the replica holds the label snapshot", async () => {
    const replica = await labelReplica([label(home, "Home")], { snapshot: false });
    expect(await replica.readProjectedEntities("label")).toBeNull();
    await expect(createLabelCommand(context(replica, true), create("Errands"))).resolves.toEqual({
      route: "online"
    });
    await expect(createLabelCommand(context(replica), create("Errands"))).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("refuses an empty name or one over 100 characters, saving nothing", async () => {
    const replica = await labelReplica([label(home, "Home")]);
    for (const name of ["   ", "x".repeat(101)]) {
      await expect(createLabelCommand(context(replica), create(name))).rejects.toEqual(
        new LabelCommandError("A label name must have 1 to 100 characters.")
      );
    }
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("refuses a name any other label has, in any scope and archived included", async () => {
    const replica = await labelReplica([
      label(home, "Home", { archivedAt: instant }),
      label(work, "Work", { listId: archivedList })
    ]);
    for (const name of ["HOME", " home ", "Ｗｏｒｋ"]) {
      await expect(createLabelCommand(context(replica), create(name))).rejects.toEqual(
        new LabelCommandError("A label with that name already exists.")
      );
    }
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("refuses a 501st label in its scope, and counts each scope apart", async () => {
    const full = Array.from({ length: 500 }, (_, index) =>
      label(`c0000000-0000-4000-8000-${index.toString().padStart(12, "0")}`, `Label ${index}`, {
        archivedAt: index % 2 === 0 ? instant : null
      })
    );
    const replica = await labelReplica(full, {
      advertised: WITH_LISTS,
      lists: [list(work, "Work")]
    });
    await expect(createLabelCommand(context(replica), create("Errands"))).rejects.toEqual(
      new LabelCommandError("At most 500 labels can be active or archived.")
    );
    expect(queued(replica)).toEqual([]);
    await createLabelCommand(context(replica), create("Errands", work));
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-create",
        label: expect.objectContaining({ listId: work })
      })
    ]);
    replica.close();
  });

  it("refuses a List-scoped label in a List that is missing or archived, when Lists are served", async () => {
    const replica = await labelReplica([label(home, "Home")], {
      advertised: WITH_LISTS,
      lists: [list(work, "Work"), list(archivedList, "Old", { archivedAt: instant })]
    });
    await expect(createLabelCommand(context(replica), create("Errands", errands))).rejects.toEqual(
      new LabelCommandError("The List was not found.")
    );
    await expect(
      createLabelCommand(context(replica), create("Errands", archivedList))
    ).rejects.toEqual(new LabelCommandError("Restore the List before changing its labels."));
    expect(queued(replica)).toEqual([]);
    await createLabelCommand(context(replica), create("Errands", work));
    expect(queued(replica)).toHaveLength(1);
    replica.close();
  });

  it("leaves the List check to the server while Lists are not served", async () => {
    const replica = await labelReplica([label(home, "Home")]);
    expect(await replica.readProjectedEntities("list")).toBeNull();
    await createLabelCommand(context(replica), create("Errands", errands));
    expect(queued(replica)).toEqual([
      expect.objectContaining({ label: expect.objectContaining({ listId: errands }) })
    ]);
    replica.close();
  });
});

describe("updateLabelCommand", () => {
  it("saves one changed field, expecting the label's current value", async () => {
    const replica = await labelReplica([label(home, "Home", { icon: "house" })]);
    await updateLabelCommand(context(replica), home, { name: " House " });
    await updateLabelCommand(context(replica), home, { colorToken: "rose" });
    await updateLabelCommand(context(replica), home, { icon: null });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-update",
        entityId: home,
        baseRevision: "3",
        values: { name: "House" },
        expected: { name: "Home" }
      }),
      expect.objectContaining({
        values: { colorToken: "rose" },
        expected: { colorToken: "stone" }
      }),
      expect.objectContaining({ values: { icon: null }, expected: { icon: "house" } })
    ]);
    const [shown] = (await replica.readProjectedEntities("label"))!;
    expect(shown).toMatchObject({
      pending: true,
      entity: { name: "House", normalizedName: "house", colorToken: "rose", icon: null }
    });
    replica.close();
  });

  it("saves nothing for a value the label already has, and allows a change of case", async () => {
    const replica = await labelReplica([label(home, "Home", { colorToken: "rose" })]);
    await expect(
      updateLabelCommand(context(replica), home, { colorToken: "rose" })
    ).resolves.toMatchObject({ route: "outbox" });
    await updateLabelCommand(context(replica), home, { name: "Home" });
    expect(queued(replica)).toEqual([]);
    await updateLabelCommand(context(replica), home, { name: "HOME" });
    expect(queued(replica)).toEqual([
      expect.objectContaining({ values: { name: "HOME" }, expected: { name: "Home" } })
    ]);
    replica.close();
  });

  it("refuses another label's name, a missing label, and a label in an archived List", async () => {
    const replica = await labelReplica(
      [label(home, "Home"), label(urgent, "Urgent"), label(work, "Work", { listId: archivedList })],
      { advertised: WITH_LISTS, lists: [list(archivedList, "Old", { archivedAt: instant })] }
    );
    await expect(updateLabelCommand(context(replica), home, { name: "urgent" })).rejects.toEqual(
      new LabelCommandError("A label with that name already exists.")
    );
    await expect(
      updateLabelCommand(context(replica), fresh, { colorToken: "rose" })
    ).rejects.toEqual(new LabelCommandError("The label was not found."));
    await expect(
      updateLabelCommand(context(replica), work, { colorToken: "rose" })
    ).rejects.toEqual(new LabelCommandError("Restore the List before changing its labels."));
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

describe("setLabelArchivedCommand", () => {
  it("saves an archive and a restore, and nothing for the state the label already has", async () => {
    const replica = await labelReplica([label(home, "Home"), label(urgent, "Urgent")]);
    await setLabelArchivedCommand(context(replica), home, false);
    expect(queued(replica)).toEqual([]);
    await setLabelArchivedCommand(context(replica), home, true);
    const result = await setLabelArchivedCommand(context(replica), home, false);

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-set-archived",
        entityId: home,
        baseRevision: "3",
        archived: true,
        previousArchived: false
      }),
      expect.objectContaining({ archived: false, previousArchived: true })
    ]);
    expect(result.route === "outbox" && result.labels.find(({ id }) => id === home)).toMatchObject({
      archivedAt: null,
      pending: true
    });
    replica.close();
  });

  it("refuses a label this device no longer has", async () => {
    const replica = await labelReplica([label(home, "Home")]);
    await expect(setLabelArchivedCommand(context(replica), fresh, true)).rejects.toEqual(
      new LabelCommandError("The label was not found.")
    );
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

describe("moveLabelCommand", () => {
  it("moves a label between keyed neighbours, keyed at their midpoint", async () => {
    const replica = await labelReplica([
      label(home, "Home", { sortKey: 1024 }),
      label(urgent, "Urgent", { sortKey: 2048 }),
      label(later, "Later", { sortKey: 4096 })
    ]);
    const result = await moveLabelCommand(context(replica), {
      labelId: later,
      afterId: home,
      beforeId: urgent
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-move",
        entityId: later,
        afterId: home,
        beforeId: urgent,
        sortKey: 1536,
        previousSortKey: 4096
      })
    ]);
    expect(result.route === "outbox" && result.labels.map(({ id }) => id)).toEqual([
      home,
      later,
      urgent
    ]);
    replica.close();
  });

  it("keys a scope without keys in its new order, as the server renumbers it", async () => {
    const replica = await labelReplica([
      label(errands, "Errands"),
      label(home, "Home"),
      label(urgent, "Urgent"),
      label(work, "Work", { listId: archivedList })
    ]);
    const result = await moveLabelCommand(context(replica), {
      labelId: urgent,
      afterId: null,
      beforeId: errands
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({ entityId: urgent, sortKey: 1024, previousSortKey: null })
    ]);
    const shown = result.route === "outbox" ? result.labels : [];
    expect(shown.filter(({ listId }) => listId === null)).toEqual([
      expect.objectContaining({ id: urgent, sortKey: 1024 }),
      expect.objectContaining({ id: errands, sortKey: 2048 }),
      expect.objectContaining({ id: home, sortKey: 3072 })
    ]);
    expect(shown.find(({ id }) => id === work)).toMatchObject({ sortKey: null });
    replica.close();
  });

  it("saves nothing for a label already in place, and ignores other scopes and archived labels", async () => {
    const replica = await labelReplica([
      label(home, "Home", { sortKey: 1024 }),
      label(someday, "Someday", { sortKey: 1536, archivedAt: instant }),
      label(work, "Work", { sortKey: 1800, listId: archivedList }),
      label(urgent, "Urgent", { sortKey: 2048 })
    ]);
    await moveLabelCommand(context(replica), { labelId: urgent, afterId: home, beforeId: null });
    expect(queued(replica)).toEqual([]);
    await moveLabelCommand(context(replica), { labelId: urgent, afterId: null, beforeId: home });
    expect(queued(replica)).toEqual([
      expect.objectContaining({ entityId: urgent, sortKey: 0, previousSortKey: 2048 })
    ]);
    replica.close();
  });

  it("says label edits save on the device only with every kind advertised and the labels held", async () => {
    const replica = await labelReplica([label(home, "Home")]);
    expect(labelEditsSaveOnDevice(context(replica), [])).toBe(true);
    expect(labelEditsSaveOnDevice(context(replica), null)).toBe(false);
    replica.close();
  });
});

describe("singleLabelMove", () => {
  const before = [errands, home, urgent, later];

  it("finds the label a move up or down moves, preferring the one acted on", () => {
    const swapped = [errands, urgent, home, later];
    expect(singleLabelMove(before, swapped, urgent)).toEqual({
      labelId: urgent,
      afterId: errands,
      beforeId: home
    });
    expect(singleLabelMove(before, swapped, home)).toEqual({
      labelId: home,
      afterId: urgent,
      beforeId: later
    });
  });

  it("finds a drag across several labels", () => {
    expect(singleLabelMove(before, [later, errands, home, urgent])).toEqual({
      labelId: later,
      afterId: null,
      beforeId: errands
    });
    expect(singleLabelMove(before, [home, urgent, later, errands])).toEqual({
      labelId: errands,
      afterId: later,
      beforeId: null
    });
  });

  it("finds nothing for an unchanged order, two moves, or different labels", () => {
    expect(singleLabelMove(before, before)).toBeNull();
    expect(singleLabelMove(before, [home, errands, later, urgent])).toBeNull();
    expect(singleLabelMove(before, [errands, home, urgent])).toBeNull();
    expect(singleLabelMove(before, [errands, home, urgent, fresh])).toBeNull();
  });
});

describe("sidebarLabelCommand", () => {
  it("runs each sidebar command as its label command, in the scope it names", async () => {
    const replica = await labelReplica([label(home, "Home"), label(urgent, "Urgent")]);
    const offline = context(replica);
    const extra = { idempotencyKey: "k", expectedVersion: 1, expectedCount: 2 };
    await sidebarLabelCommand(offline, null, {
      ...extra,
      kind: "create",
      id: fresh,
      name: "Errands",
      colorToken: "teal",
      icon: null
    });
    await sidebarLabelCommand(offline, null, {
      ...extra,
      kind: "rename",
      labelId: home,
      name: "House"
    });
    await sidebarLabelCommand(offline, null, {
      ...extra,
      kind: "set_color",
      labelId: home,
      colorToken: "rose"
    });
    await sidebarLabelCommand(offline, null, {
      ...extra,
      kind: "set_icon",
      labelId: home,
      icon: "house"
    });
    await sidebarLabelCommand(offline, null, { ...extra, kind: "archive", labelId: urgent });
    await sidebarLabelCommand(offline, null, { ...extra, kind: "restore", labelId: urgent });

    expect(
      queued(replica).map(({ kind, entityId, values, archived }) => ({
        kind,
        entityId,
        ...(values ? { values } : {}),
        ...(archived === undefined ? {} : { archived })
      }))
    ).toEqual([
      { kind: "label-create", entityId: fresh },
      { kind: "label-update", entityId: home, values: { name: "House" } },
      { kind: "label-update", entityId: home, values: { colorToken: "rose" } },
      { kind: "label-update", entityId: home, values: { icon: "house" } },
      { kind: "label-set-archived", entityId: urgent, archived: true },
      { kind: "label-set-archived", entityId: urgent, archived: false }
    ]);
    replica.close();
  });
});
