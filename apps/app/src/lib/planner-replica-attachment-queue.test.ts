import type { PutBlobResult } from "@vercel/blob";
import { TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE } from "@uredan/ui";
import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import {
  appendAttachmentAdd,
  AttachmentDeviceStorageError,
  pendingAttachmentBudget,
  PENDING_ATTACHMENT_FILES_MAX_BYTES,
  reconcileAttachmentFiles,
  stageAttachmentFile,
  STAGED_ATTACHMENT_FILE_GRACE_MS,
  type AttachmentFileStore
} from "./planner-replica/attachment-blobs";
import { createAttachmentTransfer } from "./planner-replica/attachment-transfer";
import {
  CONFLICT_RETRY_REBUILDERS,
  type ConflictRetryReplica
} from "./planner-replica/conflict-retry";
import { readTrashOnDevice } from "./planner-replica/page-replica";
import {
  PlannerReplicaClosedKindError,
  ReplicaAttachmentFileMissingError,
  ReplicaDatabase,
  type ReplicaAttachmentBlobRecord
} from "./planner-replica/storage";
import type { PlannerReplicaWrite } from "./planner-replica/task-operations";
import {
  removeTaskAttachmentOnDevice,
  undoTaskAttachmentRemoval
} from "./task-commands/attachments";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation,
  type SyncMutationResult
} from "./planner-sync-protocol";

/**
 * ADR 0056, "Local file storage" and "Upload queue", on a real replica against a scripted
 * `/api/sync`: a file is saved in two steps, its add is held until the upload releases it, and
 * the file leaves the device once the add is acknowledged, undone, or discarded.
 */

const taskId = "00000000-0000-4000-8000-000000000001";
const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

/** A task in the server's Trash, moved there at revision 4, as its `trashed-task` row says. */
const trashedId = "30000000-0000-4000-8000-000000000003";
const serverTrash = [
  {
    entityId: trashedId,
    revision: "4",
    entity: {
      task: task({ id: trashedId, title: "Archived plan", revision: "4" }),
      trashedAt: "2026-06-02T09:00:00.000Z"
    }
  }
];

type Answer = (mutation: SyncMutation) => SyncMutationResult | undefined;

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

const replicas: PlannerReplica[] = [];
const databases: string[] = [];
afterEach(async () => {
  for (const replica of replicas.splice(0)) replica.close();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica holding one acknowledged task. Its server applies every upload unless `answer`
 * settles it otherwise, and advertises the attachment kinds unless `features` says otherwise.
 * With `trash`, it sends its Trash (`serverTrash`) whenever a request asks for the `trashed-task`
 * snapshot, and the replica syncs again to take it.
 */
async function queueingReplica({
  answer,
  features = advertised,
  trash = false
}: { answer?: Answer; features?: string; trash?: boolean } = {}) {
  const sent: SyncMutation[] = [];
  const connection = { online: true };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const snapshotHeader =
      (init?.headers as Record<string, string> | undefined)?.["x-uredan-sync-entity-snapshot"] ??
      "";
    const snapshot =
      trash && snapshotHeader.includes("trashed-task")
        ? {
            entitySnapshots: [
              { entityKind: "trashed-task", revision: "5", entities: serverTrash, next: null }
            ]
          }
        : {};
    const mutations = request.mutations as SyncMutation[];
    sent.push(...mutations);
    const results = mutations.map(
      (mutation) =>
        answer?.(mutation) ?? {
          mutationId: mutation.mutationId,
          status: "applied" as const,
          revision: "6"
        }
    );
    return new Response(JSON.stringify(body({ cursor: "6", results, ...snapshot })), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": features }
    });
  });
  const databaseName = `replica-attachment-queue-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [task({ id: taskId })],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  replicas.push(replica);
  await replica.initialize();
  // The first sync learns the advertisement.
  await replica.sync();
  if (trash) await replica.sync();
  return { replica, sent, connection, databaseName };
}

let sequence = 0;
function attachmentId() {
  sequence += 1;
  return `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

function pdf(name = "brief.pdf", bytes = "waiting bytes") {
  return new File([bytes], name, { type: "application/pdf" });
}

const noEstimate = { estimate: async () => undefined };

async function files(store: AttachmentFileStore): Promise<ReplicaAttachmentBlobRecord[]> {
  return store.read(["attachmentBlobs"], (tables) =>
    tables.attachmentBlobs.where("ownerId").equals(store.ownerId).toArray()
  );
}

function queued(replica: PlannerReplica): SyncMutation[] {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation as SyncMutation);
}

