import { afterEach, beforeEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  IDBKeyRange,
  indexedDB,
  expect,
  instant,
  it,
  jsonResponse,
  options,
  ownerId,
  positionKeyFromLegacySortKey,
  response,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { placementRetryIndex } from "./planner-replica/replica";
import { ReplicaDatabase } from "./planner-replica/storage";
import { retryAfterMilliseconds } from "./planner-replica/sync-errors";
import {
  getPlannerSyncUpdateState,
  resetPlannerSyncUpdateStateForTests
} from "./planner-sync-update";

/**
 * LF-41 fault injection: each test drives the real browser replica against a
 * scripted `/api/sync` transport that fails in one specific way.
 */
const otherTaskId = "00000000-0000-4000-8000-000000000002";
const thirdTaskId = "00000000-0000-4000-8000-000000000003";

type ScriptedRequest = {
  body: PlannerSyncRequest;
  headers: Record<string, string>;
};

function httpResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function scriptedFetch(script: (request: ScriptedRequest, call: number) => Response) {
  const requests: ScriptedRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      body: JSON.parse(String(init?.body)) as PlannerSyncRequest,
      headers: { ...(init?.headers as Record<string, string>) }
    };
    requests.push(request);
    return script(request, requests.length);
  });
  return { fetch: fetcher as typeof fetch, requests };
}

type ScheduledWakeUp = {
  callback: () => void;
  delayMs: number;
  cancelled: boolean;
  fired: boolean;
};

/** Wall clock, monotonic clock, and wake-up scheduler under test control. */
function testClocks(start = instant) {
  let wall = Date.parse(start);
  let monotonic = 0;
  const wakeUps: ScheduledWakeUp[] = [];
  return {
    now: () => new Date(wall),
    monotonicNow: () => monotonic,
    scheduleWakeUp: (callback: () => void, delayMs: number) => {
      const wakeUp: ScheduledWakeUp = {
        callback: () => {
          wakeUp.fired = true;
          callback();
        },
        delayMs,
        cancelled: false,
        fired: false
      };
      wakeUps.push(wakeUp);
      return () => {
        wakeUp.cancelled = true;
      };
    },
    wakeUps,
    pendingWakeUps: () => wakeUps.filter(({ cancelled, fired }) => !cancelled && !fired),
    advance(milliseconds: number) {
      wall += milliseconds;
      monotonic += milliseconds;
    },
    /** A device clock change: wall time moves, elapsed time does not. */
    jumpWallClock(milliseconds: number) {
      wall += milliseconds;
    }
  };
}

function appliedResults(request: PlannerSyncRequest, revision = "2") {
  return request.mutations.map((mutation) => ({
    mutationId: mutation.mutationId,
    status: "applied" as const,
    revision
  }));
}

