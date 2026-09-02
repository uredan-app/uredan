import { afterEach, describe, expect, it, vi } from "vitest";

import { scheduleGithubExternalSourceUnlink } from "./github-external-source-client";

afterEach(() => {
  vi.useRealTimers();
});

describe("GitHub external-source unlink Undo", () => {
  it("does not mutate the server when Undo cancels the pending unlink", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>();
    const failure = vi.fn();
    const pending = scheduleGithubExternalSourceUnlink({
      taskId: "00000000-0000-4000-8000-000000000401",
      expectedLinkVersion: 3,
      idempotencyKey: "00000000-0000-4000-8000-000000000402",
      delayMs: 100,
      fetcher,
      onFailure: failure
    });

    expect(pending.cancel()).toBe(true);
    expect(pending.cancel()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });

  it("commits the exact link version after the Undo window", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 })) as typeof fetch;
    const committed = vi.fn();
    const failure = vi.fn();
    const pending = scheduleGithubExternalSourceUnlink({
      taskId: "00000000-0000-4000-8000-000000000401",
      expectedLinkVersion: 3,
      idempotencyKey: "00000000-0000-4000-8000-000000000402",
      delayMs: 100,
      fetcher,
      onCommitted: committed,
      onFailure: failure
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(pending.cancel()).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/task-system/tasks/00000000-0000-4000-8000-000000000401/external-source",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({
          expectedLinkVersion: 3,
          idempotencyKey: "00000000-0000-4000-8000-000000000402"
        })
      })
    );
    expect(committed).toHaveBeenCalledOnce();
    expect(failure).not.toHaveBeenCalled();
  });

  it("includes the exact provider-neutral link ID for Gmail detach", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => new Response(null, { status: 200 })) as typeof fetch;
    scheduleGithubExternalSourceUnlink({
      taskId: "00000000-0000-4000-8000-000000000401",
      linkId: "00000000-0000-4000-8000-000000000403",
      expectedLinkVersion: 3,
      idempotencyKey: "00000000-0000-4000-8000-000000000402",
      delayMs: 100,
      fetcher,
      onFailure: vi.fn()
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/task-system/tasks/00000000-0000-4000-8000-000000000401/external-source",
      expect.objectContaining({
        method: "DELETE",
        body: JSON.stringify({
          linkId: "00000000-0000-4000-8000-000000000403",
          expectedLinkVersion: 3,
          idempotencyKey: "00000000-0000-4000-8000-000000000402"
        })
      })
    );
  });
});
