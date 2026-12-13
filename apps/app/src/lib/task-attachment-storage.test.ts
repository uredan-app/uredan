import { beforeEach, describe, expect, it, vi } from "vitest";

const storageMocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  head: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  get: vi.fn(),
  pinnedFetch: vi.fn(),
  closeDispatcher: vi.fn(),
  agentOptions: [] as unknown[]
}));

vi.mock("node:dns/promises", () => ({ lookup: storageMocks.lookup }));
vi.mock("@vercel/blob", () => ({
  head: storageMocks.head,
  put: storageMocks.put,
  del: storageMocks.del,
  get: storageMocks.get
}));
vi.mock("undici", () => ({
  Agent: class {
    constructor(options: unknown) {
      storageMocks.agentOptions.push(options);
    }
    close() {
      return storageMocks.closeDispatcher();
    }
  },
  fetch: storageMocks.pinnedFetch
}));

import {
  assertPublicTaskAttachmentUrl,
  createPrivateTaskAttachmentThumbnail,
  ingestRemoteTaskImage,
  taskAttachmentContentTypeAllowed,
  UploadedTaskAttachmentInvalidError,
  verifyUploadedTaskAttachment
} from "./task-attachment-storage";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const attachmentId = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  storageMocks.agentOptions.length = 0;
  storageMocks.closeDispatcher.mockResolvedValue(undefined);
  storageMocks.lookup.mockResolvedValue([{ address: "203.0.113.10", family: 4 }]);
});

