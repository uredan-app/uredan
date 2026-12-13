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
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncMutation } from "./planner-sync-protocol";
import {
  addTaskFiles,
  readAttachmentReview,
  readTaskFilesOnDevice,
  removeTaskAttachmentOnDevice,
  unsyncedFileCounts
} from "./task-commands/attachments";

/**
 * The files this device lists (ADR 0056, "Descriptors"), which task details and the Files view
 * read offline: the `attachment` kind's stored rows with their tasks, and, while `add-attachment`
 * is advertised, this device's queued files folded over them.
 */

const activeTask = "10000000-0000-4000-8000-000000000001";
const completedTask = "10000000-0000-4000-8000-000000000002";
const trashedTask = "10000000-0000-4000-8000-000000000003";
const unknownTask = "10000000-0000-4000-8000-000000000004";
const fileA = "a0000000-0000-4000-8000-00000000000a";
const fileB = "b0000000-0000-4000-8000-00000000000b";
const fileC = "c0000000-0000-4000-8000-00000000000c";
const fileD = "d0000000-0000-4000-8000-00000000000d";

function descriptor(
  id: string,
  taskId: string,
  filename: string,
  createdAt: string,
  contentType = "application/pdf"
) {
  return { id, taskId, filename, contentType, sizeBytes: 2048, createdAt };
}

const stored = [
  descriptor(fileA, activeTask, "brief.pdf", "2026-07-01T09:00:00.000Z"),
  descriptor(fileB, completedTask, "receipt.png", "2026-07-03T09:00:00.000Z", "image/png"),
  descriptor(fileC, trashedTask, "old.pdf", "2026-07-02T09:00:00.000Z"),
  descriptor(fileD, unknownTask, "lost.pdf", "2026-06-30T09:00:00.000Z")
];

