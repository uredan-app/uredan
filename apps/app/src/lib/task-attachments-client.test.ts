import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@vercel/blob/client", () => ({ upload: vi.fn() }));

import {
  attachDraftsToTask,
  pendingTaskAttachmentItem,
  reconcilePendingTaskAttachments,
  removeTaskAttachment,
  restoreTaskAttachment,
  savedTaskAttachmentItem,
  taskAttachmentPreview
} from "./task-attachments-client";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";

afterEach(() => vi.unstubAllGlobals());

describe("task attachment client batches", () => {
  it("returns successful attachments and only the failed drafts for a safe retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            attachment: {
              id: firstId,
              taskId,
              taskTitle: "Review garden",
              taskCompleted: false,
              taskTrashed: false,
              filename: "first.jpg",
              contentType: "image/jpeg",
              sizeBytes: 3,
              createdAt: "2026-08-08T12:00:00.000Z",
              contentUrl: `/api/task-attachments/${firstId}/content`
            },
            taskVersion: 4
          },
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(Response.json({ error: "Remote image failed." }, { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const first = {
      id: firstId,
      kind: "image_url" as const,
      url: "https://images.example.test/first.jpg"
    };
    const second = {
      id: secondId,
      kind: "image_url" as const,
      url: "https://images.example.test/second.jpg"
    };

    const result = await attachDraftsToTask(ownerId, taskId, [first, second]);

    expect(result.attachments).toEqual([expect.objectContaining({ id: firstId })]);
    expect(result.taskVersion).toBe(4);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({ draft: second, error: expect.any(Error) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports the task version a removal leaves, or none when the server sends none", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ attachmentId: firstId, removed: true, taskVersion: 7 })
      )
      .mockResolvedValueOnce(Response.json({ attachmentId: secondId, removed: true }))
      .mockResolvedValueOnce(
        Response.json({ error: "The attachment was not found." }, { status: 404 })
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(removeTaskAttachment(firstId)).resolves.toBe(7);
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/task-attachments/${firstId}`, {
      method: "DELETE"
    });
    await expect(removeTaskAttachment(secondId)).resolves.toBeNull();
    await expect(removeTaskAttachment(secondId)).rejects.toThrow("The attachment was not found.");
  });

  it("chooses the oldest saved image as the preview, as the server does", () => {
    const item = (
      id: string,
      contentType: string,
      createdAt: string,
      state = "saved" as const
    ) => ({
      ...savedTaskAttachmentItem({
        id,
        taskId,
        taskTitle: "Review garden",
        taskCompleted: false,
        taskTrashed: false,
        filename: id,
        contentType,
        sizeBytes: 3,
        createdAt,
        contentUrl: ""
      }),
      state
    });
    const document = item(
      "aaaaaaaa-0000-4000-8000-000000000001",
      "application/pdf",
      "2026-08-08T08:00:00.000Z"
    );
    const newest = item(
      "aaaaaaaa-0000-4000-8000-000000000002",
      "image/png",
      "2026-08-08T10:00:00.000Z"
    );
    const tiedHigher = item(
      "aaaaaaaa-0000-4000-8000-000000000004",
      "IMAGE/JPEG",
      "2026-08-08T09:00:00.000Z"
    );
    const tiedLower = item(
      "aaaaaaaa-0000-4000-8000-000000000003",
      "image/jpeg",
      "2026-08-08T09:00:00.000Z"
    );
    const uploading = {
      ...item("aaaaaaaa-0000-4000-8000-000000000005", "image/png", "2026-08-08T07:00:00.000Z"),
      state: "uploading" as const
    };

    expect(taskAttachmentPreview([newest, tiedHigher, tiedLower, document, uploading])).toBe(
      tiedLower
    );
    expect(taskAttachmentPreview([newest, tiedHigher])).toBe(tiedHigher);
    expect(taskAttachmentPreview([document, uploading])).toBeNull();
  });

  it("projects uploads immediately and replaces only successful pending items", () => {
    const task = {
      taskId,
      taskTitle: "Review garden",
      taskCompleted: false,
      taskTrashed: false
    };
    const firstDraft = {
      id: firstId,
      kind: "file" as const,
      file: new File(["image-data"], "garden.jpg", { type: "image/jpeg" }),
      previewUrl: null
    };
    const secondDraft = {
      id: secondId,
      kind: "image_url" as const,
      url: "https://images.example.test/second.jpg"
    };
    const pending = [
      pendingTaskAttachmentItem(task, firstDraft, "blob:preview", "2026-08-08T12:00:00.000Z"),
      pendingTaskAttachmentItem(task, secondDraft, null, "2026-08-08T12:00:01.000Z")
    ];
    expect(pending).toEqual([
      expect.objectContaining({
        id: firstId,
        filename: "garden.jpg",
        state: "uploading",
        previewUrl: "blob:preview"
      }),
      expect.objectContaining({
        id: secondId,
        filename: "images.example.test",
        state: "uploading"
      })
    ]);

    const saved = {
      id: firstId,
      ...task,
      filename: "garden.jpg",
      contentType: "image/jpeg",
      sizeBytes: 10,
      createdAt: "2026-08-08T12:00:02.000Z",
      contentUrl: `/api/task-attachments/${firstId}/content`
    };
    expect(reconcilePendingTaskAttachments(pending, [firstId, secondId], [saved])).toEqual([
      expect.objectContaining({ id: firstId, state: "saved", previewUrl: null })
    ]);
  });

  it("restores a failed optimistic removal at its prior position", () => {
    const task = {
      taskId,
      taskTitle: "Review garden",
      taskCompleted: false,
      taskTrashed: false
    };
    const first = savedTaskAttachmentItem({
      id: firstId,
      ...task,
      filename: "first.jpg",
      contentType: "image/jpeg",
      sizeBytes: 3,
      createdAt: "2026-08-08T12:00:00.000Z",
      contentUrl: `/api/task-attachments/${firstId}/content`
    });
    const second = savedTaskAttachmentItem({
      id: secondId,
      ...task,
      filename: "second.pdf",
      contentType: "application/pdf",
      sizeBytes: 4,
      createdAt: "2026-08-08T12:00:01.000Z",
      contentUrl: `/api/task-attachments/${secondId}/content`
    });

    expect(restoreTaskAttachment([second], first, 0).map(({ id }) => id)).toEqual([
      firstId,
      secondId
    ]);
    expect(restoreTaskAttachment([first, second], first, 0)).toHaveLength(2);
  });
});
