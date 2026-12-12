import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { ApplicationError } from "@uredan/application";
import {
  TaskAttachmentLimitError,
  TaskConflictError,
  type TaskRepositoryDatabase
} from "@uredan/db";
import { BlobNotFoundError } from "@vercel/blob";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UploadedTaskAttachmentInvalidError } from "../task-attachment-storage";
import {
  createSyncAttachmentPort,
  SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS,
  SyncAttachmentVerifyTimeoutError
} from "./attachment-port";

const repositories = vi.hoisted(() => ({
  attachments: { create: vi.fn(), remove: vi.fn() },
  tasks: { getByIdIncludingTrash: vi.fn() },
  fileState: vi.fn(),
  enqueueCleanup: vi.fn()
}));
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskAttachmentRepository: vi.fn(() => repositories.attachments),
  createTaskRepository: vi.fn(() => repositories.tasks),
  taskAttachmentFileState: repositories.fileState,
  enqueueTaskAttachmentCleanup: repositories.enqueueCleanup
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
const stored = { pathname, filename: "receipt.png", contentType: "image/png", sizeBytes: 2048 };
const database = {} as TaskRepositoryDatabase;

beforeEach(() => {
  repositories.attachments.create.mockReset();
  repositories.attachments.remove.mockReset();
  repositories.tasks.getByIdIncludingTrash.mockReset();
  repositories.tasks.getByIdIncludingTrash.mockResolvedValue({
    id: taskId,
    title: "Expenses",
    completedAt: null
  });
  repositories.fileState.mockReset();
  repositories.fileState.mockResolvedValue(null);
  repositories.enqueueCleanup.mockReset();
  repositories.enqueueCleanup.mockResolvedValue(undefined);
});

// A test that times out never reaches its own `finally`, so the next one must not inherit its fake timers.
afterEach(() => {
  vi.useRealTimers();
});

function createdAttachment(createdAt: Date) {
  return { id: attachmentId, taskId, ...stored, createdAt };
}