const replicas: PlannerReplica[] = [];
const databases: string[] = [];
afterEach(async () => {
  for (const replica of replicas.splice(0)) replica.close();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica holding an active and a completed task. The first sync learns `features`; the second
 * takes the snapshots of the entity kinds it lists.
 */
async function filesReplica(features: string) {
  const sent: SyncMutation[] = [];
  const connection = { online: true };
  let calls = 0;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const mutations = request.mutations as SyncMutation[];
    sent.push(...mutations);
    const entitySnapshots =
      calls === 2
        ? [
            ...(features.includes("entity:attachment")
              ? [
                  {
                    entityKind: "attachment",
                    revision: "5",
                    entities: stored.map((entity) => ({
                      entityId: entity.id,
                      revision: "4",
                      entity
                    })),
                    next: null
                  }
                ]
              : []),
            ...(features.includes("entity:trashed-task")
              ? [
                  {
                    entityKind: "trashed-task",
                    revision: "5",
                    entities: [
                      {
                        entityId: trashedTask,
                        revision: "4",
                        entity: {
                          task: task({ id: trashedTask, title: "Retired plan" }),
                          trashedAt: instant
                        }
                      }
                    ],
                    next: null
                  }
                ]
              : [])
          ]
        : [];
    return new Response(
      JSON.stringify({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results: mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision: "6"
        })),
        changes: [],
        cursor: "5",
        continuation: null,
        hasMore: false,
        serverNow: instant,
        entitlement,
        ...(entitySnapshots.length > 0 ? { entitySnapshots } : {})
      }),
      { headers: { "content-type": "application/json", "x-uredan-sync-features": features } }
    );
  });
  const databaseName = `replica-attachment-files-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [
        task({ id: activeTask, title: "Write the brief" }),
        task({ id: completedTask, title: "Pay the invoice", completedAt: instant })
      ],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  replicas.push(replica);
  await replica.initialize();
  await replica.sync();
  await replica.sync();
  return { replica, sent, connection };
}

const allKinds =
  "v1, entity:attachment, entity:trashed-task, mutation:add-attachment, mutation:remove-attachment";

function fileDraft(id: string, name = "draft.pdf"): TaskAttachmentDraft {
  return {
    id,
    kind: "file",
    file: new File(["waiting bytes"], name, { type: "application/pdf" }),
    previewUrl: null
  };
}

const noEstimate = { estimate: async () => undefined };

describe("files on this device (ADR 0056, Descriptors)", () => {
  it("answers nothing until the server serves the attachment kind", async () => {
    const unadvertised = await filesReplica("v1, mutation:add-attachment");
    await expect(readTaskFilesOnDevice(unadvertised.replica, { queued: true })).resolves.toBeNull();
    await expect(
      readTaskFilesOnDevice(unadvertised.replica, { taskId: activeTask, queued: false })
    ).resolves.toBeNull();
  });

  it("lists stored files newest first, each with its task as this device holds it", async () => {
    const { replica } = await filesReplica(allKinds);
    const files = await readTaskFilesOnDevice(replica, { queued: true });
    expect(files).toEqual([
      {
        ...stored[1],
        queued: false,
        task: { title: "Pay the invoice", completed: true, trashed: false }
      },
      {
        ...stored[2],
        queued: false,
        task: { title: "Retired plan", completed: false, trashed: true }
      },
      {
        ...stored[0],
        queued: false,
        task: { title: "Write the brief", completed: false, trashed: false }
      },
      // The server lists a file with its task, and only Trash takes a task off this device.
      { ...stored[3], queued: false, task: null }
    ]);
    await expect(
      readTaskFilesOnDevice(replica, { taskId: activeTask, queued: false })
    ).resolves.toEqual([files![2]]);
  });

  it("leaves a trashed task unnamed while the trashed-task kind is not served", async () => {
    const neverServed = await filesReplica(
      "v1, entity:attachment, mutation:add-attachment, mutation:remove-attachment"
    );
    const files = await readTaskFilesOnDevice(neverServed.replica, { queued: false });
    expect(files!.find(({ id }) => id === fileC)!.task).toBeNull();

    // Turned off after its rows were stored: they stay on the device, but are not read.
    const { replica } = await filesReplica(allKinds);
    const store = replica.attachmentFiles();
    await store.write(["outbox"], async (tables) => {
      const meta = (await tables.meta.get(store.ownerId))!;
      await tables.meta.update(store.ownerId, {
        syncFeatures: { ...meta.syncFeatures!, entityKinds: ["attachment"] }
      } as never);
    });
    const afterTurnOff = await readTaskFilesOnDevice(replica, { queued: false });
    expect(afterTurnOff!.find(({ id }) => id === fileC)!.task).toBeNull();
  });

  it("names a task moved to Trash on this device from its last synced shape", async () => {
    const { replica, connection } = await filesReplica(allKinds);
    connection.online = false;
    await replica.write(async (write) => {
      const current = await write.get(activeTask);
      await write.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "delete",
        taskId: activeTask,
        baseRevision: current!.revision
      } as never);
    });
    const files = await readTaskFilesOnDevice(replica, { taskId: activeTask, queued: false });
    expect(files!.map(({ task: fileTask }) => fileTask)).toEqual([
      { title: "Write the brief", completed: false, trashed: true }
    ]);
  });

  it("folds queued files and removals over the stored rows only when asked", async () => {
    const { replica, connection } = await filesReplica(allKinds);
    connection.online = false;
    const waiting = "e0000000-0000-4000-8000-00000000000e";
    await addTaskFiles(replica, activeTask, [fileDraft(waiting, "notes.pdf")], 1, noEstimate);
    await removeTaskAttachmentOnDevice(replica, completedTask, fileB, false);

    const folded = await readTaskFilesOnDevice(replica, { queued: true });
    expect(folded!.map(({ id, queued }) => [id, queued])).toEqual([
      // Queued now, so newest: `now` is the test's fixed instant.
      [waiting, true],
      [fileC, false],
      [fileA, false],
      [fileD, false]
    ]);
    expect(folded![0]).toMatchObject({
      taskId: activeTask,
      filename: "notes.pdf",
      contentType: "application/pdf",
      sizeBytes: "waiting bytes".length,
      createdAt: instant,
      task: { title: "Write the brief", completed: false, trashed: false }
    });

    // Task details folds the queue itself, so it reads the stored rows alone.
    await expect(
      readTaskFilesOnDevice(replica, { taskId: completedTask, queued: false })
    ).resolves.toMatchObject([{ id: fileB, queued: false }]);
    await expect(
      readTaskFilesOnDevice(replica, { taskId: activeTask, queued: true })
    ).resolves.toMatchObject([{ id: waiting }, { id: fileA }]);
  });

  it("does not fold the queue while add-attachment is not advertised", async () => {
    const { replica } = await filesReplica(allKinds);
    await replica.attachmentFiles().write(["outbox"], async (tables) => {
      // A removal queued while the kinds were on, then turned off (ADR 0056, rollback).
      await tables.outbox.put({
        ownerId: replica.attachmentFiles().ownerId,
        mutationId: "f0000000-0000-4000-8000-00000000000f",
        taskId: completedTask,
        sequenceKey: "zz",
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: "f0000000-0000-4000-8000-00000000000f",
          clientSequence: 99,
          kind: "remove-attachment",
          taskId: completedTask,
          baseRevision: "1",
          attachmentId: fileB
        } as never,
        createdAt: instant,
        attempts: 0
      });
      await tables.meta.update(replica.attachmentFiles().ownerId, {
        syncFeatures: {
          ...(await tables.meta.get(replica.attachmentFiles().ownerId))!.syncFeatures!,
          mutationKinds: []
        }
      } as never);
    });
    const files = await readTaskFilesOnDevice(replica, { queued: true });
    expect(files!.map(({ id }) => id)).toContain(fileB);
  });
});

describe("files counted in the offline notice and sign-out (ADR 0056, Sign-out)", () => {
  it("counts queued adds, and refused adds waiting in Review", () => {
    const change = (kind: string) => ({ mutation: { kind } }) as never;
    expect(unsyncedFileCounts(null)).toEqual({ pending: 0, unsynced: 0 });
    expect(
      unsyncedFileCounts({
        queuedChanges: [change("add-attachment"), change("patch"), change("add-attachment")],
        conflicts: [change("add-attachment"), change("remove-attachment")]
      })
    ).toEqual({ pending: 2, unsynced: 3 });
  });
});

describe("what Review shows for files (ADR 0056, Conflicts and recovery)", () => {
  it("reads the device's copy of each file asked for and the server's count per task", async () => {
    const { replica, connection } = await filesReplica(allKinds);
    connection.online = false;
    const waiting = "e0000000-0000-4000-8000-00000000000e";
    await addTaskFiles(replica, activeTask, [fileDraft(waiting, "notes.pdf")], 1, noEstimate);
    const gone = "f0000000-0000-4000-8000-00000000000f";

    const review = await readAttachmentReview(replica, [waiting, gone]);

    expect([...review.files.keys()]).toEqual([waiting]);
    expect(review.files.get(waiting)!.filename).toBe("notes.pdf");
    await expect(review.files.get(waiting)!.blob.text()).resolves.toBe("waiting bytes");
    // The queued file is not on the server, so it is not counted.
    expect(review.taskFileCounts).toEqual(
      new Map([
        [activeTask, 1],
        [completedTask, 1],
        [trashedTask, 1],
        [unknownTask, 1]
      ])
    );
  });

  it("counts nothing while the server does not serve the attachment kind", async () => {
    const { replica, connection } = await filesReplica(
      "v1, mutation:add-attachment, mutation:remove-attachment"
    );
    connection.online = false;
    const waiting = "e0000000-0000-4000-8000-00000000000e";
    await addTaskFiles(replica, activeTask, [fileDraft(waiting)], 0, noEstimate);

    const review = await readAttachmentReview(replica, [waiting]);

    expect(review.files.has(waiting)).toBe(true);
    expect(review.taskFileCounts).toBeNull();
  });
});