function adds(mutations: readonly SyncMutation[]) {
  return mutations.filter(
    (mutation): mutation is Extract<SyncMutation, { kind: "add-attachment" }> =>
      mutation.kind === "add-attachment"
  );
}

/** Saves a file and queues its add: ADR 0056's two steps. */
async function saveAndQueue(replica: PlannerReplica, file: File = pdf()) {
  const store = replica.attachmentFiles();
  const staged = await stageAttachmentFile(
    store,
    { taskId, attachmentId: attachmentId(), file },
    noEstimate
  );
  await replica.write((write) => appendAttachmentAdd(write, staged));
  return staged;
}

/** Runs one transfer whose token route and Blob storage accept every upload. */
async function transfer(replica: PlannerReplica) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const { payload } = JSON.parse(String(init?.body)) as { payload: { clientPayload: string } };
    const { attachmentId } = JSON.parse(payload.clientPayload) as { attachmentId: string };
    return Response.json({ clientToken: `token-${attachmentId}` });
  });
  const put = vi.fn(async (pathname: string) => ({ pathname: `${pathname}-x1` }) as PutBlobResult);
  await createAttachmentTransfer({ fetch: fetcher as typeof fetch, put })({
    ...replica.attachmentFiles(),
    signal: new AbortController().signal
  });
  return put;
}

describe("saving a file on the device (ADR 0056, two-step write)", () => {
  it("writes the file staged, then stores it with its queued add in one write", async () => {
    const { replica } = await queueingReplica();
    const store = replica.attachmentFiles();
    const staged = await stageAttachmentFile(
      store,
      { taskId, attachmentId: attachmentId(), file: pdf("a/b\u0007.pdf", "abc") },
      noEstimate
    );
    expect(staged).toMatchObject({
      ownerId,
      taskId,
      // Sanitized as the online upload sanitizes it.
      filename: "a-b-.pdf",
      contentType: "application/pdf",
      sizeBytes: 3,
      // SHA-256 of "abc".
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      state: "staged"
    });
    expect(queued(replica)).toEqual([]);

    await replica.write((write) => appendAttachmentAdd(write, staged));

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "add-attachment",
        taskId,
        baseRevision: "1",
        attachmentId: staged.attachmentId,
        filename: "a-b-.pdf",
        contentType: "application/pdf",
        sizeBytes: 3,
        sha256: staged.sha256,
        pathname: null
      })
    ]);
    // A waiting file is pending work: it keeps its add queued until the add settles.
    expect(replica.getSnapshot().pendingCount).toBe(1);
    await expect(files(store)).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "stored" })
    ]);
  });

  it("refuses to queue a file that is no longer on the device, and commits nothing", async () => {
    const { replica } = await queueingReplica();
    const store = replica.attachmentFiles();
    const staged = await stageAttachmentFile(
      store,
      { taskId, attachmentId: attachmentId(), file: pdf() },
      noEstimate
    );
    await store.write(["attachmentBlobs"], (tables) =>
      tables.attachmentBlobs.delete([ownerId, staged.attachmentId])
    );

    await expect(
      replica.write((write) => appendAttachmentAdd(write, staged))
    ).rejects.toBeInstanceOf(ReplicaAttachmentFileMissingError);
    expect(queued(replica)).toEqual([]);
    expect(replica.getSnapshot().storageError).toBeNull();
  });

  it("queues nothing while the server does not advertise add-attachment", async () => {
    const { replica } = await queueingReplica({ features: "v1" });
    const staged = await stageAttachmentFile(
      replica.attachmentFiles(),
      { taskId, attachmentId: attachmentId(), file: pdf() },
      noEstimate
    );

    await expect(
      replica.write((write) => appendAttachmentAdd(write, staged))
    ).rejects.toBeInstanceOf(PlannerReplicaClosedKindError);
    expect(queued(replica)).toEqual([]);
    // The staged file has no add; the sweep deletes it after its grace period.
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ state: "staged" })
    ]);
  });
});

