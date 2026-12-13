import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createSyncEntityRepository,
  createTaskAttachmentCleanupRepository,
  createTaskAttachmentRepository,
  TASK_ATTACHMENT_FILE_QUEUED_MESSAGE,
  createTaskRepository,
  listOwnerChanges,
  readOwnerTaskSyncPosition,
  type TaskAttachmentTaskVersions,
  type TaskAttachmentWriteObserver
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-000000000001";
const otherOwnerId = "10000000-0000-4000-8000-000000000002";

let harness: PostgresTestHarness;

describePostgres("task attachments with disposable PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
      await harness.queryRows("delete from task_attachment_cleanup");
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    // reset() keeps the cleanup queue, which has no owner foreign key. Clear it
    // here and after the file, so no file sees another file's queued pathnames.
    await harness.queryRows("delete from task_attachment_cleanup");
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({
        userId,
        now: new Date("2026-08-08T08:00:00.000Z")
      });
    }
  });

  it("keeps library status, previews, ownership, and deletion cleanup canonical", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const active = await taskRepository.create(ownerId, {
      title: "Active photo",
      plannedDate: null
    });
    const completed = await taskRepository.create(ownerId, {
      title: "Completed document",
      plannedDate: null
    });
    const trash = await taskRepository.create(ownerId, {
      title: "Trashed photo",
      plannedDate: null
    });
    await taskRepository.setCompletion(
      ownerId,
      completed.id,
      true,
      new Date("2026-08-08T09:00:00.000Z"),
      { expectedVersion: completed.version }
    );
    const trashed = await taskRepository.trash(ownerId, trash.id, {
      expectedVersion: trash.version
    });

    const activeAttachmentId = "20000000-0000-4000-8000-000000000001";
    const completedAttachmentId = "20000000-0000-4000-8000-000000000002";
    const trashAttachmentId = "20000000-0000-4000-8000-000000000003";
    await attachmentRepository.create(ownerId, {
      id: activeAttachmentId,
      taskId: active.id,
      filename: "active.jpg",
      contentType: "image/jpeg",
      sizeBytes: 1024,
      pathname: "task-attachments/owner/active.jpg"
    });
    await attachmentRepository.create(ownerId, {
      id: completedAttachmentId,
      taskId: completed.id,
      filename: "complete.pdf",
      contentType: "application/pdf",
      sizeBytes: 2048,
      pathname: "task-attachments/owner/complete.pdf"
    });

    // Trashed tasks retain files. Simulate an attachment created before Trash
    // because new attachment mutations intentionally require an active task.
    await harness.queryRows(
      `insert into task_attachments
        (id, owner_id, task_id, filename, content_type, size_bytes, pathname)
       values ($1, $2, $3, 'trash.jpg', 'image/jpeg', 4096, 'task-attachments/owner/trash.jpg')`,
      [trashAttachmentId, ownerId, trash.id]
    );

    const all = await attachmentRepository.list(ownerId, {
      category: "all",
      limit: 50,
      offset: 0
    });
    expect(all.total).toBe(3);
    expect(all.attachments.find(({ id }) => id === activeAttachmentId)).toMatchObject({
      taskTitle: "Active photo",
      taskCompletedAt: null,
      taskDeletedAt: null
    });
    expect(all.attachments.find(({ id }) => id === completedAttachmentId)).toMatchObject({
      taskTitle: "Completed document",
      taskCompletedAt: expect.any(Date),
      taskDeletedAt: null
    });
    expect(all.attachments.find(({ id }) => id === trashAttachmentId)).toMatchObject({
      taskTitle: "Trashed photo",
      taskDeletedAt: expect.any(Date)
    });
    await expect(
      attachmentRepository.list(ownerId, { category: "photos", limit: 50, offset: 0 })
    ).resolves.toMatchObject({ total: 2 });
    await expect(
      attachmentRepository.list(ownerId, { category: "files", limit: 50, offset: 0 })
    ).resolves.toMatchObject({ total: 1 });
    await expect(
      attachmentRepository.listPreviewsForTasks(ownerId, [active.id, completed.id, trash.id])
    ).resolves.toEqual([
      expect.objectContaining({ id: activeAttachmentId, taskId: active.id }),
      expect.objectContaining({ id: trashAttachmentId, taskId: trash.id })
    ]);
    await expect(attachmentRepository.get(otherOwnerId, activeAttachmentId)).resolves.toBeNull();
    await expect(
      attachmentRepository.list(otherOwnerId, { category: "all", limit: 50, offset: 0 })
    ).resolves.toMatchObject({ attachments: [], total: 0 });

    await attachmentRepository.remove(ownerId, activeAttachmentId);
    await taskRepository.permanentlyDelete(ownerId, trash.id, {
      expectedVersion: trashed.version
    });
    await expect(
      harness.queryRows<{ pathname: string }>(
        `select pathname from task_attachment_cleanup order by pathname`
      )
    ).resolves.toEqual([
      { pathname: "task-attachments/owner/active.jpg" },
      { pathname: "task-attachments/owner/trash.jpg" }
    ]);

    const cleanupRepository = createTaskAttachmentCleanupRepository(harness.database);
    await expect(cleanupRepository.prepareOwnerDeletion(ownerId)).resolves.toEqual([
      "task-attachments/owner/complete.pdf"
    ]);
    expect((await cleanupRepository.list()).map(({ pathname }) => pathname)).not.toContain(
      "task-attachments/owner/complete.pdf"
    );

    await harness.queryRows(`delete from neon_auth."user" where id = $1`, [ownerId]);
    expect((await cleanupRepository.list()).map(({ pathname }) => pathname)).toContain(
      "task-attachments/owner/complete.pdf"
    );
  });

  it("records each attachment write as an attachment entity change (ADR 0056)", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const syncEntities = createSyncEntityRepository(harness.database);
    type ChangeRow = {
      revision: string;
      source: string;
      entity_kind: string | null;
      entity_id: string;
      change_kind: string;
    };
    const changesAfter = (revision: string) =>
      harness.queryRows<ChangeRow>(
        `select revision::text as revision, 'task' as source, null as entity_kind,
                task_id::text as entity_id, change_kind
           from task_changes where owner_id = $1 and revision > $2::bigint
         union all
         select revision::text, 'entity', entity_kind, entity_id::text, change_kind
           from owner_entity_changes where owner_id = $1 and revision > $2::bigint
         order by 1, 2 desc, 3, 4`,
        [ownerId, revision]
      );
    const head = async () =>
      (
        await harness.queryRows<{ revision: string }>(
          `select greatest(
             (select max(revision) from task_changes where owner_id = $1),
             (select max(revision) from owner_entity_changes where owner_id = $1)
           )::text as revision`,
          [ownerId]
        )
      )[0]!.revision;

    const task = await taskRepository.create(ownerId, { title: "Site visit", plannedDate: null });
    const firstId = "20000000-0000-4000-8000-000000000011";
    const secondId = "20000000-0000-4000-8000-000000000012";
    const first = {
      id: firstId,
      taskId: task.id,
      filename: "plan.png",
      contentType: "image/png",
      sizeBytes: 512,
      pathname: "task-attachments/owner/plan.png"
    };

    let before = await head();
    const created = await attachmentRepository.create(ownerId, first);
    const createdAt = await head();
    expect(BigInt(createdAt)).toBe(BigInt(before) + 1n);
    // The task's first image becomes its preview, so the task changes in the same revision.
    await expect(changesAfter(before)).resolves.toEqual([
      {
        revision: createdAt,
        source: "task",
        entity_kind: null,
        entity_id: task.id,
        change_kind: "upsert"
      },
      {
        revision: createdAt,
        source: "entity",
        entity_kind: "attachment",
        entity_id: firstId,
        change_kind: "upsert"
      }
    ]);

    // A replay writes nothing, so it records nothing.
    await expect(attachmentRepository.create(ownerId, first)).resolves.toEqual(created);
    await expect(changesAfter(createdAt)).resolves.toEqual([]);

    // The read side serves the descriptor only, owner-scoped.
    const descriptor = {
      id: firstId,
      taskId: task.id,
      filename: "plan.png",
      contentType: "image/png",
      sizeBytes: 512,
      createdAt: created.createdAt
    };
    await expect(syncEntities.getMany(ownerId, "attachment", [firstId])).resolves.toEqual([
      descriptor
    ]);
    await expect(syncEntities.getMany(otherOwnerId, "attachment", [firstId])).resolves.toEqual([]);
    await expect(syncEntities.listAfter(ownerId, "attachment", null, 10)).resolves.toEqual([
      descriptor
    ]);
    await expect(syncEntities.listAfter(ownerId, "attachment", firstId, 10)).resolves.toEqual([]);
    await expect(syncEntities.latestRevisions(ownerId, "attachment", [firstId])).resolves.toEqual(
      new Map([[firstId, BigInt(createdAt)]])
    );

    before = await head();
    await attachmentRepository.remove(ownerId, firstId);
    const removedAt = await head();
    await expect(changesAfter(before)).resolves.toEqual([
      {
        revision: removedAt,
        source: "task",
        entity_kind: null,
        entity_id: task.id,
        change_kind: "upsert"
      },
      {
        revision: removedAt,
        source: "entity",
        entity_kind: "attachment",
        entity_id: firstId,
        change_kind: "delete"
      }
    ]);
    await expect(attachmentRepository.remove(ownerId, firstId)).resolves.toBeNull();
    await expect(changesAfter(removedAt)).resolves.toEqual([]);

    // A permanent delete removes the task, its Trash row and its attachments
    // in one revision group.
    await attachmentRepository.create(ownerId, { ...first, pathname: "task-attachments/a.png" });
    await attachmentRepository.create(ownerId, {
      ...first,
      id: secondId,
      filename: "notes.pdf",
      contentType: "application/pdf",
      pathname: "task-attachments/notes.pdf"
    });
    // The first image bumped the task's version.
    const current = await taskRepository.getById(ownerId, task.id);
    const trashed = await taskRepository.trash(ownerId, task.id, {
      expectedVersion: current!.version
    });
    before = await head();
    await taskRepository.permanentlyDelete(ownerId, task.id, {
      expectedVersion: trashed.version
    });
    const deletedAt = await head();
    expect(BigInt(deletedAt)).toBe(BigInt(before) + 1n);
    await expect(changesAfter(before)).resolves.toEqual([
      {
        revision: deletedAt,
        source: "task",
        entity_kind: null,
        entity_id: task.id,
        change_kind: "delete"
      },
      {
        revision: deletedAt,
        source: "entity",
        entity_kind: "attachment",
        entity_id: firstId,
        change_kind: "delete"
      },
      {
        revision: deletedAt,
        source: "entity",
        entity_kind: "attachment",
        entity_id: secondId,
        change_kind: "delete"
      },
      {
        revision: deletedAt,
        source: "entity",
        entity_kind: "trashed-task",
        entity_id: task.id,
        change_kind: "delete"
      }
    ]);
    await expect(syncEntities.listAfter(ownerId, "attachment", null, 10)).resolves.toEqual([]);
  });

  it("changes the task in the attachment's revision when its preview changes", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const task = await taskRepository.create(ownerId, { title: "Preview", plannedDate: null });
    const head = async () =>
      (await readOwnerTaskSyncPosition(harness.database, ownerId))!.headRevision;
    // A client that receives no entity kinds, as every client does today: only task changes.
    const taskChangesAfter = (afterRevision: bigint) =>
      listOwnerChanges(harness.database, {
        ownerId,
        afterRevision,
        position: null,
        entityKinds: [],
        limit: 100
      });
    const attachment = (id: number, filename: string, contentType: string) => ({
      id: `20000000-0000-4000-8000-${id.toString(16).padStart(12, "0")}`,
      taskId: task.id,
      filename,
      contentType,
      sizeBytes: 64,
      pathname: `task-attachments/owner/${filename}`
    });
    const brief = attachment(0x21, "brief.pdf", "application/pdf");
    const photo = attachment(0x22, "photo.png", "image/png");
    const sketch = attachment(0x23, "sketch.jpg", "image/jpeg");
    const previewOf = async () =>
      (await attachmentRepository.listPreviewsForTasks(ownerId, [task.id]))[0]?.id ?? null;

    // A document is no preview: the task is unchanged.
    let before = await head();
    await attachmentRepository.create(ownerId, brief);
    await expect(taskChangesAfter(before)).resolves.toEqual([]);

    // The first image becomes the preview: the task changes at the attachment's revision.
    before = await head();
    await attachmentRepository.create(ownerId, photo);
    let at = await head();
    expect(at).toBe(before + 1n);
    await expect(previewOf()).resolves.toBe(photo.id);
    await expect(taskChangesAfter(before)).resolves.toEqual([
      { source: "task", revision: at, taskId: task.id, changeKind: "upsert" }
    ]);
    // A client holding the old version sees the change as any other task edit.
    expect((await taskRepository.getById(ownerId, task.id))!.version).not.toBe(task.version);

    // A later image leaves the preview, and the task, as they are.
    before = await head();
    await attachmentRepository.create(ownerId, sketch);
    await expect(taskChangesAfter(before)).resolves.toEqual([]);
    before = await head();
    await attachmentRepository.remove(ownerId, brief.id);
    await expect(taskChangesAfter(before)).resolves.toEqual([]);

    // Removing the preview shows the next image: the task changes with the removal.
    before = await head();
    await attachmentRepository.remove(ownerId, photo.id);
    at = await head();
    await expect(previewOf()).resolves.toBe(sketch.id);
    await expect(taskChangesAfter(before)).resolves.toEqual([
      { source: "task", revision: at, taskId: task.id, changeKind: "upsert" }
    ]);

    // In Trash, removing the last image clears the preview of the Trash entry.
    const current = await taskRepository.getById(ownerId, task.id);
    await taskRepository.trash(ownerId, task.id, { expectedVersion: current!.version });
    before = await head();
    await attachmentRepository.remove(ownerId, sketch.id);
    at = await head();
    await expect(previewOf()).resolves.toBeNull();
    await expect(
      listOwnerChanges(harness.database, {
        ownerId,
        afterRevision: before,
        position: null,
        entityKinds: ["trashed-task"],
        limit: 100
      })
    ).resolves.toEqual([
      { source: "task", revision: at, taskId: task.id, changeKind: "delete" },
      {
        source: "entity",
        revision: at,
        entityKind: "trashed-task",
        entityId: task.id,
        changeKind: "upsert"
      }
    ]);
  });

  it("reports the version each attachment write leaves its task at", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const task = await taskRepository.create(ownerId, { title: "Versions", plannedDate: null });
    const storedVersion = async () =>
      (
        await harness.queryRows<{ version: number }>("select version from tasks where id = $1", [
          task.id
        ])
      )[0]!.version;
    const attachment = (id: number, filename: string, contentType: string) => ({
      id: `20000000-0000-4000-8000-${id.toString(16).padStart(12, "0")}`,
      taskId: task.id,
      filename,
      contentType,
      sizeBytes: 64,
      pathname: `task-attachments/owner/${filename}`
    });
    const brief = attachment(0x31, "brief.pdf", "application/pdf");
    const photo = attachment(0x32, "photo.png", "image/png");
    /** Runs one write and returns the versions it reported. */
    const reportsOf = async (
      write: (observer: TaskAttachmentWriteObserver) => Promise<unknown>
    ) => {
      const reports: TaskAttachmentTaskVersions[] = [];
      await write({ onTaskVersion: (versions) => reports.push(versions) });
      return reports;
    };
    const unchanged = (version: number) => [{ previousTaskVersion: version, taskVersion: version }];

    // A document leaves the version as it was: both versions are the current one.
    const initial = await storedVersion();
    await expect(
      reportsOf((observer) => attachmentRepository.create(ownerId, brief, observer))
    ).resolves.toEqual(unchanged(initial));
    await expect(storedVersion()).resolves.toBe(initial);

    // Another device renames the task. The next write reports the version that rename left as
    // its previous version, so a client still holding the old one does not adopt the result.
    await taskRepository.update(ownerId, task.id, { title: "Versions, renamed" });
    const renamed = await storedVersion();
    expect(renamed).toBeGreaterThan(initial);

    // The first image bumps the task from the version it had.
    const [afterPhoto] = await reportsOf((observer) =>
      attachmentRepository.create(ownerId, photo, observer)
    );
    expect(afterPhoto!.previousTaskVersion).toBe(renamed);
    expect(afterPhoto!.taskVersion).toBeGreaterThan(renamed);
    await expect(storedVersion()).resolves.toBe(afterPhoto!.taskVersion);

    // A replay writes nothing and reports the current version as both.
    await expect(
      reportsOf((observer) => attachmentRepository.create(ownerId, photo, observer))
    ).resolves.toEqual(unchanged(afterPhoto!.taskVersion));

    // Removing the document leaves the version; removing the preview bumps it.
    await expect(
      reportsOf((observer) => attachmentRepository.remove(ownerId, brief.id, observer))
    ).resolves.toEqual(unchanged(afterPhoto!.taskVersion));
    // The removed document's file is queued for deletion, so it is never recorded again.
    await expect(attachmentRepository.create(ownerId, brief)).rejects.toThrow(
      TASK_ATTACHMENT_FILE_QUEUED_MESSAGE
    );
    const notes = attachment(0x33, "notes.pdf", "application/pdf");
    await attachmentRepository.create(ownerId, notes);
    const [afterRemoval] = await reportsOf((observer) =>
      attachmentRepository.remove(ownerId, photo.id, observer)
    );
    expect(afterRemoval!.previousTaskVersion).toBe(afterPhoto!.taskVersion);
    expect(afterRemoval!.taskVersion).toBeGreaterThan(afterPhoto!.taskVersion);
    await expect(storedVersion()).resolves.toBe(afterRemoval!.taskVersion);

    // In Trash, a removal still reports the task's version.
    await taskRepository.trash(ownerId, task.id, { expectedVersion: afterRemoval!.taskVersion });
    const trashed = await storedVersion();
    await expect(
      reportsOf((observer) => attachmentRepository.remove(ownerId, notes.id, observer))
    ).resolves.toEqual(unchanged(trashed));

    // An attachment that is gone reports nothing, as nothing changed.
    await expect(
      reportsOf((observer) => attachmentRepository.remove(ownerId, notes.id, observer))
    ).resolves.toEqual([]);
  });
});
