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
import {
  drainPlannerOutbox,
  PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS
} from "./planner-replica/background-drain";
import {
  ACTIVE_REPLICA_META_KEY,
  ReplicaDatabase,
  replicaChannelName,
  SESSION_ACTIVATION_META_KEY,
  syncLockName,
  TASK_PROJECTION_VERSION
} from "./planner-replica/storage";
import { syncLeaderLockName, syncLeaderSessionKey } from "./planner-replica/sync-leader";

/**
 * The Background Sync drain (ADR 0057 B) against a real replica database: each guard ends the
 * run before any request or write, and a run uploads through the same sync engine a tab uses.
 */

const binding = "a".repeat(64);

type Route = (request: { url: string; body: unknown }) => Response | Promise<Response>;

function syncBody(values: Record<string, unknown> = {}) {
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

/** Acknowledges every upload. */
const acknowledge: Route = ({ body }) =>
  jsonResponse(
    syncBody({
      results: (body as PlannerSyncRequest).mutations.map(({ mutationId }) => ({
        mutationId,
        status: "applied",
        revision: "11"
      }))
    })
  );

function server({
  session = () => jsonResponse({ ownerId }),
  sync = acknowledge
}: { session?: Route; sync?: Route } = {}) {
  const requests: { url: string; body: unknown }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(input), body: JSON.parse(String(init?.body ?? "null")) };
    requests.push(request);
    return request.url === "/api/sync/session" ? session(request) : sync(request);
  });
  return {
    fetch: fetcher as typeof fetch,
    requests,
    syncRequests: () => requests.filter(({ url }) => url === "/api/sync")
  };
}

const databases: string[] = [];
let locks = new TestLockManager();

beforeEach(() => {
  locks = installTabCoordination();
});

afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

const taskId = (index: number) =>
  `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`;

