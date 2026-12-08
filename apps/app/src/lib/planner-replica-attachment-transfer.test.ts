import type { PlannerReplicaAttachmentTransfer } from "./planner-replica/replica";
import { ReplicaDatabase, type ReplicaOutboxRecord } from "./planner-replica/storage";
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

/**
 * The sync engine's attachment transfer hook (ADR 0056, "Transfer"): it runs once a sync has
 * uploaded every releasable outbox record and reached the head, and the engine uploads the
 * records a transfer releases in one more exchange.
 */

/** A server that applies every uploaded mutation; `uploads` lists each request's mutation IDs. */
function acknowledgingServer() {
  const uploads: string[][] = [];
  let revision = 1;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    uploads.push(request.mutations.map(({ mutationId }) => mutationId));
    const results = request.mutations.map(({ mutationId }) => {
      revision += 1;
      return { mutationId, status: "applied" as const, revision: String(revision) };
    });
    return jsonResponse(response({ results, cursor: String(revision) }));
  });
  return { fetcher, uploads };
}

async function liveReplica(fetcher: typeof fetch) {
  const databaseName = `replica-transfer-${crypto.randomUUID()}`;
  const replica = createPlannerReplica(
    options(databaseName, { initialTasks: [task()], fetch: fetcher })
  );
  await replica.initialize();
  return { replica, storage: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange) };
}

async function queued(storage: ReplicaDatabase): Promise<ReplicaOutboxRecord[]> {
  return storage.outbox.where("ownerId").equals(ownerId).toArray();
}

describe("planner replica attachment transfer", () => {
  it("runs after the outbox settles and uploads the records a transfer releases", async () => {
    const { fetcher, uploads } = acknowledgingServer();
    const { replica, storage } = await liveReplica(fetcher as typeof fetch);
    await replica.patch(task().id, { notes: "Waits for its file" });
    await replica.patch(task().id, { title: "Sent first" });
    // Stand in for a held `attachment-add`: take one record out until the transfer releases it.
    const [held, sentFirst] = await queued(storage);
    await storage.outbox.delete([ownerId, held!.mutationId]);

    const queuedAtTransfer: number[] = [];
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async ({ database, ownerId: id }) => {
      expect(id).toBe(ownerId);
      queuedAtTransfer.push(await database.outbox.where("ownerId").equals(id).count());
      if (transfer.mock.calls.length === 1) await database.outbox.put(held!);
    });
    replica.setAttachmentTransfer(transfer);
    await replica.sync();

    expect(uploads).toEqual([[sentFirst!.mutationId], [held!.mutationId]]);
    // Each run starts with an empty outbox: the task's changes were acknowledged first.
    expect(queuedAtTransfer).toEqual([0, 0]);
    expect(transfer).toHaveBeenCalledTimes(2);
    await expect(queued(storage)).resolves.toEqual([]);
  });

  it("ends the sync after one exchange when a transfer releases nothing", async () => {
    const { fetcher, uploads } = acknowledgingServer();
    const { replica } = await liveReplica(fetcher as typeof fetch);
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);
    replica.setAttachmentTransfer(transfer);

    await replica.sync();
    expect(uploads).toEqual([[]]);
    expect(transfer).toHaveBeenCalledTimes(1);

    replica.setAttachmentTransfer(null);
    await replica.sync();
    expect(uploads).toEqual([[], []]);
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("does not run a transfer when the sync fails before it reaches the head", async () => {
    const fetcher = vi.fn(async () => new Response("Unavailable", { status: 503 }));
    const { replica } = await liveReplica(fetcher as typeof fetch);
    const transfer = vi.fn<PlannerReplicaAttachmentTransfer>(async () => undefined);
    replica.setAttachmentTransfer(transfer);

    await expect(replica.sync()).rejects.toThrow();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("fails the sync when the transfer rejects", async () => {
    const { fetcher } = acknowledgingServer();
    const { replica, storage } = await liveReplica(fetcher as typeof fetch);
    replica.setAttachmentTransfer(async () => {
      throw new Error("Attachment transfer failed.");
    });

    await expect(replica.sync()).rejects.toThrow("Attachment transfer failed.");
    await expect(storage.meta.get(ownerId)).resolves.toMatchObject({
      lastError: "Attachment transfer failed."
    });
  });
});
