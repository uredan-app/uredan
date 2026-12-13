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
            previousTaskVersion: 3,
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
    // Only the adoption is exposed: the client holding 3 adopts 4, one holding 2 keeps its own.
    expect(result.adoptTaskVersion(3)).toBe(4);
    expect(result.adoptTaskVersion(2)).toBeNull();
    expect(result).not.toHaveProperty("taskVersions");
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({ draft: second, error: expect.any(Error) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("adopts the version a removal left, or nothing when the server sends no start", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          attachmentId: firstId,
          removed: true,
          previousTaskVersion: 6,
          taskVersion: 7
        })
      )
      .mockResolvedValueOnce(
        Response.json({ attachmentId: secondId, removed: true, taskVersion: 7 })
      )
      .mockResolvedValueOnce(
        Response.json({ error: "The attachment was not found." }, { status: 404 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const adoptAfterFirst = await removeTaskAttachment(firstId);
    expect(adoptAfterFirst(6)).toBe(7);
    // Another edit came between (6 to 7 was not this client's): keep the version it holds.
    expect(adoptAfterFirst(5)).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/task-attachments/${firstId}`, {
      method: "DELETE"
    });
    // A version without the one it started from cannot be adopted safely.
    expect((await removeTaskAttachment(secondId))(6)).toBeNull();
    await expect(removeTaskAttachment(secondId)).rejects.toThrow("The attachment was not found.");
  });

  it("adopts only the versions that start from the one the client holds", async () => {
    /** The adoption a batch of image adds returns when the server reports these versions. */
    async function adoption(reports: ReadonlyArray<readonly [number, number]>) {
      const fetchMock = vi.fn();
      const drafts = reports.map(([previousTaskVersion, taskVersion], index) => {
        const id = `44444444-4444-4444-8444-44444444444${index}`;
        fetchMock.mockResolvedValueOnce(
          Response.json(
            {
              attachment: {
                id,
                taskId,
                taskTitle: "Review garden",
                taskCompleted: false,
                taskTrashed: false,
                filename: `${index}.jpg`,
                contentType: "image/jpeg",
                sizeBytes: 3,
                createdAt: "2026-08-08T12:00:00.000Z",
                contentUrl: `/api/task-attachments/${id}/content`
              },
              previousTaskVersion,
              taskVersion
            },
            { status: 201 }
          )
        );
        return { id, kind: "image_url" as const, url: `https://images.example.test/${index}.jpg` };
      });
      vi.stubGlobal("fetch", fetchMock);
      const result = await attachDraftsToTask(ownerId, taskId, drafts);
      expect(result.failures).toEqual([]);
      return result.adoptTaskVersion;
    }

    // The client's own write: its preview change bumped the task from the version it holds.
    expect((await adoption([[3, 4]]))(3)).toBe(4);
    // Several adds in a row follow one another.
    expect(
      (
        await adoption([
          [3, 3],
          [3, 4],
          [4, 4]
        ])
      )(3)
    ).toBe(4);
    // Another device renamed the task (3 to 4) first: the client still shows the old title, so
    // it keeps 3, and an issue review it sends at 3 is refused instead of publishing stale text.
    expect((await adoption([[4, 4]]))(3)).toBeNull();
    expect((await adoption([[4, 5]]))(3)).toBeNull();
    // A chain that breaks keeps what the client can account for.
    expect(
      (
        await adoption([
          [3, 4],
          [5, 6]
        ])
      )(3)
    ).toBe(4);
    // Nothing changed, or the client holds no version to start from.
    expect((await adoption([[3, 3]]))(3)).toBeNull();
    expect((await adoption([]))(3)).toBeNull();
    expect((await adoption([[3, 4]]))(undefined)).toBeNull();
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
