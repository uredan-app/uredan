import { IDBFactory } from "fake-indexeddb";
import { afterEach } from "vitest";

import {
  bootstrap,
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  jsonResponse,
  options,
  ownerId,
  response,
  task,
  vi
} from "./planner-replica-test-support";
import { migratePlannerReplicaNamespace } from "./planner-replica";
import {
  activeReplicaMeta,
  NAMESPACE_MIGRATION_LOCK_NAME,
  ReplicaDatabase,
  replicaChannelName,
  sessionChannelName,
  syncLockName
} from "./planner-replica/storage";

class DeterministicBroadcastChannel {
  static readonly instances: DeterministicBroadcastChannel[] = [];
  private static readonly channels = new Map<string, Set<DeterministicBroadcastChannel>>();

  readonly listeners = new Set<(event: MessageEvent<unknown>) => void>();
  closed = false;

  constructor(readonly name: string) {
    DeterministicBroadcastChannel.instances.push(this);
    const peers = DeterministicBroadcastChannel.channels.get(name) ?? new Set();
    peers.add(this);
    DeterministicBroadcastChannel.channels.set(name, peers);
  }

  postMessage(message: unknown) {
    if (this.closed) throw new Error("The BroadcastChannel is closed.");
    for (const peer of DeterministicBroadcastChannel.channels.get(this.name) ?? []) {
      if (peer === this || peer.closed) continue;
      for (const listener of peer.listeners) {
        listener({ data: message } as MessageEvent<unknown>);
      }
    }
  }

  addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === "message") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === "message") this.listeners.delete(listener);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    const peers = DeterministicBroadcastChannel.channels.get(this.name);
    peers?.delete(this);
    if (peers?.size === 0) DeterministicBroadcastChannel.channels.delete(this.name);
  }

  static reset() {
    for (const instance of DeterministicBroadcastChannel.instances) instance.close();
    DeterministicBroadcastChannel.instances.length = 0;
    DeterministicBroadcastChannel.channels.clear();
  }
}

class SerialLockManager {
  readonly requests: string[] = [];
  readonly starts: string[] = [];
  private readonly tails = new Map<string, Promise<void>>();
  active = 0;
  maxActive = 0;

  request<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T> {
    this.requests.push(name);
    const preceding = this.tails.get(name) ?? Promise.resolve();
    const result = preceding.then(async () => {
      this.starts.push(name);
      this.active += 1;
      this.maxActive = Math.max(this.maxActive, this.active);
      try {
        return await callback();
      } finally {
        this.active -= 1;
      }
    });
    this.tails.set(
      name,
      result.then(
        () => undefined,
        () => undefined
      )
    );
    return result;
  }
}

function installBroadcastChannels() {
  vi.stubGlobal("window", { BroadcastChannel: DeterministicBroadcastChannel });
  vi.stubGlobal("BroadcastChannel", DeterministicBroadcastChannel);
}

function installLockManager(lockManager: SerialLockManager) {
  vi.stubGlobal("navigator", { locks: lockManager as unknown as LockManager, onLine: true });
}

afterEach(() => {
  DeterministicBroadcastChannel.reset();
  vi.unstubAllGlobals();
});

