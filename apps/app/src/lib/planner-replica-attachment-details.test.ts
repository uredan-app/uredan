import { isTaskAttachmentDraftError, type TaskAttachmentDraft } from "@uredan/ui";
import { afterEach, vi } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  indexedDB,
  instant,
  it,
  options,
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import type { AttachmentFileStore } from "./planner-replica/attachment-blobs";
import { cancelUnsentAttachmentChange } from "./planner-replica/page-replica";
import { createPlannerReplica as createEngineReplica } from "./planner-replica/replica";
import type { ReplicaAttachmentBlobRecord } from "./planner-replica/storage";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncMutation } from "./planner-sync-protocol";
import {
  addTaskFiles,
  queuedTaskAttachments,
  removeTaskAttachmentOnDevice,
  TaskAttachmentLimitError,
  undoTaskAttachmentRemoval
} from "./task-commands/attachments";
import { MAX_TASK_ATTACHMENTS } from "./task-attachments-client";

/**
 * ADR 0056 in task details: while `add-attachment` is advertised, files are saved on this device
 * and queued for an existing task, a file never uploaded is cancelled locally, and a saved file's
 * removal is queued with Undo while it is unsent.
 */

const taskId = "00000000-0000-4000-8000-000000000001";
const otherTaskId = "00000000-0000-4000-8000-000000000003";
const savedId = "30000000-0000-4000-8000-000000000001";
const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

const replicas: PlannerReplica[] = [];
const databases: string[] = [];
afterEach(async () => {
  Reflect.deleteProperty(navigator, "locks");
  for (const replica of replicas.splice(0)) replica.close();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/** A replica that learned the advertisement and holds two acknowledged tasks. */
async function detailsReplica(create = createPlannerReplica) {
  const sent: SyncMutation[] = [];
  const connection = { online: true };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const mutations = request.mutations as SyncMutation[];
    sent.push(...mutations);
    return new Response(
      JSON.stringify({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results: mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision: "6"
        })),
        changes: [],
        cursor: "6",
        continuation: null,
        hasMore: false,
        serverNow: instant,
        entitlement
      }),
      { headers: { "content-type": "application/json", "x-uredan-sync-features": advertised } }
    );
  });
  const databaseName = `replica-attachment-details-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = create(
    options(databaseName, {
      initialTasks: [task({ id: taskId }), task({ id: otherTaskId })],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  replicas.push(replica);
  await replica.initialize();
  await replica.sync();
  return { replica, sent, connection };
}

let sequence = 0;
function fileDraft(bytes = "waiting bytes"): TaskAttachmentDraft {
  sequence += 1;
  return {
    id: `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    kind: "file",
    file: new File([bytes], "brief.pdf", { type: "application/pdf" }),
    previewUrl: null
  };
}

const noEstimate = { estimate: async () => undefined };

async function files(store: AttachmentFileStore): Promise<ReplicaAttachmentBlobRecord[]> {
  return store.read(["attachmentBlobs"], (tables) =>
    tables.attachmentBlobs.where("ownerId").equals(store.ownerId).toArray()
  );
}

function queued(replica: PlannerReplica) {
  return replica.getSnapshot().queuedChanges.map(({ taskId: queuedTaskId, mutation }) => ({
    taskId: queuedTaskId,
    kind: mutation.kind,
    attachmentId: "attachmentId" in mutation ? mutation.attachmentId : undefined
  }));
}

/** Marks every queued record as attempted, as a sync request does before it is sent. */
async function markAttempted(replica: PlannerReplica) {
  await replica.attachmentFiles().write(["outbox"], async (tables) => {
    const records = await tables.outbox.toArray();
    await tables.outbox.bulkPut(records.map((record) => ({ ...record, attempts: 1 })));
  });
}

/** A Web Locks stub whose sync lock is free, or held by a sync in another tab. */
function stubLocks(held: boolean) {
  const request = vi.fn(
    async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<unknown>) =>
      callback(held ? null : { name: _name })
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  return request;
}

describe("adding files in task details (ADR 0056, two-step write)", () => {
  it("saves the files on this device and queues their adds for the task", async () => {
    const { replica, sent } = await detailsReplica();
    const first = fileDraft();
    const second = fileDraft("more bytes");

    await addTaskFiles(replica, taskId, [first, second], 0, noEstimate);

    expect(queued(replica)).toEqual([
      { taskId, kind: "add-attachment", attachmentId: first.id },
      { taskId, kind: "add-attachment", attachmentId: second.id }
    ]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: first.id, taskId, state: "stored" }),
      expect.objectContaining({ attachmentId: second.id, taskId, state: "stored" })
    ]);
    // The adds wait for their uploads; nothing is sent yet.
    await vi.waitFor(() => expect(replica.getSnapshot().phase).not.toBe("syncing"));
    expect(sent).toEqual([]);
  });

  it("refuses files that would take the task over 20 before saving any", async () => {
    const { replica } = await detailsReplica();

    await expect(
      addTaskFiles(replica, taskId, [fileDraft(), fileDraft()], MAX_TASK_ATTACHMENTS - 1)
    ).rejects.toBeInstanceOf(TaskAttachmentLimitError);

    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });

  it("refuses a file the device cannot keep, saving and queueing nothing", async () => {
    const { replica } = await detailsReplica();
    const kept = fileDraft("ok");
    const tooBig = fileDraft("x".repeat(30));

    const refusal = await addTaskFiles(replica, taskId, [kept, tooBig], 0, {
      estimate: async () => ({ quota: 100 })
    }).catch((error: unknown) => error);

    expect(isTaskAttachmentDraftError(refusal)).toBe(true);
    expect(refusal).toMatchObject({ attachmentIds: [tooBig.id] });
    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });

  it("adds no file for an image link, which keeps the online path", async () => {
    const { replica } = await detailsReplica();

    await addTaskFiles(
      replica,
      taskId,
      [{ id: crypto.randomUUID(), kind: "image_url", url: "https://images.example.test/a.png" }],
      0
    );

    expect(queued(replica)).toEqual([]);
  });
});