describe("the sync attachments port", () => {
  it("checks the upload with a deadline, then records it with the caller's observer", async () => {
    const verify = vi.fn(async () => stored);
    const createdAt = new Date("2026-12-12T10:00:00.000Z");
    repositories.attachments.create.mockResolvedValueOnce(createdAttachment(createdAt));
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
      { id: attachmentId, taskId, ...stored },
      observer
    );
    expect(repositories.enqueueCleanup).not.toHaveBeenCalled();
  });

  it("adds to a task in Trash, which keeps its attachments and can take more (ADR 0056)", async () => {
    repositories.tasks.getByIdIncludingTrash.mockResolvedValueOnce({
      id: taskId,
      title: "Expenses",
      completedAt: null,
      deletedAt: new Date("2026-12-01T00:00:00.000Z")
    });
    repositories.attachments.create.mockResolvedValueOnce(createdAttachment(new Date()));
    const port = createSyncAttachmentPort(database, ownerId, { verify: vi.fn(async () => stored) });

    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).resolves.toMatchObject({ id: attachmentId, taskTrashed: true });
  });

  it("aborts storage and fails the request at its deadline", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const verify = vi.fn(
        (_input: unknown, options: { abortSignal?: AbortSignal } = {}) =>
          new Promise<never>(() => {
            signal = options.abortSignal;
          })
      );
      const port = createSyncAttachmentPort(database, ownerId, { verify, timeoutMs: 50 });
      const settled = port
        .add(ownerId, { attachmentId, taskId, source: uploaded })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(50);
      // Even a request that ignores its abort settles at the deadline.
      const error = await settled;
      expect(signal?.aborted).toBe(true);
      // A plain abort: `@vercel/blob` stops retrying only on an `AbortError`.
      expect((signal?.reason as Error | undefined)?.name).toBe("AbortError");
      // A storage failure is not a verdict on the file: the request fails and is retried.
      expect(error).toBeInstanceOf(SyncAttachmentVerifyTimeoutError);
      expect(error).not.toBeInstanceOf(ApplicationError);
      expect(repositories.attachments.create).not.toHaveBeenCalled();
      expect(repositories.enqueueCleanup).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    expect(SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS).toBe(5_000);
  });

  it.each([
    ["a mismatched upload", new UploadedTaskAttachmentInvalidError("mismatch"), true],
    ["a missing object", new BlobNotFoundError(), false]
  ])("refuses %s as invalid input", async (_name, failure, cleansUp) => {
    const port = createSyncAttachmentPort(database, ownerId, {
      verify: vi.fn(async () => {
        throw failure;
      })
    });
    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repositories.attachments.create).not.toHaveBeenCalled();
    // A missing object leaves nothing to delete.
    expect(repositories.enqueueCleanup).toHaveBeenCalledTimes(cleansUp ? 1 : 0);
  });

  it("refuses a task already at 20 files as invalid input, and queues its file for cleanup", async () => {
    repositories.attachments.create.mockRejectedValueOnce(new TaskAttachmentLimitError());
    const port = createSyncAttachmentPort(database, ownerId, { verify: vi.fn(async () => stored) });

    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repositories.enqueueCleanup).toHaveBeenCalledWith(database, [pathname], { ownerId });
  });

  it("keeps a reused attachment ID a conflict, and queues only an unrecorded file", async () => {
    const reuse = new TaskConflictError("The attachment ID was already used.");
    const port = createSyncAttachmentPort(database, ownerId, { verify: vi.fn(async () => stored) });

    repositories.attachments.create.mockRejectedValueOnce(reuse);
    await expect(port.add(ownerId, { attachmentId, taskId, source: uploaded })).rejects.toBe(reuse);
    expect(repositories.enqueueCleanup).toHaveBeenCalledTimes(1);

    // The same ID already records this very file under other details: it stays.
    repositories.fileState.mockResolvedValue("recorded");
    repositories.attachments.create.mockRejectedValueOnce(reuse);
    await expect(port.add(ownerId, { attachmentId, taskId, source: uploaded })).rejects.toBe(reuse);
    expect(repositories.enqueueCleanup).toHaveBeenCalledTimes(1);
  });

  it("never finalizes a file already queued for cleanup", async () => {
    repositories.fileState.mockResolvedValue("queued");
    const verify = vi.fn(async () => stored);
    const port = createSyncAttachmentPort(database, ownerId, { verify });

    await expect(
      port.add(ownerId, { attachmentId, taskId, source: uploaded })
    ).rejects.toBeInstanceOf(TaskConflictError);
    expect(verify).not.toHaveBeenCalled();
    expect(repositories.attachments.create).not.toHaveBeenCalled();
    expect(repositories.enqueueCleanup).not.toHaveBeenCalled();
  });

  it("never looks up or queues a path outside the attachment's own prefix", async () => {
    const otherOwner = "77777777-7777-4777-8777-777777777777";
    const foreign = `task-attachments/${otherOwner}/${taskId}/${attachmentId}/receipt-x7Q2.png`;
    const port = createSyncAttachmentPort(database, ownerId, {
      verify: vi.fn(async () => {
        throw new UploadedTaskAttachmentInvalidError("path");
      })
    });

    await expect(
      port.add(ownerId, { attachmentId, taskId, source: { ...uploaded, pathname: foreign } })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repositories.fileState).not.toHaveBeenCalled();
    expect(repositories.enqueueCleanup).not.toHaveBeenCalled();
  });

  it("finalizes only uploaded files, only for its owner and an existing task", async () => {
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
    repositories.tasks.getByIdIncludingTrash.mockResolvedValueOnce(null);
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

/**
 * The deadline against the real `@vercel/blob` `head`, which retries a failed request up to ten
 * times with a growing backoff. A stub storage API on localhost stands in for Blob storage.
 */
describe("the sync attachments port's deadline against real storage requests", () => {
  const deadlineMs = 300;
  let server: Server | undefined;
  let requests = 0;

  async function startStorage(answer: "never" | "server-error"): Promise<void> {
    requests = 0;
    server = createServer((_request, response) => {
      requests += 1;
      if (answer === "server-error") {
        // An unreadable error body is `unknown_error`, which the SDK retries after a backoff.
        response.writeHead(500, { "content-type": "text/plain" });
        response.end("unavailable");
      }
      // "never" leaves the request open.
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("VERCEL_BLOB_API_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_teststore_0123456789abcdef");
  }

  afterEach(async () => {
    vi.unstubAllEnvs();
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function addWithRealStorage(): Promise<{ error: unknown; elapsedMs: number }> {
    const port = createSyncAttachmentPort(database, ownerId, { timeoutMs: deadlineMs });
    const startedAt = performance.now();
    const error = await port
      .add(ownerId, { attachmentId, taskId, source: uploaded })
      .then(() => null)
      .catch((failure: unknown) => failure);
    return { error, elapsedMs: performance.now() - startedAt };
  }

  it("fails a request storage never answers at the deadline", async () => {
    await startStorage("never");

    const { error, elapsedMs } = await addWithRealStorage();

    expect(error).toBeInstanceOf(SyncAttachmentVerifyTimeoutError);
    expect(elapsedMs).toBeGreaterThanOrEqual(deadlineMs - 20);
    expect(elapsedMs).toBeLessThan(deadlineMs + 600);
    expect(requests).toBeGreaterThanOrEqual(1);
    expect(repositories.attachments.create).not.toHaveBeenCalled();
    expect(repositories.enqueueCleanup).not.toHaveBeenCalled();
  });

  it("fails at the deadline while the SDK waits out a retry backoff", async () => {
    await startStorage("server-error");

    const { error, elapsedMs } = await addWithRealStorage();

    // The first backoff is at least a second, so only the race ends this within the deadline.
    expect(error).toBeInstanceOf(SyncAttachmentVerifyTimeoutError);
    expect(elapsedMs).toBeLessThan(deadlineMs + 600);
    expect(requests).toBe(1);
    expect(repositories.attachments.create).not.toHaveBeenCalled();
  });
});
