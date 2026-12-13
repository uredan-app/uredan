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

  it("runs neither without the cron secret", async () => {
    const response = await GET(request("not-the-cron-secret-but-just-as-long-value"));

    expect(response.status).toBe(401);
    expect(cronMocks.drainTaskAttachmentCleanup).not.toHaveBeenCalled();
    expect(cronMocks.sweepRetriedTaskAttachmentUploads).not.toHaveBeenCalled();
  });
});