describe("reading a task's queued attachment changes", () => {
  it("lists a task's queued files and hides its queued removals", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    const kept = fileDraft();
    const removedAfterAdd = fileDraft();
    await addTaskFiles(replica, taskId, [kept, removedAfterAdd], 0, noEstimate);
    await addTaskFiles(replica, otherTaskId, [fileDraft()], 0, noEstimate);
    await markAttempted(replica);
    await removeTaskAttachmentOnDevice(replica, taskId, removedAfterAdd.id, true);
    await removeTaskAttachmentOnDevice(replica, taskId, savedId, false);

    const changes = queuedTaskAttachments(replica.getSnapshot().queuedChanges, taskId);

    expect(changes.files).toEqual([
      {
        id: kept.id,
        taskId,
        filename: "brief.pdf",
        contentType: "application/pdf",
        sizeBytes: "waiting bytes".length
      }
    ]);
    expect([...changes.removed]).toEqual([removedAfterAdd.id, savedId]);
    // Without a task, every task's queued files, oldest first.
    expect(
      queuedTaskAttachments(replica.getSnapshot().queuedChanges).files.map(
        ({ taskId: fileTaskId }) => fileTaskId
      )
    ).toEqual([taskId, otherTaskId]);
  });
});

describe("removing an attachment in task details (ADR 0056, Removal)", () => {
  it("cancels a file never sent, deleting its record and its file together", async () => {
    const { replica, connection, sent } = await detailsReplica();
    connection.online = false;
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "cancelled"
    );

    expect(queued(replica)).toEqual([]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
    expect(sent).toEqual([]);
  });

  it("cancels under the sync lock when Web Locks are available, even online", async () => {
    const { replica } = await detailsReplica();
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);
    await vi.waitFor(() => expect(replica.getSnapshot().phase).not.toBe("syncing"));
    const request = stubLocks(false);

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "cancelled"
    );

    expect(request).toHaveBeenCalledWith(
      expect.stringContaining(":"),
      { ifAvailable: true },
      expect.any(Function)
    );
    expect(queued(replica)).toEqual([]);
  });

  it("queues a removal after the add while a sync holds the lock", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);
    stubLocks(true);

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "queued"
    );

    expect(queued(replica)).toEqual([
      { taskId, kind: "add-attachment", attachmentId: draft.id },
      { taskId, kind: "remove-attachment", attachmentId: draft.id }
    ]);
    // The file stays for the add, which may still upload; the removal follows it.
    await expect(files(replica.attachmentFiles())).resolves.toHaveLength(1);
  });

  it("queues a removal after an add that may have reached the server", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);
    await markAttempted(replica);

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "queued"
    );

    expect(queued(replica).map(({ kind }) => kind)).toEqual([
      "add-attachment",
      "remove-attachment"
    ]);
  });

  it("queues a removal while online without Web Locks, where an upload cannot be ruled out", async () => {
    // Node 26 exposes locks on the prototype. Shadow it for this no-lock browser case.
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    const { replica } = await detailsReplica();
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);
    // No sync is running: only being online rules the cancel out.
    await replica.sync();
    await vi.waitFor(() => expect(replica.getSnapshot().phase).toBe("idle"));

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "queued"
    );
  });

  it("queues a saved attachment's removal on the task's revision", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;

    await expect(removeTaskAttachmentOnDevice(replica, taskId, savedId, false)).resolves.toBe(
      "queued"
    );

    const [removal] = replica.getSnapshot().queuedChanges;
    expect(removal!.mutation).toMatchObject({
      kind: "remove-attachment",
      taskId,
      attachmentId: savedId,
      baseRevision: expect.any(String)
    });
  });

  it("undoes a queued removal while it is unsent", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    await removeTaskAttachmentOnDevice(replica, taskId, savedId, false);

    await expect(undoTaskAttachmentRemoval(replica, taskId, savedId)).resolves.toBe(true);

    expect(queued(replica)).toEqual([]);
  });

  it("does not undo a removal that may have reached the server", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    await removeTaskAttachmentOnDevice(replica, taskId, savedId, false);
    await markAttempted(replica);

    await expect(undoTaskAttachmentRemoval(replica, taskId, savedId)).resolves.toBe(false);

    expect(queued(replica).map(({ kind }) => kind)).toEqual(["remove-attachment"]);
  });

  it("undoes only the removal, keeping the file's queued add", async () => {
    const { replica, connection } = await detailsReplica();
    connection.online = false;
    const draft = fileDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);
    await markAttempted(replica);
    await removeTaskAttachmentOnDevice(replica, taskId, draft.id, true);

    await expect(undoTaskAttachmentRemoval(replica, taskId, draft.id)).resolves.toBe(true);

    expect(queued(replica).map(({ kind }) => kind)).toEqual(["add-attachment"]);
    await expect(files(replica.attachmentFiles())).resolves.toHaveLength(1);
  });

  it("cancels nothing on a replica that is not a page's", async () => {
    const { replica, connection } = await detailsReplica(createEngineReplica as never);
    connection.online = false;
    await removeTaskAttachmentOnDevice(replica, taskId, savedId, false);

    await expect(
      cancelUnsentAttachmentChange(replica, taskId, savedId, "remove-attachment")
    ).resolves.toBe(false);
    expect(queued(replica).map(({ kind }) => kind)).toEqual(["remove-attachment"]);
  });
});
