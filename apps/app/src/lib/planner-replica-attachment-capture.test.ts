import {
  isTaskAttachmentDraftError,
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  type TaskAttachmentDraft
} from "@uredan/ui";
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
  ownerId,
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import {
  reconcileAttachmentFiles,
  STAGED_ATTACHMENT_FILE_GRACE_MS,
  type AttachmentFileStore
} from "./planner-replica/attachment-blobs";
import { followAttachmentUploads } from "./planner-replica/attachment-transfer";
import { PlannerReplica as PlannerReplicaEngine } from "./planner-replica/replica";
import {
  ReplicaAttachmentFileMissingError,
  type ReplicaAttachmentBlobRecord
} from "./planner-replica/storage";
import {
  parseSyncFeaturesHeader,
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation
} from "./planner-sync-protocol";
import {
  attachmentsSaveLocally,
  queueCaptureAttachments,
  queueCaptureFiles,
  saveCaptureFiles
} from "./task-commands/attachments";
import { uploadCaptureAttachments } from "./task-commands/capture";

const attachDraftsToTask = vi.hoisted(() =>
  vi.fn(async (_ownerId: string, _taskId: string, drafts: readonly unknown[]) => ({
    attachments: [],
    failures: [],
    adoptTaskVersion: () => null,
    drafts
  }))
);
vi.mock("./task-attachments-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./task-attachments-client")>()),
  attachDraftsToTask
}));

/**
 * ADR 0056 at capture: while `add-attachment` is advertised, files are saved on this device at
 * submit, before the task exists, and queued behind its create once it does.
 */

const existingTaskId = "00000000-0000-4000-8000-000000000001";
const captureId = "00000000-0000-4000-8000-000000000002";
const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

const replicas: PlannerReplica[] = [];
const databases: string[] = [];
afterEach(async () => {
  attachDraftsToTask.mockClear();
  for (const replica of replicas.splice(0)) replica.close();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/** A replica that learned the server's advertisement and holds one acknowledged task. */
async function captureReplica(features = advertised) {
  const sent: SyncMutation[] = [];
  const connection = { online: true };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const mutations = request.mutations as SyncMutation[];
    sent.push(...mutations);
    const results = mutations.map((mutation) => ({
      mutationId: mutation.mutationId,
      status: "applied" as const,
      revision: "6"
    }));
    return new Response(
      JSON.stringify({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results,
        changes: [],
        cursor: "6",
        continuation: null,
        hasMore: false,
        serverNow: instant,
        entitlement
      }),
      { headers: { "content-type": "application/json", "x-uredan-sync-features": features } }
    );
  });
  const databaseName = `replica-attachment-capture-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [task({ id: existingTaskId })],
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
function fileDraft(bytes = "waiting bytes", name = "brief.pdf"): TaskAttachmentDraft {
  sequence += 1;
  return {
    id: `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    kind: "file",
    file: new File([bytes], name, { type: "application/pdf" }),
    previewUrl: null
  };
}

const noEstimate = { estimate: async () => undefined };

async function files(store: AttachmentFileStore): Promise<ReplicaAttachmentBlobRecord[]> {
  return store.read(["attachmentBlobs"], (tables) =>
    tables.attachmentBlobs.where("ownerId").equals(store.ownerId).toArray()
  );
}

function queuedKinds(replica: PlannerReplica) {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => [
      mutation.kind,
      (mutation as { attachmentId?: string }).attachmentId ?? null
    ]);
}

async function capture(replica: PlannerReplica) {
  await replica.create({
    id: captureId,
    title: "Capture",
    plannedDate: "2026-07-28",
    backlogWeekStart: null
  });
}

describe("whether capture keeps files on the device", () => {
  it("follows the add-attachment advertisement", async () => {
    const { replica: closed } = await captureReplica("v1");
    const { replica: open } = await captureReplica();

    expect(attachmentsSaveLocally(closed)).toBe(false);
    expect(attachmentsSaveLocally(open)).toBe(true);
    expect(attachmentsSaveLocally(null)).toBe(false);
  });

  it("saves nothing at submit while the kind is not advertised", async () => {
    const { replica } = await captureReplica("v1");

    await saveCaptureFiles(replica, [fileDraft()], noEstimate);

    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });
});