describe("a task in Trash's files (ADR 0056, Task in Trash)", () => {
  const trashServed = `${advertised}, entity:trashed-task`;
  /** A file the server saved on the task in Trash. */
  const savedInTrash = "20000000-0000-4000-8000-0000000000aa";

  function removals(mutations: readonly SyncMutation[]) {
    return mutations.filter(({ kind }) => kind === "remove-attachment");
  }

  async function stageFor(replica: PlannerReplica, forTask: string) {
    return stageAttachmentFile(
      replica.attachmentFiles(),
      { taskId: forTask, attachmentId: attachmentId(), file: pdf() },
      noEstimate
    );
  }

  function inPlanner(replica: PlannerReplica, id: string) {
    return replica.getSnapshot().tasks.some((task) => task.id === id);
  }

  it("queues the file on the stored Trash row's revision, uploads it, and leaves the task in Trash", async () => {
    const { replica, sent } = await queueingReplica({ features: trashServed, trash: true });
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
    const staged = await stageFor(replica, trashedId);

    await replica.write((write) => appendAttachmentAdd(write, staged));

    expect(adds(queued(replica))).toEqual([
      expect.objectContaining({
        taskId: trashedId,
        baseRevision: "4",
        attachmentId: staged.attachmentId,
        pathname: null
      })
    ]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({
        attachmentId: staged.attachmentId,
        taskId: trashedId,
        state: "stored"
      })
    ]);
    // The write adds no task row: the task stays out of the planner and in the device's Trash.
    expect(inPlanner(replica, trashedId)).toBe(false);
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);

    // A task with no row is ready to upload: the token route answers for a task in Trash.
    const put = await transfer(replica);
    expect(put).toHaveBeenCalledTimes(1);
    await replica.sync();

    expect(adds(sent)).toEqual([
      expect.objectContaining({
        taskId: trashedId,
        baseRevision: "4",
        pathname: `task-attachments/${ownerId}/${trashedId}/${staged.attachmentId}/brief.pdf-x1`
      })
    ]);
    // Acknowledged: the device copy goes, and the acknowledgement writes no task row either.
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
    expect(inPlanner(replica, trashedId)).toBe(false);
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
  });

  it("queues a refused add again with Upload again, and it uploads while the task stays in Trash", async () => {
    let refuse = true;
    const { replica, sent } = await queueingReplica({
      features: trashServed,
      trash: true,
      answer: (mutation) =>
        mutation.kind === "add-attachment" && refuse
          ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
          : undefined
    });
    const staged = await stageFor(replica, trashedId);
    await replica.write((write) => appendAttachmentAdd(write, staged));
    await transfer(replica);
    await replica.sync();
    const [conflict] = replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ taskId: trashedId });

    await expect(replica.resolveConflict(conflict!.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    const [again] = adds(queued(replica));
    expect(again).toMatchObject({
      taskId: trashedId,
      baseRevision: "4",
      attachmentId: staged.attachmentId,
      pathname: null
    });
    refuse = false;
    const put = await transfer(replica);
    expect(put).toHaveBeenCalledTimes(1);
    await replica.sync();

    expect(adds(sent)).toHaveLength(2);
    expect(adds(sent)[1]).toMatchObject({ mutationId: again!.mutationId, taskId: trashedId });
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
    expect(inPlanner(replica, trashedId)).toBe(false);
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
  });

  it("removes a saved file from task details on the Trash row's revision, with Undo while unsent", async () => {
    const { replica, sent, connection } = await queueingReplica({
      features: trashServed,
      trash: true
    });
    connection.online = false;

    await expect(
      removeTaskAttachmentOnDevice(replica, trashedId, savedInTrash, false)
    ).resolves.toBe("queued");
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "remove-attachment",
        taskId: trashedId,
        attachmentId: savedInTrash,
        baseRevision: "4"
      })
    ]);
    // Undo cancels it on the device, as for an active task.
    await expect(undoTaskAttachmentRemoval(replica, trashedId, savedInTrash)).resolves.toBe(true);
    expect(queued(replica)).toEqual([]);

    await removeTaskAttachmentOnDevice(replica, trashedId, savedInTrash, false);
    connection.online = true;
    await replica.sync();

    expect(removals(sent)).toEqual([
      expect.objectContaining({ taskId: trashedId, attachmentId: savedInTrash, baseRevision: "4" })
    ]);
    expect(queued(replica)).toEqual([]);
    expect(inPlanner(replica, trashedId)).toBe(false);
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
  });

  it("queues a refused removal again with Retry, and it is sent while the task stays in Trash", async () => {
    let refuse = true;
    const { replica, sent } = await queueingReplica({
      features: trashServed,
      trash: true,
      answer: (mutation) =>
        mutation.kind === "remove-attachment" && refuse
          ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
          : undefined
    });
    await removeTaskAttachmentOnDevice(replica, trashedId, savedInTrash, false);
    await replica.sync();
    const [conflict] = replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ taskId: trashedId });

    await expect(replica.resolveConflict(conflict!.mutationId, "retry")).resolves.toBe(true);

    const [again] = removals(queued(replica));
    expect(again).toMatchObject({ taskId: trashedId, baseRevision: "4" });
    refuse = false;
    await replica.sync();

    expect(removals(sent)).toHaveLength(2);
    expect(removals(sent)[1]).toMatchObject({ mutationId: again!.mutationId });
    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([]);
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
  });

  it("refuses a removal as before without a served Trash row, or through a delete queued here", async () => {
    const unserved = await queueingReplica();
    const database = new ReplicaDatabase(unserved.databaseName, indexedDB, IDBKeyRange);
    await database.trashedTasks.put({ ownerId, id: trashedId, ...serverTrash[0]! } as never);
    database.close();
    unserved.connection.online = false;
    await expect(
      removeTaskAttachmentOnDevice(unserved.replica, trashedId, savedInTrash, false)
    ).rejects.toThrow("Task not found.");
    expect(queued(unserved.replica)).toEqual([]);

    const served = await queueingReplica({ features: trashServed, trash: true });
    served.connection.online = false;
    await served.replica.delete(taskId);
    await expect(
      removeTaskAttachmentOnDevice(served.replica, taskId, savedInTrash, false)
    ).rejects.toThrow("Task not found.");
    expect(queued(served.replica).map(({ kind }) => kind)).toEqual(["delete"]);
  });

  it("refuses as before while the server does not serve trashed-task, even with a stored row", async () => {
    const { replica, databaseName } = await queueingReplica();
    // A row the replica holds for a kind it is not serving, as after the advertisement is withdrawn.
    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    await database.trashedTasks.put({ ownerId, id: trashedId, ...serverTrash[0]! } as never);
    database.close();
    const staged = await stageFor(replica, trashedId);

    await expect(replica.write((write) => appendAttachmentAdd(write, staged))).rejects.toThrow(
      "Task not found."
    );
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "staged" })
    ]);
  });

  it("refuses as before for a task in Trash only through a delete queued here", async () => {
    const { replica } = await queueingReplica({ features: trashServed, trash: true });
    await replica.delete(taskId);
    // The device's Trash shows it, but the server has no Trash row for it yet.
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toContain(taskId);
    const staged = await stageFor(replica, taskId);

    await expect(replica.write((write) => appendAttachmentAdd(write, staged))).rejects.toThrow(
      "Task not found."
    );
    expect(queued(replica).map(({ kind }) => kind)).toEqual(["delete"]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "staged" })
    ]);
  });

  it("queues nothing while the server does not advertise add-attachment", async () => {
    const { replica } = await queueingReplica({ features: "v1, entity:trashed-task", trash: true });
    expect((await readTrashOnDevice(replica))?.map(({ id }) => id)).toEqual([trashedId]);
    const staged = await stageFor(replica, trashedId);

    await expect(
      replica.write((write) => appendAttachmentAdd(write, staged))
    ).rejects.toBeInstanceOf(PlannerReplicaClosedKindError);
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "staged" })
    ]);
  });
});

