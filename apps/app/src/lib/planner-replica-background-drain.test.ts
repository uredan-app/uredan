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
import { PLANNER_SYNC_BATCH_LIMIT, PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import {
  drainPlannerOutbox,
  PLANNER_BACKGROUND_DRAIN_DEADLINE_MS,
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
  `00000000-0000-4000-8000-${(0x200 + index).toString(16).padStart(12, "0")}`;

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
    // Verified once (the drain's replica does not activate again), then one upload.
    expect(remote.requests.map(({ url }) => url)).toEqual(["/api/sync/session", "/api/sync"]);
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
    // One change more than five full batches.
    const { databaseName, storage } = await closedTab(
      PLANNER_SYNC_BATCH_LIMIT * PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS + 1
    );
    let cursor = 10;
    const endless = server({
      sync: ({ body }) => {
        cursor += 1;
        return jsonResponse(
          syncBody({
            cursor: String(cursor),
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
    expect(await storage.outbox.count()).toBe(1);
    expect(run.channel.postMessage).toHaveBeenCalledWith({ kind: "changed", requestSync: false });
    storage.close();
  });

  it("stops after a deadline that counts the time before the first request", async () => {
    const { databaseName, storage } = await closedTab(PLANNER_SYNC_BATCH_LIMIT * 3);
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

/** A request that never answers, and rejects like `fetch` once its signal aborts. */
function hangUntilAborted(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const abort = () => reject(new DOMException("The request was aborted.", "AbortError"));
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort);
  });
}

describe("Background Sync drain hardening (ADR 0057 B, #804 review)", () => {
  it("holds the sync lock for the whole run and yields to a tab that starts leading", async () => {
    const { databaseName, storage } = await closedTab();
    const log: string[] = [];
    const tabFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      log.push(`tab:start:${request.mutations.length}`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      log.push("tab:end");
      return acknowledge({ url: "/api/sync", body: request });
    }) as unknown as typeof fetch;

    let tab: ReturnType<typeof createPlannerReplica> | null = null;
    let tabSync: Promise<unknown> | null = null;
    const session = async () => {
      // The user opens Planner while the drain verifies the session.
      tab = createPlannerReplica({
        ...options(databaseName, { fetch: tabFetch, bootstrap: bootstrap() }),
        online: undefined,
        syncLeadership: true
      });
      await tab.initialize();
      tabSync = tab.attemptSync({ reason: "trigger" });
      // The tab leads, and its first sync waits for the sync lock the drain holds.
      await vi.waitFor(() =>
        expect(locks.waiting(syncLockName(`${databaseName}:${ownerId}`))).toBe(1)
      );
      expect(tab.isSyncLeader).toBe(true);
      expect(log).toEqual([]);
      return jsonResponse({ ownerId });
    };
    const worker = server({
      session,
      sync: ({ body }) => {
        log.push(`worker:start:${(body as PlannerSyncRequest).mutations.length}`);
        return acknowledge({ url: "/api/sync", body });
      }
    });

    const { outcome } = drain(databaseName, worker.fetch);
    // The tab leads now: the drain stops before its first request, and asks to run again later.
    expect(await outcome).toBe("busy");
    await tabSync;
    expect(tab!.isSyncLeader).toBe(true);
    expect(log).toEqual(["tab:start:1", "tab:end"]);
    expect(worker.syncRequests()).toHaveLength(0);
    expect(await storage.outbox.count()).toBe(0);
    tab!.close();
    storage.close();
  });

  it("verifies the session once and never writes an activation marker", async () => {
    const { databaseName, storage } = await closedTab();
    const worker = server({
      session: async () => {
        // No activation is in progress while the drain waits for the server.
        expect(await storage.meta.get(SESSION_ACTIVATION_META_KEY)).toBeUndefined();
        return jsonResponse({ ownerId });
      }
    });
    expect(await drain(databaseName, worker.fetch).outcome).toBe("drained");
    expect(worker.requests.filter(({ url }) => url === "/api/sync/session")).toHaveLength(1);
    expect(await storage.meta.get(SESSION_ACTIVATION_META_KEY)).toBeUndefined();
    storage.close();
  });

  it("aborts a hung request and releases the sync lock", async () => {
    const { databaseName, storage } = await closedTab();
    let time = 0;
    const hung = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") {
        // Verifying took the whole deadline: the one request the run may still send gets only
        // the minimum time before it is aborted.
        time = PLANNER_BACKGROUND_DRAIN_DEADLINE_MS;
        return jsonResponse({ ownerId });
      }
      return await hangUntilAborted(init?.signal);
    }) as unknown as typeof fetch;
    const { outcome } = drain(databaseName, hung, { now: () => time, requestTimeoutMs: 20 });
    expect(await outcome).toBe("retry");
    expect(locks.isHeld(syncLockName(`${databaseName}:${ownerId}`))).toBe(false);
    // The change stays queued for the next run.
    expect(await storage.outbox.count()).toBe(1);
    storage.close();
  });

  it("aborts a hung session check", async () => {
    const { databaseName, storage } = await closedTab();
    const hung = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => await hangUntilAborted(init?.signal)
    ) as unknown as typeof fetch;
    expect(await drain(databaseName, hung, { requestTimeoutMs: 20 }).outcome).toBe("retry");
    expect(locks.isHeld(syncLockName(`${databaseName}:${ownerId}`))).toBe(false);
    storage.close();
  });

  it("stops once nothing is uploadable instead of pulling the rest", async () => {
    const { databaseName, storage } = await closedTab();
    let syncRequests = 0;
    const worker = server({
      sync: ({ body }) => {
        syncRequests += 1;
        const revision = String(10 + syncRequests);
        return jsonResponse(
          syncBody({
            cursor: revision,
            // The server has more to send, but nothing is left to upload.
            hasMore: true,
            results: (body as PlannerSyncRequest).mutations.map(({ mutationId }) => ({
              mutationId,
              status: "applied",
              revision
            }))
          })
        );
      }
    });
    expect(await drain(databaseName, worker.fetch).outcome).toBe("drained");
    expect(syncRequests).toBe(1);
    expect(await storage.outbox.count()).toBe(0);
    expect(await drain(databaseName, worker.fetch).outcome).toBe("idle");
    expect(syncRequests).toBe(1);
    storage.close();
  });

  it("leaves a projection a newer-build tab upgraded during the drain alone", async () => {
    const { databaseName, storage } = await closedTab();
    // A service worker has no window: the replica opens no BroadcastChannel there.
    vi.stubGlobal("window", undefined);
    const worker = server({
      session: async () => {
        // Meanwhile a tab of the next build opens and upgrades the stored projection.
        await storage.meta.update(ownerId, {
          taskProjectionVersion: TASK_PROJECTION_VERSION + 1,
          cursor: "42"
        });
        return jsonResponse({ ownerId });
      }
    });
    try {
      expect(await drain(databaseName, worker.fetch).outcome).toBe("stopped");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await storage.meta.get(ownerId)).toMatchObject({
      taskProjectionVersion: TASK_PROJECTION_VERSION + 1,
      cursor: "42"
    });
    expect(worker.syncRequests()).toHaveLength(0);
    expect(await storage.outbox.count()).toBe(1);
    storage.close();
  });
  it("pulls the rest of an initial snapshot only for a change waiting behind it", async () => {
    const databaseName = `replica-drain-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    const snapshotRevision = String((1n << 62n) + 9n);
    const sent: PlannerSyncRequest[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      sent.push(request);
      const results = request.mutations.map(({ mutationId }) => ({
        mutationId,
        status: "applied",
        revision: "9"
      }));
      if (request.cursor === "9") return jsonResponse(syncBody({ cursor: "9", results }));
      // Each scripted continuation names the page it asks for.
      const page =
        request.continuation === null ? 1 : Number(request.continuation.afterTaskId.slice(-2));
      const last = page === 3;
      return jsonResponse(
        syncBody({
          cursor: last ? "9" : "0",
          hasMore: !last,
          continuation: last ? null : { revision: snapshotRevision, afterTaskId: taskId(page + 1) },
          results,
          changes: [
            {
              kind: "upsert",
              revision: "9",
              task: task({ id: taskId(page), title: `Snapshot ${page}`, revision: "9" })
            }
          ]
        })
      );
    }) as unknown as typeof fetch;
    const budgeted = { maxRequests: 1, deadlineMs: 30_000, uploadsOnly: true };
    const open = (budget?: typeof budgeted) =>
      createPlannerReplica({
        ...options(databaseName, { fetch: fetcher, initialTasks: [] }),
        syncLeadership: false,
        syncBudget: budget
      });
    const created = (index: number) => ({
      id: taskId(50 + index),
      title: `Queued offline ${index}`,
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });

    const first = open(budgeted);
    await first.initialize();
    await first.create(created(1));
    expect(await first.attemptBudgetedSync()).toMatchObject({
      status: "incomplete",
      reason: "budget"
    });
    expect(await storage.meta.get(ownerId)).toMatchObject({
      lastError: null,
      cursor: "0",
      fullySynced: false,
      continuation: { revision: snapshotRevision, afterTaskId: taskId(2) }
    });
    // The upload went out with the first page; with nothing left, an upload-only run sends none.
    expect(await first.attemptBudgetedSync()).toMatchObject({ status: "synced" });
    expect(sent).toHaveLength(1);
    // A change made now waits until the snapshot completes, so a run pulls one more page for it.
    await first.create(created(2));
    first.close();

    const second = open(budgeted);
    await second.initialize();
    expect(await second.attemptBudgetedSync()).toMatchObject({ status: "incomplete" });
    const meta = await storage.meta.get(ownerId);
    expect(meta!.stagedChanges).toHaveLength(2);
    expect(meta!.lastError).toBeNull();
    second.close();

    const page = open();
    await page.initialize();
    expect(await page.attemptSync()).toMatchObject({ status: "synced" });
    // No page twice and none skipped; the waiting change uploads once the snapshot completes.
    expect(
      sent.map(({ continuation, mutations }) => [
        continuation?.afterTaskId ?? null,
        mutations.length
      ])
    ).toEqual([
      [null, 1],
      [taskId(2), 0],
      [taskId(3), 0],
      [null, 1]
    ]);
    expect(page.getSnapshot().tasks.map(({ title }) => title)).toEqual(
      expect.arrayContaining(["Snapshot 1", "Snapshot 2", "Snapshot 3"])
    );
    expect(await storage.meta.get(ownerId)).toMatchObject({
      cursor: "9",
      continuation: null,
      stagedChanges: [],
      fullySynced: true,
      lastError: null
    });
    expect(await storage.outbox.count()).toBe(0);
    expect(await storage.conflicts.count()).toBe(0);
    page.close();
    storage.close();
  });
});

describe("a file waiting to upload (ADR 0056, Gating)", () => {
  /** A queued `add-attachment` whose file has not uploaded yet, so its `pathname` is null. */
  function heldAdd(index: number) {
    const mutationId = `30000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    return {
      ownerId,
      mutationId,
      taskId: taskId(0),
      entityKey: `task:${taskId(0)}`,
      sequenceKey: `zz-${mutationId}`,
      createdAt: instant,
      attempts: 0,
      mutation: {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "add-attachment" as const,
        mutationId,
        clientId: "40000000-0000-4000-8000-000000000001",
        clientSequence: "99",
        taskId: taskId(0),
        baseRevision: "1",
        attachmentId: `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        filename: "brief.pdf",
        contentType: "application/pdf",
        sizeBytes: 13,
        sha256: "0".repeat(64),
        pathname: null
      }
    };
  }

  it("leaves a held add to a tab, and uploads the changes beside it", async () => {
    const alone = await closedTab(0);
    await alone.storage.outbox.put(heldAdd(1));
    const idle = server();
    expect(await drain(alone.databaseName, idle.fetch).outcome).toBe("needs-owner");
    // Nothing it could upload: not even the session is verified.
    expect(idle.requests).toEqual([]);
    alone.storage.close();

    const beside = await closedTab(1);
    await beside.storage.outbox.put(heldAdd(2));
    const remote = server();
    expect(await drain(beside.databaseName, remote.fetch).outcome).toBe("needs-owner");
    const sent = remote
      .syncRequests()
      .flatMap(({ body }) => (body as PlannerSyncRequest).mutations.map(({ kind }) => kind));
    expect(sent).toEqual(["patch"]);
    expect((await beside.storage.outbox.toArray()).map(({ mutation }) => mutation.kind)).toEqual([
      "add-attachment"
    ]);
    beside.storage.close();
  });
});
