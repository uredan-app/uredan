import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  buildGithubAuthorizationUrl,
  githubRateLimitRetryAt,
  listGithubRepositories,
  listGithubRepositoryWork,
  revokeGithubGrant,
  verifyGithubWebhookSignature
} from "./github-work-source-provider";

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}

describe("GitHub work-source provider", () => {
  it("builds an exact PKCE authorization request without exposing the verifier", () => {
    const verifier = "v".repeat(64);
    const value = new URL(
      buildGithubAuthorizationUrl(
        {
          clientId: "Iv1.client-id",
          callbackUrl: "https://app.uredan.com/api/integrations/github/callback"
        },
        "s".repeat(43),
        verifier
      )
    );
    expect(value.origin + value.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(value.searchParams.get("code_challenge_method")).toBe("S256");
    expect(value.searchParams.get("code_challenge")).not.toBe(verifier);
    expect(value.searchParams.get("state")).toBe("s".repeat(43));
    expect(value.searchParams.get("redirect_uri")).toBe(
      "https://app.uredan.com/api/integrations/github/callback"
    );
  });

  it("enumerates every repository page without following arbitrary redirects", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          total_count: 101,
          repositories: Array.from({ length: 100 }, (_, index) => ({
            node_id: `R_${index}`,
            name: `repository-${index}`,
            owner: { login: "uredan-app" }
          }))
        })
      )
      .mockResolvedValueOnce(
        json({
          total_count: 101,
          repositories: [
            { node_id: "R_100", name: "repository-100", owner: { login: "uredan-app" } }
          ]
        })
      );

    await expect(listGithubRepositories(fetchProvider, "installation-token")).resolves.toHaveLength(
      101
    );
    expect(fetchProvider).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("page=2"),
      expect.objectContaining({ redirect: "error" })
    );
  });

  it("normalizes only minimal Issue and Pull Request fields and relationship precedence", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json([
          {
            node_id: "I_1",
            number: 12,
            title: "Assigned issue",
            state: "open",
            html_url: "https://github.com/uredan-app/uredan/issues/12",
            updated_at: "2026-08-20T08:00:00.000Z",
            user: { login: "someone" },
            assignees: [{ login: "aleks" }],
            body: "must be discarded"
          },
          {
            node_id: "PR_IN_ISSUES",
            number: 13,
            title: "Duplicate PR entry",
            state: "open",
            html_url: "https://github.com/uredan-app/uredan/issues/13",
            updated_at: "2026-08-20T08:00:00.000Z",
            user: { login: "someone" },
            assignees: [],
            pull_request: {}
          }
        ])
      )
      .mockResolvedValueOnce(
        json([
          {
            node_id: "PR_1",
            number: 13,
            title: "Review this pull request",
            state: "open",
            draft: true,
            merged_at: null,
            html_url: "https://github.com/uredan-app/uredan/pull/13",
            updated_at: "2026-08-20T08:01:00.000Z",
            user: { login: "aleks" },
            assignees: [{ login: "aleks" }],
            requested_reviewers: [{ login: "aleks" }],
            body: "must be discarded"
          }
        ])
      );

    const items = await listGithubRepositoryWork(
      fetchProvider,
      "installation-token",
      { nodeId: "R_1", owner: "uredan-app", name: "uredan" },
      "aleks"
    );
    expect(items).toEqual([
      expect.objectContaining({
        itemNodeId: "I_1",
        itemKind: "issue",
        lifecycleState: "open",
        relationship: "assigned"
      }),
      expect.objectContaining({
        itemNodeId: "PR_1",
        itemKind: "pull_request",
        lifecycleState: "draft",
        relationship: "review_requested"
      })
    ]);
    expect(items[0]).not.toHaveProperty("body");
  });

  it("rejects a provider item URL that does not match the authoritative repository identity", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json([
          {
            node_id: "I_1",
            number: 12,
            title: "Unsafe URL",
            state: "open",
            html_url: "https://evil.example/uredan-app/uredan/issues/12",
            updated_at: "2026-08-20T08:00:00.000Z",
            user: { login: "someone" },
            assignees: []
          }
        ])
      )
      .mockResolvedValueOnce(json([]));
    await expect(
      listGithubRepositoryWork(
        fetchProvider,
        "installation-token",
        { nodeId: "R_1", owner: "uredan-app", name: "uredan" },
        "aleks"
      )
    ).rejects.toMatchObject({ code: "provider_response" });
  });

  it("verifies raw webhook bytes with the configured HMAC", () => {
    const body = Buffer.from('{"action":"edited"}', "utf8");
    const secret = "webhook-secret-with-enough-entropy";
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyGithubWebhookSignature(body, signature, secret)).toBe(true);
    expect(verifyGithubWebhookSignature(Buffer.from("changed"), signature, secret)).toBe(false);
    expect(verifyGithubWebhookSignature(body, "sha256=00", secret)).toBe(false);
  });

  it("revokes the user grant with app credentials and without following redirects", async () => {
    const fetchProvider = vi.fn(async () => new Response(null, { status: 204 })) as typeof fetch;
    await expect(
      revokeGithubGrant(
        fetchProvider,
        { clientId: "Iv1.client-id", clientSecret: "client-secret-value" },
        "ghu_user-token"
      )
    ).resolves.toBe(true);
    expect(fetchProvider).toHaveBeenCalledWith(
      "https://api.github.com/applications/Iv1.client-id/grant",
      expect.objectContaining({
        method: "DELETE",
        redirect: "error",
        body: JSON.stringify({ access_token: "ghu_user-token" }),
        headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Basic /) })
      })
    );
  });

  it("honors bounded GitHub Retry-After and rate-limit reset headers", () => {
    const now = new Date("2026-08-20T10:00:00.000Z");
    expect(githubRateLimitRetryAt(new Headers({ "retry-after": "120" }), now)).toEqual(
      new Date("2026-08-20T10:02:00.000Z")
    );
    expect(
      githubRateLimitRetryAt(
        new Headers({ "x-ratelimit-reset": String(now.getTime() / 1_000 + 180) }),
        now
      )
    ).toEqual(new Date("2026-08-20T10:03:00.000Z"));
    expect(githubRateLimitRetryAt(new Headers({ "retry-after": "999999" }), now)).toEqual(
      new Date("2026-08-21T10:00:00.000Z")
    );
  });
});