describe("the pending-file budget (ADR 0056 decision A1)", () => {
  it("is 200 MB or 20% of the reported quota, whichever is smaller", async () => {
    const mb = 1024 * 1024;
    await expect(pendingAttachmentBudget(async () => ({ quota: 10_000 * mb }))).resolves.toBe(
      PENDING_ATTACHMENT_FILES_MAX_BYTES
    );
    await expect(pendingAttachmentBudget(async () => ({ quota: 100 * mb }))).resolves.toBe(20 * mb);
    // Without a usable estimate, the 200 MB cap alone applies.
    for (const estimate of [
      async () => undefined,
      async () => ({}),
      async () => ({ quota: 0 }),
      async () => Promise.reject(new Error("Unavailable"))
    ]) {
      await expect(pendingAttachmentBudget(estimate)).resolves.toBe(200 * mb);
    }
  });

  it("refuses a file over the budget, counting every file still waiting, and writes nothing", async () => {
    const { replica } = await queueingReplica();
    const store = replica.attachmentFiles();
    // 20% of 100 bytes.
    const estimate = async () => ({ quota: 100 });
    await stageAttachmentFile(
      store,
      { taskId, attachmentId: attachmentId(), file: pdf("one.pdf", "x".repeat(15)) },
      { estimate }
    );
    const refusedId = attachmentId();

    const refusal = stageAttachmentFile(
      store,
      { taskId, attachmentId: refusedId, file: pdf("two.pdf", "x".repeat(6)) },
      { estimate }
    );

    await expect(refusal).rejects.toBeInstanceOf(AttachmentDeviceStorageError);
    await expect(refusal).rejects.toMatchObject({
      attachmentId: refusedId,
      message: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE
    });
    await expect(files(store)).resolves.toHaveLength(1);
    // A field-scoped refusal, never the replica-wide unsafe-storage state.
    expect(replica.getSnapshot().storageError).toBeNull();
  });

  it("refuses a file the device has no room for with the same field-scoped error", async () => {
    const { replica } = await queueingReplica();
    const store = replica.attachmentFiles();
    const full: AttachmentFileStore = {
      ...store,
      write: async () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
    };

    await expect(
      stageAttachmentFile(full, { taskId, attachmentId: attachmentId(), file: pdf() }, noEstimate)
    ).rejects.toBeInstanceOf(AttachmentDeviceStorageError);
    expect(replica.getSnapshot().storageError).toBeNull();
  });
});

