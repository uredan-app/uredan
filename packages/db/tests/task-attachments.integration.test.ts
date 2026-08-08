import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createTaskAttachmentCleanupRepository,
  createTaskAttachmentRepository,
  createTaskRepository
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
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({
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
});
