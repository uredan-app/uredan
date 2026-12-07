import { IDBFactory } from "fake-indexeddb";
import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  jsonResponse,
  options,
  response,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  type TestBroadcastChannel,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerReplica } from "./planner-replica";
import { SyncActivityTracker } from "./sync-activity";
import { SYNC_LEADER_ACK_TIMEOUT_MS } from "./planner-replica/sync-leader";

afterEach(() => {
  vi.useRealTimers();
  resetTabCoordination();
});

type Tab = { replica: PlannerReplica; fetch: ReturnType<typeof vi.fn> };

function acknowledgingFetch() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    return jsonResponse(
      response({
        cursor: "2",
        results: body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision: "2"
        }))
      })
    );
  });
}

async function openTabs(count: number, databaseName: string, factory = new IDBFactory()) {
  const tabs: Tab[] = [];
  for (let index = 0; index < count; index += 1) {
    const fetcher = acknowledgingFetch();
    const replica = createPlannerReplica({
      ...options(databaseName, {
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: [task()],
        cursor: "1",
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: true
    });
    await replica.initialize();
    tabs.push({ replica, fetch: fetcher });
  }
  // Every tab knows its session key, so none ignores the leader's messages.
  await Promise.all(
    tabs.map(({ replica }) =>
      (replica as unknown as { leadership: { start(): Promise<void> } | null }).leadership?.start()
    )
  );
  await vi.waitFor(() => {
    expect(tabs.filter(({ replica }) => replica.isSyncLeader)).toHaveLength(1);
  });
  // The election order depends on async work, so callers get the leader first.
  return tabs.sort(
    (left, right) => Number(right.replica.isSyncLeader) - Number(left.replica.isSyncLeader)
  );
}

describe("planner sync leader (LF-30)", () => {
  it("elects one leader that runs every tab's sync", async () => {
    const locks = installTabCoordination(new TestLockManager());
    const [leader, follower, other] = await openTabs(3, `leader-${crypto.randomUUID()}`);
    expect(leader!.replica.isSyncLeader).toBe(true);
    expect(follower!.replica.isSyncLeader).toBe(false);
    expect(locks.granted.filter((name) => name.includes("sync-leader"))).toHaveLength(1);

    await follower!.replica.patch(task().id, { title: "From a follower" });
    const attempt = await follower!.replica.attemptSync();

    expect(attempt.status).toBe("synced");
    expect(follower!.fetch).not.toHaveBeenCalled();
    expect(other!.fetch).not.toHaveBeenCalled();
    // The command requested a sync and the follower's own request joined it: one upload.
    expect(leader!.fetch).toHaveBeenCalledTimes(1);
    const uploaded = JSON.parse(
      String(leader!.fetch.mock.calls[0]![1]?.body)
    ) as PlannerSyncRequest;
    expect(uploaded.mutations).toHaveLength(1);
    await vi.waitFor(() => {
      expect(follower!.replica.getSnapshot()).toMatchObject({ pendingCount: 0, syncError: null });
      expect(other!.replica.getSnapshot()).toMatchObject({
        pendingCount: 0,
        tasks: [expect.objectContaining({ title: "From a follower" })]
      });
    });
    for (const tab of [leader, follower, other]) tab!.replica.close();
  });

  it("reports a leader's sync failure to the follower that asked", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-failure-${crypto.randomUUID()}`);
    leader!.fetch.mockImplementation(async () => new Response(null, { status: 503 }));

    await expect(follower!.replica.sync()).rejects.toThrow("Planner sync is unavailable (503).");
    await vi.waitFor(() => {
      expect(follower!.replica.getSnapshot().syncError).toBe("Planner sync is unavailable (503).");
    });
    expect(follower!.fetch).not.toHaveBeenCalled();
    leader!.replica.close();
    follower!.replica.close();
  });

  it("hands leadership to the next tab when the leader closes, and resends its request", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-failover-${crypto.randomUUID()}`);
    // The leader takes the request and then disappears before answering.
    let releaseLeaderFetch!: () => void;
    leader!.fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releaseLeaderFetch = () => resolve(new Response(null, { status: 503 }));
        })
    );
    const pending = follower!.replica.attemptSync();
    await vi.waitFor(() => expect(leader!.fetch).toHaveBeenCalledTimes(1));

    leader!.replica.close();
    releaseLeaderFetch();

    await expect(pending).resolves.toMatchObject({ status: "synced" });
    expect(follower!.replica.isSyncLeader).toBe(true);
    expect(follower!.fetch).toHaveBeenCalledTimes(1);
    // The old leader's unfinished sync is not shown here any more.
    await vi.waitFor(() => expect(follower!.replica.getSnapshot().phase).toBe("idle"));
    follower!.replica.close();
  });

  it("does not stay syncing after taking over from a leader that closed mid-sync", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-midsync-${crypto.randomUUID()}`);
    let releaseLeaderFetch!: () => void;
    leader!.fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releaseLeaderFetch = () => resolve(new Response(null, { status: 503 }));
        })
    );
    // The leader starts a sync on its own and reports it to the follower.
    void leader!.replica.sync().catch(() => undefined);
    await vi.waitFor(() => expect(follower!.replica.getSnapshot().phase).toBe("syncing"));

    leader!.replica.close();
    releaseLeaderFetch();

    await vi.waitFor(() => expect(follower!.replica.isSyncLeader).toBe(true));
    await vi.waitFor(() => expect(follower!.replica.getSnapshot().phase).toBe("idle"));
    await expect(follower!.replica.attemptSync({ explicit: true })).resolves.toMatchObject({
      status: "synced"
    });
    expect(follower!.replica.getSnapshot()).toMatchObject({ phase: "idle", syncError: null });
    follower!.replica.close();
  });

  it("uploads a follower edit committed after the leader's sync last read the outbox", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-late-edit-${crypto.randomUUID()}`);
    await leader!.replica.attemptSync();
    leader!.fetch.mockClear();
    // The follower commits its edit while the leader finishes a sync whose outbox read is done,
    // and that sync holds until the follower's request has joined it.
    const internals = leader!.replica as unknown as {
      refresh: () => Promise<unknown>;
      runLeaderSync: (request: unknown) => Promise<unknown>;
    };
    const refresh = internals.refresh.bind(internals);
    const runLeaderSync = internals.runLeaderSync.bind(internals);
    let forwarded = 0;
    internals.runLeaderSync = (request) => {
      forwarded += 1;
      return runLeaderSync(request);
    };
    let calls = 0;
    internals.refresh = async () => {
      calls += 1;
      if (calls === 2) {
        await follower!.replica.patch(task().id, { title: "Late edit" });
        await vi.waitFor(() => expect(forwarded).toBe(1));
      }
      return refresh();
    };

    await leader!.replica.attemptSync();

    await vi.waitFor(() => expect(follower!.replica.getSnapshot().pendingCount).toBe(0));
    const uploaded = leader!.fetch.mock.calls.flatMap(
      ([, init]) => (JSON.parse(String(init?.body)) as PlannerSyncRequest).mutations
    );
    expect(uploaded).toHaveLength(1);
    expect(follower!.fetch).not.toHaveBeenCalled();
    leader!.replica.close();
    follower!.replica.close();
  });

  it("does not let an edit's sync request join a pending interval tick", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-interval-edit-${crypto.randomUUID()}`);
    await leader!.replica.attemptSync();
    leader!.fetch.mockClear();
    const internals = leader!.replica as unknown as { refresh: () => Promise<unknown> };
    const refresh = internals.refresh.bind(internals);
    let releaseGate: (() => void) | null = null;
    let gated = true;
    internals.refresh = async () => {
      if (gated) {
        gated = false;
        await new Promise<void>((resolve) => {
          releaseGate = resolve;
        });
      }
      return refresh();
    };

    // An interval tick is with the leader, which drops it as not due, when the edit arrives.
    const interval = follower!.replica.attemptSync({ reason: "interval" });
    await vi.waitFor(() => expect(releaseGate).not.toBeNull());
    await follower!.replica.patch(task().id, { title: "Edit during an interval tick" });
    releaseGate!();
    await interval;

    await vi.waitFor(() => expect(follower!.replica.getSnapshot().pendingCount).toBe(0));
    expect(leader!.fetch).toHaveBeenCalledTimes(1);
    leader!.replica.close();
    follower!.replica.close();
  });

  it("gives up leadership on versionchange so another tab leads", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-versionchange-${crypto.randomUUID()}`);

    // Dexie calls this handler when a newer tab upgrades or deletes the database.
    (leader!.replica as unknown as { handleVersionChange(): boolean }).handleVersionChange();

    await vi.waitFor(() => {
      expect(leader!.replica.isSyncLeader).toBe(false);
      expect(follower!.replica.isSyncLeader).toBe(true);
    });
    expect(leader!.replica.getSnapshot().storageError).toContain("Reload");
    leader!.replica.close();
    follower!.replica.close();
  });

  it("syncs by itself when no leader acknowledges in time", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-silent-${crypto.randomUUID()}`);
    // The leader stops answering, as a frozen background tab would.
    (leader!.replica as unknown as { channel: TestBroadcastChannel }).channel.listeners.clear();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const attempt = follower!.replica.attemptSync();
    await vi.advanceTimersByTimeAsync(SYNC_LEADER_ACK_TIMEOUT_MS + 10);
    vi.useRealTimers();

    await expect(attempt).resolves.toMatchObject({ status: "synced" });
    expect(follower!.fetch).toHaveBeenCalledTimes(1);
    expect(leader!.fetch).not.toHaveBeenCalled();

    // Until the leader is heard from again, the next sync does not wait on it.
    await expect(follower!.replica.attemptSync()).resolves.toMatchObject({ status: "synced" });
    expect(follower!.fetch).toHaveBeenCalledTimes(2);
    leader!.replica.close();
    follower!.replica.close();
  });

  it("lets another tab lead while the leader's page is frozen, and queues again on resume", async () => {
    installTabCoordination(new TestLockManager());
    const databaseName = `leader-frozen-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const leaderPage = new EventTarget();
    vi.stubGlobal("document", leaderPage);
    const [first] = await openTabs(1, databaseName, factory);
    vi.stubGlobal("document", new EventTarget());
    const second = createPlannerReplica({
      ...options(databaseName, {
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: [task()],
        cursor: "1",
        fetch: acknowledgingFetch() as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: true
    });
    await second.initialize();
    await second.attemptSync();
    expect(first!.replica.isSyncLeader).toBe(true);
    expect(second.isSyncLeader).toBe(false);

    leaderPage.dispatchEvent(new Event("freeze"));
    await vi.waitFor(() => expect(second.isSyncLeader).toBe(true));
    expect(first!.replica.isSyncLeader).toBe(false);

    leaderPage.dispatchEvent(new Event("resume"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(second.isSyncLeader).toBe(true);
    second.close();
    await vi.waitFor(() => expect(first!.replica.isSyncLeader).toBe(true));
    first!.replica.close();
  });

  it("drops interval ticks that arrive soon after the leader's last sync", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-interval-${crypto.randomUUID()}`);
    await leader!.replica.sync();
    expect(leader!.fetch).toHaveBeenCalledTimes(1);

    await follower!.replica.attemptSync({ reason: "interval" });
    await leader!.replica.attemptSync({ reason: "interval" });

    expect(leader!.fetch).toHaveBeenCalledTimes(1);
    expect(follower!.fetch).not.toHaveBeenCalled();
    leader!.replica.close();
    follower!.replica.close();
  });

  it("lists the leader's syncs in every tab's sync details", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower] = await openTabs(2, `leader-activity-${crypto.randomUUID()}`);
    const followerActivity = new SyncActivityTracker();
    follower!.replica.setSyncActivity(followerActivity);

    await leader!.replica.patch(task().id, { title: "Uploaded by the leader" });
    await leader!.replica.sync();

    await vi.waitFor(() => {
      expect(followerActivity.getSnapshot()[0]).toMatchObject({
        label: "Tasks",
        status: "succeeded",
        counts: expect.arrayContaining([{ label: "Changes acknowledged", value: 1 }])
      });
    });
    leader!.replica.close();
    follower!.replica.close();
  });

  it("never leads or forwards from a forced-offline shell", async () => {
    const locks = installTabCoordination(new TestLockManager());
    const databaseName = `leader-offline-${crypto.randomUUID()}`;
    const shell = createPlannerReplica({
      ...options(databaseName, {
        initialTasks: [task()],
        online: () => false,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: false
    });
    await shell.initialize();
    expect(shell.isSyncLeader).toBe(true);
    const attempt = await shell.attemptSync();
    if (attempt.status !== "offline") console.log("ZZ", JSON.stringify(attempt.snapshot));
    expect(attempt).toMatchObject({ status: "offline" });
    expect(locks.granted.some((name) => name.includes("sync-leader"))).toBe(false);
    shell.close();
  });
});
