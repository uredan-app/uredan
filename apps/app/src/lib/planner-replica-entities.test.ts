import { afterEach, beforeEach } from "vitest";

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
import Dexie from "dexie";

import { ReplicaDatabase } from "./planner-replica/storage";
import {
  getPlannerSyncUpdateState,
  resetPlannerSyncUpdateStateForTests
} from "./planner-sync-update";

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
type Reply = { body: Record<string, unknown>; features?: string | null; status?: number };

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
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers });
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
    // A provisional row kept from a replaced history that the server no longer has.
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

describe("entity history across replaced histories and other builds (ADR 0055)", () => {
  const listX = "f0000000-0000-4000-8000-00000000000f";

  it("re-snapshots every kind when the stored projection version changes", async () => {
    // List B is deleted at revision 7 while this device is closed; the head is 9.
    const { replica, transport, database, databaseName } = await replicaWith((request, call) => {
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [
                  { entityId: listA, revision: "3", entity: list(listA, "Errands") },
                  { entityId: listB, revision: "4", entity: list(listB, "Deleted later") }
                ],
                next: null
              }
            ]
          })
        };
      }
      return {
        body: body({
          cursor: "9",
          entitySnapshots: request.headers["x-uredan-sync-entity-snapshot"]
            ? [
                {
                  entityKind: "list",
                  revision: "9",
                  entities: [{ entityId: listA, revision: "3", entity: list(listA, "Errands") }],
                  next: null
                }
              ]
            : undefined
        })
      };
    });
    await replica.sync();
    await replica.sync();
    expect((await meta(database)).entityFloors).toEqual({ list: "5" });
    replica.close();
    // The next projection bump, or an older build that rewrote the projection.
    await database.meta.update(ownerId, { taskProjectionVersion: 3 });

    const reopened = createPlannerReplica(
      options(databaseName, { fetch: transport.fetch, syncLeadership: false } as never)
    );
    await reopened.initialize();
    expect(await meta(database)).toMatchObject({
      cursor: null,
      entityFloors: {},
      entitySnapshots: {},
      stagedEntityChanges: []
    });
    await reopened.sync();
    const resync = transport.requests.slice(2);
    expect(resync[0]!.body.cursor).toBeNull();
    expect(resync[0]!.headers["x-uredan-sync-entity-snapshot"]).toBe("list");
    expect((await reopened.readEntities("list")).map(({ id }) => id)).toEqual([listA]);
    expect((await meta(database)).entityFloors).toEqual({ list: "9" });
    reopened.close();
  });

  it("replaces rows of a discarded history after a cursor reset, whatever their revision", async () => {
    let restored = false;
    const { replica, transport } = await replicaWith((request, call) => {
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body({
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [{ entityId: listA, revision: "3", entity: list(listA, "Original") }],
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
              {
                kind: "entity-upsert",
                revision: "8",
                entityKind: "list",
                entityId: listX,
                entity: list(listX, "Created after the restore point")
              },
              {
                kind: "entity-upsert",
                revision: "9",
                entityKind: "list",
                entityId: listA,
                entity: list(listA, "Renamed after the restore point", 2)
              }
            ]
          })
        };
      }
      // The server was restored to revision 6.
      if (request.body.cursor === "9") {
        restored = true;
        return { status: 409, body: { error: "Reset.", code: "cursor-reset" } };
      }
      if (request.body.cursor === null) {
        return {
          body: body({
            cursor: "6",
            entitySnapshots: request.headers["x-uredan-sync-entity-snapshot"]
              ? [
                  {
                    entityKind: "list",
                    revision: "6",
                    entities: [{ entityId: listA, revision: "3", entity: list(listA, "Original") }],
                    next: null
                  }
                ]
              : undefined
          })
        };
      }
      // A new history reuses revision 7, below the discarded 9.
      return {
        body: body({
          cursor: "7",
          changes: [
            {
              kind: "entity-upsert",
              revision: "7",
              entityKind: "list",
              entityId: listA,
              entity: list(listA, "Renamed in the new history", 2)
            }
          ]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    await replica.sync();
    await replica.sync();
    expect(restored).toBe(true);
    const rows = async () =>
      (await replica.readEntities("list")).map(({ id, revision, entity }) => [
        id,
        revision,
        entity.name
      ]);
    expect(await rows()).toEqual([[listA, "3", "Original"]]);
    await replica.sync();
    expect(await rows()).toEqual([[listA, "7", "Renamed in the new history"]]);
    expect(transport.requests.some(({ body: sent }) => sent.cursor === null)).toBe(true);
    replica.close();
  });

  it("settles an entity mutation another tab queued without breaking this build's rebase", async () => {
    const createMutationId = "e0000000-0000-4000-8000-00000000000e";
    const rejectedMutationId = "e0000000-0000-4000-8000-0000000000ef";
    const { replica, transport, database } = await replicaWith((request) => ({
      body: body({
        cursor: "6",
        results: request.body.mutations.map((mutation) =>
          mutation.mutationId === rejectedMutationId
            ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
            : { mutationId: mutation.mutationId, status: "applied", revision: "6" }
        )
      })
    }));
    // A newer build on the same database queued two List mutations of kinds this build does not
    // register.
    for (const [mutationId, sequence, kind] of [
      [createMutationId, "1", "list-future-create"],
      [rejectedMutationId, "2", "list-future-update"]
    ] as const) {
      await database.outbox.put({
        ownerId,
        mutationId,
        taskId: listA,
        entityKey: `list:${listA}`,
        sequenceKey: sequence.padStart(20, "0"),
        mutation: {
          schemaVersion: 1,
          mutationId,
          clientId: "client",
          clientSequence: sequence,
          entityKind: "list",
          entityId: listA,
          baseRevision: null,
          kind,
          values: { name: "Errands" }
        } as never,
        createdAt: instant,
        attempts: 0
      });
    }
    await replica.initialize();
    await replica.sync();
    expect(transport.requests.map(({ body: sent }) => sent.mutations.length)).toEqual([2]);
    expect(await database.outbox.count()).toBe(0);
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: rejectedMutationId, fields: [] })
    ]);
    replica.close();
  });

  it("sweeps entity rows of owners that signed out on a build without these stores", async () => {
    const { replica, database, databaseName } = await replicaWith(() => ({ body: body() }));
    replica.close();
    const row = (owner: string, id: string) => ({
      ownerId: owner,
      id,
      revision: "3",
      entity: list(id, "Private name")
    });
    // owner-two signed out on an older build: its metadata is gone, its entity rows are not.
    await database.lists.put(row("owner-two", listA));
    await database.trashedTasks.put({
      ownerId: "owner-two",
      id: listB,
      revision: "4",
      entity: { task: {}, trashedAt: instant } as never
    });
    // owner-three is ending its session.
    await database.meta.put({
      ...(await meta(database)),
      ownerId: "owner-three",
      sessionEnding: true
    });
    await database.labels.put({ ...row("owner-three", listC), listId: "" } as never);
    // This owner's own rows stay.
    await database.lists.put(row(ownerId, listC));

    const next = createPlannerReplica(options(databaseName, { syncLeadership: false } as never));
    await next.initialize();
    expect(await database.lists.toArray()).toEqual([row(ownerId, listC)]);
    expect(await database.trashedTasks.count()).toBe(0);
    expect(await database.labels.count()).toBe(0);
    next.close();
  });

  it("keys records an older build queued without an entity key when the replica opens", async () => {
    const { replica, databaseName } = await replicaWith(() => ({ body: body() }));
    replica.close();
    const taskId = "d0000000-0000-4000-8000-00000000000d";
    // An older build opens the schema-5 database at its native version and queues a change.
    const older = new Dexie(databaseName, { indexedDB, IDBKeyRange });
    older.version(4).stores({
      tasks: "[ownerId+id], ownerId",
      outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]"
    });
    await older.open();
    await older.table("outbox").put({
      ownerId,
      mutationId: "f1000000-0000-4000-8000-000000000001",
      taskId,
      sequenceKey: "00000000000000000009",
      mutation: {
        schemaVersion: 1,
        mutationId: "f1000000-0000-4000-8000-000000000001",
        clientId: "client",
        clientSequence: "9",
        taskId,
        baseRevision: "1",
        kind: "set-completion",
        completed: true
      },
      createdAt: instant,
      attempts: 0
    });
    older.close();

    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    expect(
      await database.outbox
        .where("[ownerId+entityKey]")
        .equals([ownerId, `task:${taskId}`])
        .count()
    ).toBe(0);
    const reopened = createPlannerReplica(
      options(databaseName, { syncLeadership: false } as never)
    );
    await reopened.initialize();
    expect(
      await database.outbox
        .where("[ownerId+entityKey]")
        .equals([ownerId, `task:${taskId}`])
        .count()
    ).toBe(1);
    reopened.close();
  });
});