describe("saving files at submit (ADR 0056, two-step write)", () => {
  it("saves each file before the task exists, then queues them behind its create", async () => {
    const { replica, sent } = await captureReplica();
    const drafts = [fileDraft("one"), fileDraft("two")];

    await saveCaptureFiles(replica, drafts, noEstimate);
    // Saved, but for no task yet: the create has not happened.
    await expect(files(replica.attachmentFiles())).resolves.toEqual(
      drafts.map(({ id }) =>
        expect.objectContaining({ attachmentId: id, taskId: "", state: "staged" })
      )
    );

    await capture(replica);
    await queueCaptureFiles(replica, captureId, drafts, noEstimate);

    expect(queuedKinds(replica)).toEqual([
      ["create", null],
      ["add-attachment", drafts[0]!.id],
      ["add-attachment", drafts[1]!.id]
    ]);
    // The write bound each file to the task and stored it.
    await expect(files(replica.attachmentFiles())).resolves.toEqual(
      drafts.map(({ id }) =>
        expect.objectContaining({ attachmentId: id, taskId: captureId, state: "stored" })
      )
    );
    // The adds wait for their uploads; the create goes now.
    await replica.sync();
    expect(sent.map(({ kind }) => kind)).toEqual(["create"]);
  });

  it("refuses a file the device cannot keep before the task exists, keeping no file of the batch", async () => {
    const { replica } = await captureReplica();
    const fits = fileDraft("12345");
    const tooBig = fileDraft("x".repeat(30));
    // A 100-byte quota leaves 20 bytes for files waiting to upload.
    const tinyQuota = { estimate: async () => ({ quota: 100 }) };

    const refusal = await saveCaptureFiles(replica, [fits, tooBig], tinyQuota).catch(
      (error: unknown) => error
    );

    expect(isTaskAttachmentDraftError(refusal)).toBe(true);
    expect(refusal).toMatchObject({
      message: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
      attachmentIds: [tooBig.id]
    });
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
    expect(replica.getSnapshot().storageError).toBeNull();
  });

  it("saves the same file again after a capture that failed, restarting its grace period", async () => {
    const { replica } = await captureReplica();
    const draft = fileDraft();
    const first = new Date("2026-07-28T09:00:00.000Z");
    const again = new Date("2026-07-28T09:30:00.000Z");
    await saveCaptureFiles(replica, [draft], { ...noEstimate, now: () => first });

    // The first create failed; the composer submits the same draft again.
    await saveCaptureFiles(replica, [draft], { ...noEstimate, now: () => again });

    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({
        attachmentId: draft.id,
        state: "staged",
        createdAt: again.toISOString()
      })
    ]);
  });

  it("leaves the files to the queue step when saving fails for another reason", async () => {
    const { replica } = await captureReplica();
    const store = replica.attachmentFiles();
    let writes = 0;
    const failing = {
      getSnapshot: replica.getSnapshot,
      attachmentFiles: () => ({
        ...store,
        write: ((stores, scope) => {
          writes += 1;
          if (writes === 2) return Promise.reject(new Error("The storage is unavailable."));
          return store.write(stores, scope);
        }) as AttachmentFileStore["write"]
      })
    };

    await expect(
      saveCaptureFiles(failing, [fileDraft(), fileDraft()], noEstimate)
    ).resolves.toBeUndefined();

    // The file saved before the failure is deleted again; the queue step saves both.
    await expect(files(store)).resolves.toEqual([]);
  });
});

