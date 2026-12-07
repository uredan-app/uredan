import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, SYNC_ENTITY_KINDS } from "./planner-sync-protocol";
import { ReplicaDatabase } from "./planner-replica/storage";

/**
 * ADR 0055 Release C in the browser replica: entity kinds negotiated in headers, the feature
 * advertisement and rollback, snapshot staging and floors, entity changes, and the dependency
 * rule in queue review. Each test drives the real replica against a scripted `/api/sync`.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const listB = "b0000000-0000-4000-8000-00000000000b";
const listC = "c0000000-0000-4000-8000-00000000000c";
const features = (kinds: string[]) =>
  ["v1", ...kinds.map((kind) => `entity:${kind}`), "mutation:create"].join(", ");

type ScriptedRequest = { body: PlannerSyncRequest; headers: Record<string, string> };
type Reply = { body: Record<string, unknown>; features?: string | null };

function list(id: string, name: string, version = 1) {
  return {
    id,
    name,
    icon: null,
    colorToken: null,
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version,
    createdAt: instant,
    updatedAt: instant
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

function scripted(script: (request: ScriptedRequest, call: number) => Reply) {
  const requests: ScriptedRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      body: JSON.parse(String(init?.body)) as PlannerSyncRequest,
      headers: { ...(init?.headers as Record<string, string>) }
    };
    requests.push(request);
    const reply = script(request, requests.length);
    const headers: Record<string, string> = { "content-type": "application/json" };
    const advertised = reply.features === undefined ? features(["list"]) : reply.features;
    if (advertised !== null) headers["x-uredan-sync-features"] = advertised;
    return new Response(JSON.stringify(reply.body), { status: 200, headers });
  });
  return { fetch: fetcher as typeof fetch, requests };
}

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function replicaWith(script: Parameters<typeof scripted>[0]) {
  const databaseName = `replica-entities-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const transport = scripted(script);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: transport.fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  return { replica, transport, database, databaseName };
}

async function meta(database: ReplicaDatabase) {
  return (await database.meta.get(ownerId))!;
}

describe("entity kinds in the planner replica (ADR 0055 Release C)", () => {
  it("sends revision 3 with every kind it applies, and asks for snapshots once advertised", async () => {
    const { replica, transport } = await replicaWith((_request, call) =>
      call === 1
        ? { body: body() }
        : {
            body: body({
              entitySnapshots: [{ entityKind: "list", revision: "5", entities: [], next: null }]
            })
          }
    );
    await replica.sync();
    expect(transport.requests[0]!.headers).toMatchObject({
      "x-uredan-sync-client": "3",
      "x-uredan-sync-entities": SYNC_ENTITY_KINDS.join(", ")
    });
    // Nothing advertised yet, so no snapshot is requested.
    expect(transport.requests[0]!.headers).not.toHaveProperty("x-uredan-sync-entity-snapshot");
    expect(replica.getSnapshot().syncFeatures).toEqual({
      entityKinds: ["list"],
      mutationKinds: ["create"]
    });

    await replica.sync();
    expect(transport.requests[1]!.headers["x-uredan-sync-entity-snapshot"]).toBe("list");
    await replica.sync();
    // The completed snapshot set a floor, so it is not requested again.
    expect(transport.requests[2]!.headers).not.toHaveProperty("x-uredan-sync-entity-snapshot");
    replica.close();
  });

  it("stages snapshot pages, applies them together, and replaces provisional rows", async () => {
    const { replica, transport, database } = await replicaWith((_request, call) => {
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            hasMore: true,
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [{ entityId: listA, revision: "3", entity: list(listA, "Errands") }],
                next: `list@5:${listA}`
              }
            ]
          })
        };
      }
      return {
        body: body({
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "5",
              entities: [{ entityId: listB, revision: "0", entity: list(listB, "Home") }],
              next: null
            }
          ]
        })
      };
    });
    // A provisional row from the metadata catalog that the server no longer has.
    await database.lists.put({
      ownerId,
      id: listC,
      revision: "0",
      provisional: true,
      entity: list(listC, "Old catalog")
    });
    await replica.sync();
    await replica.sync();

    expect(transport.requests[2]!.headers["x-uredan-sync-entity-snapshot"]).toBe(`list@5:${listA}`);
    expect((await replica.readEntities("list")).map(({ id, revision }) => [id, revision])).toEqual([
      [listA, "3"],
      [listB, "0"]
    ]);
    expect(await meta(database)).toMatchObject({
      entityFloors: { list: "5" },
      entitySnapshots: {}
    });
    expect(await database.entityStages.count()).toBe(0);
    replica.close();
  });

  it("restarts a snapshot whose revision changed and drops what it staged", async () => {
    const { replica, database } = await replicaWith((_request, call) => {
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            hasMore: true,
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [{ entityId: listA, revision: "3", entity: list(listA, "Gone") }],
                next: `list@5:${listA}`
              }
            ]
          })
        };
      }
      return {
        body: body({
          cursor: "9",
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "9",
              entities: [{ entityId: listB, revision: "8", entity: list(listB, "Kept") }],
              next: null
            }
          ]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    expect((await replica.readEntities("list")).map(({ id }) => id)).toEqual([listB]);
    expect((await meta(database)).entityFloors).toEqual({ list: "9" });
    replica.close();
  });

  it("applies entity changes above the floor and never replaces a newer row", async () => {
    let call = 0;
    const { replica } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [
                  { entityId: listA, revision: "4", entity: list(listA, "Snapshot") },
                  { entityId: listC, revision: "3", entity: list(listC, "Removed later") }
                ],
                next: null
              }
            ]
          })
        };
      }
      if (call === 3) {
        return {
          body: body({
            cursor: "9",
            changes: [
              // At or below the floor: the snapshot already holds a newer state.
              {
                kind: "entity-upsert",
                revision: "5",
                entityKind: "list",
                entityId: listA,
                entity: list(listA, "Stale", 9)
              },
              {
                kind: "entity-upsert",
                revision: "8",
                entityKind: "list",
                entityId: listB,
                entity: list(listB, "New")
              },
              { kind: "entity-delete", revision: "9", entityKind: "list", entityId: listC }
            ]
          })
        };
      }
      // Re-delivered after a newer change of the same List was applied.
      return {
        body: body({
          cursor: "9",
          changes: [
            {
              kind: "entity-upsert",
              revision: "7",
              entityKind: "list",
              entityId: listB,
              entity: list(listB, "Older")
            }
          ]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    await replica.sync();
    const rows = async () =>
      (await replica.readEntities("list")).map(({ id, revision, entity }) => [
        id,
        revision,
        entity.name
      ]);
    expect(await rows()).toEqual([
      [listA, "4", "Snapshot"],
      [listB, "8", "New"]
    ]);
    await replica.sync();
    expect(await rows()).toEqual([
      [listA, "4", "Snapshot"],
      [listB, "8", "New"]
    ]);
    replica.close();
  });

  it("keeps a delete that arrives while a snapshot is staging", async () => {
    let call = 0;
    const { replica } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            hasMore: true,
            changes: [
              { kind: "entity-delete", revision: "6", entityKind: "list", entityId: listA }
            ],
            cursor: "6",
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [
                  { entityId: listA, revision: "4", entity: list(listA, "Deleted later") }
                ],
                next: `list@5:${listA}`
              }
            ]
          })
        };
      }
      return {
        body: body({
          cursor: "6",
          entitySnapshots: [{ entityKind: "list", revision: "5", entities: [], next: null }]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    expect(await replica.readEntities("list")).toEqual([]);
    replica.close();
  });

  it("applies a revision group's entity changes with its final page", async () => {
    let call = 0;
    const { replica, database } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            cursor: "5",
            hasMore: true,
            continuation: {
              revision: "6",
              afterTaskId: "00000000-0000-0000-0000-000000000000",
              afterEntity: { kind: "list", id: listA }
            },
            changes: [
              {
                kind: "entity-upsert",
                revision: "6",
                entityKind: "list",
                entityId: listA,
                entity: list(listA, "First page")
              }
            ]
          })
        };
      }
      return {
        body: body({
          cursor: "6",
          changes: [
            {
              kind: "entity-upsert",
              revision: "6",
              entityKind: "list",
              entityId: listB,
              entity: list(listB, "Last page")
            }
          ]
        })
      };
    });
    await replica.sync();
    expect((await meta(database)).stagedEntityChanges).toEqual([]);
    await replica.sync();
    expect((await replica.readEntities("list")).map(({ id }) => id)).toEqual([listA, listB]);
    expect((await meta(database)).stagedEntityChanges).toEqual([]);
    replica.close();
  });

  it("marks the stores stale when the advertisement disappears, and re-snapshots when it returns", async () => {
    let call = 0;
    const { replica, transport, database } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            entitySnapshots: [{ entityKind: "list", revision: "5", entities: [], next: null }]
          })
        };
      }
      if (call === 3) return { body: body(), features: null };
      return { body: body() };
    });
    await replica.sync();
    await replica.sync();
    expect((await meta(database)).entityFloors).toEqual({ list: "5" });
    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({ syncFeatures: null, entityStoresStale: true });
    expect((await meta(database)).entityFloors).toEqual({});
    await replica.sync();
    expect(replica.getSnapshot().entityStoresStale).toBe(false);
    await replica.sync();
    expect(transport.requests[4]!.headers["x-uredan-sync-entity-snapshot"]).toBe("list");
    replica.close();
  });

  it("drops the floor of a kind the server stops advertising", async () => {
    let call = 0;
    const { replica, database } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body(), features: features(["list", "label"]) };
      if (call === 2) {
        return {
          features: features(["list", "label"]),
          body: body({
            entitySnapshots: [
              { entityKind: "list", revision: "5", entities: [], next: null },
              { entityKind: "label", revision: "5", entities: [], next: null }
            ]
          })
        };
      }
      return { body: body(), features: features(["list"]) };
    });
    await replica.sync();
    await replica.sync();
    expect((await meta(database)).entityFloors).toEqual({ list: "5", label: "5" });
    await replica.sync();
    expect((await meta(database)).entityFloors).toEqual({ list: "5" });
    replica.close();
  });

  it("forgets every floor and staged page on a cursor reset", async () => {
    let call = 0;
    const { replica, database } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body() };
      return {
        body: body({
          entitySnapshots: [{ entityKind: "list", revision: "5", entities: [], next: null }]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    expect((await meta(database)).entityFloors).toEqual({ list: "5" });
    await (replica as unknown as { resetCursor(): Promise<void> }).resetCursor();
    expect(await meta(database)).toMatchObject({
      cursor: null,
      entityFloors: {},
      entitySnapshots: {},
      stagedEntityChanges: []
    });
    replica.close();
  });

  it("holds a change back while the create of the entity it references needs attention", async () => {
    const taskId = "d0000000-0000-4000-8000-00000000000d";
    const { replica, transport, database } = await replicaWith((request) => ({
      body: body({
        results: request.body.mutations.map((mutation) => ({
          mutationId: mutation.mutationId,
          status: "applied",
          revision: "5"
        })),
        changes: request.body.mutations.length
          ? [{ kind: "upsert", revision: "5", task: task({ id: taskId, revision: "5" }) }]
          : []
      })
    }));
    await replica.create({
      id: taskId,
      title: "Waits for its List",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await replica.sync();
    expect(transport.requests.at(-1)!.body.mutations).toHaveLength(1);

    // A List create (Track B's kind) that the server rejected needs attention.
    const createMutationId = "e0000000-0000-4000-8000-00000000000e";
    await database.conflicts.put({
      ownerId,
      mutationId: createMutationId,
      taskId: listA,
      entityKey: `list:${listA}`,
      mutation: {
        schemaVersion: 1,
        mutationId: createMutationId,
        clientId: "client",
        clientSequence: "1",
        entityKind: "list",
        entityId: listA,
        baseRevision: null,
        kind: "list-create"
      } as never,
      status: "rejected",
      reason: "invalid",
      fields: [],
      taskTitle: "Errands",
      localTask: null,
      serverTask: null,
      createdAt: instant
    });
    await replica.assignList(taskId, listA, 1);
    await replica.initialize();
    const waiting = replica.getSnapshot().queuedChanges;
    expect(waiting).toEqual([expect.objectContaining({ heldBy: createMutationId })]);

    const before = transport.requests.length;
    await replica.sync();
    // The held change is not uploaded, and the sync does not loop on it.
    expect(transport.requests.slice(before).map(({ body: sent }) => sent.mutations.length)).toEqual(
      [0]
    );

    // Removing the create sets its dependent aside, where it can be restored.
    expect(await replica.resolveConflict(createMutationId, "discard")).toBe(true);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({
        mutationId: waiting[0]!.mutationId,
        status: "paused",
        entityKey: `task:${taskId}`
      })
    ]);
    expect(replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.listId ?? null).toBeNull();
    replica.close();
  });

  it("clears the entity stores with the owner's other records on sign-out", async () => {
    const { replica, database } = await replicaWith(() => ({ body: body() }));
    await database.lists.put({ ownerId, id: listA, revision: "3", entity: list(listA, "Errands") });
    await database.entityStages.put({
      ownerId,
      entityKind: "list",
      id: listB,
      revision: "4",
      entity: null
    });
    await replica.purge();
    expect(await database.lists.count()).toBe(0);
    expect(await database.entityStages.count()).toBe(0);
    replica.close();
  });
});