describe("planner sync fault injection", () => {
  beforeEach(() => resetPlannerSyncUpdateStateForTests());
  afterEach(() => resetPlannerSyncUpdateStateForTests());

  it("settles a poison mutation as needs-attention while valid neighbours apply", async () => {
    const transport = scriptedFetch(({ body }) =>
      jsonResponse(
        response({
          results: body.mutations.map((mutation, index) =>
            index === 1
              ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
              : { mutationId: mutation.mutationId, status: "applied", revision: "2" }
          ),
          cursor: "2"
        })
      )
    );
    const replica = createPlannerReplica(
      options(`replica-poison-${crypto.randomUUID()}`, {
        initialTasks: [
          task(),
          task({ id: otherTaskId, title: "Second" }),
          task({ id: thirdTaskId, title: "Third" })
        ],
        fetch: transport.fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "First changed" });
    await replica.patch(otherTaskId, { title: "Poison" });
    await replica.patch(thirdTaskId, { title: "Third changed" });

    await replica.sync();

    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]!.body.mutations).toHaveLength(3);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      syncError: null,
      conflicts: [{ taskId: otherTaskId, status: "rejected", reason: "invalid" }]
    });
    expect(replica.getSnapshot().tasks.map(({ title }) => title)).toEqual(
      expect.arrayContaining(["First changed", "Third changed"])
    );
    await replica.purge();
    replica.close();
  });

  it("uploads a stored mutation this build cannot parse instead of throwing locally", async () => {
    const databaseName = `replica-local-poison-${crypto.randomUUID()}`;
    const transport = scriptedFetch(({ body }) =>
      jsonResponse(
        response({
          results: body.mutations.map((mutation) =>
            mutation.kind === "patch" && "values" in mutation && mutation.values.title === ""
              ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
              : { mutationId: mutation.mutationId, status: "applied", revision: "2" }
          ),
          cursor: "2"
        })
      )
    );
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task(), task({ id: otherTaskId, title: "Second" })],
        fetch: transport.fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Stored by an older build" });
    await replica.patch(otherTaskId, { title: "Valid neighbour" });
    // Simulate intent written by an older build that this build's schema now refuses.
    const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    const [stale] = (await storage.outbox.toArray()).filter(({ taskId }) => taskId === task().id);
    await storage.outbox.put({
      ...stale!,
      mutation: { ...stale!.mutation, values: { title: "" } } as typeof stale.mutation
    });
    storage.close();

    await replica.sync();

    expect(transport.requests[0]!.body.mutations).toEqual([
      expect.objectContaining({ values: { title: "" } }),
      expect.objectContaining({ values: { title: "Valid neighbour" } })
    ]);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      syncError: null,
      conflicts: [{ taskId: task().id, reason: "invalid" }]
    });
    await replica.purge();
    replica.close();
  });

  it("isolates and highlights a poison mutation when an older server refuses the whole batch", async () => {
    let poisonId: string | null = null;
    const transport = scriptedFetch(({ body }) => {
      if (body.mutations.some(({ mutationId }) => mutationId === poisonId)) {
        return httpResponse(400, { error: "The request was not valid." });
      }
      return jsonResponse(response({ results: appliedResults(body), cursor: "2" }));
    });
    const replica = createPlannerReplica(
      options(`replica-old-server-poison-${crypto.randomUUID()}`, {
        initialTasks: [task(), task({ id: otherTaskId, title: "Second" })],
        fetch: transport.fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Valid first" });
    await replica.patch(otherTaskId, { title: "Rejected by the old server" });
    poisonId = replica.getSnapshot().queuedChanges[1]!.mutationId;

    await expect(replica.sync()).rejects.toMatchObject({
      name: "PlannerSyncRejectedError",
      status: 400,
      mutationId: poisonId
    });

    // Whole batch, then one by one: the valid change applies before the poison stops.
    expect(transport.requests.map(({ body }) => body.mutations.length)).toEqual([2, 1, 1]);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      phase: "error",
      queuedChanges: [{ mutationId: poisonId, failed: true }]
    });
    await replica.purge();
    replica.close();
  });

  it("resets an unknown cursor, keeps queued work and conflicts, and rebuilds from a snapshot", async () => {
    const transport = scriptedFetch(({ body }, call) => {
      if (call === 1) {
        return jsonResponse(
          response({
            results: [
              { mutationId: body.mutations[0]!.mutationId, status: "rejected", reason: "read-only" }
            ],
            cursor: "5"
          })
        );
      }
      if (call === 2) {
        return httpResponse(409, {
          error: "The synchronization cursor is not valid for this planner.",
          code: "cursor-reset"
        });
      }
      return jsonResponse(
        response({
          results: appliedResults(body, "3"),
          // The restored history no longer has the second task.
          changes: [{ kind: "upsert", revision: "3", task: task({ revision: "3" }) }],
          cursor: "3"
        })
      );
    });
    const replica = createPlannerReplica(
      options(`replica-cursor-reset-${crypto.randomUUID()}`, {
        cursor: "1",
        initialTasks: [task(), task({ id: otherTaskId, title: "Gone after restore" })],
        fetch: transport.fetch
      })
    );
    await replica.initialize();
    await replica.patch(otherTaskId, { title: "Rejected earlier" });
    await replica.sync();
    expect(replica.getSnapshot().conflicts).toHaveLength(1);

    await replica.patch(task().id, { notes: "Queued before the restore" });
    await replica.sync();

    expect(transport.requests.map(({ body }) => body.cursor)).toEqual(["1", "5", null]);
    // The queued mutation survives the reset and is uploaded against the fresh snapshot.
    expect(transport.requests[2]!.body.mutations).toEqual([
      expect.objectContaining({ kind: "patch", values: { notes: "Queued before the restore" } })
    ]);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      syncError: null,
      conflicts: [{ taskId: otherTaskId, reason: "read-only" }]
    });
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).toEqual([task().id]);
    await replica.purge();
    replica.close();
  });

  it("ignores unknown fields and degrades unknown presentation values to safe fallbacks", async () => {
    const serverTask = {
      ...task({ title: "From a newer server", revision: "2" }),
      futureField: { nested: true },
      origin: { kind: "slack", permalink: "https://example.slack.com/archives/1" },
      workSessions: [
        {
          id: "00000000-0000-4000-8000-000000000301",
          taskId: task().id,
          provider: "codex",
          clientName: "Codex",
          role: "worker",
          status: "paused-by-provider",
          referenceId: null,
          referenceUrl: null,
          version: 1,
          startedAt: instant,
          updatedAt: instant,
          finishedAt: null
        }
      ]
    };
    const transport = scriptedFetch(() =>
      jsonResponse({
        ...response({ cursor: "2" }),
        changes: [{ kind: "upsert", revision: "2", task: serverTask, explanation: "new" }],
        entitlement: { state: "grace_period", canWrite: true, writeEndsAt: null },
        serverHints: { pollAfterMs: 5_000 }
      })
    );
    const replica = createPlannerReplica(
      options(`replica-unknown-fields-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch
      })
    );
    await replica.initialize();

    await replica.sync();

    const [synced] = replica.getSnapshot().syncTasks;
    expect(synced).toMatchObject({ title: "From a newer server", origin: null, workSessions: [] });
    expect(synced).not.toHaveProperty("futureField");
    expect(replica.getSnapshot()).toMatchObject({
      syncError: null,
      entitlement: { state: "active", canWrite: true }
    });
    expect(getPlannerSyncUpdateState()).toBe("available");
    expect(transport.requests[0]!.headers["x-uredan-sync-client"]).toBe("3");
    await replica.purge();
    replica.close();
  });

  it.each([
    {
      label: "an unknown change kind",
      body: {
        ...response({ cursor: "9" }),
        changes: [{ kind: "merge", revision: "9", taskIds: [] }]
      }
    },
    {
      label: "an unknown result status",
      body: response({ cursor: "9" }),
      resultStatus: "postponed"
    },
    {
      label: "a newer schema version",
      body: { ...response({ cursor: "9" }), schemaVersion: 2 }
    }
  ])(
    "keeps the queue and asks for a reload on $label",
    async ({ body, resultStatus }: { body: unknown; resultStatus?: string }) => {
      const transport = scriptedFetch(({ body: request }) =>
        jsonResponse(
          resultStatus
            ? {
                ...(body as object),
                results: request.mutations.map(({ mutationId }) => ({
                  mutationId,
                  status: resultStatus
                }))
              }
            : body
        )
      );
      const replica = createPlannerReplica(
        options(`replica-incompatible-${crypto.randomUUID()}`, {
          initialTasks: [task()],
          fetch: transport.fetch
        })
      );
      await replica.initialize();
      await replica.patch(task().id, { title: "Kept for the reload" });

      await expect(replica.sync()).rejects.toMatchObject({
        name: "PlannerSyncUpdateRequiredError"
      });

      expect(getPlannerSyncUpdateState()).toBe("required");
      expect(replica.getSnapshot()).toMatchObject({
        pendingCount: 1,
        tasks: [{ title: "Kept for the reload" }],
        syncError: expect.stringContaining("Reload")
      });
      expect(replica.getSnapshot().syncError).not.toContain("Zod");
      await replica.purge();
      replica.close();
    }
  );

  it("treats a server client-update signal as a calm reload state", async () => {
    const transport = scriptedFetch(() =>
      httpResponse(409, {
        error: "This version of Uredan needs to reload before synchronizing.",
        code: "client-update-required"
      })
    );
    const replica = createPlannerReplica(
      options(`replica-client-update-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        retryDelaysMs: [0, 0, 0]
      })
    );
    await replica.initialize();

    await expect(replica.sync()).rejects.toMatchObject({ name: "PlannerSyncUpdateRequiredError" });

    expect(transport.requests).toHaveLength(1);
    expect(getPlannerSyncUpdateState()).toBe("required");
    await replica.purge();
    replica.close();
  });

  it("does not mistake a captive-portal page for a protocol change", async () => {
    const transport = scriptedFetch(() =>
      httpResponse(200, "<html>Sign in to the Wi-Fi</html>", { "content-type": "text/html" })
    );
    const replica = createPlannerReplica(
      options(`replica-captive-portal-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch
      })
    );
    await replica.initialize();

    await expect(replica.sync()).rejects.toMatchObject({ name: "PlannerSyncTransientError" });
    expect(getPlannerSyncUpdateState()).toBe("current");
    await replica.purge();
    replica.close();
  });

  it("honours a long Retry-After on 429 for automatic and manual syncs", async () => {
    const clock = testClocks();
    const transport = scriptedFetch(({ body }, call) =>
      call === 1
        ? httpResponse(429, { error: "Too many requests." }, { "retry-after": "120" })
        : jsonResponse(response({ results: appliedResults(body), cursor: "2" }))
    );
    const replica = createPlannerReplica({
      ...options(`replica-retry-after-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        now: clock.now,
        retryDelaysMs: [0, 0, 0]
      }),
      monotonicNow: clock.monotonicNow,
      scheduleWakeUp: clock.scheduleWakeUp,
      random: () => 0,
      userActivation: () => true
    });
    await replica.initialize();
    await replica.patch(task().id, { title: "Waiting for the server" });

    await expect(replica.sync()).rejects.toMatchObject({
      name: "PlannerSyncTransientError",
      status: 429,
      retryAfterMs: 120_000
    });
    // A long server-directed wait ends the call instead of retrying in place.
    expect(transport.requests).toHaveLength(1);

    clock.advance(60_000);
    await replica.sync();
    await replica.retry();
    expect(transport.requests).toHaveLength(1);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, phase: "error" });

    clock.advance(60_001);
    await replica.sync();
    expect(transport.requests).toHaveLength(2);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, syncError: null });
    await replica.purge();
    replica.close();
  });

  it("retries a 503 in place when its Retry-After is short", async () => {
    const transport = scriptedFetch(({ body }, call) =>
      call === 1
        ? httpResponse(503, { error: "Unavailable." }, { "retry-after": "0" })
        : jsonResponse(response({ results: appliedResults(body), cursor: "2" }))
    );
    const replica = createPlannerReplica(
      options(`replica-short-retry-after-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        retryDelaysMs: [0, 0]
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Second try" });

    await replica.sync();

    expect(transport.requests).toHaveLength(2);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, syncError: null });
    await replica.purge();
    replica.close();
  });

  it("counts delivery attempts and backs off exponentially with jitter between syncs", async () => {
    const clock = testClocks();
    let available = false;
    let userActive = false;
    const transport = scriptedFetch(({ body }) =>
      available
        ? jsonResponse(response({ results: appliedResults(body), cursor: "2" }))
        : httpResponse(500, { error: "Planner sync could not complete." })
    );
    const replica = createPlannerReplica({
      ...options(`replica-backoff-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        now: clock.now,
        retryDelaysMs: [0, 0]
      }),
      monotonicNow: clock.monotonicNow,
      scheduleWakeUp: clock.scheduleWakeUp,
      random: () => 0,
      userActivation: () => userActive
    });
    await replica.initialize();
    await replica.create({
      id: thirdTaskId,
      title: "Created offline",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });

    await expect(replica.sync()).rejects.toMatchObject({ status: 500 });
    expect(transport.requests).toHaveLength(2);
    expect(replica.getSnapshot().pendingCreates).toEqual([
      expect.objectContaining({ taskId: thirdTaskId, attempts: 2 })
    ]);

    // First failure: equal jitter with random 0 waits half of the 1 s ceiling.
    clock.advance(499);
    await replica.sync();
    expect(transport.requests).toHaveLength(2);
    clock.advance(2);
    await expect(replica.sync()).rejects.toMatchObject({ status: 500 });
    expect(transport.requests).toHaveLength(4);

    // Second failure doubles the ceiling to 2 s, so 1 s of waiting is required.
    clock.advance(999);
    await replica.sync();
    expect(transport.requests).toHaveLength(4);

    // A user gesture may retry during client backoff.
    userActive = true;
    available = true;
    await replica.sync();
    expect(transport.requests).toHaveLength(5);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, syncError: null });

    // Success clears the backoff for the next automatic sync.
    userActive = false;
    await replica.sync();
    expect(transport.requests).toHaveLength(6);
    await replica.purge();
    replica.close();
  });

  it("sends the stored cursor anchor and clears it when the cursor resets", async () => {
    const firstAnchor = "0123456789abcdef0123456789abcdef";
    const transport = scriptedFetch((_request, call) => {
      if (call === 1) {
        return httpResponse(200, response({ cursor: "4" }), {
          "x-uredan-sync-cursor-anchor": firstAnchor
        });
      }
      if (call === 2) {
        return httpResponse(409, { error: "Restored.", code: "cursor-reset" });
      }
      return jsonResponse(response({ cursor: "2" }));
    });
    const replica = createPlannerReplica(
      options(`replica-cursor-anchor-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch
      })
    );
    await replica.initialize();

    await replica.sync();
    await replica.sync();

    expect(
      transport.requests.map(({ body, headers }) => [
        body.cursor,
        headers["x-uredan-sync-cursor-anchor"] ?? null
      ])
    ).toEqual([
      [null, null],
      ["4", firstAnchor],
      [null, null]
    ]);
    await replica.purge();
    replica.close();
  });

  it("never sends an anchor that an older tab left behind with a newer cursor", async () => {
    const databaseName = `replica-stale-anchor-${crypto.randomUUID()}`;
    const anchor = "0123456789abcdef0123456789abcdef";
    const transport = scriptedFetch((_request, call) =>
      call === 1
        ? httpResponse(200, response({ cursor: "4" }), { "x-uredan-sync-cursor-anchor": anchor })
        : jsonResponse(response({ cursor: "7" }))
    );
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], fetch: transport.fetch })
    );
    await replica.initialize();
    await replica.sync();

    const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    const meta = (await storage.meta.get(ownerId))!;
    expect(meta).toMatchObject({ cursor: "4", cursorAnchor: { cursor: "4", anchor } });
    // A revision-1 tab rebases with `{ ...meta, cursor }` and keeps the old anchor.
    await storage.meta.put({ ...meta, cursor: "6" });
    storage.close();

    await replica.sync();

    expect(transport.requests[1]!.body.cursor).toBe("6");
    expect(transport.requests[1]!.headers).not.toHaveProperty("x-uredan-sync-cursor-anchor");
    expect(replica.getSnapshot().syncError).toBeNull();
    await replica.purge();
    replica.close();
  });

  it("keeps a mutation a server leaves unsettled queued and backs off instead of looping", async () => {
    const clock = testClocks();
    let deferredId: string | null = null;
    const transport = scriptedFetch(({ body }) =>
      jsonResponse(
        response({
          // An older server leaves a newer client's mutation without a result.
          results: body.mutations
            .filter(({ mutationId }) => mutationId !== deferredId)
            .map(({ mutationId }) => ({ mutationId, status: "applied", revision: "2" })),
          cursor: "2"
        })
      )
    );
    const replica = createPlannerReplica({
      ...options(`replica-unsettled-${crypto.randomUUID()}`, {
        initialTasks: [task(), task({ id: otherTaskId, title: "Second" })],
        fetch: transport.fetch,
        now: clock.now
      }),
      monotonicNow: clock.monotonicNow,
      scheduleWakeUp: clock.scheduleWakeUp,
      random: () => 0
    });
    await replica.initialize();
    await replica.patch(task().id, { title: "Applied" });
    await replica.patch(otherTaskId, { title: "Needs a newer server" });
    deferredId = replica.getSnapshot().queuedChanges[1]!.mutationId;

    await expect(replica.sync()).rejects.toMatchObject({
      name: "PlannerSyncTransientError",
      mutationId: deferredId
    });

    // One retry on the next page, then the sync ends instead of spinning.
    expect(transport.requests.map(({ body }) => body.mutations.length)).toEqual([2, 1]);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      queuedChanges: [{ mutationId: deferredId, failed: true }],
      conflicts: []
    });
    expect(clock.pendingWakeUps()).toHaveLength(1);
    await replica.purge();
    replica.close();
  });

  it("measures backoff on a monotonic clock so a device clock change cannot stall sync", async () => {
    const clock = testClocks();
    let available = false;
    const transport = scriptedFetch(({ body }) =>
      available
        ? jsonResponse(response({ results: appliedResults(body), cursor: "2" }))
        : httpResponse(500, { error: "Planner sync could not complete." })
    );
    const replica = createPlannerReplica({
      ...options(`replica-monotonic-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        now: clock.now
      }),
      monotonicNow: clock.monotonicNow,
      scheduleWakeUp: clock.scheduleWakeUp,
      random: () => 0
    });
    await replica.initialize();
    await replica.patch(task().id, { title: "Survives a clock change" });
    await expect(replica.sync()).rejects.toMatchObject({ status: 500 });
    const requests = transport.requests.length;

    // A wall clock moved forward does not end the wait early.
    clock.jumpWallClock(60 * 60_000);
    await replica.sync();
    expect(transport.requests).toHaveLength(requests);

    // A wall clock moved back an hour does not extend it either.
    clock.jumpWallClock(-2 * 60 * 60_000);
    clock.advance(501);
    available = true;
    await replica.sync();
    expect(transport.requests).toHaveLength(requests + 1);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, syncError: null });
    await replica.purge();
    replica.close();
  });

  it("reports a deferred attempt and runs one wake-up sync when the wait ends", async () => {
    const clock = testClocks();
    let available = false;
    let online = true;
    const transport = scriptedFetch(({ body }) =>
      available
        ? jsonResponse(response({ results: appliedResults(body), cursor: "2" }))
        : httpResponse(503, { error: "Unavailable." }, { "retry-after": "30" })
    );
    const replica = createPlannerReplica({
      ...options(`replica-wake-up-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: transport.fetch,
        now: clock.now,
        online: () => online
      }),
      monotonicNow: clock.monotonicNow,
      scheduleWakeUp: clock.scheduleWakeUp,
      random: () => 0,
      userActivation: () => true
    });
    await replica.initialize();
    await replica.patch(task().id, { title: "Wakes up later" });

    await expect(replica.attemptSync()).rejects.toMatchObject({ status: 503 });
    expect(clock.pendingWakeUps()).toEqual([expect.objectContaining({ delayMs: 30_000 })]);

    // An `online` event or Retry during the wait is reported as deferred, not done.
    clock.advance(10_000);
    await expect(replica.attemptSync()).resolves.toMatchObject({
      status: "deferred",
      retryInMs: 20_000,
      snapshot: { pendingCount: 1, phase: "error" }
    });
    await replica.retry();
    expect(transport.requests).toHaveLength(1);
    expect(clock.pendingWakeUps()).toHaveLength(1);

    online = false;
    await expect(replica.attemptSync()).resolves.toMatchObject({ status: "offline" });
    online = true;

    clock.advance(20_000);
    available = true;
    const [wakeUp] = clock.pendingWakeUps();
    wakeUp!.callback();
    await vi.waitFor(() => expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0 }));
    expect(transport.requests).toHaveLength(2);
    expect(clock.pendingWakeUps()).toEqual([]);
    await expect(replica.attemptSync()).resolves.toMatchObject({ status: "synced" });

    // Closing the replica cancels a pending wake-up.
    available = false;
    await replica.patch(task().id, { notes: "Pending at close" });
    await expect(replica.sync()).rejects.toMatchObject({ status: 503 });
    expect(clock.pendingWakeUps()).toHaveLength(1);
    await replica.purge();
    replica.close();
    expect(clock.pendingWakeUps()).toEqual([]);
  });

  it("retries a conflicted placement beside its original neighbour", async () => {
    const first = task({
      id: otherTaskId,
      title: "First",
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const moved = task({
      id: thirdTaskId,
      title: "Moved",
      plannedDate: "2026-07-29",
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const second = task({ title: "Second", positionKey: positionKeyFromLegacySortKey(4096) });
    const transport = scriptedFetch(({ body }, call) =>
      jsonResponse(
        call === 1
          ? response({
              results: [
                {
                  mutationId: body.mutations[0]!.mutationId,
                  status: "conflict",
                  reason: "changed-field",
                  fields: ["placement"],
                  serverTask: moved
                }
              ]
            })
          : response({ results: appliedResults(body, "3"), cursor: "3" })
      )
    );
    const replica = createPlannerReplica(
      options(`replica-place-anchor-${crypto.randomUUID()}`, {
        initialTasks: [first, second, moved],
        fetch: transport.fetch
      })
    );
    await replica.initialize();
    // Between First and Second on the 28th.
    await replica.place(thirdTaskId, {
      plannedDate: "2026-07-28",
      backlogWeekStart: null,
      index: 1
    });
    const attempted = transport.requests.length;
    await replica.sync();
    expect(transport.requests[attempted]!.body.mutations[0]).toMatchObject({
      kind: "place",
      afterId: otherTaskId,
      beforeId: task().id
    });

    // Another task now leads the day; the retry keeps the original neighbour.
    await replica.create({
      id: "00000000-0000-4000-8000-000000000004",
      title: "Added elsewhere",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    const conflictId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(conflictId, "retry")).resolves.toBe(true);

    const day = replica
      .getSnapshot()
      .tasks.filter(({ plannedDate }) => plannedDate === "2026-07-28")
      .map(({ title }) => title);
    expect(day.indexOf("Moved")).toBe(day.indexOf("First") + 1);
    await replica.purge();
    replica.close();
  });
});

describe("planner sync retry helpers", () => {
  it("chooses the original neighbour, then the original edge, then the end", () => {
    const destination = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(placementRetryIndex(destination, "c", "b")).toBe(2);
    expect(placementRetryIndex(destination, "b", "gone")).toBe(1);
    expect(placementRetryIndex(destination, "gone", null)).toBe(0);
    expect(placementRetryIndex(destination, null, "gone")).toBe(3);
    expect(placementRetryIndex([], null, null)).toBe(0);
  });

  it("reads Retry-After as seconds or an HTTP date", () => {
    const now = Date.parse("2026-07-28T12:00:00.000Z");
    expect(retryAfterMilliseconds("30", now)).toBe(30_000);
    expect(retryAfterMilliseconds("Tue, 28 Jul 2026 12:01:00 GMT", now)).toBe(60_000);
    expect(retryAfterMilliseconds("Tue, 28 Jul 2026 11:00:00 GMT", now)).toBe(0);
    expect(retryAfterMilliseconds("soon", now)).toBeNull();
    expect(retryAfterMilliseconds(null, now)).toBeNull();
  });
});
