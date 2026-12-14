import { afterEach } from "vitest";

import type { PlannerReplica } from "../planner-replica";
import {
  createPlannerReplica,
  describe,
  expect,
  entitlement,
  indexedDB,
  instant,
  it,
  options,
  vi
} from "../planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncEntityPayloads } from "../planner-sync-protocol";
import { TaskCommandNeedsConnectionError } from "./context";
import {
  createSavedViewCommand,
  renameSavedViewCommand,
  reorderSavedViewCommand,
  SavedViewCommandError,
  savedViewEditsSaveOnDevice,
  setSavedViewArchivedCommand,
  tasksSavedViewCommand
} from "./saved-view-catalog";

/**
 * Tasks' saved-view commands (ADR 0055, Track B step B3; offline catalog UX amendment
 * "saved-view edits") against the real replica and a scripted `/api/sync` that serves saved views.
 */

const [focus, due, later, gone, fresh] = [1, 2, 3, 4, 5].map(
  (suffix) => `c0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string, string];

const SAVED_VIEW_KINDS = [
  "mutation:saved-view-create",
  "mutation:saved-view-update",
  "mutation:saved-view-move",
  "mutation:saved-view-set-archived"
];
const ADVERTISED = ["v1", "entity:saved-view", ...SAVED_VIEW_KINDS].join(", ");
const definition = { base: "all", filters: [], sort: "due_asc" };

type View = SyncEntityPayloads["saved-view"];

function view(id: string, name: string, sortKey: number, overrides: Partial<View> = {}): View {
  return {
    id,
    name,
    definition,
    sortKey,
    archivedAt: null,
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
 * A replica whose server advertises `advertised` and serves `views` at revision 3, after the two
 * syncs that learn the advertisement and take the snapshot. `snapshot: false` never sends it.
 */
async function savedViewReplica(
  views: View[],
  { advertised = ADVERTISED, snapshot = true }: { advertised?: string; snapshot?: boolean } = {}
) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const reply =
      snapshot && headers["x-uredan-sync-entity-snapshot"]
        ? body({
            entitySnapshots: [
              {
                entityKind: "saved-view",
                revision: "5",
                entities: views.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
                next: null
              }
            ]
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `saved-view-commands-${crypto.randomUUID()}`;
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

function order(result: Awaited<ReturnType<typeof createSavedViewCommand>>): string[] {
  return result.route === "outbox" ? result.views.map(({ id }) => id) : [];
}

const shelf = () => [
  view(focus, "Focus", 1024),
  view(due, "Due soon", 2048),
  view(later, "Later", 3072),
  view(gone, "Gone", 1536, { archivedAt: instant })
];

describe("createSavedViewCommand", () => {
  it("saves a view on this device, offline, after the last active view", async () => {
    const replica = await savedViewReplica(shelf());
    const result = await createSavedViewCommand(context(replica), {
      id: fresh,
      name: "  Work focus ",
      definition
    });
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "saved-view-create",
        entityKind: "saved-view",
        entityId: fresh,
        baseRevision: null,
        view: { name: "Work focus", definition, sortKey: 4096 }
      })
    ]);
    // Active views by key, then the archived ones.
    expect(order(result)).toEqual([focus, due, later, fresh, gone]);
    expect(result.route === "outbox" && result.views.find(({ id }) => id === fresh)).toMatchObject({
      pending: true,
      revision: null,
      archivedAt: null
    });
    replica.close();
  });

  it("refuses a name any view has, archived included, and the 101st view, in the server's words", async () => {
    const replica = await savedViewReplica(shelf());
    await expect(
      createSavedViewCommand(context(replica), { id: fresh, name: "ＧONE", definition })
    ).rejects.toThrow(new SavedViewCommandError("A saved view with that name already exists."));
    await expect(
      createSavedViewCommand(context(replica), { id: fresh, name: "   ", definition })
    ).rejects.toThrow("A saved view name must have 1 to 100 characters.");
    replica.close();

    const full = await savedViewReplica(
      Array.from({ length: 100 }, (_, index) =>
        view(
          `d0000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
          `View ${index}`,
          (index + 1) * 1024,
          index % 2 === 0 ? { archivedAt: instant } : {}
        )
      )
    );
    await expect(
      createSavedViewCommand(context(full), { id: fresh, name: "One more", definition })
    ).rejects.toThrow("At most 100 saved views can be active or archived.");
    expect(queued(full)).toEqual([]);
    full.close();
  });

  it("keeps the online request until all four kinds are advertised, and needs a connection offline", async () => {
    const partial = await savedViewReplica(shelf(), {
      advertised: ["v1", "entity:saved-view", "mutation:saved-view-create"].join(", ")
    });
    const online = context(partial, true);
    await expect(
      createSavedViewCommand(online, { id: fresh, name: "New", definition })
    ).resolves.toEqual({ route: "online" });
    await expect(renameSavedViewCommand(online, focus, "Deep")).resolves.toEqual({
      route: "online"
    });
    await expect(reorderSavedViewCommand(online, focus, 1)).resolves.toEqual({ route: "online" });
    await expect(setSavedViewArchivedCommand(online, focus, true)).resolves.toEqual({
      route: "online"
    });
    await expect(setSavedViewArchivedCommand(context(partial), focus, true)).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect(savedViewEditsSaveOnDevice(online, [])).toBe(false);
    expect(queued(partial)).toEqual([]);
    partial.close();

    // Advertised, but the replica has not taken the saved-view snapshot.
    const unsynced = await savedViewReplica(shelf(), { snapshot: false });
    expect(await unsynced.readProjectedEntities("saved-view")).toBeNull();
    await expect(renameSavedViewCommand(context(unsynced, true), focus, "Deep")).resolves.toEqual({
      route: "online"
    });
    expect(savedViewEditsSaveOnDevice(context(unsynced), [])).toBe(true);
    expect(savedViewEditsSaveOnDevice(context(unsynced), null)).toBe(false);
    unsynced.close();
  });
});

