import type { TaskAttachmentDraft } from "@uredan/ui";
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
  task
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerReplica } from "./planner-replica";
import { moveRefusedAttachmentAdd } from "./planner-replica/attachment-blobs";
import { applyMutation } from "./planner-replica/task-materialization";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  syncMutationSchema,
  type SyncMutation
} from "./planner-sync-protocol";
import {
  addTaskFiles,
  removeTaskAttachmentOnDevice,
  undoTaskAttachmentRemoval,
  unsyncedFileIds
} from "./task-commands/attachments";

/**
 * A task card's preview follows this device's queued attachment changes (ADR 0056), as the server
 * picks it: the task's oldest image. A queued image is newer than every stored one, so it becomes
 * the preview only when the task has none, and removing the preview clears it until the server's
 * row names the next image. A change that leaves the queue without reaching the server (cancelled,
 * undone, or refused into Review) leaves the preview as the server's row has it.
 */

const at = "2026-12-14T10:00:00.000Z";
const taskId = "00000000-0000-4000-8000-000000000001";
const previewedTaskId = "00000000-0000-4000-8000-000000000002";
const savedId = "30000000-0000-4000-8000-000000000001";
const saved = { id: savedId, filename: "plan.png", contentType: "image/png" };
const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

function attachmentMutation(kind: string, fields: Record<string, unknown>): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    clientSequence: "1",
    taskId,
    baseRevision: "1",
    kind,
    ...fields
  });
}

function add(attachmentId: string, filename: string, contentType: string): SyncMutation {
  return attachmentMutation("add-attachment", {
    attachmentId,
    filename,
    contentType,
    sizeBytes: 12,
    sha256: "a".repeat(64),
    pathname: null
  });
}

describe("the preview a queued attachment change projects", () => {
  const imageId = "20000000-0000-4000-8000-000000000001";

  it("makes a queued image the preview of a task with none", () => {
    expect(
      applyMutation(task({ id: taskId }), add(imageId, "site.png", "image/png"), at)
    ).toMatchObject({
      attachmentPreview: { id: imageId, filename: "site.png", contentType: "image/png" },
      updatedAt: at
    });
  });

  it("keeps an existing preview, which the server keeps as the older image", () => {
    const current = task({ id: taskId, attachmentPreview: saved });
    expect(applyMutation(current, add(imageId, "site.png", "image/png"), at)).toBe(current);
  });

  it("does not preview a file that is not an image", () => {
    const current = task({ id: taskId });
    expect(applyMutation(current, add(imageId, "brief.pdf", "application/pdf"), at)).toBe(current);
  });

  it("clears the preview when it is removed, and only then", () => {
    const current = task({ id: taskId, attachmentPreview: saved });
    expect(
      applyMutation(current, attachmentMutation("remove-attachment", { attachmentId: savedId }), at)
    ).toMatchObject({ attachmentPreview: null, updatedAt: at });
    expect(
      applyMutation(current, attachmentMutation("remove-attachment", { attachmentId: imageId }), at)
    ).toBe(current);
  });
});

const replicas: PlannerReplica[] = [];
const databases: string[] = [];
afterEach(async () => {
  for (const replica of replicas.splice(0)) replica.close();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/** An offline replica that learned the advertisement and holds a task with and without a preview. */
async function previewReplica() {
  const connection = { online: true };
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          results: [],
          changes: [],
          cursor: "6",
          continuation: null,
          hasMore: false,
          serverNow: instant,
          entitlement
        }),
        { headers: { "content-type": "application/json", "x-uredan-sync-features": advertised } }
      )
  );
  const databaseName = `replica-attachment-preview-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [task({ id: taskId }), task({ id: previewedTaskId, attachmentPreview: saved })],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  replicas.push(replica);
  await replica.initialize();
  await replica.sync();
  connection.online = false;
  return replica;
}

let sequence = 0;
function imageDraft(): TaskAttachmentDraft {
  sequence += 1;
  return {
    id: `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    kind: "file",
    file: new File(["image bytes"], "site.png", { type: "image/png" }),
    previewUrl: null
  };
}

