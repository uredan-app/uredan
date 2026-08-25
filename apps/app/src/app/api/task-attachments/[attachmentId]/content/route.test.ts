import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  getReadableTaskSystemContext: vi.fn(),
  getAttachment: vi.fn(),
  createPrivateTaskAttachmentThumbnail: vi.fn(),
  readPrivateTaskAttachment: vi.fn()
}));

vi.mock("@/lib/task-system-server", () => ({
  getReadableTaskSystemContext: routeMocks.getReadableTaskSystemContext,
  taskSystemRouteError: () => Response.json({ error: "Unexpected error." }, { status: 500 })
}));
vi.mock("@/lib/task-attachment-storage", () => ({
  createPrivateTaskAttachmentThumbnail: routeMocks.createPrivateTaskAttachmentThumbnail,
  readPrivateTaskAttachment: routeMocks.readPrivateTaskAttachment
}));

import { GET } from "./route";

const ownerId = "99999999-9999-4999-8999-999999999999";
const attachmentId = "22222222-2222-4222-8222-222222222222";
const context = {
  ownerId,
  taskAttachmentRepository: { get: routeMocks.getAttachment }
};

describe("private task attachment content route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableTaskSystemContext.mockResolvedValue(context);
    routeMocks.getAttachment.mockResolvedValue({
      id: attachmentId,
      ownerId,
      taskId: "11111111-1111-4111-8111-111111111111",
      filename: 'garden "plan".jpg',
      contentType: "image/jpeg",
      sizeBytes: 3,
      pathname: "task-attachments/private/garden.jpg",
      createdAt: new Date("2026-08-08T12:00:00.000Z")
    });
    routeMocks.readPrivateTaskAttachment.mockResolvedValue({
      stream: new Blob([new Uint8Array([1, 2, 3])]).stream()
    });
    routeMocks.createPrivateTaskAttachmentThumbnail.mockResolvedValue(new Uint8Array([9, 8]));
  });

  it("authorizes metadata before serving private bytes without caching", async () => {
    const response = await GET(
      new Request(
        `https://app.uredan.example/api/task-attachments/${attachmentId}/content?download=1`
      ),
      { params: Promise.resolve({ attachmentId }) }
    );

    expect(response.status).toBe(200);
    expect(routeMocks.getAttachment).toHaveBeenCalledWith(ownerId, attachmentId);
    expect(routeMocks.readPrivateTaskAttachment).toHaveBeenCalledWith(
      "task-attachments/private/garden.jpg"
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("does not touch Blob when the owner-scoped metadata is absent", async () => {
    routeMocks.getAttachment.mockResolvedValueOnce(null);
    const response = await GET(
      new Request(`https://app.uredan.example/api/task-attachments/${attachmentId}/content`),
      { params: Promise.resolve({ attachmentId }) }
    );

    expect(response.status).toBe(404);
    expect(routeMocks.readPrivateTaskAttachment).not.toHaveBeenCalled();
  });

  it("serves a bounded private thumbnail only after owner authorization", async () => {
    const response = await GET(
      new Request(
        `https://app.uredan.example/api/task-attachments/${attachmentId}/content?thumbnail=1`
      ),
      { params: Promise.resolve({ attachmentId }) }
    );

    expect(response.status).toBe(200);
    expect(routeMocks.getAttachment).toHaveBeenCalledWith(ownerId, attachmentId);
    expect(routeMocks.createPrivateTaskAttachmentThumbnail).toHaveBeenCalledTimes(1);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([9, 8]));
  });

  it("forces non-image content to download even without a query hint", async () => {
    routeMocks.getAttachment.mockResolvedValueOnce({
      id: attachmentId,
      ownerId,
      taskId: "11111111-1111-4111-8111-111111111111",
      filename: "plan.pdf",
      contentType: "application/pdf",
      sizeBytes: 3,
      pathname: "task-attachments/private/plan.pdf",
      createdAt: new Date("2026-08-08T12:00:00.000Z")
    });
    const response = await GET(
      new Request(`https://app.uredan.example/api/task-attachments/${attachmentId}/content`),
      { params: Promise.resolve({ attachmentId }) }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(routeMocks.createPrivateTaskAttachmentThumbnail).not.toHaveBeenCalled();
  });
});
