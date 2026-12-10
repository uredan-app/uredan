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

/**
 * ADR 0057 B, from the #813 review: a tab and the Background Sync worker race over one outbox.
 * Nothing is lost and nothing is applied twice.
 */

const databases: string[] = [];
let locks = new TestLockManager();
beforeEach(() => {
  locks = installTabCoordination();
});
afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

const id = (n: number) => `00000000-0000-4000-8000-0000000004${String(n).padStart(2, "0")}`;

/** A server with receipts: a mutation applies once; a re-upload answers `duplicate`. */
function receiptServer() {
  const applied = new Map<string, number>();
  const answer = (request: PlannerSyncRequest) =>
    jsonResponse({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      changes: [],
      cursor: "11",
      continuation: null,
      hasMore: false,
      serverNow: instant,
      entitlement,
      results: request.mutations.map(({ mutationId }) => {
        const seen = applied.has(mutationId);
        applied.set(mutationId, (applied.get(mutationId) ?? 0) + (seen ? 0 : 1));
        return { mutationId, status: seen ? "duplicate" : "applied", revision: "11" };
      })
    });
  return { applied, answer };
}

describe("tab vs worker race (#813)", () => {
  it("a worker request that times out after the server applied it is re-sent by the tab as a duplicate, and a change queued mid-drain survives", async () => {
    const databaseName = `review-813-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    const seed = createPlannerReplica({
      ...options(databaseName, {
        bootstrap: bootstrap(),
        initialTasks: [task({ id: id(1) }), task({ id: id(2) }), task({ id: id(3) })],
        cursor: "10"
      }),
      syncLeadership: false
    });
    await seed.initialize();
    await seed.patch(id(1), { title: "One" });
    await seed.patch(id(2), { title: "Two" });
    seed.close();

    const server = receiptServer();
    let offset = 0;
    let tab: ReturnType<typeof createPlannerReplica> | null = null;
    // The tab queues a sync of its own, which takes the sync lock once the drain lets go. Its
    // requests wait until the test has checked what the drain left in the outbox.
    let releaseTab = () => {};
    const tabReleased = new Promise<void>((resolve) => {
      releaseTab = resolve;
    });
    const tabFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await tabReleased;
      return server.answer(JSON.parse(String(init?.body)) as PlannerSyncRequest);
    }) as unknown as typeof fetch;
    const workerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") {
        offset = 60_000; // the deadline has passed: the first request still goes, with a short abort
        return jsonResponse({ ownerId });
      }
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      server.answer(request); // the server applies the batch...
      // ...then the user opens Planner and edits while the response hangs.
      tab = createPlannerReplica({
        ...options(databaseName, { fetch: tabFetch, bootstrap: bootstrap() }),
        online: undefined,
        syncLeadership: true
      });
      await tab.initialize();
      await tab.patch(id(3), { title: "Three, queued mid-drain" });
      return await new Promise<Response>((_resolve, reject) => {
        const fail = () => reject(new DOMException("aborted", "AbortError"));
        if (init?.signal?.aborted) fail();
        else init?.signal?.addEventListener("abort", fail);
      });
    }) as unknown as typeof fetch;

    const outcome = await drainPlannerOutbox({
      fetch: workerFetch,
      locks: locks as unknown as LockManager,
      databaseName,
      indexedDB,
      IDBKeyRange,
      now: () => performance.now() + offset,
      // The abort timer starts before the replica records the upload attempt in IndexedDB. A
      // shorter timeout can fire before the request is sent, and the scenario never happens.
      requestTimeoutMs: 1_000,
      openChannel: () => ({ postMessage: vi.fn(), close: vi.fn() })
    });
    expect(outcome).toBe("retry");
    expect(tab, "the worker's request reached the server").not.toBeNull();
    // Nothing was dropped by the aborted run, including the change queued during it.
    expect(await storage.outbox.count()).toBe(3);

    releaseTab();
    await tab!.attemptSync({ explicit: true });
    expect(await storage.outbox.count()).toBe(0);
    expect([...server.applied.values()]).toEqual([1, 1, 1]);
    const uploads = (tabFetch as unknown as ReturnType<typeof vi.fn>).mock.calls.flatMap(
      ([, init]) => (JSON.parse(String((init as RequestInit).body)) as PlannerSyncRequest).mutations
    );
    expect(uploads).toHaveLength(3);
    tab!.close();
    storage.close();
  });
});
