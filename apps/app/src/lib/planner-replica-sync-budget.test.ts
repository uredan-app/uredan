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
import { installTabCoordination, resetTabCoordination } from "./planner-replica-tab-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import type {
  PlannerReplicaAttachmentTransfer,
  PlannerReplicaSyncBudget
} from "./planner-replica/replica";
import { ReplicaDatabase, syncLockName } from "./planner-replica/storage";

/**
 * The sync budget the Background Sync drain runs under (ADR 0057 B). A budgeted run stops only
 * between pages, after a page committed, and the next run carries on from there. Without a
 * budget a run is unchanged.
 */

type ScriptedRequest = { raw: string; body: PlannerSyncRequest; headers: Record<string, string> };
type Reply = { body: Record<string, unknown>; features?: string };

const listA = "a0000000-0000-4000-8000-00000000000a";
const listB = "b0000000-0000-4000-8000-00000000000b";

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

function list(id: string, name: string) {
  return {
    id,
    name,
    icon: null,
    colorToken: null,
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

function scripted(script: (request: ScriptedRequest, call: number) => Reply, onRequest = () => {}) {
  const requests: ScriptedRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    onRequest();
    const raw = String(init?.body);
    const request = {
      raw,
      body: JSON.parse(raw) as PlannerSyncRequest,
      headers: { ...(init?.headers as Record<string, string>) }
    };
    requests.push(request);
    const reply = script(request, requests.length);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (reply.features) headers["x-uredan-sync-features"] = reply.features;
    return new Response(JSON.stringify(reply.body), { status: 200, headers });
  });
  return { fetch: fetcher as typeof fetch, requests };
}

const pageTaskId = (page: number) =>
  `00000000-0000-4000-8000-0000000001${String(page).padStart(2, "0")}`;

/** Pages 11 to 14 after cursor 10, one remote task each, acknowledging every upload. */
function pagedServer(onRequest?: () => void) {
  return scripted((request) => {
    const next = Number(request.body.cursor) + 1;
    return {
      body: body({
        cursor: String(next),
        hasMore: next < 14,
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied",
          revision: String(next)
        })),
        changes: [
          {
            kind: "upsert",
            revision: String(next),
            task: task({ id: pageTaskId(next), title: `Page ${next}`, revision: String(next) })
          }
        ]
      })
    };
  }, onRequest);
}

const databases: string[] = [];
let locks = installTabCoordination();

beforeEach(() => {
  locks = installTabCoordination();
});

afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function openReplica(
  databaseName: string,
  fetcher: typeof fetch,
  extra: {
    syncBudget?: PlannerReplicaSyncBudget;
    initialTasks?: ReturnType<typeof task>[];
    monotonicNow?: () => number;
  } = {}
) {
  return createPlannerReplica({
    ...options(databaseName, {
      fetch: fetcher,
      cursor: "10",
      initialTasks: extra.initialTasks ?? []
    }),
    syncLeadership: false,
    syncBudget: extra.syncBudget,
    monotonicNow: extra.monotonicNow
  });
}

function database() {
  const databaseName = `replica-budget-${crypto.randomUUID()}`;
  databases.push(databaseName);
  return {
    databaseName,
    storage: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange)
  };
}

const drainBudget = { maxRequests: 2, deadlineMs: 30_000 } satisfies PlannerReplicaSyncBudget;

