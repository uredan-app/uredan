import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  drainTaskAttachmentCleanup: vi.fn(),
  sweepRetriedTaskAttachmentUploads: vi.fn()
}));

vi.mock("@/lib/task-attachment-storage", () => ({
  drainTaskAttachmentCleanup: cronMocks.drainTaskAttachmentCleanup,
  sweepRetriedTaskAttachmentUploads: cronMocks.sweepRetriedTaskAttachmentUploads
}));

import { GET } from "./route";

const cronUrl = "https://app.uredan.example/api/cron/purge-task-attachments";
const cronSecret = "cron-secret-with-at-least-thirty-two-characters";

function request(secret = cronSecret): Request {
  return new Request(cronUrl, { headers: { authorization: `Bearer ${secret}` } });
}

describe("task attachment purge cron route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", cronSecret);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.drainTaskAttachmentCleanup.mockResolvedValue({
      deleted: 3,
      failed: 0,
      hasMore: false
    });
    cronMocks.sweepRetriedTaskAttachmentUploads.mockResolvedValue({
      settled: 7,
      swept: 2,
      deleted: 2,
      unmatched: 0,
      changed: 1,
      failed: 1,
      hasMore: false
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("drains the cleanup queue, then sweeps retried uploads, and answers only counts", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      deleted: 3,
      failed: 0,
      hasMore: false,
      retriedUploads: {
        settled: 7,
        swept: 2,
        deleted: 2,
        unmatched: 0,
        changed: 1,
        failed: 1,
        hasMore: false
      }
    });
    expect(cronMocks.drainTaskAttachmentCleanup).toHaveBeenCalledWith(100);
    expect(cronMocks.sweepRetriedTaskAttachmentUploads).toHaveBeenCalledWith(50);
    expect(cronMocks.drainTaskAttachmentCleanup.mock.invocationCallOrder[0]).toBeLessThan(
      cronMocks.sweepRetriedTaskAttachmentUploads.mock.invocationCallOrder[0]!
    );
  });

  it("logs the run's counts, and only counts, on its route record", async () => {
    cronMocks.drainTaskAttachmentCleanup.mockResolvedValue({
      deleted: 100,
      failed: 2,
      hasMore: true
    });

    await GET(request());

    const record = vi
      .mocked(console.info)
      .mock.calls.flat()
      .find(
        (value): value is Record<string, unknown> =>
          typeof value === "object" && value !== null && "event" in value
      );
    expect(record).toMatchObject({
      event: "route_request",
      job: "purge-task-attachments",
      status: 200,
      deletedObjects: 100,
      failedObjects: 2,
      backlogLimited: true,
      settledUploads: 7,
      sweptUploads: 2,
      deletedUploadObjects: 2,
      unmatchedUploads: 0,
      changedUploads: 1,
      failedUploads: 1,
      uploadBacklogLimited: false,
      redactedFieldCount: 0
    });
  });

  it("runs neither without the cron secret", async () => {
    const response = await GET(request("not-the-cron-secret-but-just-as-long-value"));

    expect(response.status).toBe(401);
    expect(cronMocks.drainTaskAttachmentCleanup).not.toHaveBeenCalled();
    expect(cronMocks.sweepRetriedTaskAttachmentUploads).not.toHaveBeenCalled();
  });
});
