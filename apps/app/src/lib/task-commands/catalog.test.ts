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
  vi,
  type PlannerSyncRequest
} from "../planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncEntityPayloads } from "../planner-sync-protocol";
import {
  createListCommand,
  editListCommand,
  ListCommandError,
  listEditsSaveOnDevice,
  moveListCommand,
  setListArchivedCommand,
  singleListMove
} from "./catalog";
import { TaskCommandNeedsConnectionError } from "./context";

/**
 * The Tasks sidebar's List commands (ADR 0055, Track B; offline catalog UX amendment of
 * 2026-12-13) against the real replica and a scripted `/api/sync` that serves Lists.
 */

const [work, home, launch, docs, deep, deepest, fresh] = [1, 2, 3, 4, 5, 6, 7].map(
  (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string, string, string, string];

const ADVERTISED = [
  "v1",
  "entity:list",
  "mutation:list-create",
  "mutation:list-update",
  "mutation:list-move",
  "mutation:list-set-archived"
].join(", ");

type List = SyncEntityPayloads["list"];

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
 * A replica whose server advertises `advertised` and serves `lists` at revision 3, after the two
 * syncs that learn the advertisement and take the snapshot. `snapshot: false` never sends it.
 */
async function listReplica(
  lists: List[],
  { advertised = ADVERTISED, snapshot = true }: { advertised?: string; snapshot?: boolean } = {}
) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const headers = init?.headers as Record<string, string>;
    const reply =
      snapshot && headers["x-uredan-sync-entity-snapshot"]
        ? body({
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: lists.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
                next: null
              }
            ]
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `list-commands-${crypto.randomUUID()}`;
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

describe("createListCommand", () => {
  it("saves a List at the end of the top level on this device, offline", async () => {
    const replica = await listReplica([
      list(work, "Work"),
      list(home, "Home", { sortKey: 2048 }),
      list(launch, "Launch", { parentListId: home, sortKey: 9000 })
    ]);
    const result = await createListCommand(context(replica), {
      id: fresh,
      name: "  Errands ",
      icon: "cart",
      colorToken: null,
      parentListId: null
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-create",
        entityKind: "list",
        entityId: fresh,
        baseRevision: null,
        list: { name: "Errands", icon: "cart", colorToken: null, parentListId: null, sortKey: 3072 }
      })
    ]);
    expect(result.route).toBe("outbox");
    expect(result.route === "outbox" && result.lists.map(({ id }) => id)).toEqual([
      work,
      home,
      fresh,
      launch
    ]);
    expect(result.route === "outbox" && result.lists.find(({ id }) => id === fresh)).toMatchObject({
      name: "Errands",
      pending: true,
      revision: null
    });
    replica.close();
  });

  it("keeps the online request until the kinds are advertised, and needs a connection offline", async () => {
    const replica = await listReplica([list(work, "Work")], { advertised: "v1" });
    const input = { id: fresh, name: "Errands", icon: null, colorToken: null, parentListId: null };
    await expect(createListCommand(context(replica, true), input)).resolves.toEqual({
      route: "online"
    });
    await expect(createListCommand(context(replica), input)).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect(queued(replica)).toEqual([]);
    expect(listEditsSaveOnDevice(context(replica), [])).toBe(false);
    replica.close();
  });

  it("keeps every List command online while only some List kinds are advertised", async () => {
    // A rollout that advertises one List kind at a time: the sidebar still shows the server's
    // Lists, so no List edit may queue, whichever kind it writes.
    const replica = await listReplica([list(work, "Work"), list(home, "Home")], {
      advertised: ["v1", "entity:list", "mutation:list-create"].join(", ")
    });
    expect(await replica.readProjectedEntities("list")).not.toBeNull();
    const input = { id: fresh, name: "Errands", icon: null, colorToken: null, parentListId: null };
    const edit = { name: "Office", icon: null, colorToken: null, parentListId: home };
    const move = { listId: home, parentListId: null, afterId: null, beforeId: work };
    const online = context(replica, true);
    await expect(createListCommand(online, input)).resolves.toEqual({ route: "online" });
    await expect(editListCommand(online, work, edit)).resolves.toEqual({ route: "online" });
    await expect(setListArchivedCommand(online, work, true)).resolves.toEqual({ route: "online" });
    await expect(moveListCommand(online, move)).resolves.toEqual({ route: "online" });
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("needs a connection for every List command offline while only some kinds are advertised", async () => {
    const replica = await listReplica([list(work, "Work"), list(home, "Home")], {
      advertised: ["v1", "entity:list", "mutation:list-create", "mutation:list-set-archived"].join(
        ", "
      )
    });
    const input = { id: fresh, name: "Errands", icon: null, colorToken: null, parentListId: null };
    const edit = { name: "Office", icon: null, colorToken: null, parentListId: null };
    const move = { listId: home, parentListId: null, afterId: null, beforeId: work };
    const offline = context(replica);
    for (const command of [
      createListCommand(offline, input),
      editListCommand(offline, work, edit),
      setListArchivedCommand(offline, work, true),
      moveListCommand(offline, move)
    ]) {
      await expect(command).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    }
    expect(queued(replica)).toEqual([]);
    expect(listEditsSaveOnDevice(offline, [])).toBe(false);
    replica.close();
  });

  it("keeps the online request until the replica holds the List snapshot", async () => {
    const replica = await listReplica([list(work, "Work")], { snapshot: false });
    expect(await replica.readProjectedEntities("list")).toBeNull();
    const input = { id: fresh, name: "Errands", icon: null, colorToken: null, parentListId: null };
    await expect(createListCommand(context(replica, true), input)).resolves.toEqual({
      route: "online"
    });
    await expect(createListCommand(context(replica), input)).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("refuses an empty name or one over 100 characters, saving nothing", async () => {
    const replica = await listReplica([list(work, "Work")]);
    for (const name of ["   ", "x".repeat(101)]) {
      await expect(
        createListCommand(context(replica), {
          id: fresh,
          name,
          icon: null,
          colorToken: null,
          parentListId: null
        })
      ).rejects.toEqual(new ListCommandError("A List name must have 1 to 100 characters."));
    }
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

describe("editListCommand", () => {
  const edit = { name: "Work", icon: null, colorToken: "teal", parentListId: null };

  it("saves only the changed fields, each expecting the List's current value", async () => {
    const replica = await listReplica([list(work, "Work")]);
    const result = await editListCommand(context(replica), work, {
      ...edit,
      name: "Office",
      icon: "briefcase"
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-update",
        entityId: work,
        baseRevision: "3",
        values: { name: "Office", icon: "briefcase" },
        expected: { name: "Work", icon: null }
      })
    ]);
    expect(result.route === "outbox" && result.lists[0]).toMatchObject({
      name: "Office",
      icon: "briefcase",
      pending: true
    });
    replica.close();
  });

  it("saves a new parent as a move to its end, together with the field changes", async () => {
    const replica = await listReplica([
      list(work, "Work"),
      list(home, "Home", { sortKey: 2048 }),
      list(launch, "Launch", { parentListId: home, sortKey: 1024 })
    ]);
    await editListCommand(context(replica), work, {
      ...edit,
      colorToken: null,
      parentListId: home
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-update",
        values: { colorToken: null },
        expected: { colorToken: "teal" }
      }),
      expect.objectContaining({
        kind: "list-move",
        entityId: work,
        parentListId: home,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 2048,
        previousSortKey: 1024
      })
    ]);
    replica.close();
  });

  it("saves nothing for an edit that changes nothing", async () => {
    const replica = await listReplica([list(work, "Work")]);
    await expect(editListCommand(context(replica), work, edit)).resolves.toMatchObject({
      route: "outbox"
    });
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("refuses a missing, archived, own, or too-deep parent, saving nothing", async () => {
    const replica = await listReplica([
      list(work, "Work"),
      list(home, "Home", { archivedAt: instant }),
      list(launch, "Launch"),
      list(docs, "Docs", { parentListId: launch }),
      list(deep, "Deep", { parentListId: docs }),
      list(deepest, "Deepest", { parentListId: deep }),
      list(fresh, "Fresh", { parentListId: deepest })
    ]);
    const into = (parentListId: string) =>
      editListCommand(context(replica), work, { ...edit, parentListId });
    await expect(into("a0000000-0000-4000-8000-000000000099")).rejects.toEqual(
      new ListCommandError("The parent List was not found.")
    );
    await expect(into(home)).rejects.toEqual(new ListCommandError("The parent List is archived."));
    // The server's words for a cycle: Deep is one of Launch's sublists.
    await expect(
      editListCommand(context(replica), launch, { ...edit, name: "Launch", parentListId: deep })
    ).rejects.toEqual(
      new ListCommandError("A List cannot be nested under itself or one of its sublists.")
    );
    // Fresh is the fourth nested level, so Work under it would be a fifth.
    await expect(into(fresh)).rejects.toEqual(
      new ListCommandError("A List can be nested at most four levels deep.")
    );
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

describe("setListArchivedCommand", () => {
  it("saves an archive and a restore, and nothing for the state the List already has", async () => {
    const replica = await listReplica([
      list(work, "Work"),
      list(home, "Home", { archivedAt: instant })
    ]);
    await setListArchivedCommand(context(replica), work, true);
    await setListArchivedCommand(context(replica), home, false);
    await setListArchivedCommand(context(replica), work, true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-set-archived",
        entityId: work,
        archived: true,
        previousArchived: false
      }),
      expect.objectContaining({
        kind: "list-set-archived",
        entityId: home,
        archived: false,
        previousArchived: true
      })
    ]);
    const lists = await replica.readProjectedEntities("list");
    expect(lists?.find(({ id }) => id === work)?.entity.archivedAt).not.toBeNull();
    expect(lists?.find(({ id }) => id === home)?.entity.archivedAt).toBeNull();
    replica.close();
  });

  it("refuses a List this device no longer has", async () => {
    const replica = await listReplica([list(work, "Work")]);
    await expect(setListArchivedCommand(context(replica), home, true)).rejects.toEqual(
      new ListCommandError("The List was not found.")
    );
    replica.close();
  });
});

describe("moveListCommand", () => {
  const siblings = () => [
    list(work, "Work", { sortKey: 1024 }),
    list(home, "Home", { sortKey: 2048 }),
    list(launch, "Launch", { sortKey: 3072 })
  ];

  it("moves a List between its new neighbours, with a key that shows it there", async () => {
    const replica = await listReplica(siblings());
    const result = await moveListCommand(context(replica), {
      listId: launch,
      parentListId: null,
      afterId: work,
      beforeId: home
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-move",
        entityId: launch,
        baseRevision: "3",
        parentListId: null,
        previousParentListId: null,
        afterId: work,
        beforeId: home,
        sortKey: 1536,
        previousSortKey: 3072
      })
    ]);
    expect(result.route === "outbox" && result.lists.map(({ id }) => id)).toEqual([
      work,
      launch,
      home
    ]);
    replica.close();
  });

  it("saves nothing for a List already in place, and refuses a move into itself", async () => {
    const replica = await listReplica([
      ...siblings(),
      list(docs, "Docs", { parentListId: launch })
    ]);
    await moveListCommand(context(replica), {
      listId: home,
      parentListId: null,
      afterId: work,
      beforeId: launch
    });
    expect(queued(replica)).toEqual([]);
    await expect(
      moveListCommand(context(replica), {
        listId: launch,
        parentListId: docs,
        afterId: null,
        beforeId: null
      })
    ).rejects.toEqual(
      new ListCommandError("A List cannot be nested under itself or one of its sublists.")
    );
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("says List edits save on the device only with every kind advertised and the Lists held", async () => {
    const replica = await listReplica(siblings());
    expect(listEditsSaveOnDevice(context(replica), [])).toBe(true);
    expect(listEditsSaveOnDevice(context(replica), null)).toBe(false);
    replica.close();
    const partial = await listReplica(siblings(), {
      advertised: ["v1", "entity:list", "mutation:list-create", "mutation:list-update"].join(", ")
    });
    expect(listEditsSaveOnDevice(context(partial), [])).toBe(false);
    partial.close();
  });
});

describe("singleListMove", () => {
  const node = (id: string, parentListId: string | null = null) => ({ id, parentListId });
  const [a, b, c, d] = ["a", "b", "c", "d"];

  it("finds the List a move up or down moves, preferring the one acted on", () => {
    const before = [node(a), node(b), node(c)];
    const after = [node(b), node(a), node(c)];
    expect(singleListMove(before, after, a)).toEqual({
      listId: a,
      parentListId: null,
      afterId: b,
      beforeId: c
    });
    // Swapping two neighbours reads as either one moving.
    expect(singleListMove(before, after)).toEqual({
      listId: b,
      parentListId: null,
      afterId: null,
      beforeId: a
    });
  });

  it("finds a nest under the previous List, a move out, and a drag that carries children", () => {
    expect(singleListMove([node(a), node(b)], [node(a), node(b, a)], b)).toEqual({
      listId: b,
      parentListId: a,
      afterId: null,
      beforeId: null
    });
    expect(singleListMove([node(a), node(b, a), node(c)], [node(a), node(b), node(c)], b)).toEqual({
      listId: b,
      parentListId: null,
      afterId: a,
      beforeId: c
    });
    expect(
      singleListMove([node(a), node(b, a), node(c)], [node(c), node(a), node(b, a)], a)
    ).toEqual({ listId: a, parentListId: null, afterId: c, beforeId: null });
  });

  it("never anchors to a List shown at the top level because its parent is archived", () => {
    // `o` keeps its archived parent `x` on the server, so it is not one of the top level's Lists
    // there; the sidebar shows it after them.
    const before = [node(a), node(b), node(c), node("o", "x")];
    expect(singleListMove(before, [node(b), node(c), node(a), node("o", "x")], a)).toEqual({
      listId: a,
      parentListId: null,
      afterId: c,
      beforeId: null
    });
    expect(singleListMove(before, [node(a), node(c), node(b), node("o", "x")], b)).toEqual({
      listId: b,
      parentListId: null,
      afterId: c,
      beforeId: null
    });
  });

  it("finds nothing for an unchanged order, two moves, or different Lists", () => {
    const four = [node(a), node(b), node(c), node(d)];
    expect(singleListMove(four, four)).toBeNull();
    expect(singleListMove(four, [node(b), node(a), node(d), node(c)])).toBeNull();
    expect(singleListMove(four, [node(a), node(b), node(c)])).toBeNull();
    expect(singleListMove([node(a), node(b)], [node(a), node(c)])).toBeNull();
  });
});