describe("a full device and the thumbnail cache (ADR 0056, Durability)", () => {
  const thumbnail = "data:image/png;base64,iVBORw0KGgo=";
  const cachedIds = [
    "30000000-0000-4000-8000-000000000001",
    "30000000-0000-4000-8000-000000000002"
  ];

  /** The replica's file store, whose file writes find the device full `times` times. */
  function fullFor(store: AttachmentFileStore, times: number) {
    const fileWrites: number[] = [];
    let full = times;
    const write = ((stores, scope) => {
      if (stores.includes("attachmentBlobs")) {
        fileWrites.push(fileWrites.length + 1);
        if (full > 0) {
          full -= 1;
          return Promise.reject(
            new DOMException("The quota has been exceeded.", "QuotaExceededError")
          );
        }
      }
      return store.write(stores, scope);
    }) as AttachmentFileStore["write"];
    return { store: { ...store, write }, fileWrites };
  }

  async function cachedThumbnails(replica: PlannerReplica) {
    return Promise.all(cachedIds.map((id) => replica.loadTaskAttachmentThumbnail(id)));
  }

  it("releases the cached thumbnails and saves the file", async () => {
    const { replica } = await queueingReplica();
    for (const id of cachedIds) await replica.cacheTaskAttachmentThumbnail(id, thumbnail);
    const { store, fileWrites } = fullFor(replica.attachmentFiles(), 1);
    const id = attachmentId();

    await stageAttachmentFile(store, { taskId, attachmentId: id, file: pdf() }, noEstimate);

    await expect(cachedThumbnails(replica)).resolves.toEqual([null, null]);
    expect(fileWrites).toHaveLength(2);
    await expect(files(store)).resolves.toEqual([
      expect.objectContaining({ attachmentId: id, state: "staged" })
    ]);
    expect(replica.getSnapshot().storageError).toBeNull();
  });

  it("refuses the file when the device is still full once the thumbnails are released", async () => {
    const { replica } = await queueingReplica();
    for (const id of cachedIds) await replica.cacheTaskAttachmentThumbnail(id, thumbnail);
    const { store, fileWrites } = fullFor(replica.attachmentFiles(), 2);

    await expect(
      stageAttachmentFile(store, { taskId, attachmentId: attachmentId(), file: pdf() }, noEstimate)
    ).rejects.toBeInstanceOf(AttachmentDeviceStorageError);

    await expect(cachedThumbnails(replica)).resolves.toEqual([null, null]);
    // Saved again once, not until it fits.
    expect(fileWrites).toHaveLength(2);
    await expect(files(store)).resolves.toEqual([]);
    expect(replica.getSnapshot().storageError).toBeNull();
  });

  it("refuses at once when no thumbnail is cached", async () => {
    const { replica } = await queueingReplica();
    const { store, fileWrites } = fullFor(replica.attachmentFiles(), 1);

    await expect(
      stageAttachmentFile(store, { taskId, attachmentId: attachmentId(), file: pdf() }, noEstimate)
    ).rejects.toBeInstanceOf(AttachmentDeviceStorageError);
    expect(fileWrites).toHaveLength(1);
  });

  it("keeps the thumbnails when the file is over the budget, a limit and not a full device", async () => {
    const { replica } = await queueingReplica();
    for (const id of cachedIds) await replica.cacheTaskAttachmentThumbnail(id, thumbnail);
    const store = replica.attachmentFiles();

    await expect(
      stageAttachmentFile(
        store,
        { taskId, attachmentId: attachmentId(), file: pdf("big.pdf", "x".repeat(30)) },
        // 20% of 100 bytes.
        { estimate: async () => ({ quota: 100 }) }
      )
    ).rejects.toBeInstanceOf(AttachmentDeviceStorageError);

    await expect(cachedThumbnails(replica)).resolves.toEqual([thumbnail, thumbnail]);
  });
});