describe("budgeted sync runs (ADR 0057 B)", () => {
  it("stops between committed pages, frees the sync lock, and the next run resumes there", async () => {
    const { databaseName, storage } = database();
    const server = pagedServer();
    const drain = openReplica(databaseName, server.fetch, { syncBudget: drainBudget });
    await drain.initialize();

    const attempt = await drain.attemptBudgetedSync();
    expect(attempt).toMatchObject({ status: "incomplete", reason: "budget" });
    expect(server.requests.map(({ body }) => body.cursor)).toEqual(["10", "11"]);
    expect(await storage.meta.get(ownerId)).toMatchObject({
      cursor: "12",
      lastError: null
    });
    expect(attempt.snapshot.tasks.map(({ id }) => id)).toEqual([pageTaskId(11), pageTaskId(12)]);
    expect(await storage.conflicts.count()).toBe(0);
    expect(locks.isHeld(syncLockName(`${databaseName}:${ownerId}`))).toBe(false);
    expect(locks.granted).toContain(syncLockName(`${databaseName}:${ownerId}`));
    drain.close();

    const page = openReplica(databaseName, server.fetch);
    await page.initialize();
    expect(await page.attemptSync()).toMatchObject({ status: "synced" });
    // No gap and no page twice: the next request starts at the committed cursor.
    expect(server.requests.map(({ body }) => body.cursor)).toEqual(["10", "11", "12", "13"]);
    expect(page.getSnapshot().tasks.map(({ id, title }) => [id, title])).toEqual([
      [pageTaskId(11), "Page 11"],
      [pageTaskId(12), "Page 12"],
      [pageTaskId(13), "Page 13"],
      [pageTaskId(14), "Page 14"]
    ]);
    const stored = await storage.tasks.where("ownerId").equals(ownerId).toArray();
    expect(stored.map(({ serverTask }) => serverTask?.revision).sort()).toEqual([
      "11",
      "12",
      "13",
      "14"
    ]);
    expect(await storage.meta.get(ownerId)).toMatchObject({ cursor: "14", lastError: null });
    page.close();
    storage.close();
  });

  it("leaves queued changes queued and records no error when it stops", async () => {
    const { databaseName, storage } = database();
    const server = pagedServer();
    const tasks = Array.from({ length: 30 }, (_, index) =>
      task({ id: pageTaskId(50 + index), title: `Task ${index}`, revision: "10" })
    );
    const drain = openReplica(databaseName, server.fetch, {
      syncBudget: { maxRequests: 1, deadlineMs: 30_000 },
      initialTasks: tasks
    });
    await drain.initialize();
    for (const { id } of tasks) await drain.patch(id, { title: `Edited ${id}` });
    const queued = (await storage.outbox.toArray())
      .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey))
      .map(({ mutationId }) => mutationId);
    expect(queued).toHaveLength(30);

    const attempt = await drain.attemptBudgetedSync();
    expect(attempt).toMatchObject({ status: "incomplete", reason: "budget" });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]!.body.mutations).toHaveLength(25);
    // The five changes the run had no budget for are still queued, untouched.
    const remaining = await storage.outbox.toArray();
    expect(remaining.map(({ mutationId }) => mutationId).sort()).toEqual(queued.slice(25).sort());
    expect(await storage.meta.get(ownerId)).toMatchObject({
      cursor: "11",
      lastError: null,
      lastFailedMutationId: null
    });
    expect(await storage.conflicts.count()).toBe(0);
    expect(drain.getSnapshot()).toMatchObject({ pendingCount: 5, syncError: null, phase: "idle" });
    drain.close();

    const page = openReplica(databaseName, server.fetch);
    await page.initialize();
    await page.sync();
    expect(server.requests[1]!.body).toMatchObject({ cursor: "11" });
    expect(server.requests[1]!.body.mutations.map(({ mutationId }) => mutationId)).toEqual(
      queued.slice(25)
    );
    expect(await storage.outbox.count()).toBe(0);
    page.close();
    storage.close();
  });

  it("starts no request after its deadline, but always sends the first", async () => {
    const { databaseName, storage } = database();
    let now = 0;
    const server = pagedServer(() => {
      now += 20_000;
    });
    const drain = openReplica(databaseName, server.fetch, {
      syncBudget: { maxRequests: 5, deadlineMs: 30_000 },
      monotonicNow: () => now
    });
    await drain.initialize();
    expect(await drain.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    // 20 seconds after the first request the second may start; at 40 seconds no third does.
    expect(server.requests).toHaveLength(2);
    drain.close();

    const late = openReplica(databaseName, server.fetch, {
      syncBudget: { maxRequests: 5, deadlineMs: 0 },
      monotonicNow: () => now
    });
    await late.initialize();
    expect(await late.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    expect(server.requests.map(({ body }) => body.cursor)).toEqual(["10", "11", "12"]);
    late.close();
    storage.close();
  });

  it("reports a run that finished within its budget as synced", async () => {
    const { databaseName, storage } = database();
    const server = scripted(() => ({ body: body({ cursor: "11" }) }));
    const drain = openReplica(databaseName, server.fetch, { syncBudget: drainBudget });
    await drain.initialize();
    expect(await drain.attemptBudgetedSync()).toMatchObject({ status: "synced" });
    expect(server.requests).toHaveLength(1);
    drain.close();
    storage.close();
  });

  it("keeps a staged entity snapshot where its last committed page left it", async () => {
    const { databaseName, storage } = database();
    const advertised = "v1, entity:list, mutation:create";
    const server = scripted((_request, call) => {
      if (call === 1) return { body: body(), features: advertised };
      if (call === 2) {
        return {
          features: advertised,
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
        features: advertised,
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
    const drain = openReplica(databaseName, server.fetch, {
      syncBudget: { maxRequests: 1, deadlineMs: 30_000 }
    });
    await drain.initialize();
    expect(await drain.attemptBudgetedSync()).toMatchObject({ status: "synced" });
    expect(await drain.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    expect(await storage.meta.get(ownerId)).toMatchObject({
      entitySnapshots: { list: expect.objectContaining({ revision: "5" }) }
    });
    expect((await storage.meta.get(ownerId))!.entityFloors?.list).toBeUndefined();
    expect(await storage.entityStages.count()).toBe(1);
    drain.close();

    const page = openReplica(databaseName, server.fetch);
    await page.initialize();
    await page.sync();
    expect(server.requests[2]!.headers["x-uredan-sync-entity-snapshot"]).toBe(`list@5:${listA}`);
    expect((await page.readEntities("list")).map(({ id }) => id).sort()).toEqual([listA, listB]);
    expect(await storage.meta.get(ownerId)).toMatchObject({
      entityFloors: { list: "5" },
      entitySnapshots: {}
    });
    expect(await storage.entityStages.count()).toBe(0);
    page.close();
    storage.close();
  });
});

describe("budgeted sync runs and attachment transfers (ADR 0056, ADR 0057 B)", () => {
  /** A sync leader, so only the budget can keep it from running a registered transfer. */
  async function leader(syncBudget?: PlannerReplicaSyncBudget) {
    const { databaseName, storage } = database();
    const server = scripted(() => ({ body: body({ cursor: "11" }) }));
    const replica = createPlannerReplica({
      ...options(databaseName, { fetch: server.fetch, cursor: "10", initialTasks: [] }),
      syncLeadership: true,
      syncBudget
    });
    await replica.initialize();
    await (replica as unknown as { leadership: { start(): Promise<void> } }).leadership.start();
    await vi.waitFor(() => expect(replica.isSyncLeader).toBe(true));
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);
    replica.setAttachmentTransfer(transfer);
    return { replica, storage, server, transfer };
  }

  it("never starts an attachment transfer, even in the sync leader", async () => {
    const budgeted = await leader(drainBudget);
    expect(await budgeted.replica.attemptBudgetedSync()).toMatchObject({ status: "synced" });
    expect(budgeted.server.requests).toHaveLength(1);
    expect(budgeted.transfer).not.toHaveBeenCalled();
    budgeted.replica.close();
    budgeted.storage.close();

    // The same leader without a budget runs it, so the budget is what kept it out.
    const unbudgeted = await leader();
    await unbudgeted.replica.sync();
    expect(unbudgeted.transfer).toHaveBeenCalledTimes(1);
    unbudgeted.replica.close();
    unbudgeted.storage.close();
  });
});

describe("sync runs without a budget", () => {
  const expectedHeaders = {
    "content-type": "application/json",
    "x-uredan-sync-client": "3",
    "x-uredan-sync-entities": expect.any(String)
  };

  async function pullEveryPage(syncBudget?: PlannerReplicaSyncBudget) {
    const { databaseName, storage } = database();
    const server = pagedServer();
    const replica = openReplica(databaseName, server.fetch, { syncBudget });
    await replica.initialize();
    const attempt = await replica.attemptSync();
    const meta = await storage.meta.get(ownerId);
    replica.close();
    storage.close();
    return { attempt, requests: server.requests, meta };
  }

  it("sends the same requests and stores the same result as before the budget existed", async () => {
    const { attempt, requests, meta } = await pullEveryPage();
    expect(attempt.status).toBe("synced");
    expect(requests.map(({ raw }) => raw)).toEqual(
      ["10", "11", "12", "13"].map((cursor) =>
        JSON.stringify({
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          scopeToken: "a".repeat(64),
          cursor,
          continuation: null,
          mutations: []
        })
      )
    );
    for (const { headers } of requests) expect(headers).toEqual(expectedHeaders);
    expect(meta).toMatchObject({ cursor: "14", continuation: null, lastError: null });
    expect(attempt.snapshot.tasks).toHaveLength(4);

    // A budget the run never reaches changes nothing either.
    const generous = await pullEveryPage({ maxRequests: 100, deadlineMs: 60_000 });
    expect(generous.requests.map(({ raw }) => raw)).toEqual(requests.map(({ raw }) => raw));
    expect(generous.attempt.status).toBe("synced");
    expect(generous.attempt.snapshot.tasks).toEqual(attempt.snapshot.tasks);
  });
});