/** A tab that activated a live session, queued `changes` edits, and closed. */
async function closedTab(changes = 1) {
  const databaseName = `replica-drain-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const tasks = Array.from({ length: Math.max(changes, 1) }, (_, index) =>
    task({ id: taskId(index) })
  );
  const tab = createPlannerReplica({
    ...options(databaseName, { bootstrap: bootstrap(), initialTasks: tasks, cursor: "10" }),
    syncLeadership: false
  });
  await tab.initialize();
  for (const { id } of tasks.slice(0, changes)) await tab.patch(id, { title: `Edited ${id}` });
  tab.close();
  return { databaseName, storage: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange) };
}

function drain(databaseName: string, fetcher: typeof fetch, extra = {}) {
  const channel = { postMessage: vi.fn(), close: vi.fn() };
  const openChannel = vi.fn(() => channel);
  const outcome = drainPlannerOutbox({
    fetch: fetcher,
    locks: locks as unknown as LockManager,
    databaseName,
    indexedDB,
    IDBKeyRange,
    openChannel,
    ...extra
  });
  return { outcome, channel, openChannel };
}

describe("Background Sync drain (ADR 0057 B)", () => {
  it("uploads queued changes through the sync engine, then tells open tabs to reread", async () => {
    const { databaseName, storage } = await closedTab(2);
    const remote = server();
    const run = drain(databaseName, remote.fetch);
    expect(await run.outcome).toBe("drained");
    // Verified before the replica's own activation, then one upload.
    expect(remote.requests.map(({ url }) => url)).toEqual([
      "/api/sync/session",
      "/api/sync/session",
      "/api/sync"
    ]);
    expect(remote.requests[0]!.body).toEqual({ scopeToken: binding });
    expect((remote.syncRequests()[0]!.body as PlannerSyncRequest).mutations).toHaveLength(2);
    expect(await storage.outbox.count()).toBe(0);
    expect(await storage.meta.get(ownerId)).toMatchObject({ cursor: "11", lastError: null });
    expect(run.openChannel).toHaveBeenCalledWith(replicaChannelName(databaseName, ownerId));
    expect(run.channel.postMessage).toHaveBeenCalledWith({ kind: "changed", requestSync: false });
    expect(run.channel.close).toHaveBeenCalled();
    storage.close();
  });

  it("does nothing when nothing is queued or no live session is active", async () => {
    const empty = await closedTab(0);
    const remote = server();
    expect(await drain(empty.databaseName, remote.fetch).outcome).toBe("idle");
    empty.storage.close();

    // Signed out, or a mock session: no session binding to sync with.
    const signedOut = await closedTab();
    await signedOut.storage.meta.delete(ACTIVE_REPLICA_META_KEY);
    expect(await drain(signedOut.databaseName, remote.fetch).outcome).toBe("idle");
    expect(remote.requests).toHaveLength(0);
    signedOut.storage.close();
  });

  it("stops at the session-ending fence, a switched session, or an unfinished activation", async () => {
    const remote = server();
    const ending = await closedTab();
    await ending.storage.meta.update(ownerId, { sessionEnding: true });
    expect(await drain(ending.databaseName, remote.fetch).outcome).toBe("stopped");
    ending.storage.close();

    const switched = await closedTab();
    await switched.storage.meta.update(ACTIVE_REPLICA_META_KEY, {
      activeSessionBinding: "b".repeat(64)
    });
    expect(await drain(switched.databaseName, remote.fetch).outcome).toBe("stopped");
    switched.storage.close();

    for (const activationState of ["pending", "failed", "cancelled"] as const) {
      const activating = await closedTab();
      await activating.storage.meta.put({
        ownerId: SESSION_ACTIVATION_META_KEY,
        activationState
      } as never);
      expect(await drain(activating.databaseName, remote.fetch).outcome).toBe("stopped");
      expect(await activating.storage.outbox.count()).toBe(1);
      activating.storage.close();
    }
    expect(remote.requests).toHaveLength(0);
  });

  it("leaves a projection another build stored alone", async () => {
    const remote = server();
    for (const version of [TASK_PROJECTION_VERSION + 1, TASK_PROJECTION_VERSION - 1]) {
      const { databaseName, storage } = await closedTab();
      await storage.meta.update(ownerId, { taskProjectionVersion: version });
      expect(await drain(databaseName, remote.fetch).outcome).toBe("stopped");
      expect(await storage.meta.get(ownerId)).toMatchObject({
        taskProjectionVersion: version,
        cursor: "10"
      });
      storage.close();
    }
    expect(remote.requests).toHaveLength(0);
  });

  it("stays out of the way while a tab leads or syncs", async () => {
    const { databaseName, storage } = await closedTab();
    const remote = server();
    const coordinationKey = `${databaseName}:${ownerId}`;
    const leader = syncLeaderLockName(coordinationKey, await syncLeaderSessionKey(binding));
    for (const name of [leader, syncLockName(coordinationKey)]) {
      let release = () => {};
      const held = locks.request(name, () => new Promise<void>((done) => (release = done)));
      expect(await drain(databaseName, remote.fetch).outcome).toBe("busy");
      release();
      await held;
    }
    expect(remote.requests).toHaveLength(0);
    // Without Web Locks it cannot coordinate with tabs, so it does not run.
    expect(await drain(databaseName, remote.fetch, { locks: null }).outcome).toBe("stopped");
    expect(await storage.outbox.count()).toBe(1);
    storage.close();
  });

  it("stops without recording anything when the server rejects the session", async () => {
    const rejections = [
      () => new Response(null, { status: 401 }),
      () => new Response(null, { status: 403 }),
      () => new Response(null, { status: 409 }),
      () => jsonResponse({ ownerId: "owner-two" })
    ];
    for (const session of rejections) {
      const { databaseName, storage } = await closedTab();
      const remote = server({ session });
      expect(await drain(databaseName, remote.fetch).outcome).toBe("stopped");
      expect(remote.requests.map(({ url }) => url)).toEqual(["/api/sync/session"]);
      // No failed activation: the next tab verifies again and decides.
      expect(await storage.meta.get(SESSION_ACTIVATION_META_KEY)).toBeUndefined();
      expect(await storage.meta.get(ACTIVE_REPLICA_META_KEY)).toMatchObject({
        activeOwnerId: ownerId,
        activeSessionBinding: binding
      });
      expect(await storage.outbox.count()).toBe(1);
      storage.close();
    }
  });

  it("asks the browser to retry when the server cannot be reached or is busy", async () => {
    const unreachable = [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => new Response(null, { status: 503 }),
      () => new Response(null, { status: 429 })
    ];
    for (const session of unreachable) {
      const { databaseName, storage } = await closedTab();
      expect(await drain(databaseName, server({ session }).fetch).outcome).toBe("retry");
      expect(await storage.outbox.count()).toBe(1);
      storage.close();
    }

    const { databaseName, storage } = await closedTab();
    const busy = server({ sync: () => new Response(null, { status: 503 }) });
    expect(await drain(databaseName, busy.fetch).outcome).toBe("retry");
    expect(busy.syncRequests()).toHaveLength(1);
    expect(await storage.outbox.count()).toBe(1);
    storage.close();
  });

  it("stops after five requests and asks the browser to run again", async () => {
    const { databaseName, storage } = await closedTab();
    let cursor = 10;
    const endless = server({
      sync: ({ body }) => {
        cursor += 1;
        return jsonResponse(
          syncBody({
            cursor: String(cursor),
            hasMore: true,
            results: (body as PlannerSyncRequest).mutations.map(({ mutationId }) => ({
              mutationId,
              status: "applied",
              revision: String(cursor)
            }))
          })
        );
      }
    });
    const run = drain(databaseName, endless.fetch);
    expect(await run.outcome).toBe("retry");
    expect(endless.syncRequests()).toHaveLength(PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS);
    expect(await storage.meta.get(ownerId)).toMatchObject({ cursor: "15", lastError: null });
    expect(run.channel.postMessage).toHaveBeenCalledWith({ kind: "changed", requestSync: false });
    storage.close();
  });

  it("stops after a deadline that counts the time before the first request", async () => {
    const { databaseName, storage } = await closedTab();
    let now = 0;
    let verifications = 0;
    const slow = server({
      session: () => {
        verifications += 1;
        if (verifications === 1) now += 20_000;
        return jsonResponse({ ownerId });
      },
      sync: ({ body }) => {
        now += 6_000;
        return jsonResponse(
          syncBody({
            hasMore: true,
            results: (body as PlannerSyncRequest).mutations.map(({ mutationId }) => ({
              mutationId,
              status: "applied",
              revision: "11"
            }))
          })
        );
      }
    });
    expect(await drain(databaseName, slow.fetch, { now: () => now }).outcome).toBe("retry");
    // Twenty of the thirty seconds went to verification: requests start at 0 and 6 seconds of
    // the remaining ten, and none at 12. Without counting it, five would start.
    expect(slow.syncRequests()).toHaveLength(2);
    storage.close();
  });

  it("stops when the server rejects the upload, and leaves conflicts to the owner", async () => {
    const rejected = await closedTab();
    const unauthorized = server({ sync: () => new Response(null, { status: 401 }) });
    expect(await drain(rejected.databaseName, unauthorized.fetch).outcome).toBe("stopped");
    rejected.storage.close();

    const conflicted = await closedTab();
    const conflict = server({
      sync: ({ body }) =>
        jsonResponse(
          syncBody({
            results: (body as PlannerSyncRequest).mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: ["title"],
              serverTask: task({ id: taskId(0), title: "Theirs", revision: "11" })
            }))
          })
        )
    });
    expect(await drain(conflicted.databaseName, conflict.fetch).outcome).toBe("needs-owner");
    expect(await conflicted.storage.conflicts.count()).toBe(1);
    conflicted.storage.close();
  });
});