const noEstimate = { estimate: async () => undefined };

function preview(replica: PlannerReplica, id: string) {
  return replica.getSnapshot().tasks.find((candidate) => candidate.id === id)?.attachmentPreview;
}

describe("a card's preview on the replica (ADR 0056)", () => {
  it("shows an image queued in details as the preview of a task with none", async () => {
    const replica = await previewReplica();
    const draft = imageDraft();

    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);

    expect(preview(replica, taskId)).toEqual({
      id: draft.id,
      filename: "site.png",
      contentType: "image/png"
    });
    await addTaskFiles(replica, previewedTaskId, [imageDraft()], 1, noEstimate);
    expect(preview(replica, previewedTaskId)).toEqual(saved);
  });

  it("drops the preview of a file cancelled before it was sent", async () => {
    const replica = await previewReplica();
    const draft = imageDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);

    await expect(removeTaskAttachmentOnDevice(replica, taskId, draft.id, true)).resolves.toBe(
      "cancelled"
    );

    expect(preview(replica, taskId)).toBeNull();
  });

  it("clears a removed preview, and restores it when the removal is undone", async () => {
    const replica = await previewReplica();

    await expect(
      removeTaskAttachmentOnDevice(replica, previewedTaskId, savedId, false)
    ).resolves.toBe("queued");
    expect(preview(replica, previewedTaskId)).toBeNull();

    await expect(undoTaskAttachmentRemoval(replica, previewedTaskId, savedId)).resolves.toBe(true);
    expect(preview(replica, previewedTaskId)).toEqual(saved);
  });

  it("drops the preview of a file whose upload is refused into Review", async () => {
    const replica = await previewReplica();
    const draft = imageDraft();
    await addTaskFiles(replica, taskId, [draft], 0, noEstimate);

    // As the transfer files a refused upload, in one transaction.
    const store = replica.attachmentFiles();
    const row = await store.write(
      ["attachmentBlobs", "outbox", "conflicts", "tasks"],
      async (tables) => {
        const file = await tables.attachmentBlobs.get([store.ownerId, draft.id]);
        await expect(moveRefusedAttachmentAdd(tables, file!, "refused", at)).resolves.toBe(true);
        return tables.tasks.get([store.ownerId, taskId]);
      }
    );

    expect(row?.task?.attachmentPreview ?? null).toBeNull();
  });
});

/** A sync route that acknowledges every change and advertises both attachment kinds. */
function acknowledgingSync() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const { mutations = [] } = JSON.parse(String(init?.body ?? "{}")) as {
      mutations?: { mutationId: string }[];
    };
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
}

/**
 * With a channel between tabs, as in a browser, a refresh rereads only the queue. Each tab must
 * still reread the row a cancelled, undone, or refused change rebuilt.
 */
