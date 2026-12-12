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
  vi
} from "./planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import type { SyncTaskStatus } from "./planner-sync-protocol/status";
import { TaskCommandNeedsConnectionError } from "./task-commands/context";
import { chooseTaskStatus } from "./task-commands/status";

/**
 * The Status command on the real replica after a queued List move, which clears the row's status
 * (#838). The server keeps one selection per task and effective catalog, so only its row can say
 * what the moved task shows: no choice may be skipped as unchanged or queued against a guess.
 */

const errands = "e0000000-0000-4000-8000-00000000000e";
const globalCatalog = "d0000000-0000-4000-8000-00000000000d";
const errandsCatalog = "d0000000-0000-4000-8000-0000000000e1";

function status(
  id: string,
  name: string,
  category: SyncTaskStatus["category"],
  position: number,
  isDefault = false
): SyncTaskStatus {
  return { id, name, colorToken: "stone", category, isDefault, position };
}

const todo = status("f0000000-0000-4000-8000-000000000001", "To do", "not_started", 0, true);
const doing = status("f0000000-0000-4000-8000-000000000002", "Doing", "in_progress", 1);
const done = status("f0000000-0000-4000-8000-000000000003", "Done", "complete", 2, true);
const statuses = [todo, doing, done];

const advertised = ["v1", "entity:status-catalog", "mutation:set-status"].join(", ");

function catalog(id: string, listId: string | null, inherited: boolean) {
  return {
    entityId: id,
    revision: "2",
    entity: {
      id,
      listId,
      inherited,
      enabled: true,
      assignByDefault: !inherited,
      version: 1,
      statuses: inherited ? [] : statuses,
      createdAt: instant,
      updatedAt: instant
    }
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

describe("choosing a status after a queued List move", () => {
  it("takes the online path for the default and for another status", async () => {
    let online = true;
    const fetcher = vi.fn(async () => {
      // The first sync learns the advertisement; the second receives the workflows.
      const reply =
        fetcher.mock.calls.length === 2
          ? body({
              entitySnapshots: [
                {
                  entityKind: "status-catalog",
                  revision: "5",
                  // Errands inherits the global workflow, with Statuses on.
                  entities: [
                    catalog(globalCatalog, null, false),
                    catalog(errandsCatalog, errands, true)
                  ],
                  next: null
                }
              ]
            })
          : body();
      return new Response(JSON.stringify(reply), {
        headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
      });
    });
    const databaseName = `replica-status-choice-${crypto.randomUUID()}`;
    databases.push(databaseName);
    // A Braindump task showing Doing, its selection in the global workflow.
    const seed = task({ status: doing, statusOptions: statuses });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [seed],
        fetch: fetcher as typeof fetch,
        online: () => online,
        syncLeadership: false
      } as never)
    );
    await replica.initialize();
    await replica.sync();
    await replica.sync();
    expect(await replica.readProjectedEntities("status-catalog")).toHaveLength(2);

    // Moved to Errands, which shares the global workflow: the server keeps showing Doing, but
    // the queued move clears the row's status until the server's row arrives.
    online = false;
    await replica.assignList(seed.id, errands, 1);
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ listId: errands });
    expect(replica.getSnapshot().tasks[0]!.status).toBeUndefined();

    for (const choice of [todo, doing]) {
      // To do, the default, would otherwise be skipped as unchanged and lost; Doing would be
      // sent expecting To do and conflict.
      expect(
        await chooseTaskStatus({ replica, online: true }, { taskId: seed.id, statusId: choice.id })
      ).toEqual({ route: "online" });
      await expect(
        chooseTaskStatus({ replica, online: false }, { taskId: seed.id, statusId: choice.id })
      ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    }
    expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
      "assign-list"
    ]);
    replica.close();
  });
});