describe("holding an add until its file uploads (ADR 0056, Gating)", () => {
  it("sends the task's other changes, then the add once the upload releases it", async () => {
    const { replica, sent } = await queueingReplica();
    const staged = await saveAndQueue(replica);
    await replica.patch(taskId, { title: "Renamed" });

    await replica.sync();

    // The rename went; the add waits for its upload.
    expect(sent.map(({ kind }) => kind)).toEqual(["patch"]);
    expect(adds(queued(replica))).toEqual([expect.objectContaining({ pathname: null })]);

    const put = await transfer(replica);
    expect(put).toHaveBeenCalledTimes(1);
    const pathname = `task-attachments/${ownerId}/${taskId}/${staged.attachmentId}/brief.pdf-x1`;
    await replica.sync();

    expect(adds(sent)).toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, pathname })
    ]);
    // Acknowledged: the device copy is gone with the record.
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });

  it("holds a later removal of the same file with it", async () => {
    const { replica, sent } = await queueingReplica();
    const staged = await saveAndQueue(replica);
    await replica.write(async (write) => {
      await write.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "remove-attachment",
        taskId,
        baseRevision: "1",
        attachmentId: staged.attachmentId
      } as never);
    });

    await replica.sync();

    expect(sent).toEqual([]);
    expect(queued(replica).map(({ kind }) => kind)).toEqual([
      "add-attachment",
      "remove-attachment"
    ]);
  });
});

describe("files leaving the device with their add", () => {
  it("deletes a capture's files when the unsynced capture is undone", async () => {
    const { replica, connection } = await queueingReplica();
    // Without Web Locks, a capture is undone only while sync is paused.
    connection.online = false;
    const captureId = "00000000-0000-4000-8000-000000000002";
    const store = replica.attachmentFiles();
    const staged = await stageAttachmentFile(
      store,
      { taskId: captureId, attachmentId: attachmentId(), file: pdf() },
      noEstimate
    );
    await replica.write(async (write) => {
      await write.create({
        id: captureId,
        title: "Capture",
        plannedDate: "2026-07-28",
        backlogWeekStart: null
      });
      await appendAttachmentAdd(write, staged);
    });
    await expect(files(store)).resolves.toHaveLength(1);

    await expect(replica.discardPendingCreate(captureId)).resolves.toMatchObject({
      id: captureId
    });

    expect(queued(replica)).toEqual([]);
    await expect(files(store)).resolves.toEqual([]);
  });

  it("keeps a refused add's file for Review, and Discard deletes it", async () => {
    const { replica } = await queueingReplica({
      answer: (mutation) =>
        mutation.kind === "add-attachment"
          ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
          : undefined
    });
    const staged = await saveAndQueue(replica);
    await transfer(replica);
    await replica.sync();
    const [conflict] = replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ status: "rejected", reason: "invalid" });
    await reconcileAttachmentFiles(replica.attachmentFiles());
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "uploaded" })
    ]);

    await expect(replica.resolveConflict(conflict!.mutationId, "discard")).resolves.toBe(true);

    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });
});

describe("Retry of a refused add: Upload again (ADR 0056, Conflicts and recovery)", () => {
  async function refusedAdd() {
    let refuse = true;
    const setup = await queueingReplica({
      answer: (mutation) =>
        mutation.kind === "add-attachment" && refuse
          ? { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
          : undefined
    });
    const staged = await saveAndQueue(setup.replica);
    await transfer(setup.replica);
    await setup.replica.sync();
    const [conflict] = setup.replica.getSnapshot().conflicts;
    return { ...setup, staged, conflict: conflict!, accept: () => (refuse = false) };
  }

  it("queues the file again and uploads it before the add is sent", async () => {
    const { replica, sent, staged, conflict, accept } = await refusedAdd();

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    const [again] = adds(queued(replica));
    expect(again).toMatchObject({
      attachmentId: staged.attachmentId,
      filename: staged.filename,
      sha256: staged.sha256,
      pathname: null
    });
    expect(again!.mutationId).not.toBe(conflict.mutationId);
    // The refused object is never sent again: the file uploads anew first.
    const [file] = await files(replica.attachmentFiles());
    expect(file).toMatchObject({ state: "stored" });
    expect(file).not.toHaveProperty("pathname");

    accept();
    await replica.sync();
    expect(adds(sent)).toHaveLength(1);
    const put = await transfer(replica);
    expect(put).toHaveBeenCalledTimes(1);
    await replica.sync();

    expect(adds(sent)).toHaveLength(2);
    expect(adds(sent)[1]).toMatchObject({ mutationId: again!.mutationId });
    expect(adds(sent)[1]!.pathname).toEqual(expect.any(String));
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });

  it("keeps the file when a Retry in another tab queued the add again before Discard", async () => {
    const { replica, staged, conflict } = await refusedAdd();
    // Another tab's Retry has queued the add again but not yet cleared the conflict.
    await expect(
      CONFLICT_RETRY_REBUILDERS["add-attachment"]!(
        conflict.mutation as Extract<SyncMutation, { kind: "add-attachment" }>,
        replica
      )
    ).resolves.toBe("queued");

    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(adds(queued(replica))).toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, pathname: null })
    ]);
    // The queued add still has its file, so it uploads instead of waiting forever.
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: staged.attachmentId, state: "stored" })
    ]);
  });

  it("queues nothing when Discard in another tab deleted the file first", async () => {
    const { replica, conflict } = await refusedAdd();
    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

    // The other tab's Retry, which read the conflict before the Discard, finds no file.
    await expect(
      CONFLICT_RETRY_REBUILDERS["add-attachment"]!(
        conflict.mutation as Extract<SyncMutation, { kind: "add-attachment" }>,
        replica
      )
    ).resolves.toBe("unavailable");

    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });

  it("stays in Review when the file is no longer on the device", async () => {
    const { replica, staged, conflict } = await refusedAdd();
    await replica
      .attachmentFiles()
      .write(["attachmentBlobs"], (tables) =>
        tables.attachmentBlobs.delete([ownerId, staged.attachmentId])
      );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(queued(replica)).toEqual([]);
  });
});

