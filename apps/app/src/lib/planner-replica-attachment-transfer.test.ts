import { afterEach } from "vitest";

import type {
  PlannerReplicaAttachmentTransfer,
  PlannerReplicaAttachmentTransferContext
} from "./planner-replica/replica";
import {
  ACTIVE_REPLICA_META_KEY,
  ReplicaDatabase,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";
import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  indexedDB,
  it,
  jsonResponse,
  options,
  ownerId,
  response,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerReplica } from "./planner-replica";
import { SyncActivityTracker } from "./sync-activity";

/**
 * The sync engine's attachment transfer hook (ADR 0056, "Transfer"): it runs in the sync leader
 * once a sync has uploaded every releasable outbox record and reached the head, and the engine
 * uploads the records a transfer releases in one more exchange. A transfer can neither hold the
 * sync lock forever nor fail the task sync, and its writes are fenced to the owner's session.
 */

afterEach(() => {
  resetTabCoordination();
});

/**
 * A server that applies every uploaded mutation, except those in `deferred`, which a closed gate
 * holds (ADR 0055, "Rollback"); `uploads` lists each request's mutation IDs.
 */
function acknowledgingServer() {
  const uploads: string[][] = [];
  const deferred = new Set<string>();
  let revision = 1;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    uploads.push(request.mutations.map(({ mutationId }) => mutationId));
    const results = request.mutations.map(({ mutationId }) => {
      if (deferred.has(mutationId)) {
        return { mutationId, status: "deferred" as const, reason: "gate-closed" as const };
      }
      revision += 1;
      return { mutationId, status: "applied" as const, revision: String(revision) };
    });
    // A `deferred` result is part of the revision-3 response only.
    return jsonResponse({ ...response({ cursor: String(revision) }), results });
  });
  return { fetcher, uploads, deferred };
}

type LiveReplicaOptions = {
  databaseName?: string;
  /** Web Locks and leader election, as in a browser; off leaves this tab without a lock. */
  leadership?: boolean;
  attachmentTransferDeadlineMs?: number;
  syncActivity?: SyncActivityTracker;
  online?: () => boolean;
};

async function liveReplica(fetcher: typeof fetch, settings: LiveReplicaOptions = {}) {
  const databaseName = settings.databaseName ?? `replica-transfer-${crypto.randomUUID()}`;
  const leadership = settings.leadership ?? true;
  const replica = createPlannerReplica({
    ...options(databaseName, {
      initialTasks: [task()],
      fetch: fetcher,
      ...(settings.online ? { online: settings.online } : {})
    }),
    ...(leadership ? { syncLeadership: true } : {}),
    attachmentTransferDeadlineMs: settings.attachmentTransferDeadlineMs,
    syncActivity: settings.syncActivity
  });
  await replica.initialize();
  if (leadership) {
    await (replica as unknown as { leadership: { start(): Promise<void> } }).leadership.start();
  }
  return { replica, storage: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange) };
}

async function leaderReplica(fetcher: typeof fetch, settings: LiveReplicaOptions = {}) {
  const locks = installTabCoordination(new TestLockManager());
  const opened = await liveReplica(fetcher, settings);
  await vi.waitFor(() => expect(opened.replica.isSyncLeader).toBe(true));
  return { ...opened, locks };
}

function syncLockHeld(locks: TestLockManager): boolean {
  return locks.granted.some((name) => name.includes("-sync:") && locks.isHeld(name));
}

function stopLeadership(replica: PlannerReplica) {
  (replica as unknown as { leadership: { stop(): void } }).leadership.stop();
}

async function queued(storage: ReplicaDatabase): Promise<ReplicaOutboxRecord[]> {
  return storage.outbox.where("ownerId").equals(ownerId).toArray();
}

/**
 * A leader that queues `notes` edits offline, so the sync each edit requests waits, then comes
 * back online. The first edit is taken out of the outbox to stand in for a held
 * `attachment-add` that a transfer releases.
 */
async function leaderWithHeldRecord(
  fetcher: typeof fetch,
  edits: readonly string[],
  settings: LiveReplicaOptions = {}
) {
  let connected = false;
  const opened = await leaderReplica(fetcher, { ...settings, online: () => connected });
  for (const notes of edits) await opened.replica.patch(task().id, { notes });
  const [held, ...rest] = await queued(opened.storage);
  await opened.storage.outbox.delete([ownerId, held!.mutationId]);
  connected = true;
  return { ...opened, held: held!, rest };
}