describe("a card's preview in tabs that share a channel (ADR 0056)", () => {
  afterEach(() => resetTabCoordination());

  async function openTab(
    databaseName: string,
    settings: { online: () => boolean; leader?: boolean }
  ) {
    const replica = createPlannerReplica({
      ...options(databaseName, {
        initialTasks: [
          task({ id: taskId }),
          task({ id: previewedTaskId, attachmentPreview: saved })
        ],
        fetch: acknowledgingSync() as typeof fetch,
        online: settings.online
      }),
      ...(settings.leader ? { syncLeadership: true } : {})
    } as never);
    replicas.push(replica);
    await replica.initialize();
    if (settings.leader) {
      await (replica as unknown as { leadership: { start(): Promise<void> } }).leadership.start();
      await vi.waitFor(() => expect(replica.isSyncLeader).toBe(true));
    }
    return replica;
  }

  it("rereads a cancelled file's and an undone removal's rows in this tab and the other", async () => {
    installTabCoordination(new TestLockManager());
    const databaseName = `replica-attachment-preview-tabs-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const connection = { online: true };
    const online = () => connection.online;
    const first = await openTab(databaseName, { online });
    await first.sync();
    connection.online = false;
    const second = await openTab(databaseName, { online });
    const draft = imageDraft();

    await addTaskFiles(first, taskId, [draft], 0, noEstimate);
    expect(preview(first, taskId)).toMatchObject({ id: draft.id });
    await vi.waitFor(() => expect(preview(second, taskId)).toMatchObject({ id: draft.id }));

    await expect(removeTaskAttachmentOnDevice(first, taskId, draft.id, true)).resolves.toBe(
      "cancelled"
    );
    expect(preview(first, taskId)).toBeNull();
    await vi.waitFor(() => expect(preview(second, taskId)).toBeNull());

    await removeTaskAttachmentOnDevice(first, previewedTaskId, savedId, false);
    await vi.waitFor(() => expect(preview(second, previewedTaskId)).toBeNull());
    await expect(undoTaskAttachmentRemoval(first, previewedTaskId, savedId)).resolves.toBe(true);
    expect(preview(first, previewedTaskId)).toEqual(saved);
    await vi.waitFor(() => expect(preview(second, previewedTaskId)).toEqual(saved));
  });

  it("rereads the row of a file the upload route refuses, in the leader and the other tab", async () => {
    installTabCoordination(new TestLockManager());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: "Refused.", code: "unsafe_request" }, { status: 403 })
      )
    );
    const databaseName = `replica-attachment-preview-refused-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const connection = { online: true };
    const leader = await openTab(databaseName, { online: () => connection.online, leader: true });
    await leader.sync();
    connection.online = false;
    const other = await openTab(databaseName, { online: () => false });
    const draft = imageDraft();

    await addTaskFiles(leader, taskId, [draft], 0, noEstimate);
    await vi.waitFor(() => expect(preview(other, taskId)).toMatchObject({ id: draft.id }));
    expect(preview(leader, taskId)).toMatchObject({ id: draft.id });
    connection.online = true;
    await leader.sync();

    await vi.waitFor(() => expect(leader.getSnapshot().conflicts).toHaveLength(1));
    expect(preview(leader, taskId)).toBeNull();
    await vi.waitFor(() => expect(preview(other, taskId)).toBeNull());
  });

  it("keeps a refused preview unsynced while the transfer's run goes on", async () => {
    installTabCoordination(new TestLockManager());
    const refused = imageDraft();
    const held = imageDraft();
    let releaseHeld: (response: Response) => void = () => undefined;
    const refusal = () =>
      Response.json({ error: "Refused.", code: "unsafe_request" }, { status: 403 });
    // The first file is refused at once; the second's upload is still running.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const { payload } = JSON.parse(String(init?.body)) as {
          payload: { clientPayload: string };
        };
        const { attachmentId } = JSON.parse(payload.clientPayload) as { attachmentId: string };
        if (attachmentId !== held.id) return refusal();
        return new Promise<Response>((resolve) => (releaseHeld = resolve));
      })
    );
    const databaseName = `replica-attachment-preview-window-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const connection = { online: true };
    const leader = await openTab(databaseName, { online: () => connection.online, leader: true });
    await leader.sync();
    connection.online = false;
    const other = await openTab(databaseName, { online: () => false });
    await addTaskFiles(leader, taskId, [refused], 0, noEstimate);
    await addTaskFiles(leader, previewedTaskId, [held], 0, noEstimate);
    await vi.waitFor(() => expect(preview(other, taskId)).toMatchObject({ id: refused.id }));

    connection.online = true;
    const syncing = leader.sync();
    // Any command in the other tab rereads the queue, and Review with it, but not the rows.
    const rereadQueue = (replica: PlannerReplica) =>
      (replica as unknown as { refresh(): Promise<unknown> }).refresh();
    await vi.waitFor(async () => {
      await rereadQueue(other);
      expect(other.getSnapshot().conflicts).toHaveLength(1);
    });
    const snapshot = other.getSnapshot();
    expect(
      snapshot.queuedChanges.some(
        ({ mutation }) => mutation.kind === "add-attachment" && mutation.attachmentId === refused.id
      )
    ).toBe(false);
    // The row still names the refused file as the preview, so the card must keep treating it as
    // a file the server does not have: the device's copy, and no thumbnail request.
    expect(preview(other, taskId)).toMatchObject({ id: refused.id });
    expect(unsyncedFileIds(snapshot)).toContain(refused.id);

    releaseHeld(refusal());
    await syncing;
    expect(leader.getSnapshot().conflicts).toHaveLength(2);
    expect(preview(leader, taskId)).toBeNull();
    await vi.waitFor(() => expect(preview(other, taskId)).toBeNull());
  });

  it("rereads the row of a refused file discarded during the run, in this tab and the other", async () => {
    installTabCoordination(new TestLockManager());
    const refused = imageDraft();
    const held = imageDraft();
    let releaseHeld: (response: Response) => void = () => undefined;
    const refusal = () =>
      Response.json({ error: "Refused.", code: "unsafe_request" }, { status: 403 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const { payload } = JSON.parse(String(init?.body)) as {
          payload: { clientPayload: string };
        };
        const { attachmentId } = JSON.parse(payload.clientPayload) as { attachmentId: string };
        if (attachmentId !== held.id) return refusal();
        return new Promise<Response>((resolve) => (releaseHeld = resolve));
      })
    );
    const databaseName = `replica-attachment-preview-discard-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const connection = { online: true };
    const leader = await openTab(databaseName, { online: () => connection.online, leader: true });
    await leader.sync();
    connection.online = false;
    const other = await openTab(databaseName, { online: () => false });
    await addTaskFiles(leader, taskId, [refused], 0, noEstimate);
    await addTaskFiles(leader, previewedTaskId, [held], 0, noEstimate);
    await vi.waitFor(() => expect(preview(other, taskId)).toMatchObject({ id: refused.id }));

    connection.online = true;
    const syncing = leader.sync();
    const rereadQueue = (replica: PlannerReplica) =>
      (replica as unknown as { refresh(): Promise<unknown> }).refresh();
    await vi.waitFor(async () => {
      await rereadQueue(other);
      expect(other.getSnapshot().conflicts).toHaveLength(1);
    });
    expect(preview(other, taskId)).toMatchObject({ id: refused.id });

    // No published snapshot may name the refused file as the preview once it is in neither the
    // queue nor Review: the card would ask the server for it.
    const unsafe: string[] = [];
    const watch = (name: string, replica: PlannerReplica) =>
      replica.subscribe(() => {
        const snapshot = replica.getSnapshot();
        if (
          preview(replica, taskId)?.id === refused.id &&
          !unsyncedFileIds(snapshot).includes(refused.id)
        ) {
          unsafe.push(name);
        }
      });
    const stops = [watch("discarding tab", other), watch("leader", leader)];
    try {
      const [conflict] = other.getSnapshot().conflicts;
      await expect(other.resolveConflict(conflict!.mutationId, "discard")).resolves.toBe(true);
      expect(other.getSnapshot().conflicts).toHaveLength(0);
      expect(preview(other, taskId)).toBeNull();
      await vi.waitFor(() => expect(preview(leader, taskId)).toBeNull());
      expect(unsafe).toEqual([]);
    } finally {
      for (const stop of stops) stop();
    }

    releaseHeld(refusal());
    await syncing;
    expect(leader.getSnapshot().conflicts).toHaveLength(1);
    expect(preview(leader, taskId)).toBeNull();
    expect(preview(other, taskId)).toBeNull();
  });
});
