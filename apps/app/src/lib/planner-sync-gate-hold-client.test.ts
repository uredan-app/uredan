import { afterEach, beforeEach, vi } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  it,
  options,
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { formatSyncFeaturesHeader, PLANNER_SYNC_FEATURES_HEADER } from "./planner-sync-protocol";
import { syncPlanner, type PlannerSyncPersistence } from "./planner-sync-server";
import { advertisedSyncMutationKinds } from "./planner-sync-server/mutation-gates";
import { resetPlannerSyncUpdateStateForTests } from "./planner-sync-update";

/**
 * A closed gate never wedges the outbox (ADR 0055, "Rollback"; from the review of #801).
 * `set-completion` stands in for a later kind gated by `UREDAN_SYNC_MUTATION_KINDS`, such as
 * Track C's `set-status`. The real replica talks to the real `syncPlanner`, whose fake
 * persistence applies everything it is given.
 */
vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const original = await importOriginal<typeof import("./planner-sync-protocol/registry")>();
  const gates = await import("./planner-sync-protocol/gates");
  return {
    ...original,
    SYNC_MUTATION_GATES: {
      ...original.SYNC_MUTATION_GATES,
      "set-completion": gates.SWITCHED_SYNC_MUTATION_GATE
    }
  };
});

const serverOwner = "11111111-1111-4111-8111-111111111111";

function taskId(index: number) {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}

function gatedServer(initiallyOn: string[] = []) {
  let switchedOn = initiallyOn;
  const applied: string[] = [];
  const uploaded: string[][] = [];
  const persistence: PlannerSyncPersistence = {
    applyMutation: async ({ mutation }) => {
      applied.push(mutation.mutationId);
      return { mutationId: mutation.mutationId, status: "applied", revision: "9" };
    },
    settleInvalidMutation: async ({ rawMutation }) => ({
      mutationId: rawMutation.mutationId,
      status: "rejected",
      reason: "invalid"
    }),
    pullChanges: async () => ({ changes: [], cursor: "9", continuation: null, hasMore: false })
  };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    uploaded.push(body.mutations.map(({ mutationId }) => mutationId));
    const { response } = await syncPlanner(
      {
        ownerId: serverOwner,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now: new Date("2026-07-28T12:00:00.000Z"),
        localToday: "2026-07-28",
        clientRevision: 3,
        enabledMutationKinds: switchedOn,
        enabledEntityKinds: [],
        entityKinds: []
      },
      body as never,
      persistence
    );
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: {
        "content-type": "application/json",
        [PLANNER_SYNC_FEATURES_HEADER]: formatSyncFeaturesHeader({
          entityKinds: [],
          mutationKinds: advertisedSyncMutationKinds({ mutationKinds: switchedOn, entityKinds: [] })
        })
      }
    });
  });
  return {
    fetch: fetcher as unknown as typeof fetch,
    applied,
    uploaded,
    turnOn: (kinds: string[]) => {
      switchedOn = kinds;
    }
  };
}

/** Queues gated changes while the kind is on, then the operator turns it off. */
async function queueWhileOn(server: ReturnType<typeof gatedServer>, ids: string[]) {
  const replica = createPlannerReplica(
    options(`gate-hold-${crypto.randomUUID()}`, {
      initialTasks: ids.map((id, index) => task({ id, title: `Task ${index}` })),
      fetch: server.fetch
    })
  );
  await replica.initialize();
  // The first sync reads the advertisement that lets this build queue the kind.
  await replica.sync();
  return replica;
}

describe("a closed gate at the head of the outbox", () => {
  beforeEach(() => resetPlannerSyncUpdateStateForTests());
  afterEach(() => resetPlannerSyncUpdateStateForTests());

  it("uploads an unrelated edit behind 25 held changes, without an error or backoff", async () => {
    const server = gatedServer(["set-completion"]);
    const ids = Array.from({ length: 26 }, (_, index) => taskId(index));
    const replica = await queueWhileOn(server, ids);
    for (let index = 0; index < 25; index += 1) await replica.setCompletion(ids[index]!, true);
    await replica.patch(ids[25]!, { title: "Unrelated edit" });
    const queued = replica.getSnapshot().queuedChanges.map(({ mutationId }) => mutationId);
    const unrelatedId = queued.at(-1)!;
    server.turnOn([]);

    await expect(replica.sync()).resolves.toBeDefined();
    expect(server.applied).toEqual([unrelatedId]);
    expect(replica.getSnapshot().syncError).toBeNull();
    expect(replica.getSnapshot().pendingCount).toBe(25);
    // The held batch went first; the next request of the same sync skipped it.
    expect(server.uploaded.at(-1)).toEqual([unrelatedId]);

    // No backoff: an automatic sync right away runs, and the held changes stay queued.
    const before = server.uploaded.length;
    await replica.sync();
    expect(server.uploaded.length).toBeGreaterThan(before);
    expect(replica.getSnapshot().syncError).toBeNull();

    // Reopening the gate drains them, in their original order.
    server.turnOn(["set-completion"]);
    await replica.sync();
    expect(server.applied).toEqual([unrelatedId, ...queued.slice(0, 25)]);
    expect(replica.getSnapshot().pendingCount).toBe(0);
    await replica.purge();
    replica.close();
  });

  it("holds later edits of the held task and still uploads an unrelated record", async () => {
    const server = gatedServer(["set-completion"]);
    const replica = await queueWhileOn(server, [taskId(0), taskId(1)]);
    await replica.setCompletion(taskId(0), true);
    // The user keeps working on the held task: every later change of it is held too.
    for (let index = 0; index < 24; index += 1) {
      await replica.patch(taskId(0), { title: `Edit ${index}` });
    }
    await replica.patch(taskId(1), { title: "Unrelated edit" });
    const queued = replica.getSnapshot().queuedChanges.map(({ mutationId }) => mutationId);
    const unrelatedId = queued.at(-1)!;
    server.turnOn([]);

    await replica.sync();
    expect(server.applied).toEqual([unrelatedId]);
    expect(replica.getSnapshot().pendingCount).toBe(25);
    expect(replica.getSnapshot().syncError).toBeNull();

    server.turnOn(["set-completion"]);
    await replica.sync();
    expect(server.applied).toEqual([unrelatedId, ...queued.slice(0, 25)]);
    expect(replica.getSnapshot().pendingCount).toBe(0);
    await replica.purge();
    replica.close();
  });

  it("refuses to queue a closed kind inside the write, whatever path the command took", async () => {
    const server = gatedServer();
    const replica = await queueWhileOn(server, [taskId(0)]);
    await expect(replica.setCompletion(taskId(0), true)).rejects.toMatchObject({
      name: "PlannerReplicaClosedKindError",
      kind: "set-completion"
    });
    expect(replica.getSnapshot().pendingCount).toBe(0);
    expect(
      replica.getSnapshot().tasks.find(({ id }) => id === taskId(0))?.completedAt ?? null
    ).toBeNull();
    await replica.purge();
    replica.close();
  });
});
