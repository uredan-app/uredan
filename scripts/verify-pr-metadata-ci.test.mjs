import { describe, expect, it, vi } from "vitest";

import { verifyMetadataPullRequestCi } from "./verify-pr-metadata-ci.mjs";

const repository = "uredan-app/uredan";
const mergeSha = "a".repeat(40);
const headSha = "b".repeat(40);
const baseSha = "c".repeat(40);
const treeSha = "d".repeat(40);
const event = {
  action: "edited",
  pull_request: { draft: false, head: { sha: headSha }, number: 730 }
};
const environment = {
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_REPOSITORY: repository,
  GITHUB_SHA: mergeSha,
  GITHUB_TOKEN: "test-token"
};

function fixture({ ready = true, run = {}, provenance = {}, statuses = true } = {}) {
  let completed = ready;
  const request = vi.fn(async (url, options = {}) => {
    expect(options.method ?? "GET").toBe("GET");
    let value;
    if (url.includes(`/git/commits/${mergeSha}`)) {
      value = { parents: [{ sha: baseSha }, { sha: headSha }], tree: { sha: treeSha } };
    } else if (url.includes("/actions/workflows/ci.yml/runs?")) {
      value = {
        workflow_runs: completed
          ? [
              {
                id: 123,
                status: "completed",
                conclusion: "success",
                event: "pull_request",
                head_sha: headSha,
                repository: { full_name: repository },
                ...run
              }
            ]
          : []
      };
    } else if (url.includes(`/commits/${headSha}/statuses?`)) {
      value = statuses
        ? [
            {
              context: "Uredan CI tested merge",
              state: "success",
              description: `base=${baseSha};tree=${treeSha}`,
              target_url: `https://github.com/${repository}/actions/runs/123`,
              ...provenance
            }
          ]
        : [];
    } else {
      throw new Error(`Unexpected URL ${url}`);
    }
    return { ok: true, status: 200, json: async () => value };
  });
  const wait = vi.fn(async () => {
    completed = true;
  });
  return { request, wait };
}

describe("metadata-only PR CI verification", () => {
  it("reuses successful exact-head CI only with the matching merge base and tree", async () => {
    const { request, wait } = fixture();
    await expect(
      verifyMetadataPullRequestCi(event, environment, request, wait, 1)
    ).resolves.toMatchObject({ id: 123 });
    expect(wait).not.toHaveBeenCalled();
  });

  it("keeps the required check pending until the real CI run finishes", async () => {
    const { request, wait } = fixture({ ready: false });
    await expect(
      verifyMetadataPullRequestCi(event, environment, request, wait, 2)
    ).resolves.toMatchObject({ id: 123 });
    expect(wait).toHaveBeenCalledExactlyOnceWith(15_000);
  });

  it.each([
    { run: { conclusion: "skipped" } },
    { run: { conclusion: "failure" } },
    { run: { head_sha: "e".repeat(40) } },
    { run: { repository: { full_name: "other/repository" } } },
    { provenance: { description: `base=${"e".repeat(40)};tree=${treeSha}` } },
    { provenance: { description: `base=${baseSha};tree=${"e".repeat(40)}` } },
    { provenance: { target_url: `https://github.com/${repository}/actions/runs/456` } },
    { statuses: false }
  ])("rejects skipped, failed, missing, or mismatched proof: %j", async (options) => {
    const { request, wait } = fixture(options);
    await expect(verifyMetadataPullRequestCi(event, environment, request, wait, 1)).rejects.toThrow(
      "no successful matching CI proof"
    );
  });

  it.each([
    { ...event, action: "opened" },
    { ...event, changes: { base: { ref: { from: "other" } } } },
    { ...event, pull_request: { ...event.pull_request, draft: true } }
  ])("rejects events that need ordinary validation", async (invalidEvent) => {
    const { request, wait } = fixture();
    await expect(
      verifyMetadataPullRequestCi(invalidEvent, environment, request, wait, 1)
    ).rejects.toThrow("restricted to metadata-only edits");
    expect(request).not.toHaveBeenCalled();
  });

  it("fails after the bounded wait when no successful run appears", async () => {
    const { request } = fixture({ ready: false });
    const wait = vi.fn(async () => {});
    await expect(verifyMetadataPullRequestCi(event, environment, request, wait, 2)).rejects.toThrow(
      "no successful matching CI proof"
    );
    expect(wait).toHaveBeenCalledExactlyOnceWith(15_000);
  });
});
