import { afterEach, beforeEach } from "vitest";

import {
  bootstrap,
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  jsonResponse,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import { drainPlannerOutbox } from "./planner-replica/background-drain";
import { ReplicaDatabase } from "./planner-replica/storage";

/** Independent review repros for PR #804 (ADR 0057 B). */

const databases: string[] = [];
let locks = new TestLockManager();

beforeEach(() => {
  locks = installTabCoordination();
});

afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "11",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

const id = (n: number) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;
const SNAPSHOT = (1n << 62n) + 9n;

function newDatabase() {
  const databaseName = `review-804-${crypto.randomUUID()}`;
  databases.push(databaseName);
  return { databaseName, storage: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange) };
}

describe("syncBudget: stop mid initial-snapshot continuation, then resume", () => {
  it("keeps staged pages, sends no page twice and skips none, records no error", async () => {
    const { databaseName, storage } = newDatabase();
    const sent: PlannerSyncRequest[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      sent.push(request);
      const page = request.continuation === null ? 1 : Number(request.continuation.afterTaskId.slice(-2));
      const last = page === 3;
      return jsonResponse(
        body({
          cursor: last ? "9" : "0",
          hasMore: !last,
          continuation: last ? null : { revision: String(SNAPSHOT), afterTaskId: id(page + 1) },
          changes: [
            {
              kind: "upsert",
              revision: "9",
              task: task({ id: id(page), title: `Snapshot ${page}`, revision: "9" })
            }
          ]
        })
      );
    }) as unknown as typeof fetch;
    // The scripted continuation names the *next* page in afterTaskId to keep the script simple.
    const open = (budget?: { maxRequests: number; deadlineMs: number }) =>
      createPlannerReplica({
        ...options(databaseName, { fetch: fetcher, initialTasks: [] }),
        syncLeadership: false,
        syncBudget: budget
      });

    const first = open({ maxRequests: 1, deadlineMs: 30_000 });
    await first.initialize();
    expect(await first.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    let meta = await storage.meta.get(ownerId);
    expect(meta).toMatchObject({ lastError: null, cursor: "0", fullySynced: false });
    expect(meta!.continuation).toEqual({ revision: String(SNAPSHOT), afterTaskId: id(2) });
    expect(meta!.stagedChanges).toHaveLength(1);
    // Staged, not yet visible: an incomplete snapshot is never shown as the planner.
    expect(first.getSnapshot().tasks).toHaveLength(0);
    first.close();

    const second = open({ maxRequests: 1, deadlineMs: 30_000 });
    await second.initialize();
    expect(await second.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    meta = await storage.meta.get(ownerId);
    expect(meta!.stagedChanges).toHaveLength(2);
    expect(meta!.lastError).toBeNull();
    second.close();

    const page = open();
    await page.initialize();
    expect(await page.attemptSync()).toMatchObject({ status: "synced" });
    expect(sent.map(({ continuation }) => continuation?.afterTaskId ?? null)).toEqual([
      null,
      id(2),
      id(3)
    ]);
    expect(page.getSnapshot().tasks.map(({ title }) => title).sort()).toEqual([
      "Snapshot 1",
      "Snapshot 2",
      "Snapshot 3"
    ]);
    expect(await storage.meta.get(ownerId)).toMatchObject({
      cursor: "9",
      continuation: null,
      stagedChanges: [],
      fullySynced: true,
      lastError: null
    });
    expect(await storage.conflicts.count()).toBe(0);
    page.close();
    storage.close();
  });
});

describe("drain concurrency with a tab that opens mid-drain", () => {
  it("still runs a sync after a newly opened tab became leader and drained the queue", async () => {
    const { databaseName, storage } = newDatabase();
    const binding = "a".repeat(64);
    const seed = createPlannerReplica({
      ...options(databaseName, { bootstrap: bootstrap(), initialTasks: [task({ id: id(1) })], cursor: "10" }),
      syncLeadership: false
    });
    await seed.initialize();
    await seed.patch(id(1), { title: "Queued offline" });
    seed.close();
    expect(await storage.outbox.count()).toBe(1);

    const log: string[] = [];
    const ack = (request: PlannerSyncRequest) =>
      jsonResponse(
        body({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "11"
          }))
        })
      );
    const tabFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      log.push(`tab:start:${request.mutations.length}`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      log.push("tab:end");
      return ack(request);
    }) as unknown as typeof fetch;

    let tab: ReturnType<typeof createPlannerReplica> | null = null;
    let tabSync: Promise<unknown> | null = null;
    const workerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") {
        if (!tab) {
          // The user opens Planner while the worker verifies the session.
          tab = createPlannerReplica({
            ...options(databaseName, { fetch: tabFetch, bootstrap: bootstrap() }),
            online: undefined,
            syncLeadership: true
          });
          await tab.initialize();
          tabSync = tab.attemptSync({ reason: "trigger" });
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return jsonResponse({ ownerId });
      }
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      log.push(`worker:start:${request.mutations.length}`);
      return ack(request);
    }) as unknown as typeof fetch;

    const outcome = await drainPlannerOutbox({
      fetch: workerFetch,
      locks: locks as unknown as LockManager,
      databaseName,
      indexedDB,
      IDBKeyRange,
      openChannel: () => ({ postMessage: vi.fn(), close: vi.fn() })
    });
    await tabSync;
    expect(tab!.isSyncLeader).toBe(true);
    // Serialized by the sync lock (no overlap), but the worker still sends a request after the
    // tab, now leading, already uploaded the queue: a pull with nothing pending.
    expect(log).toEqual(["tab:start:1", "tab:end", "worker:start:0"]);
    expect(outcome).toBe("drained");
    expect(await storage.outbox.count()).toBe(0);
    void binding;
    tab!.close();
    storage.close();
  });
});

