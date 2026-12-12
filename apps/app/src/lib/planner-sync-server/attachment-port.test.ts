import { ApplicationError } from "@uredan/application";
import type { TaskRepositoryDatabase } from "@uredan/db";
import { BlobNotFoundError } from "@vercel/blob";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UploadedTaskAttachmentInvalidError } from "../task-attachment-storage";
import { createSyncAttachmentPort, SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS } from "./attachment-port";

const repositories = vi.hoisted(() => ({
  attachments: { create: vi.fn(), remove: vi.fn() },
  tasks: { getById: vi.fn() }
}));
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskAttachmentRepository: vi.fn(() => repositories.attachments),
  createTaskRepository: vi.fn(() => repositories.tasks)
}));

const ownerId = "66666666-6666-4666-8666-666666666666";
const taskId = "22222222-2222-4222-8222-222222222222";
const attachmentId = "44444444-4444-4444-8444-444444444444";
const pathname = `task-attachments/${ownerId}/${taskId}/${attachmentId}/receipt-x7Q2.png`;
const uploaded = {
  kind: "uploaded_file" as const,
  pathname,
  filename: "receipt.png",
  contentType: "image/png",
  sizeBytes: 2048
};
const database = {} as TaskRepositoryDatabase;

beforeEach(() => {
  repositories.attachments.create.mockReset();
  repositories.attachments.remove.mockReset();
  repositories.tasks.getById.mockReset();
  repositories.tasks.getById.mockResolvedValue({
    id: taskId,
    title: "Expenses",
    completedAt: null
  });
});

describe("the sync attachments port", () => {
  it("checks the upload with a deadline, then records it with the caller's observer", async () => {
    const verify = vi.fn(async () => ({
      pathname,
      filename: "receipt.png",
      contentType: "image/png",
      sizeBytes: 2048
    }));
    const createdAt = new Date("2026-12-12T10:00:00.000Z");
    repositories.attachments.create.mockResolvedValueOnce({
      id: attachmentId,
      taskId,
      filename: "receipt.png",
      contentType: "image/png",
      sizeBytes: 2048,
      pathname,
      createdAt
    });
    const observer = { onTaskVersion: vi.fn() };
    const port = createSyncAttachmentPort(database, ownerId, { verify });

    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded }, observer)
    ).resolves.toEqual({
      id: attachmentId,
      taskId,
      taskTitle: "Expenses",
      taskCompleted: false,
      taskTrashed: false,
      filename: "receipt.png",
      contentType: "image/png",
      sizeBytes: 2048,
      createdAt: createdAt.toISOString()
    });
    expect(verify).toHaveBeenCalledWith(
      {
        ownerId,
        taskId,
        attachmentId,
        pathname,
        filename: "receipt.png",
        contentType: "image/png",
        sizeBytes: 2048
      },
      { abortSignal: expect.any(AbortSignal) }
    );
    expect(repositories.attachments.create).toHaveBeenCalledWith(
      ownerId,
      {
        id: attachmentId,
        taskId,
        pathname,
        filename: "receipt.png",
        contentType: "image/png",
        sizeBytes: 2048
      },
      observer
    );
  });

  it("gives up on storage after its deadline", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const verify = vi.fn(
        (_input: unknown, options: { abortSignal?: AbortSignal } = {}) =>
          new Promise<never>((_resolve, reject) => {
            signal = options.abortSignal;
            signal?.addEventListener("abort", () => reject(signal?.reason));
          })
      );
      const port = createSyncAttachmentPort(database, ownerId, { verify, timeoutMs: 50 });
      const pending = port.add(ownerId, { attachmentId, taskId, source: uploaded });
      const settled = pending.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(50);
      const error = await settled;
      expect(signal?.aborted).toBe(true);
      // A storage failure is not a verdict on the file: the request fails and is retried.
      expect(error).not.toBeInstanceOf(ApplicationError);
      expect(repositories.attachments.create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    expect(SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS).toBe(5_000);
  });

  it.each([
    ["a mismatched upload", new UploadedTaskAttachmentInvalidError("mismatch")],
    ["a missing object", new BlobNotFoundError()]
  ])("refuses %s as invalid input", async (_name, failure) => {
    const port = createSyncAttachmentPort(database, ownerId, {
      verify: vi.fn(async () => {
        throw failure;
      })
    });
    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repositories.attachments.create).not.toHaveBeenCalled();
  });

  it("finalizes only uploaded files, only for its owner and an active task", async () => {
    const verify = vi.fn();
    const port = createSyncAttachmentPort(database, ownerId, { verify });
    await expect(
      port.add(ownerId, {
        attachmentId,
        taskId,
        source: { kind: "image_url", url: "https://images.example.test/a.png" }
      })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      port.add("77777777-7777-4777-8777-777777777777", { attachmentId, taskId, source: uploaded })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    repositories.tasks.getById.mockResolvedValueOnce(null);
    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(verify).not.toHaveBeenCalled();
    await expect(
      port.list(ownerId, { category: "all", query: "", limit: 10 })
    ).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
  });

  it("removes through the repository alone, which queues the file for cleanup", async () => {
    const port = createSyncAttachmentPort(database, ownerId, { verify: vi.fn() });
    const observer = { onTaskVersion: vi.fn() };
    repositories.attachments.remove.mockResolvedValueOnce({ id: attachmentId, pathname });
    await expect(port.remove(ownerId, { attachmentId }, observer)).resolves.toBe(true);
    expect(repositories.attachments.remove).toHaveBeenCalledWith(ownerId, attachmentId, observer);
    repositories.attachments.remove.mockResolvedValueOnce(null);
    await expect(port.remove(ownerId, { attachmentId })).resolves.toBe(false);
  });
});
