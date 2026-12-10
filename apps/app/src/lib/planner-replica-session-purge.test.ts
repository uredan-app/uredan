import { afterEach, beforeEach } from "vitest";

import {
  bootstrap,
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  indexedDB,
  it,
  jsonResponse,
  options,
  ownerId,
  task,
  vi
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestBroadcastChannel
} from "./planner-replica-tab-test-support";
import {
  activatePlannerReplicaSession,
  preparePlannerReplicaForSessionEnd
} from "./planner-replica";
import {
  ACTIVE_REPLICA_META_KEY,
  ReplicaDatabase,
  SESSION_ACTIVATION_META_KEY
} from "./planner-replica/storage";

/**
 * A peer's `active-session` message is a hint; the stored active marker decides whether a tab
 * purges. Every sender commits the marker before it broadcasts, so a message that arrives late
 * must not purge a tab whose session the marker still names. Real purges (sign-out, quarantine,
 * a session switch) still clear the tab.
 */

const firstSession = "a".repeat(64);
const secondSession = "b".repeat(64);
const taskId = "00000000-0000-4000-8000-000000000a01";

const databases: string[] = [];
beforeEach(() => {
  installTabCoordination();
});
afterEach(async () => {
  vi.restoreAllMocks();
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function databaseName() {
  const name = `replica-session-purge-${crypto.randomUUID()}`;
  databases.push(name);
  return name;
}

type Replica = ReturnType<typeof createPlannerReplica>;

function tab(name: string, overrides: Parameters<typeof options>[1] = {}): Replica {
  return createPlannerReplica({
    ...options(name, {
      bootstrap: bootstrap(),
      initialTasks: [task({ id: taskId })],
      cursor: "10",
      online: () => false,
      ...overrides
    }),
    syncLeadership: false
  });
}

/**
 * Holds the matching broadcasts instead of delivering them, so a test decides when they land.
 * Each held message keeps the peers that were open when it was posted, as a real channel does.
 */
function holdBroadcasts(matches: (message: { kind?: unknown; ownerId?: unknown }) => boolean) {
  const held: { data: unknown; peers: TestBroadcastChannel[] }[] = [];
  const post = TestBroadcastChannel.prototype.postMessage;
  vi.spyOn(TestBroadcastChannel.prototype, "postMessage").mockImplementation(function (
    this: TestBroadcastChannel,
    message: unknown
  ) {
    if (message && typeof message === "object" && matches(message)) {
      held.push({
        data: structuredClone(message),
        peers: TestBroadcastChannel.instances.filter(
          (peer) => peer.name === this.name && peer !== this && !peer.closed
        )
      });
      return;
    }
    post.call(this, message);
  });
  return {
    held,
    deliver() {
      for (const { data, peers } of held.splice(0)) {
        for (const peer of peers) {
          if (peer.closed) continue;
          for (const listener of peer.listeners) listener({ data } as MessageEvent<unknown>);
        }
      }
    }
  };
}

const quarantine = (message: { kind?: unknown; ownerId?: unknown }) =>
  message.kind === "active-session" && message.ownerId === null;

/** Waits for the session checks a delivered message started. */
async function sessionChecksSettled(replica: Replica) {
  await (replica as unknown as { sessionPeerCheck?: Promise<void> }).sessionPeerCheck;
}

describe("a peer's active-session message and the stored active marker", () => {
  it("does not purge a tab when its own activation's quarantine message lands after it initialized", async () => {
    const name = databaseName();
    const messages = holdBroadcasts(quarantine);
    const replica = tab(name);
    await replica.initialize();
    // A fresh database has no active session, so activation quarantined before it activated.
    expect(messages.held).toHaveLength(1);

    messages.deliver();
    await sessionChecksSettled(replica);

    expect(replica.getSnapshot().initialized).toBe(true);
    await replica.patch(taskId, { title: "Still here" });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ title: "Still here" });
    expect(replica.getSnapshot().pendingCount).toBe(1);
    replica.close();
  });

  it("keeps a tab that joined another tab's pending activation once the marker names its session", async () => {
    const name = databaseName();
    const messages = holdBroadcasts(quarantine);
    let releaseFirst = () => {};
    const firstVerified = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = tab(name, {
      sessionVerificationFetch: vi.fn(async () => {
        await firstVerified;
        return jsonResponse({ ownerId });
      }) as unknown as typeof fetch
    });
    const joined = tab(name);
    const storage = new ReplicaDatabase(name, indexedDB, IDBKeyRange);

    const firstInitialized = first.initialize();
    await vi.waitFor(async () =>
      expect((await storage.meta.get(SESSION_ACTIVATION_META_KEY))?.activationState).toBe("pending")
    );
    // The second tab joins the pending attempt, verifies, and commits the marker itself.
    await joined.initialize();
    expect(await storage.meta.get(ACTIVE_REPLICA_META_KEY)).toMatchObject({
      activeOwnerId: ownerId,
      activeSessionBinding: firstSession
    });

    // The first tab's quarantine message reaches the joined tab only now.
    messages.deliver();
    await sessionChecksSettled(joined);
    expect(joined.getSnapshot().initialized).toBe(true);

    releaseFirst();
    await firstInitialized;
    expect(first.getSnapshot().initialized).toBe(true);
    expect(joined.getSnapshot().initialized).toBe(true);
    first.close();
    joined.close();
    storage.close();
  });

  it("purges an initialized tab when another tab quarantines its session", async () => {
    const name = databaseName();
    const replica = tab(name);
    await replica.initialize();

    // Another tab starts activating a different session; its verification is still pending.
    let answer = (_response: Response) => {};
    const verification = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const activation = activatePlannerReplicaSession(ownerId, secondSession, {
      databaseName: name,
      indexedDB,
      IDBKeyRange,
      fetch: vi.fn(() => verification) as unknown as typeof fetch
    }).catch(() => undefined);

    await vi.waitFor(() => expect(replica.getSnapshot().initialized).toBe(false));
    expect(replica.getSnapshot().tasks).toEqual([]);

    // End the other activation so its connection closes.
    answer(jsonResponse({ ownerId: "someone-else" }));
    await activation;
    replica.close();
  });

  it("purges an initialized tab when another tab signs out, from the session message alone", async () => {
    const name = databaseName();
    // Drop the replica channel's `purged` message, so only the session message can clear the tab.
    holdBroadcasts((message) => message.kind === "purged");
    const replica = tab(name);
    await replica.initialize();

    const result = await preparePlannerReplicaForSessionEnd(ownerId, {
      databaseName: name,
      indexedDB,
      IDBKeyRange,
      sessionBinding: firstSession
    });
    expect(result).toMatchObject({ status: "cleared", fenced: true });

    await vi.waitFor(() => expect(replica.getSnapshot().initialized).toBe(false));
    replica.close();
  });

  it("purges the old session's tab after a real session switch, once, and keeps the new one", async () => {
    const name = databaseName();
    const old = tab(name);
    await old.initialize();
    const markPurged = vi.spyOn(old as unknown as { markPurged(): void }, "markPurged");

    // A new sign-in in another tab: quarantine, activation, and the new tab's own message.
    const next = tab(name, { syncScopeToken: secondSession });
    await next.initialize();

    await vi.waitFor(() => expect(old.getSnapshot().initialized).toBe(false));
    // Let every message land, then check nothing purged twice or came back.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await sessionChecksSettled(old);
    await sessionChecksSettled(next);
    expect(markPurged).toHaveBeenCalledTimes(1);
    await old.initialize();
    expect(old.getSnapshot().initialized).toBe(false);
    expect(next.getSnapshot().initialized).toBe(true);
    old.close();
    next.close();
  });
});