/** A transfer that waits until the test lets it go, then calls `after` with its context. */
function gatedTransfer(after: (context: PlannerReplicaAttachmentTransferContext) => Promise<void>) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let started!: (context: PlannerReplicaAttachmentTransferContext) => void;
  const running = new Promise<PlannerReplicaAttachmentTransferContext>((resolve) => {
    started = resolve;
  });
  const outcome: { error: unknown } = { error: null };
  const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async (context) => {
    started(context);
    await gate;
    try {
      await after(context);
    } catch (error) {
      outcome.error = error;
      throw error;
    }
  });
  return { transfer, open, running, outcome };
}

describe("planner replica attachment transfer", () => {
  it("runs after the outbox settles and uploads the records a transfer releases", async () => {
    const { fetcher, uploads } = acknowledgingServer();
    const syncActivity = new SyncActivityTracker();
    const { replica, storage, held, rest } = await leaderWithHeldRecord(
      fetcher as typeof fetch,
      ["Waits for its file", "Sent first"],
      { syncActivity }
    );
    const [sentFirst] = rest;

    const queuedAtTransfer: number[] = [];
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async (context) => {
      expect(context.ownerId).toBe(ownerId);
      expect(context.signal.aborted).toBe(false);
      queuedAtTransfer.push(
        await context.read(["outbox"], (tables) =>
          tables.outbox.where("ownerId").equals(context.ownerId).count()
        )
      );
      if (transfer.mock.calls.length === 1) {
        await context.write(["outbox"], (tables) => tables.outbox.put(held));
      }
    });
    replica.setAttachmentTransfer(transfer);
    await replica.sync();

    expect(uploads).toEqual([[sentFirst!.mutationId], [held.mutationId]]);
    // Each run starts with an empty outbox: the task's changes were acknowledged first.
    expect(queuedAtTransfer).toEqual([0, 0]);
    expect(transfer).toHaveBeenCalledTimes(2);
    await expect(queued(storage)).resolves.toEqual([]);
    // The exchange that only uploads released records is not counted as a received page. Sync
    // details list the newest activity first.
    const [lastRun, firstRun, tasks] = syncActivity.getSnapshot();
    expect(tasks).toMatchObject({
      label: "Tasks",
      status: "succeeded",
      counts: [
        { label: "Changes acknowledged", value: 2 },
        { label: "Task updates received", value: 0 },
        { label: "Pages received", value: 1 },
        { label: "Attachment exchanges", value: 1 }
      ]
    });
    expect([firstRun, lastRun]).toMatchObject([
      { label: "Attachments", status: "succeeded" },
      { label: "Attachments", status: "succeeded" }
    ]);
    replica.close();
  });

  it("ends the sync after one exchange when a transfer releases nothing", async () => {
    const { fetcher, uploads } = acknowledgingServer();
    const { replica } = await leaderReplica(fetcher as typeof fetch);
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);
    replica.setAttachmentTransfer(transfer);

    await replica.sync();
    expect(uploads).toEqual([[]]);
    expect(transfer).toHaveBeenCalledTimes(1);

    replica.setAttachmentTransfer(null);
    await replica.sync();
    expect(uploads).toEqual([[], []]);
    expect(transfer).toHaveBeenCalledTimes(1);
    replica.close();
  });

  it("ends the sync when a closed gate holds a record the transfer released", async () => {
    const { fetcher, uploads, deferred } = acknowledgingServer();
    const { replica, storage, held } = await leaderWithHeldRecord(fetcher as typeof fetch, [
      "Held for a file"
    ]);
    deferred.add(held.mutationId);
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async (context) => {
      if (transfer.mock.calls.length > 1) return;
      await context.write(["outbox"], async (tables) => {
        await tables.outbox.put(held);
      });
    });
    replica.setAttachmentTransfer(transfer);

    // The held record is offered once, then waits for the gate without another exchange.
    await expect(replica.sync()).resolves.toMatchObject({ syncError: null });
    expect(uploads).toEqual([[], [held.mutationId]]);
    expect(transfer).toHaveBeenCalledTimes(2);
    await expect(queued(storage)).resolves.toEqual([
      expect.objectContaining({ mutationId: held.mutationId })
    ]);
    replica.close();
  });

  it("does not run a transfer when the sync fails before it reaches the head", async () => {
    const fetcher = vi.fn(async () => new Response("Unavailable", { status: 503 }));
    const { replica } = await leaderReplica(fetcher as typeof fetch);
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);
    replica.setAttachmentTransfer(transfer);

    await expect(replica.sync()).rejects.toThrow();
    expect(transfer).not.toHaveBeenCalled();
    replica.close();
  });

  it("reports a rejecting transfer as attachment state, not as a task-sync failure", async () => {
    const { fetcher } = acknowledgingServer();
    const syncActivity = new SyncActivityTracker();
    const { replica, storage } = await leaderReplica(fetcher as typeof fetch, { syncActivity });
    replica.setAttachmentTransfer(async () => {
      throw new Error("Upload refused (413).");
    });

    // The task sync reached the head, so it succeeds: no error banner and no backoff.
    await expect(replica.sync()).resolves.toMatchObject({ syncError: null });
    expect(replica.attachmentTransferError).toBe("Upload refused (413).");
    await expect(storage.meta.get(ownerId)).resolves.toMatchObject({ lastError: null });
    expect(syncActivity.getSnapshot()).toMatchObject([
      { label: "Attachments", status: "failed" },
      { label: "Tasks", status: "succeeded" }
    ]);
    await expect(replica.attemptSync({ reason: "trigger" })).resolves.toMatchObject({
      status: "synced"
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    // A later run that finishes clears the attachment error.
    replica.setAttachmentTransfer(async () => undefined);
    await replica.sync();
    expect(replica.attachmentTransferError).toBeNull();
    replica.close();
  });

  it("stops waiting for a hung transfer at the deadline, so later syncs still run", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica, locks } = await leaderReplica(fetcher as typeof fetch, {
      attachmentTransferDeadlineMs: 20
    });
    let release!: () => void;
    const contexts: PlannerReplicaAttachmentTransferContext[] = [];
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(
      (context) =>
        new Promise<void>((resolve) => {
          contexts.push(context);
          release = resolve;
        })
    );
    replica.setAttachmentTransfer(transfer);

    await expect(replica.sync()).resolves.toMatchObject({ syncError: null });
    expect(contexts[0]!.signal.aborted).toBe(true);
    expect(replica.attachmentTransferError).toMatch(/took too long/);
    expect(syncLockHeld(locks)).toBe(false);

    // The abandoned run has not settled, so the next sync does not start another beside it.
    const second = await Promise.race([
      replica.sync().then(() => "synced"),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 500))
    ]);
    expect(second).toBe("synced");
    expect(transfer).toHaveBeenCalledTimes(1);

    // Once it settles, the next sync starts a fresh run with a fresh signal.
    release();
    await vi.waitFor(async () => {
      await replica.sync();
      expect(transfer).toHaveBeenCalledTimes(2);
    });
    expect(contexts[1]!.signal.aborted).toBe(true);
    replica.close();
  });

  it("cancels a transfer on close, releases the sync lock, and refuses its writes", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica, locks } = await leaderReplica(fetcher as typeof fetch);
    const { transfer, open, running, outcome } = gatedTransfer((context) =>
      context.write(["outbox"], async () => undefined)
    );
    replica.setAttachmentTransfer(transfer);

    const syncing = replica.sync();
    const context = await running;
    replica.close();

    // The sync ends with the closed database, as any sync interrupted by close does.
    await expect(syncing).rejects.toThrow();
    expect(context.signal.aborted).toBe(true);
    expect(syncLockHeld(locks)).toBe(false);
    open();
    await vi.waitFor(() => expect(outcome.error).toBeTruthy());

    // A closed replica drops its transfer and ignores a new one.
    replica.setAttachmentTransfer(transfer);
    expect((replica as unknown as { attachmentTransfer: unknown }).attachmentTransfer).toBeNull();
  });

  it("cancels a transfer on purge and refuses the writes it makes afterwards", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica, storage, locks, held } = await leaderWithHeldRecord(fetcher as typeof fetch, [
      "Held for a file"
    ]);
    const { transfer, open, running, outcome } = gatedTransfer((context) =>
      context.write(["outbox"], async (tables) => {
        await tables.outbox.put(held);
      })
    );
    replica.setAttachmentTransfer(transfer);

    const syncing = replica.sync();
    const context = await running;
    await replica.purge();

    await expect(syncing).rejects.toThrow("The attachment transfer was cancelled.");
    expect(context.signal.aborted).toBe(true);
    expect(syncLockHeld(locks)).toBe(false);
    open();
    await vi.waitFor(() => expect(outcome.error).toBeTruthy());
    await expect(queued(storage)).resolves.toEqual([]);
    replica.close();
  });

  it("cancels a transfer when this tab loses leadership, without failing the sync", async () => {
    const { fetcher } = acknowledgingServer();
    const syncActivity = new SyncActivityTracker();
    const { replica, storage, locks } = await leaderReplica(fetcher as typeof fetch, {
      syncActivity
    });
    const { transfer, open, running, outcome } = gatedTransfer((context) =>
      context.write(["outbox"], async () => undefined)
    );
    replica.setAttachmentTransfer(transfer);

    const syncing = replica.sync();
    const context = await running;
    stopLeadership(replica);

    await expect(syncing).resolves.toMatchObject({ syncError: null });
    expect(context.signal.aborted).toBe(true);
    expect(replica.attachmentTransferError).toBeNull();
    expect(syncLockHeld(locks)).toBe(false);
    await expect(storage.meta.get(ownerId)).resolves.toMatchObject({ lastError: null });
    expect(syncActivity.getSnapshot()).toMatchObject([
      { label: "Attachments", status: "cancelled" },
      { label: "Tasks", status: "succeeded" }
    ]);
    open();
    await vi.waitFor(() => expect(outcome.error).toBeTruthy());
    replica.close();
  });

  it("clears an earlier failure report when a later run is cancelled", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica } = await leaderReplica(fetcher as typeof fetch);
    replica.setAttachmentTransfer(async () => {
      throw new Error("A file could not upload yet. It retries automatically.");
    });
    await replica.sync();
    expect(replica.attachmentTransferError).toBe(
      "A file could not upload yet. It retries automatically."
    );

    const { transfer, open, running } = gatedTransfer(async () => undefined);
    replica.setAttachmentTransfer(transfer);
    const syncing = replica.sync();
    await running;
    stopLeadership(replica);

    await expect(syncing).resolves.toMatchObject({ syncError: null });
    // A follower does not move files, so the leader's old report no longer applies.
    expect(replica.attachmentTransferError).toBeNull();
    open();
    replica.close();
  });

  it("clears the failure report when the transfer is removed", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica } = await leaderReplica(fetcher as typeof fetch);
    replica.setAttachmentTransfer(async () => {
      throw new Error("A file could not upload yet. It retries automatically.");
    });
    await replica.sync();
    expect(replica.attachmentTransferError).not.toBeNull();

    replica.setAttachmentTransfer(null);

    expect(replica.attachmentTransferError).toBeNull();
    replica.close();
  });

  it("clears the failure report when this tab stops leading between runs", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica } = await leaderReplica(fetcher as typeof fetch);
    replica.setAttachmentTransfer(async () => {
      throw new Error("A file could not upload yet. It retries automatically.");
    });
    await replica.sync();
    expect(replica.attachmentTransferError).not.toBeNull();

    stopLeadership(replica);

    await vi.waitFor(() => expect(replica.isSyncLeader).toBe(false));
    expect(replica.attachmentTransferError).toBeNull();
    replica.close();
  });

  it("fences a transfer's writes to the owner's active session", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica, storage, held } = await leaderWithHeldRecord(fetcher as typeof fetch, [
      "Held for a file"
    ]);
    const { transfer, open, running, outcome } = gatedTransfer((context) =>
      context.write(["outbox"], async (tables) => {
        await tables.outbox.put(held);
      })
    );
    replica.setAttachmentTransfer(transfer);

    const syncing = replica.sync();
    await running;
    // Another tab switched the device to another account before this tab heard about it.
    await storage.meta.update(ACTIVE_REPLICA_META_KEY, { activeOwnerId: "owner-two" });
    open();

    await syncing.catch(() => undefined);
    expect(outcome.error).toEqual(new Error("The planner account changed."));
    await expect(queued(storage)).resolves.toEqual([]);
    replica.close();
  });

  it("never runs a transfer outside the sync leader", async () => {
    const { fetcher } = acknowledgingServer();
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);

    // Without Web Locks no tab holds leadership, so files wait rather than upload twice.
    const unlocked = await liveReplica(fetcher as typeof fetch, { leadership: false });
    unlocked.replica.setAttachmentTransfer(transfer);
    await unlocked.replica.sync();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(transfer).not.toHaveBeenCalled();
    unlocked.replica.close();

    // A follower that syncs itself, as when forwarding to the leader fails, never transfers.
    const databaseName = `replica-transfer-tabs-${crypto.randomUUID()}`;
    const leader = await leaderReplica(fetcher as typeof fetch, { databaseName });
    const follower = await liveReplica(fetcher as typeof fetch, { databaseName });
    await vi.waitFor(() => expect(follower.replica.isSyncLeader).toBe(false));
    follower.replica.setAttachmentTransfer(transfer);
    await (
      follower.replica as unknown as {
        attemptLocalSync(options: object, userGesture: boolean): Promise<unknown>;
      }
    ).attemptLocalSync({}, false);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(transfer).not.toHaveBeenCalled();
    follower.replica.close();
    leader.replica.close();
  });
});
