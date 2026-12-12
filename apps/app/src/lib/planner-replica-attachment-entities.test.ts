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
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, SYNC_ENTITY_KINDS } from "./planner-sync-protocol";
import { ReplicaDatabase, type ReplicaAttachmentBlobRecord } from "./planner-replica/storage";

/**
 * The `attachment` entity kind (ADR 0056) in the browser replica: descriptors the server sends
 * land in the schema 7 `attachments` store with their task, and leave it on a delete or a
 * complete snapshot. A file still waiting on this device is not a descriptor row, so nothing the
 * entity kind does reaches it.
 */

const taskOne = "10000000-0000-4000-8000-000000000001";
const taskTwo = "10000000-0000-4000-8000-000000000002";
const fileA = "a0000000-0000-4000-8000-00000000000a";
const fileB = "b0000000-0000-4000-8000-00000000000b";
const fileC = "c0000000-0000-4000-8000-00000000000c";
const waiting = "d0000000-0000-4000-8000-00000000000d";

type Reply = { body: Record<string, unknown>; features?: string | null };

function descriptor(id: string, taskId: string, filename = "brief.pdf") {
  return {
    id,
    taskId,
    filename,
    contentType: "application/pdf",
    sizeBytes: 2048,
    createdAt: instant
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

function snapshot(entities: ReturnType<typeof descriptor>[], revision = "5") {
  return {
    entitySnapshots: [
      {
        entityKind: "attachment",
        revision,
        entities: entities.map((entity) => ({ entityId: entity.id, revision: "4", entity })),
        next: null
      }
    ]
  };
}

const advertised = "v1, entity:attachment, mutation:create";

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function replicaWith(script: (call: number) => Reply) {
  const databaseName = `replica-attachment-entities-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const requests: Array<Record<string, string>> = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    JSON.parse(String(init?.body)) as PlannerSyncRequest;
    requests.push({ ...(init?.headers as Record<string, string>) });
    const reply = script(requests.length);
    const headers: Record<string, string> = { "content-type": "application/json" };
    const features = reply.features === undefined ? advertised : reply.features;
    if (features !== null) headers["x-uredan-sync-features"] = features;
    return new Response(JSON.stringify(reply.body), { status: 200, headers });
  });
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  return { replica, database, requests };
}

function waitingFile(attachmentId: string, taskId: string): ReplicaAttachmentBlobRecord {
  return {
    ownerId,
    attachmentId,
    taskId,
    blob: new Blob(["waiting bytes"], { type: "application/pdf" }),
    filename: "waiting.pdf",
    contentType: "application/pdf",
    sizeBytes: 13,
    sha256: "0".repeat(64),
    state: "stored",
    createdAt: instant
  };
}

describe("the attachment entity kind in the planner replica (ADR 0056)", () => {
  it("lists the kind, and answers nothing for it until the server advertises it", async () => {
    const { replica, requests } = await replicaWith(() => ({
      body: body(),
      features: "v1, mutation:create"
    }));
    await replica.sync();
    expect(SYNC_ENTITY_KINDS).toContain("attachment");
    expect(requests[0]!["x-uredan-sync-entities"]!.split(", ")).toContain("attachment");
    expect(requests[0]).not.toHaveProperty("x-uredan-sync-entity-snapshot");
    // Default-off: surfaces keep their online attachment reads.
    await expect(replica.readProjectedEntities("attachment")).resolves.toBeNull();
    replica.close();
  });

  it("stores a snapshot's descriptors with their task, then applies an add and a removal", async () => {
    const { replica, database, requests } = await replicaWith((call) => {
      if (call === 1) return { body: body() };
      if (call === 2) {
        return {
          body: body(snapshot([descriptor(fileA, taskOne), descriptor(fileB, taskTwo, "plan.pdf")]))
        };
      }
      return {
        body: body({
          cursor: "7",
          changes: [
            {
              kind: "entity-upsert",
              revision: "6",
              entityKind: "attachment",
              entityId: fileC,
              entity: descriptor(fileC, taskOne, "photo.pdf")
            },
            { kind: "entity-delete", revision: "7", entityKind: "attachment", entityId: fileA }
          ]
        })
      };
    });
    await replica.sync();
    await replica.sync();
    expect(requests[1]!["x-uredan-sync-entity-snapshot"]).toBe("attachment");
    expect(
      await database.attachments.where("[ownerId+taskId]").equals([ownerId, taskOne]).toArray()
    ).toEqual([
      {
        ownerId,
        id: fileA,
        taskId: taskOne,
        entity: descriptor(fileA, taskOne),
        revision: "4"
      }
    ]);
    expect(
      (await replica.readProjectedEntities("attachment"))!.map(({ id, pending }) => [id, pending])
    ).toEqual([
      [fileA, false],
      [fileB, false]
    ]);

    await replica.sync();
    const byTask = async (taskId: string) =>
      (
        await database.attachments.where("[ownerId+taskId]").equals([ownerId, taskId]).toArray()
      ).map(({ id, revision }) => [id, revision]);
    expect(await byTask(taskOne)).toEqual([[fileC, "6"]]);
    expect(await byTask(taskTwo)).toEqual([[fileB, "4"]]);
    replica.close();
  });

  it("drops a stale descriptor on a complete snapshot, and never touches a waiting file", async () => {
    const { replica, database } = await replicaWith((call) =>
      call === 1 ? { body: body() } : { body: body(snapshot([descriptor(fileB, taskTwo)])) }
    );
    // A descriptor kept from a replaced history, and a file still waiting to upload. The file has
    // no descriptor row: its queued `add-attachment` record carries its descriptor.
    await database.attachments.put({
      ownerId,
      id: fileA,
      taskId: taskOne,
      entity: descriptor(fileA, taskOne),
      revision: "0",
      provisional: true
    });
    await database.attachmentBlobs.put(waitingFile(waiting, taskOne));

    await replica.sync();
    await replica.sync();
    expect((await database.attachments.toArray()).map(({ id }) => id)).toEqual([fileB]);
    const files = await database.attachmentBlobs.toArray();
    expect(files.map(({ attachmentId, state }) => [attachmentId, state])).toEqual([
      [waiting, "stored"]
    ]);
    expect(await files[0]!.blob.text()).toBe("waiting bytes");
    replica.close();
  });
});
