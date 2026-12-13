import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  getByIdIncludingTrash: vi.fn(),
  prepareTaskSystemMutation: vi.fn(),
  recordIssued: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskAttachmentUploadRepository: () => ({ recordIssued: routeMocks.recordIssued })
}));

vi.mock("@/lib/task-system-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/task-system-server")>()),
  prepareTaskSystemMutation: routeMocks.prepareTaskSystemMutation
}));

import { POST } from "./route";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const attachmentId = "22222222-2222-4222-8222-222222222222";

function tokenRequest(overrides: { contentType?: string; pathname?: string } = {}): Request {
  const contentType = overrides.contentType ?? "application/pdf";
  return new Request("https://app.uredan.test/api/task-attachments/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: {
        pathname:
          overrides.pathname ?? `task-attachments/${ownerId}/${taskId}/${attachmentId}/brief.pdf`,
        multipart: false,
        clientPayload: JSON.stringify({
          taskId,
          attachmentId,
          filename: "brief.pdf",
          contentType,
          sizeBytes: 2048
        })
      }
    })
  });
}

/**
 * The token route's statuses decide whether the offline transfer retries an upload (ADR 0056,
 * "Retry"): a refusal must be a 4xx, never a 500 the transfer would keep retrying.
 */
describe("task attachment upload token route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_teststore_0123456789abcdef");
    routeMocks.prepareTaskSystemMutation.mockResolvedValue({
      ownerId,
      taskRepository: { getByIdIncludingTrash: routeMocks.getByIdIncludingTrash }
    });
    routeMocks.getByIdIncludingTrash.mockResolvedValue({ id: taskId });
    routeMocks.recordIssued.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("issues a client token for the owner's task", async () => {
    const response = await POST(tokenRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ clientToken: expect.any(String) });
    expect(routeMocks.getByIdIncludingTrash).toHaveBeenCalledWith(ownerId, taskId);
    // ADR 0056, "Retry": each token is counted for the retried-upload sweep.
    expect(routeMocks.recordIssued).toHaveBeenCalledExactlyOnceWith({
      ownerId,
      taskId,
      attachmentId
    });
  });

  it("issues no token it could not count, so the upload retries", async () => {
    routeMocks.recordIssued.mockRejectedValue(new Error("connection reset"));

    const response = await POST(tokenRequest());

    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(await response.json()).not.toHaveProperty("clientToken");
  });

  it("issues a client token for a task in Trash, which can take attachments (ADR 0056)", async () => {
    routeMocks.getByIdIncludingTrash.mockResolvedValue({
      id: taskId,
      deletedAt: new Date("2026-12-01T00:00:00.000Z")
    });

    const response = await POST(tokenRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ clientToken: expect.any(String) });
  });

  it("answers 404 when the task was deleted forever", async () => {
    routeMocks.getByIdIncludingTrash.mockResolvedValue(null);

    const response = await POST(tokenRequest());

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "task_not_found" });
  });

  it("answers 400 for an unsupported file type", async () => {
    const response = await POST(tokenRequest({ contentType: "text/html" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "The selected file type is not supported.",
      code: "upload_refused"
    });
  });

  it("answers 400 for a path that does not match the payload", async () => {
    const response = await POST(
      tokenRequest({
        pathname: `task-attachments/${ownerId}/${taskId}/${attachmentId}/other.pdf`
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "upload_refused" });
  });

  it("counts no token for a refused upload", async () => {
    routeMocks.getByIdIncludingTrash.mockResolvedValueOnce(null);
    const statuses = [
      (await POST(tokenRequest())).status,
      (await POST(tokenRequest({ contentType: "text/html" }))).status,
      (
        await POST(
          tokenRequest({ pathname: `task-attachments/${ownerId}/${taskId}/${attachmentId}/x.pdf` })
        )
      ).status
    ];

    expect(statuses).toEqual([404, 400, 400]);
    expect(routeMocks.recordIssued).not.toHaveBeenCalled();
  });
});