describe("planner browser replica coordination", () => {
  it("refreshes a peer after changed messages and relays calendar purge messages", async () => {
    installBroadcastChannels();
    const databaseName = `replica-coordination-changed-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const replicaOptions = options(databaseName, {
      mode: "mock",
      syncScopeToken: null,
      indexedDB: factory,
      IDBKeyRange,
      initialTasks: [task()],
      online: () => false
    });
    const first = createPlannerReplica(replicaOptions);
    const second = createPlannerReplica(replicaOptions);
    const syncSpy = vi.spyOn(second, "sync");
    const calendarPurgeListener = vi.fn();
    const unsubscribe = second.subscribeCalendarEventPurges(calendarPurgeListener);
    const peer = new DeterministicBroadcastChannel(replicaChannelName(databaseName, ownerId));
    try {
      await first.initialize();
      await second.initialize();

      await first.patch(task().id, { title: "Changed in another tab" });

      await vi.waitFor(() => {
        expect(second.getSnapshot().tasks).toEqual([
          expect.objectContaining({ title: "Changed in another tab" })
        ]);
      });
      expect(syncSpy).not.toHaveBeenCalled();

      peer.postMessage({ kind: "changed", requestSync: true });
      await vi.waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));

      peer.postMessage({ kind: "calendar-events-purged", requestSync: false });
      expect(calendarPurgeListener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      peer.close();
      first.close();
      second.close();
    }
  });

  it("clears an initialized peer after a purged message", async () => {
    installBroadcastChannels();
    const databaseName = `replica-coordination-purged-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const replicaOptions = options(databaseName, {
      mode: "mock",
      syncScopeToken: null,
      indexedDB: factory,
      IDBKeyRange,
      initialTasks: [task()],
      online: () => false
    });
    const first = createPlannerReplica(replicaOptions);
    const second = createPlannerReplica(replicaOptions);
    try {
      await first.initialize();
      await second.initialize();

      await first.purge();

      expect(second.getSnapshot()).toMatchObject({
        initialized: false,
        tasks: [],
        pendingCount: 0,
        conflicts: []
      });
    } finally {
      first.close();
      second.close();
    }
  });

  it("clears an initialized replica after an active-session message only when the stored marker agrees", async () => {
    installBroadcastChannels();
    const databaseName = `replica-coordination-session-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        // A bootstrap records this owner as the active one, as the planner's replica does.
        bootstrap: bootstrap(),
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: [task()],
        online: () => false
      })
    );
    const peer = new DeterministicBroadcastChannel(sessionChannelName(databaseName));
    const storage = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    const message = { kind: "active-session", ownerId: "owner-two", sessionBinding: null };
    const checked = () =>
      (replica as unknown as { sessionPeerCheck: Promise<void> }).sessionPeerCheck;
    try {
      await replica.initialize();

      // The stored marker still names this replica's owner: a stale message changes nothing.
      peer.postMessage(message);
      await checked();
      expect(replica.getSnapshot()).toMatchObject({ initialized: true });

      // Another owner's tab commits its marker, then broadcasts.
      await storage.meta.put(activeReplicaMeta("owner-two", null));
      peer.postMessage(message);
      await checked();

      expect(replica.getSnapshot()).toMatchObject({ initialized: false, tasks: [] });
    } finally {
      peer.close();
      replica.close();
      storage.close();
    }
  });

  it("detaches listeners and closes both owned channels", async () => {
    installBroadcastChannels();
    const databaseName = `replica-coordination-close-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: [task()],
        online: () => false
      })
    );
    await replica.initialize();
    const listener = vi.fn();
    replica.subscribe(listener);
    const ownedChannels = [...DeterministicBroadcastChannel.instances];
    expect(ownedChannels.map(({ name }) => name).sort()).toEqual(
      [replicaChannelName(databaseName, ownerId), sessionChannelName(databaseName)].sort()
    );

    replica.close();
    const peer = new DeterministicBroadcastChannel(replicaChannelName(databaseName, ownerId));
    peer.postMessage({ kind: "purged", requestSync: false });

    expect(ownedChannels.every(({ closed }) => closed)).toBe(true);
    expect(ownedChannels.every(({ listeners }) => listeners.size === 0)).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(replica.getSnapshot().initialized).toBe(true);
    peer.close();
  });

  it("serializes concurrent syncs under the owner-scoped Web Lock", async () => {
    const lockManager = new SerialLockManager();
    installLockManager(lockManager);
    const databaseName = `replica-coordination-sync-lock-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    let online = false;
    let releaseFirstFetch!: () => void;
    const firstFetchGate = new Promise<void>((resolve) => {
      releaseFirstFetch = resolve;
    });
    let activeFetches = 0;
    let maxActiveFetches = 0;
    let fetchCalls = 0;
    const fetcher = vi.fn(async () => {
      fetchCalls += 1;
      activeFetches += 1;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      if (fetchCalls === 1) await firstFetchGate;
      activeFetches -= 1;
      return jsonResponse(response());
    });
    const replicaOptions = options(databaseName, {
      indexedDB: factory,
      IDBKeyRange,
      initialTasks: [task()],
      online: () => online,
      fetch: fetcher as typeof fetch
    });
    const first = createPlannerReplica(replicaOptions);
    const second = createPlannerReplica(replicaOptions);
    try {
      await first.initialize();
      await second.initialize();
      online = true;

      const synchronizations = Promise.all([first.sync(), second.sync()]);
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
      expect(lockManager.requests).toEqual([
        syncLockName(`${databaseName}:${ownerId}`),
        syncLockName(`${databaseName}:${ownerId}`)
      ]);
      expect(lockManager.starts).toEqual([syncLockName(`${databaseName}:${ownerId}`)]);

      releaseFirstFetch();
      await synchronizations;

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(maxActiveFetches).toBe(1);
      expect(lockManager.maxActive).toBe(1);
      expect(lockManager.starts).toEqual(lockManager.requests);
    } finally {
      releaseFirstFetch();
      first.close();
      second.close();
    }
  });

  it("uses the owner-scoped Web Lock when discarding a pending create", async () => {
    const lockManager = new SerialLockManager();
    installLockManager(lockManager);
    const databaseName = `replica-coordination-discard-lock-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const replica = createPlannerReplica(
      options(databaseName, {
        indexedDB: factory,
        IDBKeyRange,
        online: () => false
      })
    );
    try {
      await replica.initialize();
      const created = await replica.create({
        id: "00000000-0000-4000-8000-000000000099",
        title: "Discard under lock",
        plannedDate: null,
        backlogWeekStart: null
      });

      await expect(replica.discardPendingCreate(created.id)).resolves.toMatchObject({
        id: created.id,
        title: "Discard under lock"
      });

      expect(lockManager.requests).toEqual([syncLockName(`${databaseName}:${ownerId}`)]);
      expect(lockManager.starts).toEqual(lockManager.requests);
    } finally {
      replica.close();
    }
  });

  it("uses the namespace migration Web Lock", async () => {
    const lockManager = new SerialLockManager();
    installLockManager(lockManager);
    const factory = new IDBFactory();

    await expect(migratePlannerReplicaNamespace({ indexedDB: factory, IDBKeyRange })).resolves.toBe(
      false
    );

    expect(lockManager.requests).toEqual([NAMESPACE_MIGRATION_LOCK_NAME]);
    expect(lockManager.starts).toEqual(lockManager.requests);
  });
});
