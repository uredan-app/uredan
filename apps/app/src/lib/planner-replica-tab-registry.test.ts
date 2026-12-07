import { afterEach, describe, expect, it, vi } from "vitest";

import { bootstrap } from "./planner-replica-test-support";
import { PlannerTabReplicaRegistry } from "./planner-replica/tab-registry";
import type { PlannerReplica, PlannerReplicaSyncOptions } from "./planner-replica";

type FakeReplica = {
  options: PlannerReplicaSyncOptions;
  isClosed: boolean;
  isPurged: boolean;
  close: ReturnType<typeof vi.fn<() => void>>;
  adoptBootstrap: ReturnType<typeof vi.fn>;
  setSyncActivity: ReturnType<typeof vi.fn>;
};

function fakeFactory() {
  const created: FakeReplica[] = [];
  const create = vi.fn((options: PlannerReplicaSyncOptions) => {
    const replica: FakeReplica = {
      options,
      isClosed: false,
      isPurged: false,
      close: vi.fn<() => void>(() => {
        replica.isClosed = true;
      }),
      adoptBootstrap: vi.fn(async () => undefined),
      setSyncActivity: vi.fn()
    };
    created.push(replica);
    return replica as unknown as PlannerReplica;
  });
  return { create, created };
}

const live = {
  ownerId: "owner-one",
  mode: "live" as const,
  syncScopeToken: "a".repeat(64)
};

afterEach(() => {
  vi.useRealTimers();
});

describe("one replica per tab (LF-30)", () => {
  it("gives Planner, its Quick Add, route Quick Add, and Tasks the same replica", () => {
    const { create } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(1_000, create);
    const planner = registry.get({ ...live, initialTasks: [] });
    const quickAdd = registry.get({ ...live, entitlement: { state: "active", canWrite: true } });
    const tasks = registry.get(live);
    expect(quickAdd).toBe(planner);
    expect(tasks).toBe(planner);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps owners, sessions, modes, and forced-offline shells apart", () => {
    const { create, created } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(1_000, create);
    const replicas = new Set([
      registry.get(live),
      registry.get({ ...live, ownerId: "owner-two" }),
      registry.get({ ...live, syncScopeToken: "b".repeat(64) }),
      registry.get({ ...live, mode: "mock" }),
      registry.get({ ...live, forceOffline: true })
    ]);
    expect(replicas.size).toBe(5);
    const shell = created.at(-1)!;
    expect(shell.options.online?.()).toBe(false);
    expect(shell.options.syncLeadership).toBe(false);
  });

  it("closes an unused replica only after the grace period", () => {
    vi.useFakeTimers();
    const { create, created } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(1_000, create);
    const replica = registry.get(live);
    const release = registry.retain(replica);
    release();
    vi.advanceTimersByTime(999);
    // The next route mounts before the grace period ends and reuses the open replica.
    expect(registry.get(live)).toBe(replica);
    const nextRelease = registry.retain(replica);
    vi.advanceTimersByTime(5_000);
    expect(created[0]!.close).not.toHaveBeenCalled();
    nextRelease();
    vi.advanceTimersByTime(1_000);
    expect(created[0]!.close).toHaveBeenCalledOnce();
    expect(registry.get(live)).not.toBe(replica);
  });

  it("closes a replica created during a render that never mounted", () => {
    vi.useFakeTimers();
    const { create, created } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(500, create);
    registry.get(live);
    vi.advanceTimersByTime(500);
    expect(created[0]!.close).toHaveBeenCalledOnce();
  });

  it("replaces a closed or purged replica", () => {
    const { create, created } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(1_000, create);
    const first = registry.get(live);
    created[0]!.isPurged = true;
    const second = registry.get(live);
    expect(second).not.toBe(first);
    expect(created[0]!.close).toHaveBeenCalledOnce();
    created[1]!.close();
    expect(registry.get(live)).not.toBe(second);
  });

  it("records Planner's bootstrap and diagnostics on a replica another surface opened", () => {
    const { create, created } = fakeFactory();
    const registry = new PlannerTabReplicaRegistry(1_000, create);
    const replica = registry.get(live);
    const tracker = { start: vi.fn() };
    const release = registry.retain(replica, {
      bootstrap: bootstrap(),
      syncActivity: tracker as unknown as PlannerReplicaSyncOptions["syncActivity"]
    });
    registry.retain(replica, { bootstrap: bootstrap() })();
    expect(created[0]!.adoptBootstrap).toHaveBeenCalledOnce();
    expect(created[0]!.setSyncActivity).toHaveBeenCalledWith(tracker);
    release();
  });
});