describe("task attachment storage", () => {
  it("reduces private image bytes to a small static WebP thumbnail", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    );
    const thumbnail = await createPrivateTaskAttachmentThumbnail(new Blob([png]).stream());
    const bytes = Buffer.from(thumbnail);

    expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(bytes.byteLength).toBeLessThan(16_384);
  });

  it("allows supported private file types and rejects executable image payloads", () => {
    expect(taskAttachmentContentTypeAllowed("image/jpeg")).toBe(true);
    expect(taskAttachmentContentTypeAllowed("application/pdf")).toBe(true);
    expect(taskAttachmentContentTypeAllowed("image/svg+xml")).toBe(false);
    expect(taskAttachmentContentTypeAllowed("text/html")).toBe(false);
  });

  it("blocks non-HTTPS, loopback, private DNS, credentials, and custom ports", async () => {
    await expect(assertPublicTaskAttachmentUrl("http://images.example.test/a.jpg")).rejects.toThrow(
      "not allowed"
    );
    await expect(assertPublicTaskAttachmentUrl("https://localhost/a.jpg")).rejects.toThrow(
      "not allowed"
    );
    await expect(
      assertPublicTaskAttachmentUrl("https://user:pass@images.example.test/a.jpg")
    ).rejects.toThrow("not allowed");
    await expect(
      assertPublicTaskAttachmentUrl("https://images.example.test:8443/a.jpg")
    ).rejects.toThrow("not allowed");
    storageMocks.lookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    await expect(
      assertPublicTaskAttachmentUrl("https://images.example.test/a.jpg")
    ).rejects.toThrow("not allowed");
    await expect(
      assertPublicTaskAttachmentUrl("https://images.example.test/a.jpg")
    ).resolves.toEqual(expect.objectContaining({ hostname: "images.example.test" }));
  });

  it("verifies client-upload ownership, metadata, and size before persistence", async () => {
    const pathname = `task-attachments/${ownerId}/${taskId}/${attachmentId}/garden-random.jpg`;
    storageMocks.head.mockResolvedValue({
      pathname,
      size: 2048,
      contentType: "image/jpeg"
    });
    await expect(
      verifyUploadedTaskAttachment({
        ownerId,
        taskId,
        attachmentId,
        pathname,
        filename: "garden.jpg",
        contentType: "image/jpeg",
        sizeBytes: 2048
      })
    ).resolves.toEqual({
      pathname,
      filename: "garden.jpg",
      contentType: "image/jpeg",
      sizeBytes: 2048
    });
    await expect(
      verifyUploadedTaskAttachment({
        ownerId,
        taskId,
        attachmentId,
        pathname: `task-attachments/${ownerId}/${taskId}/foreign/garden.jpg`,
        filename: "garden.jpg",
        contentType: "image/jpeg",
        sizeBytes: 2048
      })
    ).rejects.toThrow("path was invalid");
  });

  it("refuses an object storage reports at another path, even under the same prefix", async () => {
    const pathname = `task-attachments/${ownerId}/${taskId}/${attachmentId}/garden-random.jpg`;
    // Storage resolves the requested path to a different object, which matches in every other way.
    storageMocks.head.mockResolvedValue({
      pathname: `task-attachments/${ownerId}/${taskId}/${attachmentId}/garden-other.jpg`,
      size: 2048,
      contentType: "image/jpeg"
    });
    await expect(
      verifyUploadedTaskAttachment({
        ownerId,
        taskId,
        attachmentId,
        pathname,
        filename: "garden.jpg",
        contentType: "image/jpeg",
        sizeBytes: 2048
      })
    ).rejects.toThrow("did not match its authorization");
  });

  it("names an upload that can never finalize, and forwards a deadline to storage", async () => {
    const pathname = `task-attachments/${ownerId}/${taskId}/${attachmentId}/garden-random.jpg`;
    const input = {
      ownerId,
      taskId,
      attachmentId,
      pathname,
      filename: "garden.jpg",
      contentType: "image/jpeg",
      sizeBytes: 2048
    };
    storageMocks.head.mockResolvedValue({ pathname, size: 1024, contentType: "image/jpeg" });
    const deadline = new AbortController();
    await expect(
      verifyUploadedTaskAttachment(input, { abortSignal: deadline.signal })
    ).rejects.toBeInstanceOf(UploadedTaskAttachmentInvalidError);
    expect(storageMocks.head).toHaveBeenLastCalledWith(pathname, {
      abortSignal: deadline.signal
    });
    await expect(
      verifyUploadedTaskAttachment({ ...input, pathname: `task-attachments/${ownerId}/x.jpg` })
    ).rejects.toBeInstanceOf(UploadedTaskAttachmentInvalidError);
    // A storage failure is not a verdict on the upload: it stays the storage error.
    storageMocks.head.mockRejectedValueOnce(new Error("storage unavailable"));
    const failure = await verifyUploadedTaskAttachment(input).catch((error: unknown) => error);
    expect(failure).not.toBeInstanceOf(UploadedTaskAttachmentInvalidError);
  });

  it("ingests only bounded image responses into private Blob storage", async () => {
    storageMocks.pinnedFetch.mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg", "content-length": "3" }
      })
    );
    storageMocks.put.mockResolvedValue({
      pathname: `task-attachments/${ownerId}/${taskId}/${attachmentId}/garden-random.jpg`
    });
    await expect(
      ingestRemoteTaskImage({
        ownerId,
        taskId,
        attachmentId,
        url: "https://images.example.test/garden.jpg"
      })
    ).resolves.toEqual(
      expect.objectContaining({ filename: "garden.jpg", contentType: "image/jpeg", sizeBytes: 3 })
    );
    expect(storageMocks.put).toHaveBeenCalledWith(
      expect.stringContaining(`task-attachments/${ownerId}/${taskId}/${attachmentId}/garden.jpg`),
      expect.any(Buffer),
      expect.objectContaining({ access: "private", addRandomSuffix: true })
    );
    const agentOptions = storageMocks.agentOptions[0] as {
      connect: {
        lookup: (
          hostname: string,
          options: { all: boolean },
          callback: (error: Error | null, address: string, family: number) => void
        ) => void;
      };
    };
    const lookupResult = await new Promise<{ address: string; family: number }>(
      (resolve, reject) => {
        agentOptions.connect.lookup(
          "images.example.test",
          { all: false },
          (error, address, family) => (error ? reject(error) : resolve({ address, family }))
        );
      }
    );
    expect(lookupResult).toEqual({ address: "203.0.113.10", family: 4 });
    expect(storageMocks.closeDispatcher).toHaveBeenCalledTimes(1);
  });
});