describe("entity changes and the update notice", () => {
  beforeEach(() => resetPlannerSyncUpdateStateForTests());
  afterEach(() => resetPlannerSyncUpdateStateForTests());

  const savedView = {
    id: listA,
    name: "This week",
    definition: { kind: "filter" },
    sortKey: 1024,
    archivedAt: null,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };

  it("reports no available update for a well-formed entity of a kind after the first", async () => {
    let call = 0;
    const { replica } = await replicaWith(() => {
      call += 1;
      return {
        features: features(["list", "saved-view"]),
        body: body(
          call === 1
            ? {}
            : {
                cursor: "9",
                changes: [
                  {
                    kind: "entity-upsert",
                    revision: "8",
                    entityKind: "saved-view",
                    entityId: listA,
                    entity: savedView
                  }
                ]
              }
        )
      };
    });
    await replica.sync();
    await replica.sync();
    expect((await replica.readEntities("saved-view")).map(({ id }) => id)).toEqual([listA]);
    expect(getPlannerSyncUpdateState()).toBe("current");
    replica.close();
  });

  it("still reports an available update when an entity's own field degrades", async () => {
    let call = 0;
    const { replica } = await replicaWith(() => {
      call += 1;
      return {
        body: body(
          call === 1
            ? {}
            : {
                cursor: "9",
                changes: [
                  {
                    kind: "entity-upsert",
                    revision: "8",
                    entityKind: "list",
                    entityId: listB,
                    entity: { ...list(listB, "Newer"), icon: "Not A Token" }
                  }
                ]
              }
        )
      };
    });
    await replica.sync();
    await replica.sync();
    expect(getPlannerSyncUpdateState()).toBe("available");
    replica.close();
  });
});

