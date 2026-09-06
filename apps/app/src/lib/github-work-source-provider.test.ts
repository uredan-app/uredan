import { createHmac, generateKeyPairSync } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  buildGithubAuthorizationUrl,
  createGithubInstallationToken,
  exchangeGithubCode,
  getGithubRepositoryWorkItem,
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

  it("exchanges the code with an exact URL-encoded PKCE request", async () => {
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        access_token: "ghu_access-token",
        expires_in: 28_800,
        refresh_token: "ghr_refresh-token",
        refresh_token_expires_in: 15_897_600,
        token_type: "bearer"
      })
    );
    const now = new Date("2026-08-21T01:00:00.000Z");

    await expect(
      exchangeGithubCode(
        fetchProvider,
        {
          clientId: "Iv1.client-id",
          clientSecret: "client-secret-value",
          callbackUrl: "https://app.uredan.com/api/integrations/github/callback"
        },
        "one-time-code",
        "v".repeat(64),
        now
      )
    ).resolves.toEqual({
      accessToken: "ghu_access-token",
      refreshToken: "ghr_refresh-token",
      accessTokenExpiresAt: new Date("2026-08-21T09:00:00.000Z"),
      refreshTokenExpiresAt: new Date("2027-02-21T01:00:00.000Z")
    });

    const [, request] = fetchProvider.mock.calls[0]!;
    expect(request).toEqual(
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        }
      })
    );
    expect(request?.body).toBeInstanceOf(URLSearchParams);
    expect(Object.fromEntries(request?.body as URLSearchParams)).toEqual({
      client_id: "Iv1.client-id",
      client_secret: "client-secret-value",
      code: "one-time-code",
      redirect_uri: "https://app.uredan.com/api/integrations/github/callback",
      code_verifier: "v".repeat(64)
    });
  });

  it("classifies a successful HTTP OAuth error without retaining provider details", async () => {
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        error: "incorrect_client_credentials",
        error_description: "sensitive provider detail"
      })
    );

    const exchange = exchangeGithubCode(
      fetchProvider,
      {
        clientId: "Iv1.client-id",
        clientSecret: "client-secret-value",
        callbackUrl: "https://app.uredan.com/api/integrations/github/callback"
      },
      "one-time-code",
      "v".repeat(64)
    );

    await expect(exchange).rejects.toMatchObject({
      code: "invalid_grant",
      failureReason: "incorrect_client_credentials"
    });
    await expect(exchange).rejects.not.toThrow("sensitive provider detail");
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

  it("normalizes minimal work fields, bot actors, and relationship precedence", async () => {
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
            user: { login: "dependabot[bot]" },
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

  it("lists open Discussions through GraphQL without retaining bodies", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(
        json({
          data: {
            repository: {
              discussions: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: "D_1",
                    number: 524,
                    title: "Capture GitHub Discussions",
                    url: "https://github.com/uredan-app/uredan/discussions/524",
                    updatedAt: "2026-09-06T09:00:00.000Z",
                    closed: false,
                    author: { login: "aleks" },
                    body: "must be discarded"
                  }
                ]
              }
            }
          }
        })
      );

    const items = await listGithubRepositoryWork(
      fetchProvider,
      "installation-token",
      { nodeId: "R_1", owner: "uredan-app", name: "uredan" },
      "aleks",
      { includeDiscussions: true }
    );
    expect(items).toEqual([
      expect.objectContaining({
        itemNodeId: "D_1",
        itemKind: "discussion",
        lifecycleState: "open",
        relationship: "author",
        externalUrl: "https://github.com/uredan-app/uredan/discussions/524"
      })
    ]);
    expect(items[0]).not.toHaveProperty("body");
    const graphqlRequest = fetchProvider.mock.calls[2]![0];
    expect(String(graphqlRequest)).toBe("https://api.github.com/graphql");
  });

  it("skips Discussions when GraphQL reports the permission is missing", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(
        json({
          data: { repository: null },
          errors: [{ type: "FORBIDDEN", message: "Resource not accessible by integration" }]
        })
      );

    await expect(
      listGithubRepositoryWork(
        fetchProvider,
        "installation-token",
        { nodeId: "R_1", owner: "uredan-app", name: "uredan" },
        "aleks",
        { includeDiscussions: true }
      )
    ).resolves.toEqual([]);
  });

  it("fetches a retained Discussion by GraphQL number and node identity", async () => {
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValueOnce(
      json({
        data: {
          repository: {
            discussion: {
              id: "D_closed",
              number: 524,
              title: "Closed but still linked",
              url: "https://github.com/uredan-app/renamed-repository/discussions/524",
              updatedAt: "2026-09-06T10:00:00.000Z",
              closed: true,
              author: { login: "aleks" }
            }
          }
        }
      })
    );

    await expect(
      getGithubRepositoryWorkItem(
        fetchProvider,
        "installation-token",
        { nodeId: "R_current", owner: "uredan-app", name: "renamed-repository" },
        "aleks",
        { itemNodeId: "D_closed", itemNumber: 524, itemKind: "discussion" }
      )
    ).resolves.toEqual(
      expect.objectContaining({
        itemNodeId: "D_closed",
        itemKind: "discussion",
        lifecycleState: "closed",
        relationship: "author",
        externalUrl: "https://github.com/uredan-app/renamed-repository/discussions/524"
      })
    );
    expect(String(fetchProvider.mock.calls[0]![0])).toBe("https://api.github.com/graphql");
  });

  it("fetches retained closed issues and merged pull requests by their exact identity", async () => {
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          node_id: "I_closed",
          number: 41,
          title: "Closed but still linked",
          state: "closed",
          html_url: "https://github.com/uredan-app/renamed-repository/issues/41",
          updated_at: "2026-08-23T10:00:00.000Z",
          user: { login: "aleks" },
          assignees: [{ login: "aleks" }]
        })
      )
      .mockResolvedValueOnce(
        json({
          node_id: "PR_merged",
          number: 52,
          title: "Merged but still linked",
          state: "closed",
          draft: false,
          merged_at: "2026-08-23T11:00:00.000Z",
          html_url: "https://github.com/uredan-app/renamed-repository/pull/52",
          updated_at: "2026-08-23T11:00:00.000Z",
          user: { login: "contributor" },
          assignees: [],
          requested_reviewers: []
        })
      );
    const repository = {
      nodeId: "R_current",
      owner: "uredan-app",
      name: "renamed-repository"
    };

    await expect(
      getGithubRepositoryWorkItem(fetchProvider, "installation-token", repository, "aleks", {
        itemNodeId: "I_closed",
        itemNumber: 41,
        itemKind: "issue"
      })
    ).resolves.toEqual(
      expect.objectContaining({
        repositoryNodeId: "R_current",
        repositoryName: "renamed-repository",
        itemNodeId: "I_closed",
        lifecycleState: "closed",
        relationship: "assigned"
      })
    );
    await expect(
      getGithubRepositoryWorkItem(fetchProvider, "installation-token", repository, "aleks", {
        itemNodeId: "PR_merged",
        itemNumber: 52,
        itemKind: "pull_request"
      })
    ).resolves.toEqual(
      expect.objectContaining({
        repositoryNodeId: "R_current",
        repositoryName: "renamed-repository",
        itemNodeId: "PR_merged",
        lifecycleState: "merged",
        relationship: "none"
      })
    );
    expect(fetchProvider).toHaveBeenNthCalledWith(
      1,
      "https://api.github.com/repos/uredan-app/renamed-repository/issues/41",
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({ Authorization: "Bearer installation-token" })
      })
    );
    expect(fetchProvider).toHaveBeenNthCalledWith(
      2,
      "https://api.github.com/repos/uredan-app/renamed-repository/pulls/52",
      expect.any(Object)
    );
  });

  it("rejects an exact-fetch identity mismatch without retaining provider content", async () => {
    const unexpectedProviderIdentity = "I_provider-content-must-not-escape";
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        node_id: unexpectedProviderIdentity,
        number: 41,
        title: "Provider content must not escape",
        state: "closed",
        html_url: "https://github.com/uredan-app/uredan/issues/41",
        updated_at: "2026-08-23T10:00:00.000Z",
        user: { login: "aleks" },
        assignees: []
      })
    );

    const request = getGithubRepositoryWorkItem(
      fetchProvider,
      "installation-token",
      { nodeId: "R_current", owner: "uredan-app", name: "uredan" },
      "aleks",
      { itemNodeId: "I_expected", itemNumber: 41, itemKind: "issue" }
    );
    await expect(request).rejects.toMatchObject({ code: "provider_response" });
    await expect(request).rejects.not.toThrow(unexpectedProviderIdentity);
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

  it("signs installation requests with GitHub-generated PKCS#1 private keys", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    const githubPrivateKey = privateKey.export({ format: "pem", type: "pkcs1" }).toString();
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        token: "ghs_installation-token",
        expires_at: "2026-08-21T02:00:00.000Z"
      })
    );

    await expect(
      createGithubInstallationToken(
        fetchProvider,
        { appId: "1234567", privateKey: githubPrivateKey },
        "987654321"
      )
    ).resolves.toEqual({
      token: "ghs_installation-token",
      expiresAt: new Date("2026-08-21T02:00:00.000Z")
    });
    expect(fetchProvider).toHaveBeenCalledWith(
      "https://api.github.com/app/installations/987654321/access_tokens",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer /) })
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
