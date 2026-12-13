import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskAttachmentUploadSweep } from "@uredan/db";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  del: vi.fn(),
  settleSingleUploads: vi.fn(),
  listDue: vi.fn(),
  recheck: vi.fn(),
  complete: vi.fn()
}));

vi.mock("@vercel/blob", () => ({
  list: mocks.list,
  del: mocks.del,
  get: vi.fn(),
  head: vi.fn(),
  put: vi.fn()
}));
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskAttachmentUploadRepository: () => ({
    settleSingleUploads: mocks.settleSingleUploads,
    listDue: mocks.listDue,
    recheck: mocks.recheck,
    complete: mocks.complete
  })
}));

import {
  sweepRetriedTaskAttachmentUploads,
  TASK_ATTACHMENT_UPLOAD_SWEEP_GRACE_MS
} from "./task-attachment-storage";

/**
 * ADR 0056, "Retry": each upload token stores a new object under the attachment's prefix and its
 * add records one, so the sweep deletes the others once no upload can still be under way.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const now = new Date("2026-12-13T12:00:00.000Z");

function sweep(attachmentId: string, keep: string | null, issuedCount = 2) {
  return { ownerId, taskId, attachmentId, issuedCount, keep } satisfies TaskAttachmentUploadSweep;
}

function prefixOf(attachmentId: string) {
  return `task-attachments/${ownerId}/${taskId}/${attachmentId}/`;
}

/** Blob storage holding these objects; it answers a listing in pages of two. */
function stored(pathnames: string[]) {
  mocks.list.mockImplementation(async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
    const matching = pathnames.filter((pathname) => pathname.startsWith(prefix));
    const start = cursor ? Number(cursor) : 0;
    const page = matching.slice(start, start + 2);
    const hasMore = start + 2 < matching.length;
    return {
      blobs: page.map((pathname) => ({ pathname })),
      hasMore,
      ...(hasMore ? { cursor: String(start + 2) } : {})
    };
  });
}

