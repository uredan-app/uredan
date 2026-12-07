import { describe, expect, it, vi } from "vitest";

import {
  evaluateExpectedStatuses,
  fetchGitHubCommitStatuses,
  latestExpectedStatuses
} from "./github-commit-status.mjs";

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

describe("GitHub commit statuses", () => {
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
});