describe("reconciling files with their records", () => {
  it("sweeps files nothing refers to, keeping a staged file through its grace period", async () => {
    const { replica } = await queueingReplica();
    const store = replica.attachmentFiles();
    const now = new Date("2026-12-13T12:00:00.000Z");
    const stage = (minutesAgo: number) =>
      stageAttachmentFile(
        store,
        { taskId, attachmentId: attachmentId(), file: pdf() },
        { ...noEstimate, now: () => new Date(now.getTime() - minutesAgo * 60_000) }
      );
    const fresh = await stage(STAGED_ATTACHMENT_FILE_GRACE_MS / 60_000 - 1);
    const stale = await stage(STAGED_ATTACHMENT_FILE_GRACE_MS / 60_000);
    // Queued long ago, so it is referenced however old it is.
    const queuedFile = await stage(60);
    await replica.write((write) => appendAttachmentAdd(write, queuedFile));
    // Stored, but its record is gone: nothing can send or review it.
    const unreferenced = await stage(0);
    await store.write(["attachmentBlobs"], (tables) =>
      tables.attachmentBlobs.put({ ...unreferenced, state: "stored" })
    );

    await expect(reconcileAttachmentFiles(store, now)).resolves.toBe(2);

    const kept = (await files(store)).map(({ attachmentId }) => attachmentId).sort();
    expect(kept).toEqual([fresh.attachmentId, queuedFile.attachmentId].sort());
    expect(stale.attachmentId).not.toBe(unreferenced.attachmentId);
  });
});

