import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createSyncEntityRepository,
  createTaskAttachmentCleanupRepository,
  createTaskAttachmentRepository,
  createTaskAttachmentUploadRepository,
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
      await harness.queryRows("delete from task_attachment_uploads");
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    // reset() keeps the cleanup queue, which has no owner foreign key. Clear it
    // here and after the file, so no file sees another file's queued pathnames.
    await harness.queryRows("delete from task_attachment_cleanup");
    await harness.queryRows("delete from task_attachment_uploads");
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

  it("matches %, _, and \\ in a search literally, in filenames and task titles", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const percent = await taskRepository.create(ownerId, { title: "Discounts", plannedDate: null });
    const underscore = await taskRepository.create(ownerId, {
      title: "Plain task",
      plannedDate: null
    });
    const titled = await taskRepository.create(ownerId, {
      title: "Back\\slash plan",
      plannedDate: null
    });
    const files = [
      { id: "20000000-0000-4000-8000-000000000011", taskId: percent.id, filename: "50%-off.pdf" },
      { id: "20000000-0000-4000-8000-000000000012", taskId: underscore.id, filename: "a_b.pdf" },
      { id: "20000000-0000-4000-8000-000000000013", taskId: underscore.id, filename: "axb.pdf" },
      { id: "20000000-0000-4000-8000-000000000014", taskId: titled.id, filename: "notes.pdf" }
    ];
    for (const file of files) {
      await attachmentRepository.create(ownerId, {
        ...file,
        contentType: "application/pdf",
        sizeBytes: 1024,
        pathname: `task-attachments/owner/${file.id}.pdf`
      });
    }
    const search = async (query: string) =>
      (
        await attachmentRepository.list(ownerId, { category: "all", query, limit: 50, offset: 0 })
      ).attachments
        .map(({ filename }) => filename)
        .sort();

    // Unescaped, "%" matched every file and "_" every filename.
    await expect(search("%")).resolves.toEqual(["50%-off.pdf"]);
    await expect(search("_")).resolves.toEqual(["a_b.pdf"]);
    await expect(search("a_b")).resolves.toEqual(["a_b.pdf"]);
    await expect(search("\\")).resolves.toEqual(["notes.pdf"]);
    await expect(search("0%-O")).resolves.toEqual(["50%-off.pdf"]);
  });

  it("keeps the upload tokens of each attachment prefix for the retried-upload sweep", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const uploads = createTaskAttachmentUploadRepository(harness.database);
    const planned = await taskRepository.create(ownerId, { title: "Receipts", plannedDate: null });
    const prefix = (attachmentId: string, owner = ownerId, taskId = planned.id) => ({
      ownerId: owner,
      taskId,
      attachmentId
    });
    const record = (attachmentId: string) =>
      attachmentRepository.create(ownerId, {
        id: attachmentId,
        taskId: planned.id,
        filename: `${attachmentId}.pdf`,
        contentType: "application/pdf",
        sizeBytes: 1024,
        pathname: `task-attachments/${ownerId}/${planned.id}/${attachmentId}/kept.pdf`
      });
    const once = "20000000-0000-4000-8000-000000000021";
    const retried = "20000000-0000-4000-8000-000000000022";
    const late = "20000000-0000-4000-8000-000000000023";
    const waiting = "20000000-0000-4000-8000-000000000024";
    const deletedOwner = "10000000-0000-4000-8000-000000000009";
    const deletedTask = "30000000-0000-4000-8000-000000000001";
    const abandoned = "20000000-0000-4000-8000-000000000025";

    await uploads.recordIssued(prefix(once));
    await uploads.recordIssued(prefix(retried));
    await uploads.recordIssued(prefix(retried));
    await uploads.recordIssued(prefix(waiting));
    // An account deleted since: it has no profile, so no device can record the add.
    await uploads.recordIssued(prefix(abandoned, deletedOwner, deletedTask));
    await record(once);
    await record(retried);
    await record(late);
    // A token issued after the add was recorded uploads another object.
    await uploads.recordIssued(prefix(late));
    const counts = await harness.queryRows<{ attachment_id: string; issued_count: number }>(
      "select attachment_id, issued_count from task_attachment_uploads order by attachment_id"
    );
    expect(counts).toEqual([
      { attachment_id: once, issued_count: 1 },
      { attachment_id: retried, issued_count: 2 },
      { attachment_id: late, issued_count: 1 },
      { attachment_id: waiting, issued_count: 1 },
      { attachment_id: abandoned, issued_count: 1 }
    ]);

    // Nothing is due within the grace period.
    const graceStart = new Date(Date.now() - 60 * 60 * 1_000);
    await expect(uploads.settleSingleUploads(graceStart)).resolves.toBe(0);
    await expect(uploads.listDue(graceStart)).resolves.toEqual([]);

    const later = new Date(Date.now() + 60_000);
    await expect(uploads.settleSingleUploads(later)).resolves.toBe(1);
    const due = await uploads.listDue(later);
    expect(due).toHaveLength(3);
    expect(due).toEqual(
      expect.arrayContaining([
        {
          ...prefix(retried),
          issuedCount: 2,
          keep: `task-attachments/${ownerId}/${planned.id}/${retried}/kept.pdf`
        },
        {
          ...prefix(late),
          issuedCount: 1,
          keep: `task-attachments/${ownerId}/${planned.id}/${late}/kept.pdf`
        },
        { ...prefix(abandoned, deletedOwner, deletedTask), issuedCount: 1, keep: null }
      ])
    );
    // A prefix whose add is not recorded yet waits for its device.
    expect(due.map(({ attachmentId }) => attachmentId)).not.toContain(waiting);
    await expect(uploads.listDue(later, 1)).resolves.toHaveLength(1);

    // A token issued while the sweep lists the prefix keeps it for the next run.
    await uploads.recordIssued(prefix(retried));
    await expect(uploads.complete({ ...prefix(retried), issuedCount: 2 })).resolves.toBe(false);
    await expect(uploads.complete({ ...prefix(retried), issuedCount: 3 })).resolves.toBe(true);
    await expect(uploads.complete({ ...prefix(late), issuedCount: 1 })).resolves.toBe(true);
    await expect(
      harness.queryRows<{ attachment_id: string }>(
        "select attachment_id from task_attachment_uploads order by attachment_id"
      )
    ).resolves.toEqual([{ attachment_id: waiting }, { attachment_id: abandoned }]);
  });

  it("lists a removed attachment's prefix, and reads a prefix again as it is now", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const attachmentRepository = createTaskAttachmentRepository(harness.database);
    const uploads = createTaskAttachmentUploadRepository(harness.database);
    const planned = await taskRepository.create(ownerId, { title: "Receipts", plannedDate: null });
    const prefix = (attachmentId: string, taskId = planned.id) => ({
      ownerId,
      taskId,
      attachmentId
    });
    const pathname = (attachmentId: string, taskId = planned.id) =>
      `task-attachments/${ownerId}/${taskId}/${attachmentId}/kept.pdf`;
    const record = (attachmentId: string, taskId = planned.id) =>
      attachmentRepository.create(ownerId, {
        id: attachmentId,
        taskId,
        filename: `${attachmentId}.pdf`,
        contentType: "application/pdf",
        sizeBytes: 1024,
        pathname: pathname(attachmentId, taskId)
      });
    const removed = "20000000-0000-4000-8000-000000000031";
    const deletedWithTask = "20000000-0000-4000-8000-000000000032";
    const waiting = "20000000-0000-4000-8000-000000000033";
    const doomed = await taskRepository.create(ownerId, { title: "Old", plannedDate: null });

    await uploads.recordIssued(prefix(removed));
    await uploads.recordIssued(prefix(removed));
    await uploads.recordIssued(prefix(deletedWithTask, doomed.id));
    await uploads.recordIssued(prefix(waiting));
    await record(removed);
    await record(deletedWithTask, doomed.id);
    const later = new Date(Date.now() + 60_000);

    // Recorded: each prefix keeps its recorded object.
    await expect(uploads.recheck(prefix(removed))).resolves.toEqual({
      ...prefix(removed),
      issuedCount: 2,
      keep: pathname(removed)
    });

    // Removed directly, or with its task: nothing under the prefix is referenced any more.
    await attachmentRepository.remove(ownerId, removed);
    await taskRepository.delete(ownerId, doomed.id);
    await taskRepository.permanentlyDelete(ownerId, doomed.id);
    await expect(uploads.settleSingleUploads(later)).resolves.toBe(0);
    const due = await uploads.listDue(later);
    expect(due).toHaveLength(2);
    expect(due).toEqual(
      expect.arrayContaining([
        { ...prefix(removed), issuedCount: 2, keep: null },
        { ...prefix(deletedWithTask, doomed.id), issuedCount: 1, keep: null }
      ])
    );
    // A prefix whose attachment was never recorded still waits for its device.
    expect(due.map(({ attachmentId }) => attachmentId)).not.toContain(waiting);

    // Read again: a token issued since, or a recording since, shows; a forgotten prefix is null.
    await uploads.recordIssued(prefix(removed));
    await expect(uploads.recheck(prefix(removed))).resolves.toEqual({
      ...prefix(removed),
      issuedCount: 3,
      keep: null
    });
    await record(waiting);
    await expect(uploads.recheck(prefix(waiting))).resolves.toEqual({
      ...prefix(waiting),
      issuedCount: 1,
      keep: pathname(waiting)
    });
    await expect(uploads.complete({ ...prefix(removed), issuedCount: 3 })).resolves.toBe(true);
    await expect(uploads.recheck(prefix(removed))).resolves.toBeNull();
    // Another task's prefix for the same attachment is a different prefix.
    await expect(uploads.recheck(prefix(waiting, doomed.id))).resolves.toBeNull();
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