describe("the status-catalog kind in the replica (ADR 0032, 2026-11-08 amendment)", () => {
  const globalCatalog = "d0000000-0000-4000-8000-00000000000d";
  const listCatalog = "e0000000-0000-4000-8000-00000000000e";
  const definition = (id: string, name: string, category: string, position: number) => ({
    id,
    name,
    colorToken: "stone",
    category,
    isDefault: position < 2,
    position
  });
  function catalog(id: string, listId: string | null, version: number, inherited = false) {
    return {
      id,
      listId,
      inherited,
      enabled: true,
      assignByDefault: false,
      version,
      statuses: inherited
        ? []
        : [
            definition("f0000000-0000-4000-8000-000000000001", "New", "not_started", 0),
            definition("f0000000-0000-4000-8000-000000000002", "Done", "complete", 1)
          ],
      createdAt: instant,
      updatedAt: instant
    };
  }

  it("stores the global and List catalogs by List, and applies their changes and deletes", async () => {
    let call = 0;
    const { replica, database, transport } = await replicaWith(() => {
      call += 1;
      const advertised = features(["status-catalog"]);
      if (call === 1) return { body: body(), features: advertised };
      if (call === 2) {
        return {
          features: advertised,
          body: body({
            entitySnapshots: [
              {
                entityKind: "status-catalog",
                revision: "5",
                entities: [
                  {
                    entityId: globalCatalog,
                    revision: "2",
                    entity: catalog(globalCatalog, null, 1)
                  },
                  { entityId: listCatalog, revision: "4", entity: catalog(listCatalog, listA, 1) }
                ],
                next: null
              }
            ]
          })
        };
      }
      if (call === 3) {
        return {
          features: advertised,
          body: body({
            cursor: "8",
            changes: [
              {
                kind: "entity-upsert",
                revision: "7",
                entityKind: "status-catalog",
                entityId: listCatalog,
                entity: catalog(listCatalog, listA, 2, true)
              }
            ]
          })
        };
      }
      return {
        features: advertised,
        body: body({
          cursor: "9",
          changes: [
            {
              kind: "entity-delete",
              revision: "9",
              entityKind: "status-catalog",
              entityId: listCatalog
            }
          ]
        })
      };
    });

    await replica.sync();
    expect(transport.requests[0]!.headers["x-uredan-sync-entities"]).toContain("status-catalog");
    await replica.sync();
    const byList = async (listId: string) =>
      (
        await database.statusCatalogs.where("[ownerId+listId]").equals([ownerId, listId]).toArray()
      ).map(({ id, revision, entity }) => [id, revision, entity.version, entity.inherited]);
    expect(await byList("")).toEqual([[globalCatalog, "2", 1, false]]);
    expect(await byList(listA)).toEqual([[listCatalog, "4", 1, false]]);

    // The List switches to inheriting the global workflow.
    await replica.sync();
    expect(await byList(listA)).toEqual([[listCatalog, "7", 2, true]]);
    expect((await replica.readEntities("status-catalog")).map(({ id }) => id).sort()).toEqual([
      globalCatalog,
      listCatalog
    ]);

    await replica.sync();
    expect(await byList(listA)).toEqual([]);
    expect((await replica.readEntities("status-catalog")).map(({ id }) => id)).toEqual([
      globalCatalog
    ]);
    replica.close();
  });
});