describe("queueing a capture's files (ADR 0056, Upload queue)", () => {
  it("queues a file the sweep deleted while the composer stayed open", async () => {
    const { replica } = await captureReplica();
    const draft = fileDraft();
    await saveCaptureFiles(replica, [draft], noEstimate);
    // Another tab sweeps once the staged file outlives its grace period.
    await expect(
      reconcileAttachmentFiles(
        replica.attachmentFiles(),
        new Date(Date.now() + STAGED_ATTACHMENT_FILE_GRACE_MS + 60_000)
      )
    ).resolves.toBe(1);
    await capture(replica);

    await queueCaptureFiles(replica, captureId, [draft], noEstimate);

    expect(queuedKinds(replica)).toEqual([
      ["create", null],
      ["add-attachment", draft.id]
    ]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([
      expect.objectContaining({ attachmentId: draft.id, taskId: captureId, state: "stored" })
    ]);
  });

  it("saves a file again, once, when it disappears just before the write", async () => {
    const { replica } = await captureReplica();
    const draft = fileDraft();
    await saveCaptureFiles(replica, [draft], noEstimate);
    await capture(replica);
    const store = replica.attachmentFiles();
    const sweep = () =>
      store.write(["attachmentBlobs"], (tables) =>
        tables.attachmentBlobs.delete([ownerId, draft.id])
      );
    let writes = 0;
    const racing = {
      attachmentFiles: () => store,
      write: (async (command) => {
        writes += 1;
        // Another tab's sweep lands between reading the file and the write.
        if (writes === 1) await sweep();
        return replica.write(command);
      }) as PlannerReplica["write"]
    };

    await queueCaptureFiles(racing, captureId, [draft], noEstimate);

    expect(writes).toBe(2);
    expect(queuedKinds(replica)).toEqual([
      ["create", null],
      ["add-attachment", draft.id]
    ]);

    // Gone again on the second write: the capture reports it instead of trying forever.
    const again = fileDraft();
    writes = 0;
    const alwaysSwept = {
      attachmentFiles: () => store,
      write: (async (command) => {
        writes += 1;
        await store.write(["attachmentBlobs"], (tables) =>
          tables.attachmentBlobs.delete([ownerId, again.id])
        );
        return replica.write(command);
      }) as PlannerReplica["write"]
    };
    await expect(
      queueCaptureFiles(alwaysSwept, captureId, [again], noEstimate)
    ).rejects.toBeInstanceOf(ReplicaAttachmentFileMissingError);
    expect(writes).toBe(2);
  });

  it("queues nothing twice for a file already queued", async () => {
    const { replica } = await captureReplica();
    const draft = fileDraft();
    await capture(replica);
    await queueCaptureFiles(replica, captureId, [draft], noEstimate);

    await queueCaptureFiles(replica, captureId, [draft], noEstimate);

    expect(queuedKinds(replica)).toEqual([
      ["create", null],
      ["add-attachment", draft.id]
    ]);
  });
});

describe("a captured task's attachments", () => {
  it("queues files at once, and sends image links online once the create is acknowledged", async () => {
    const { replica, sent } = await captureReplica();
    const draft = fileDraft();
    const link: TaskAttachmentDraft = {
      id: "20000000-0000-4000-8000-0000000000aa",
      kind: "image_url",
      url: "https://example.test/a.png"
    };
    await saveCaptureFiles(replica, [draft, link], noEstimate);
    await capture(replica);

    const result = await uploadCaptureAttachments(replica, ownerId, captureId, [draft, link]);

    expect(result.failures).toEqual([]);
    expect(queuedKinds(replica)).toEqual([["add-attachment", draft.id]]);
    expect(sent.map(({ kind }) => kind)).toEqual(["create"]);
    expect(attachDraftsToTask).toHaveBeenCalledExactlyOnceWith(ownerId, captureId, [link]);
  });

  it("never waits for the create when there are only files", async () => {
    const { replica, sent, connection } = await captureReplica();
    connection.online = false;
    const draft = fileDraft();
    await capture(replica);

    const result = await queueCaptureAttachments(replica, ownerId, captureId, [draft], noEstimate);

    expect(result).toMatchObject({ attachments: [], failures: [] });
    expect(sent).toEqual([]);
    expect(attachDraftsToTask).not.toHaveBeenCalled();
    expect(queuedKinds(replica)).toEqual([
      ["create", null],
      ["add-attachment", draft.id]
    ]);
  });

  it("starts a sync once the files are queued, which sends the create", async () => {
    const { replica, sent } = await captureReplica();
    await capture(replica);

    await queueCaptureAttachments(replica, ownerId, captureId, [fileDraft()], noEstimate);

    await vi.waitFor(() => expect(sent.map(({ kind }) => kind)).toEqual(["create"]));
  });

  it("reports every file as a failure when they cannot be queued", async () => {
    const { replica } = await captureReplica();
    const drafts = [fileDraft(), fileDraft()];

    // No such task on this device.
    const result = await queueCaptureAttachments(replica, ownerId, captureId, drafts, noEstimate);

    expect(result.failures.map(({ draft }) => draft)).toEqual(drafts);
    expect(result.failures[0]!.error.message).toBe("Task not found.");
    expect(queuedKinds(replica)).toEqual([]);
  });

  it("keeps the online upload while the kind is not advertised", async () => {
    const { replica } = await captureReplica("v1");
    const draft = fileDraft();

    await uploadCaptureAttachments(replica, ownerId, existingTaskId, [draft]);

    expect(attachDraftsToTask).toHaveBeenCalledExactlyOnceWith(ownerId, existingTaskId, [draft]);
    await expect(files(replica.attachmentFiles())).resolves.toEqual([]);
  });
});

describe("registering the upload on a page replica", () => {
  it("registers a page replica's transfer once the server advertises add-attachment", async () => {
    const register = vi.spyOn(PlannerReplicaEngine.prototype, "setAttachmentTransfer");
    try {
      await captureReplica("v1");
      expect(register.mock.calls.filter(([transfer]) => transfer !== null)).toEqual([]);

      await captureReplica();
      expect(register.mock.calls.filter(([transfer]) => transfer !== null)).toEqual([
        [expect.any(Function)]
      ]);
    } finally {
      register.mockRestore();
    }
  });

  it("registers the transfer only while add-attachment is advertised", () => {
    let features: string | null = null;
    const listeners = new Set<() => void>();
    const setAttachmentTransfer = vi.fn();
    const replica = {
      getSnapshot: () =>
        ({ syncFeatures: parseSyncFeaturesHeader(features) }) as ReturnType<
          PlannerReplica["getSnapshot"]
        >,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setAttachmentTransfer
    };
    const transfer = vi.fn();
    const notify = () => listeners.forEach((listener) => listener());

    const stop = followAttachmentUploads(replica, transfer);
    expect(setAttachmentTransfer).not.toHaveBeenCalled();

    features = advertised;
    notify();
    notify();
    expect(setAttachmentTransfer.mock.calls).toEqual([[transfer]]);

    features = "v1";
    notify();
    expect(setAttachmentTransfer.mock.calls).toEqual([[transfer], [null]]);

    stop();
    features = advertised;
    notify();
    expect(setAttachmentTransfer).toHaveBeenCalledTimes(2);
  });
});