describe("the attachment Retry rebuilders and the server's rows", () => {
  const attachment = "20000000-0000-4000-8000-0000000000ff";
  const otherTask = "00000000-0000-4000-8000-000000000009";
  const base = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    mutationId: "30000000-0000-4000-8000-0000000000ff",
    clientId: "40000000-0000-4000-8000-000000000001",
    clientSequence: "3",
    taskId,
    baseRevision: "1",
    attachmentId: attachment
  } as const;
  const add = {
    ...base,
    kind: "add-attachment",
    filename: "brief.pdf",
    contentType: "application/pdf",
    sizeBytes: 13,
    sha256: "0".repeat(64),
    pathname: "task-attachments/refused"
  } as const;
  const remove = { ...base, kind: "remove-attachment" } as const;

  /**
   * A replica whose server rows are `rows` (null: not served) and whose task is `current`. With
   * `trashed`, it stores a Trash row for the task at that revision, served unless `served` is
   * false.
   */
  function fakeReplica(
    rows: { id: string; taskId: string }[] | null,
    current = task({ id: taskId, revision: "7" }),
    trashed: { revision: string; served?: boolean } | null = null
  ) {
    const appended: unknown[] = [];
    const served = trashed !== null && trashed.served !== false;
    const replica: ConflictRetryReplica = {
      readProjectedEntities: (async () =>
        rows?.map(({ id, taskId }) => ({
          id,
          entity: { id, taskId },
          revision: "5",
          pending: false
        })) ?? null) as ConflictRetryReplica["readProjectedEntities"],
      write: (async (command: (write: PlannerReplicaWrite) => unknown) => ({
        result: await command({
          meta: {
            syncFeatures: { entityKinds: served ? ["trashed-task"] : [], mutationKinds: [] },
            entityFloors: served ? { "trashed-task": "5" } : {}
          },
          get: async (id: string) => (id === current?.id ? current : null),
          readStoredTrashedTask: async (id: string) =>
            trashed && id === taskId
              ? {
                  ownerId,
                  id,
                  revision: trashed.revision,
                  entity: {
                    task: task({ id, revision: trashed.revision }),
                    trashedAt: instant
                  }
                }
              : undefined,
          append: async (mutation: unknown) => {
            appended.push(mutation);
            return mutation;
          }
        } as unknown as PlannerReplicaWrite),
        tasks: new Map()
      })) as ConflictRetryReplica["write"],
      getSnapshot: () => ({ queuedChanges: [], pendingCreates: [] }),
      getGroupTasks: () => [],
      getListTasks: () => []
    };
    return { replica, appended };
  }

  const rebuild = CONFLICT_RETRY_REBUILDERS as Record<
    string,
    (mutation: unknown, replica: ConflictRetryReplica) => Promise<string>
  >;

  it("resolves an add the server already has without queueing it", async () => {
    const { replica, appended } = fakeReplica([{ id: attachment, taskId }]);
    await expect(rebuild["add-attachment"]!(add, replica)).resolves.toBe("unchanged");
    expect(appended).toEqual([]);
  });

  it("keeps an add for Review when its task is gone from this device", async () => {
    const { replica, appended } = fakeReplica([], null as never);
    await expect(rebuild["add-attachment"]!(add, replica)).resolves.toBe("unavailable");
    expect(appended).toEqual([]);
  });

  it("queues an add again for a task in Trash on its Trash row's revision", async () => {
    const { replica, appended } = fakeReplica([], null as never, { revision: "4" });
    await expect(rebuild["add-attachment"]!(add, replica)).resolves.toBe("queued");
    expect(appended).toEqual([
      expect.objectContaining({
        kind: "add-attachment",
        taskId,
        attachmentId: attachment,
        baseRevision: "4",
        // The refused object is never sent again: the file uploads anew first.
        pathname: null
      })
    ]);
  });

  it("queues a removal again for a task in Trash on its Trash row's revision", async () => {
    const { replica, appended } = fakeReplica(null, null as never, { revision: "4" });
    await expect(rebuild["remove-attachment"]!(remove, replica)).resolves.toBe("queued");
    expect(appended).toEqual([
      {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "remove-attachment",
        taskId,
        attachmentId: attachment,
        baseRevision: "4"
      }
    ]);
  });

  it("keeps a removal for Review with its task gone, or in Trash while trashed-task is not served", async () => {
    for (const trashed of [null, { revision: "4", served: false }]) {
      const { replica, appended } = fakeReplica(null, null as never, trashed);
      await expect(rebuild["remove-attachment"]!(remove, replica)).resolves.toBe("unavailable");
      expect(appended).toEqual([]);
    }
  });

  it("keeps an add for a task in Trash in Review while trashed-task is not served", async () => {
    const { replica, appended } = fakeReplica([], null as never, {
      revision: "4",
      served: false
    });
    await expect(rebuild["add-attachment"]!(add, replica)).resolves.toBe("unavailable");
    expect(appended).toEqual([]);
  });

  it("queues a removal again on the task's current revision", async () => {
    for (const rows of [null, [{ id: attachment, taskId }]]) {
      const { replica, appended } = fakeReplica(rows);
      await expect(rebuild["remove-attachment"]!(remove, replica)).resolves.toBe("queued");
      expect(appended).toEqual([
        {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          kind: "remove-attachment",
          taskId,
          attachmentId: attachment,
          baseRevision: "7"
        }
      ]);
    }
  });

  it("resolves a removal the server already made, and keeps one for another task", async () => {
    const gone = fakeReplica([]);
    await expect(rebuild["remove-attachment"]!(remove, gone.replica)).resolves.toBe("unchanged");
    const moved = fakeReplica([{ id: attachment, taskId: otherTask }]);
    await expect(rebuild["remove-attachment"]!(remove, moved.replica)).resolves.toBe("unavailable");
    const missing = fakeReplica(null, null as never);
    await expect(rebuild["remove-attachment"]!(remove, missing.replica)).resolves.toBe(
      "unavailable"
    );
    for (const { appended } of [gone, moved, missing]) expect(appended).toEqual([]);
  });
});