describe("drain retry after the queue is empty", () => {
  it("asks the browser to fire again when only pulls remain", async () => {
    const { databaseName, storage } = newDatabase();
    const seed = createPlannerReplica({
      ...options(databaseName, { bootstrap: bootstrap(), initialTasks: [task({ id: id(1) })], cursor: "10" }),
      syncLeadership: false
    });
    await seed.initialize();
    await seed.patch(id(1), { title: "Queued offline" });
    seed.close();
    let syncRequests = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") return jsonResponse({ ownerId });
      syncRequests += 1;
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const next = 10 + syncRequests;
      return jsonResponse(
        body({
          cursor: String(next),
          hasMore: true,
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: String(next)
          }))
        })
      );
    }) as unknown as typeof fetch;
    const run = () =>
      drainPlannerOutbox({
        fetch: fetcher,
        locks: locks as unknown as LockManager,
        databaseName,
        indexedDB,
        IDBKeyRange,
        openChannel: () => ({ postMessage: vi.fn(), close: vi.fn() })
      });
    expect(await run()).toBe("retry");
    expect(await storage.outbox.count()).toBe(0);
    // Four of the five requests were pure pulls with nothing pending.
    expect(syncRequests).toBe(5);
    expect(await run()).toBe("idle");
    storage.close();
  });
});

describe("drain in a worker (no window, so no channel) vs a newer build's projection", () => {
  it("resets a projection a newer-build tab upgraded while the drain verified the session", async () => {
    const { TASK_PROJECTION_VERSION } = await import("./planner-replica/storage");
    const { databaseName, storage } = newDatabase();
    const seed = createPlannerReplica({
      ...options(databaseName, { bootstrap: bootstrap(), initialTasks: [task({ id: id(1) })], cursor: "10" }),
      syncLeadership: false
    });
    await seed.initialize();
    await seed.patch(id(1), { title: "Queued offline" });
    seed.close();

    // A service worker has no window: the replica opens no BroadcastChannel there.
    vi.stubGlobal("window", undefined);
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") {
        // Meanwhile a tab of the next build opens and upgrades the stored projection.
        await storage.meta.update(ownerId, {
          taskProjectionVersion: TASK_PROJECTION_VERSION + 1,
          cursor: "42"
        });
        return jsonResponse({ ownerId });
      }
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        body({
          cursor: "43",
          results: request.mutations.map(({ mutationId }) => ({ mutationId, status: "applied", revision: "43" }))
        })
      );
    }) as unknown as typeof fetch;

    const outcome = await drainPlannerOutbox({
      fetch: fetcher,
      locks: locks as unknown as LockManager,
      databaseName,
      indexedDB,
      IDBKeyRange,
      openChannel: () => ({ postMessage: vi.fn(), close: vi.fn() })
    });
    const meta = await storage.meta.get(ownerId);
    // The older worker build replaced the newer build's projection instead of leaving it alone.
    expect(meta!.taskProjectionVersion).toBe(TASK_PROJECTION_VERSION);
    const syncCursors = fetcher.mock.calls
      .filter(([input]) => String(input) === "/api/sync")
      .map(([, init]) => (JSON.parse(String(init?.body)) as PlannerSyncRequest).cursor);
    // ...and re-pulled from scratch rather than from the newer tab's cursor.
    expect(syncCursors[0]).toBeNull();
    expect(outcome).not.toBe("stopped");
    storage.close();
  });
});