describe("the retried-upload sweep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settleSingleUploads.mockResolvedValue(4);
    mocks.complete.mockResolvedValue(true);
    mocks.del.mockResolvedValue(undefined);
    // Read again before each delete: unchanged unless a test says otherwise.
    mocks.recheck.mockImplementation(async (listed: TaskAttachmentUploadSweep) => listed);
  });

  it("deletes every object under a prefix but the recorded one, across pages", async () => {
    const retried = "33333333-3333-4333-8333-000000000001";
    const deleted = "33333333-3333-4333-8333-000000000002";
    const kept = `${prefixOf(retried)}brief-b.pdf`;
    mocks.listDue.mockResolvedValue([sweep(retried, kept, 3), sweep(deleted, null, 1)]);
    stored([
      `${prefixOf(retried)}brief-a.pdf`,
      kept,
      `${prefixOf(retried)}brief-c.pdf`,
      `${prefixOf(deleted)}notes-a.pdf`,
      // Another attachment's object is never listed with these prefixes.
      `${prefixOf("33333333-3333-4333-8333-000000000009")}other.pdf`
    ]);

    await expect(sweepRetriedTaskAttachmentUploads(50, now)).resolves.toEqual({
      settled: 4,
      swept: 2,
      deleted: 3,
      unmatched: 0,
      changed: 0,
      failed: 0,
      hasMore: false
    });

    const before = new Date(now.getTime() - TASK_ATTACHMENT_UPLOAD_SWEEP_GRACE_MS);
    expect(TASK_ATTACHMENT_UPLOAD_SWEEP_GRACE_MS).toBe(60 * 60 * 1_000);
    expect(mocks.settleSingleUploads).toHaveBeenCalledWith(before);
    expect(mocks.listDue).toHaveBeenCalledWith(before, 51);
    expect(mocks.list).toHaveBeenCalledWith({
      prefix: prefixOf(retried),
      cursor: undefined,
      limit: 1_000
    });
    expect(mocks.list).toHaveBeenCalledWith({
      prefix: prefixOf(retried),
      cursor: "2",
      limit: 1_000
    });
    expect(mocks.del.mock.calls.map(([pathname]) => pathname)).toEqual([
      `${prefixOf(retried)}brief-a.pdf`,
      `${prefixOf(retried)}brief-c.pdf`,
      // The account is deleted: nothing under its prefix is kept.
      `${prefixOf(deleted)}notes-a.pdf`
    ]);
    expect(mocks.complete.mock.calls).toEqual([
      [sweep(retried, kept, 3)],
      [sweep(deleted, null, 1)]
    ]);
    // Each delete follows its own read of the prefix.
    expect(mocks.recheck.mock.calls).toEqual([
      [sweep(retried, kept, 3)],
      [sweep(retried, kept, 3)],
      [sweep(deleted, null, 1)]
    ]);
    expect(mocks.recheck.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.del.mock.invocationCallOrder[1]!
    );
    expect(mocks.del.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.recheck.mock.invocationCallOrder[1]!
    );
  });

  it("stops under a prefix that changed since it was listed, and keeps it for the next run", async () => {
    const tokenIssued = "33333333-3333-4333-8333-000000000001";
    const recorded = "33333333-3333-4333-8333-000000000002";
    const forgotten = "33333333-3333-4333-8333-000000000003";
    const accountDeleted = "33333333-3333-4333-8333-000000000004";
    const kept = (attachmentId: string) => `${prefixOf(attachmentId)}kept.pdf`;
    const listed = [
      sweep(tokenIssued, null, 2),
      sweep(recorded, null, 1),
      sweep(forgotten, null, 1),
      sweep(accountDeleted, kept(accountDeleted), 2)
    ];
    mocks.listDue.mockResolvedValue(listed);
    stored([
      `${prefixOf(tokenIssued)}a.pdf`,
      `${prefixOf(tokenIssued)}b.pdf`,
      `${prefixOf(recorded)}kept.pdf`,
      `${prefixOf(forgotten)}a.pdf`,
      `${prefixOf(accountDeleted)}a.pdf`,
      kept(accountDeleted)
    ]);
    let tokenReads = 0;
    mocks.recheck.mockImplementation(async (upload: TaskAttachmentUploadSweep) => {
      switch (upload.attachmentId) {
        // Another token after the first delete: its device is uploading again.
        case tokenIssued:
          tokenReads += 1;
          return tokenReads === 1 ? upload : { ...upload, issuedCount: 3 };
        // The same attachment ID recorded during the run: its object is now the one to keep.
        case recorded:
          return { ...upload, keep: kept(recorded) };
        case forgotten:
          return null;
        // The account was deleted during the run: what to keep changed too.
        default:
          return { ...upload, keep: null };
      }
    });

    await expect(sweepRetriedTaskAttachmentUploads(50, now)).resolves.toEqual({
      settled: 4,
      swept: 0,
      deleted: 1,
      unmatched: 0,
      changed: 4,
      failed: 0,
      hasMore: false
    });
    expect(mocks.del.mock.calls).toEqual([[`${prefixOf(tokenIssued)}a.pdf`]]);
    // None is forgotten, so the next run lists each again as it is then.
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("deletes nothing under a prefix whose listing lacks the recorded object", async () => {
    const encoded = "33333333-3333-4333-8333-000000000001";
    const kept = `${prefixOf(encoded)}my receipt-x1.pdf`;
    mocks.listDue.mockResolvedValue([sweep(encoded, kept)]);
    // The same object, named differently: deleting "the others" would delete the recorded file.
    stored([`${prefixOf(encoded)}my%20receipt-x1.pdf`, `${prefixOf(encoded)}my%20receipt-x2.pdf`]);

    await expect(sweepRetriedTaskAttachmentUploads(50, now)).resolves.toMatchObject({
      swept: 0,
      deleted: 0,
      unmatched: 1,
      failed: 0
    });
    expect(mocks.del).not.toHaveBeenCalled();
    // Forgotten, so it never holds up later runs.
    expect(mocks.complete).toHaveBeenCalledWith(sweep(encoded, kept));
  });

  it("keeps a prefix that failed for the next run, and sweeps the rest", async () => {
    const unlisted = "33333333-3333-4333-8333-000000000001";
    const undeleted = "33333333-3333-4333-8333-000000000002";
    const fine = "33333333-3333-4333-8333-000000000003";
    mocks.listDue.mockResolvedValue([
      sweep(unlisted, null),
      sweep(undeleted, null),
      sweep(fine, null)
    ]);
    stored([`${prefixOf(undeleted)}a.pdf`, `${prefixOf(fine)}b.pdf`]);
    mocks.list.mockRejectedValueOnce(new Error("Blob storage unavailable"));
    mocks.del.mockRejectedValueOnce(new Error("Blob storage unavailable"));

    await expect(sweepRetriedTaskAttachmentUploads(50, now)).resolves.toMatchObject({
      swept: 1,
      deleted: 1,
      failed: 2
    });
    expect(mocks.complete.mock.calls).toEqual([[sweep(fine, null)]]);
  });

  it("lists at most `limit` prefixes and reports that more are due", async () => {
    const due = ["1", "2", "3"].map((n) => sweep(`33333333-3333-4333-8333-00000000000${n}`, null));
    mocks.listDue.mockResolvedValue(due);
    stored([]);

    await expect(sweepRetriedTaskAttachmentUploads(2, now)).resolves.toMatchObject({
      swept: 2,
      hasMore: true
    });
    expect(mocks.listDue).toHaveBeenCalledWith(expect.any(Date), 3);
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
});
