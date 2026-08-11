import { describe, expect, it, vi } from "vitest";

import {
  evaluateExpectedStatuses,
  fetchGitHubCommitStatuses,
  latestExpectedStatuses,
  parsePreviewStatusArguments,
  pollVercelPreviewStatuses,
  PreviewStatusError
} from "./vercel-preview-status.mjs";

const repository = "uredan-app/uredan";
const sha = "a".repeat(40);
const contexts = ["Vercel – uredan-app", "Vercel – uredan-web"];

function jsonResponse(value, status = 200) {
  return {
    json: async () => value,
    ok: status >= 200 && status < 300,
    status
  };
}

function commitStatus(context, state, id, updatedAt) {
  return {
    context,
    id,
    state,
    updated_at: updatedAt
  };
}

function clock() {
  let currentTime = 0;
  return {
    now: () => currentTime,
    sleep: async (delayMs) => {
      currentTime += delayMs;
    }
  };
}

function pollingOptions(overrides = {}) {
  const testClock = clock();
  return {
    contexts,
    discoveryTimeoutMs: 20,
    now: testClock.now,
    pollIntervalMs: 10,
    repository,
    requestTimeoutMs: 100,
    sha,
    sleep: testClock.sleep,
    statusTimeoutMs: 100,
    token: "test-token",
    ...overrides
  };
}

describe("Vercel preview commit statuses", () => {
  it("keeps only the newest status for each expected context", () => {
    const latest = latestExpectedStatuses(
      [
        commitStatus(contexts[0], "success", 1, "2026-08-10T10:00:00Z"),
        commitStatus(contexts[0], "failure", 3, "2026-08-10T10:02:00Z"),
        commitStatus(contexts[0], "pending", 2, "2026-08-10T10:01:00Z"),
        commitStatus("Unrelated", "failure", 4, "2026-08-10T10:03:00Z")
      ],
      contexts
    );

    expect(latest.get(contexts[0])?.state).toBe("failure");
    expect(latest.has(contexts[1])).toBe(false);
    expect(latest.has("Unrelated")).toBe(false);
  });

  it("summarizes missing, pending, successful, and terminal states", () => {
    expect(
      evaluateExpectedStatuses(
        [
          commitStatus(contexts[0], "pending", 1, "2026-08-10T10:00:00Z"),
          commitStatus(contexts[1], "success", 2, "2026-08-10T10:00:00Z")
        ],
        contexts
      )
    ).toEqual({
      allPresent: true,
      allSuccessful: false,
      missing: [],
      pending: [contexts[0]],
      successful: [contexts[1]],
      terminalFailures: []
    });
  });

  it("parses repeated context arguments", () => {
    expect(
      parsePreviewStatusArguments([
        "--repository",
        repository,
        "--sha",
        sha,
        "--context",
        contexts[0],
        "--context",
        contexts[1],
        "--github-output",
        "/tmp/github-output"
      ])
    ).toEqual({
      contexts,
      githubOutput: "/tmp/github-output",
      repository,
      sha
    });
  });

  it("sends the token only as an authorization header", async () => {
    const request = vi.fn(async () => jsonResponse({ statuses: [] }));
    await fetchGitHubCommitStatuses({
      repository,
      request,
      requestTimeoutMs: 100,
      sha,
      token: "private-test-token"
    });

    const [url, options] = request.mock.calls[0];
    expect(url).not.toContain("private-test-token");
    expect(options.headers.Authorization).toBe("Bearer private-test-token");
  });

  it("writes available=false and succeeds when contexts do not appear", async () => {
    const onAvailability = vi.fn(async () => {});
    const request = vi.fn(async () => jsonResponse({ statuses: [] }));

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request }))
    ).resolves.toMatchObject({ available: false });
    expect(onAvailability).toHaveBeenCalledTimes(1);
    expect(onAvailability).toHaveBeenCalledWith(false);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("falls back safely when GitHub remains unreachable during discovery", async () => {
    const onAvailability = vi.fn(async () => {});
    const request = vi.fn(async () => {
      throw new Error("network failure with private-test-token");
    });

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request }))
    ).resolves.toMatchObject({ available: false });
    expect(onAvailability).toHaveBeenCalledWith(false);
  });

  it("writes available=true when all contexts appear and polls them to success", async () => {
    const onAvailability = vi.fn(async () => {});
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          statuses: [
            commitStatus(contexts[0], "pending", 1, "2026-08-10T10:00:00Z"),
            commitStatus(contexts[1], "pending", 2, "2026-08-10T10:00:00Z")
          ]
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          statuses: [
            commitStatus(contexts[0], "success", 3, "2026-08-10T10:01:00Z"),
            commitStatus(contexts[1], "success", 4, "2026-08-10T10:01:00Z")
          ]
        })
      );

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request }))
    ).resolves.toMatchObject({ available: true });
    expect(onAvailability).toHaveBeenCalledTimes(1);
    expect(onAvailability).toHaveBeenCalledWith(true);
  });

  it.each(["error", "failure"])("fails on the terminal %s state", async (state) => {
    const onAvailability = vi.fn(async () => {});
    const request = vi.fn(async () =>
      jsonResponse({
        statuses: [
          commitStatus(contexts[0], state, 1, "2026-08-10T10:00:00Z"),
          commitStatus(contexts[1], "pending", 2, "2026-08-10T10:00:00Z")
        ]
      })
    );

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request }))
    ).rejects.toThrow(`Vercel preview status failed: ${contexts[0]} (${state}).`);
    expect(onAvailability).toHaveBeenCalledWith(true);
  });

  it("does not hide an explicit Vercel failure behind the fallback", async () => {
    const onAvailability = vi.fn(async () => {});
    const request = vi.fn(async () =>
      jsonResponse({
        statuses: [commitStatus(contexts[0], "failure", 1, "2026-08-10T10:00:00Z")]
      })
    );

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request }))
    ).rejects.toThrow(`Vercel preview status failed: ${contexts[0]} (failure).`);
    expect(onAvailability).not.toHaveBeenCalled();
  });

  it("fails when available contexts do not finish before the status timeout", async () => {
    const onAvailability = vi.fn(async () => {});
    const request = vi.fn(async () =>
      jsonResponse({
        statuses: [
          commitStatus(contexts[0], "pending", 1, "2026-08-10T10:00:00Z"),
          commitStatus(contexts[1], "pending", 2, "2026-08-10T10:00:00Z")
        ]
      })
    );

    await expect(
      pollVercelPreviewStatuses(pollingOptions({ onAvailability, request, statusTimeoutMs: 25 }))
    ).rejects.toThrow("Vercel preview statuses did not succeed before timeout.");
    expect(onAvailability).toHaveBeenCalledTimes(1);
    expect(onAvailability).toHaveBeenCalledWith(true);
  });

  it("rejects duplicate expected contexts", () => {
    expect(() => evaluateExpectedStatuses([], [contexts[0], contexts[0]])).toThrowError(
      PreviewStatusError
    );
  });
});