describe("renameSavedViewCommand", () => {
  it("queues the new name expecting the current one, and saves nothing for the same name", async () => {
    const replica = await savedViewReplica(shelf());
    await expect(renameSavedViewCommand(context(replica), focus, " Focus ")).resolves.toMatchObject(
      {
        route: "outbox"
      }
    );
    expect(queued(replica)).toEqual([]);
    await renameSavedViewCommand(context(replica), focus, "Deep work");
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "saved-view-update",
        entityId: focus,
        baseRevision: "3",
        values: { name: "Deep work" },
        expected: { name: "Focus" }
      })
    ]);
    await expect(renameSavedViewCommand(context(replica), due, "deep WORK")).rejects.toThrow(
      "A saved view with that name already exists."
    );
    await expect(renameSavedViewCommand(context(replica), fresh, "Any")).rejects.toThrow(
      "The saved view was not found."
    );
    replica.close();
  });
});

describe("reorderSavedViewCommand", () => {
  it("moves a view between its new active neighbours at a provisional key", async () => {
    const replica = await savedViewReplica(shelf());
    // **Move down**: Focus to index 1 among the active views, after Due soon.
    const down = await reorderSavedViewCommand(context(replica), focus, 1);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "saved-view-move",
        entityId: focus,
        afterId: due,
        beforeId: later,
        sortKey: 2560,
        previousSortKey: 1024
      })
    ]);
    expect(order(down)).toEqual([due, focus, later, gone]);
    // **Move up** to the top: before Due soon, with no view after.
    const up = await reorderSavedViewCommand(context(replica), later, 0);
    expect(queued(replica).at(-1)).toMatchObject({
      afterId: null,
      beforeId: due,
      sortKey: 1024,
      previousSortKey: 3072
    });
    expect(order(up)).toEqual([later, due, focus, gone]);
    replica.close();
  });

  it("saves nothing when the view already sits there", async () => {
    const replica = await savedViewReplica(shelf());
    await expect(reorderSavedViewCommand(context(replica), due, 1)).resolves.toMatchObject({
      route: "outbox"
    });
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});

describe("setSavedViewArchivedCommand", () => {
  it("archives and restores, and saves nothing for the state the view has", async () => {
    const replica = await savedViewReplica(shelf());
    const archived = await tasksSavedViewCommand(context(replica), {
      kind: "archive",
      viewId: focus
    });
    expect(order(archived)).toEqual([due, later, focus, gone]);
    await tasksSavedViewCommand(context(replica), { kind: "restore", viewId: gone });
    await setSavedViewArchivedCommand(context(replica), due, false);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "saved-view-set-archived",
        entityId: focus,
        archived: true,
        previousArchived: false
      }),
      expect.objectContaining({
        kind: "saved-view-set-archived",
        entityId: gone,
        archived: false,
        previousArchived: true
      })
    ]);
    replica.close();
  });
});

describe("tasksSavedViewCommand", () => {
  it("runs Tasks' create, rename, and reorder", async () => {
    const replica = await savedViewReplica(shelf());
    await tasksSavedViewCommand(context(replica), {
      kind: "create",
      id: fresh,
      name: "Work",
      definition
    });
    await tasksSavedViewCommand(context(replica), { kind: "rename", viewId: fresh, name: "Job" });
    const result = await tasksSavedViewCommand(context(replica), {
      kind: "reorder",
      viewId: fresh,
      targetIndex: 0
    });
    expect(queued(replica).map(({ kind }) => kind)).toEqual([
      "saved-view-create",
      "saved-view-update",
      "saved-view-move"
    ]);
    expect(result.route === "outbox" && result.views[0]).toMatchObject({
      id: fresh,
      name: "Job",
      pending: true
    });
    replica.close();
  });
});
