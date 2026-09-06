import { createHash, generateKeyPairSync } from "node:crypto";

import {
  WorkSourceConflictError,
  type WorkSourceConnection,
  type WorkSourceRepository
} from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createGithubWorkSourceService,
  githubInstallationIdentityHashes
} from "./github-work-source-service";
import { resolveWorkSourceConfig } from "./work-source-config";
import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  type WorkSourceSecretEnvelope
} from "./work-source-secret-envelope";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const credentialKey = Buffer.alloc(32, 11).toString("base64url");
const identityKey = Buffer.alloc(32, 13).toString("base64url");
const credentialKeyVersion = "sha256-8OOLgw69ilBmFezR";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";

function expectedSourceIdentityDigest(
  resourceType: "issue" | "pull_request" | "discussion",
  immutableResourceId: string
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        ownerId,
        "github",
        "github.com",
        resourceType,
        immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

function liveRefreshConnection(connectionId: string): WorkSourceConnection {
  const secret = encryptWorkSourceSecret(
    JSON.stringify({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      refreshTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString()
    }),
    { ownerId, connectionId, purpose: "provider-token" },
    {
      activeKeyVersion: credentialKeyVersion,
      keys: new Map([[credentialKeyVersion, Buffer.alloc(32, 11)]])
    },
    Buffer.alloc(12, 17)
  );
  return {
    id: connectionId,
    ownerId,
    provider: "github",
    providerSubjectKeyVersion: identityKeyVersion,
    displayLogin: "uredan-user",
    consecutiveFailures: 0,
    secretAuthTag: secret.authTag,
    secretCiphertext: secret.ciphertext,
    secretKeyVersion: secret.keyVersion,
    secretNonce: secret.nonce
  } as WorkSourceConnection;
}

function liveRefreshResponses(itemNodeId: string): Response[] {
  return [
    Response.json({
      total_count: 1,
      installations: [
        {
          id: 42,
          account: { login: "uredan-app" },
          repository_selection: "selected",
          suspended_at: null
        }
      ]
    }),
    Response.json({ token: "installation-token", expires_at: "2099-01-01T00:00:00.000Z" }),
    Response.json({
      total_count: 1,
      repositories: [{ node_id: "R_live", name: "uredan", owner: { login: "uredan-app" } }]
    }),
    Response.json([
      {
        node_id: itemNodeId,
        number: 193,
        title: "Ship integration compatibility",
        state: "open",
        html_url: "https://github.com/uredan-app/uredan/issues/193",
        updated_at: "2026-08-24T08:00:00.000Z",
        user: { login: "uredan-user" },
        assignees: [{ login: "uredan-user" }]
      }
    ]),
    Response.json([])
  ];
}

describe("GitHub work-source OAuth completion", () => {
  beforeEach(() => {
    const environment = {
      NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
      UREDAN_WORK_SOURCES_ENABLED: "true",
      UREDAN_GITHUB_ENABLED: "true",
      UREDAN_GITHUB_MODE: "live",
      UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
      UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
        [credentialKeyVersion]: credentialKey
      }),
      UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
      UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
        [identityKeyVersion]: identityKey
      }),
      GITHUB_APP_ID: "1234567",
      GITHUB_APP_SLUG: "uredan-example",
      GITHUB_APP_CLIENT_ID: "Iv23liExampleClient",
      GITHUB_APP_CLIENT_SECRET: "github-client-secret-value",
      GITHUB_APP_PRIVATE_KEY:
        "-----BEGIN PRIVATE KEY-----\n" + "a".repeat(80) + "\n-----END PRIVATE KEY-----",
      GITHUB_APP_WEBHOOK_SECRET: "github-webhook-secret-value"
    };
    for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("logs only an allowlisted token-exchange failure class", async () => {
    const fetchProvider = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        error: "incorrect_client_credentials",
        error_description: "must never reach logs"
      })
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const service = createGithubWorkSourceService({} as WorkSourceRepository, fetchProvider);
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    const oauthCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? null;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state,
        code: "one-time-code",
        error: null,
        oauthCookie
      })
    ).resolves.toEqual({ kind: "error", accountId: null });

    expect(consoleError).toHaveBeenCalledWith("github_oauth_completion", {
      event: "github_oauth_completion",
      outcome: "error",
      stage: "token_exchange",
      reason: "incorrect_client_credentials"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("must never reach logs");
  });

  it("keeps the OAuth payload predecessor-readable while encoding fresh intent in state", async () => {
    const service = createGithubWorkSourceService(
      {} as WorkSourceRepository,
      vi.fn<typeof fetch>()
    );
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const encodedCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? "";
    const cookie = JSON.parse(Buffer.from(encodedCookie, "base64url").toString("utf8")) as {
      connectionId: string;
      envelope: WorkSourceSecretEnvelope;
    };
    const config = resolveWorkSourceConfig();
    const payload = JSON.parse(
      decryptWorkSourceSecret(
        cookie.envelope,
        { ownerId, connectionId: cookie.connectionId, purpose: "oauth-transaction" },
        config.secrets!.credentialKeys
      )
    ) as Record<string, unknown>;

    expect(Object.keys(payload).sort()).toEqual(
      ["connectionId", "expiresAt", "sessionHash", "state", "verifier"].sort()
    );
    expect(payload.state).toMatch(/^a_[A-Za-z0-9_-]{43}$/);
  });

  it("rejects an ambiguous legacy OAuth transaction when its target no longer exists", async () => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    const repository = {
      getConnection: vi.fn(async () => null),
      confirmConnection: vi.fn()
    } as unknown as WorkSourceRepository;
    const service = createGithubWorkSourceService(repository, vi.fn<typeof fetch>());
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const encodedCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? "";
    const cookie = JSON.parse(Buffer.from(encodedCookie, "base64url").toString("utf8")) as {
      connectionId: string;
      envelope: WorkSourceSecretEnvelope;
    };
    const config = resolveWorkSourceConfig();
    const payload = JSON.parse(
      decryptWorkSourceSecret(
        cookie.envelope,
        { ownerId, connectionId: cookie.connectionId, purpose: "oauth-transaction" },
        config.secrets!.credentialKeys
      )
    ) as Record<string, unknown>;
    const legacyState = "L".repeat(43);
    const legacyEnvelope = encryptWorkSourceSecret(
      JSON.stringify({ ...payload, state: legacyState }),
      { ownerId, connectionId: cookie.connectionId, purpose: "oauth-transaction" },
      config.secrets!.credentialKeys,
      Buffer.alloc(12, 23)
    );
    const legacyCookie = Buffer.from(
      JSON.stringify({ connectionId: cookie.connectionId, envelope: legacyEnvelope }),
      "utf8"
    ).toString("base64url");

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: legacyState,
        code: "mock",
        error: null,
        oauthCookie: legacyCookie
      })
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(repository.confirmConnection).not.toHaveBeenCalled();
  });

  it("logs only an allowlisted refresh stage and failure class", async () => {
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const secret = encryptWorkSourceSecret(
      JSON.stringify({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        accessTokenExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString()
      }),
      { ownerId, connectionId, purpose: "provider-token" },
      {
        activeKeyVersion: credentialKeyVersion,
        keys: new Map([[credentialKeyVersion, Buffer.alloc(32, 11)]])
      },
      Buffer.alloc(12, 17)
    );
    const connection = {
      id: connectionId,
      ownerId,
      provider: "github",
      providerSubjectKeyVersion: identityKeyVersion,
      displayLogin: "uredan-user",
      consecutiveFailures: 0,
      secretAuthTag: secret.authTag,
      secretCiphertext: secret.ciphertext,
      secretKeyVersion: secret.keyVersion,
      secretNonce: secret.nonce
    } as WorkSourceConnection;
    const repository = {
      getConnection: vi.fn().mockResolvedValue(connection),
      markConnectionStatus: vi.fn().mockResolvedValue(true)
    } as unknown as WorkSourceRepository;
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ privateDetail: "must never reach logs" }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId)
    ).rejects.toThrow("GitHub refresh failed.");

    expect(consoleError).toHaveBeenCalledWith("github_work_source_refresh_failed", {
      event: "github_work_source_refresh_failed",
      stage: "installation_discovery",
      reason: "invalid_response"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("must never reach logs");
  });

  it("persists the authoritative source identity digest for mock observations", async () => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const replaceInstallationItems = vi.fn(
      async (
        _ownerId: string,
        _connectionId: string,
        _installationHash: string,
        _items: readonly unknown[]
      ) => undefined
    );
    const repository = {
      getConnection: vi.fn(async () => ({
        id: connectionId,
        ownerId,
        provider: "github",
        providerSubjectKeyVersion: identityKeyVersion,
        displayLogin: "uredan-local",
        consecutiveFailures: 0
      })),
      getInstallationHash: vi.fn(async () => "a".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;

    await createGithubWorkSourceService(repository, vi.fn<typeof fetch>()).refresh(
      ownerId,
      connectionId
    );

    expect(replaceInstallationItems).toHaveBeenCalledWith(ownerId, connectionId, "a".repeat(64), [
      expect.objectContaining({
        itemNodeId: "I_local_1",
        itemKind: "issue",
        sourceIdentityDigest: expectedSourceIdentityDigest("issue", "I_local_1")
      })
    ]);
  });

  it("adds a mock Discussion observation only while the Discussions gate is on", async () => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    vi.stubEnv("UREDAN_GITHUB_DISCUSSIONS_ENABLED", "true");
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const replaceInstallationItems = vi.fn(
      async (
        _ownerId: string,
        _connectionId: string,
        _installationHash: string,
        _items: readonly unknown[]
      ) => undefined
    );
    const repository = {
      getConnection: vi.fn(async () => ({
        id: connectionId,
        ownerId,
        provider: "github",
        providerSubjectKeyVersion: identityKeyVersion,
        displayLogin: "uredan-local",
        consecutiveFailures: 0
      })),
      getInstallationHash: vi.fn(async () => "a".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;

    await createGithubWorkSourceService(repository, vi.fn<typeof fetch>()).refresh(
      ownerId,
      connectionId
    );

    expect(replaceInstallationItems).toHaveBeenCalledWith(ownerId, connectionId, "a".repeat(64), [
      expect.objectContaining({
        itemNodeId: "I_local_1",
        itemKind: "issue"
      }),
      expect.objectContaining({
        itemNodeId: "D_local_1",
        itemKind: "discussion",
        sourceIdentityDigest: expectedSourceIdentityDigest("discussion", "D_local_1")
      })
    ]);
  });

  it("marks provider-confirmed retained identity conflicts unavailable without retrying", async () => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const markConnectionStatus = vi.fn(async () => true);
    const repository = {
      getConnection: vi.fn(async () => ({
        id: connectionId,
        ownerId,
        provider: "github",
        providerSubjectKeyVersion: identityKeyVersion,
        displayLogin: "uredan-local",
        consecutiveFailures: 0
      })),
      getInstallationHash: vi.fn(async () => "a".repeat(64)),
      markConnectionStatus,
      replaceInstallations: vi.fn(async () => undefined),
      replaceInstallationItems: vi.fn(async () => {
        throw new WorkSourceConflictError(
          "Provider-confirmed source identity conflicts with retained data.",
          "source_identity_mismatch"
        );
      })
    } as unknown as WorkSourceRepository;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, vi.fn<typeof fetch>()).refresh(
        ownerId,
        connectionId
      )
    ).rejects.toThrow("GitHub refresh failed.");

    expect(markConnectionStatus).toHaveBeenNthCalledWith(
      2,
      ownerId,
      connectionId,
      "unavailable",
      "source_identity_conflict",
      expect.any(Date),
      null
    );
    expect(consoleError).toHaveBeenCalledWith("github_work_source_refresh_failed", {
      event: "github_work_source_refresh_failed",
      stage: "work_persistence",
      reason: "source_identity_conflict"
    });
  });

  it("persists the authoritative source identity digest for live observations", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    vi.stubEnv(
      "GITHUB_APP_PRIVATE_KEY",
      privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const connection = liveRefreshConnection(connectionId);
    const replaceInstallationItems = vi.fn(
      async (
        _ownerId: string,
        _connectionId: string,
        _installationHash: string,
        _items: readonly unknown[]
      ) => undefined
    );
    const repository = {
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => "b".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      listInstallationLinkRepairCandidates: vi.fn(async () => []),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;
    const responses = liveRefreshResponses("I_live_193");
    const fetchProvider = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);

    await createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId);

    expect(replaceInstallationItems).toHaveBeenCalledWith(ownerId, connectionId, "b".repeat(64), [
      expect.objectContaining({
        itemNodeId: "I_live_193",
        itemKind: "issue",
        sourceIdentityDigest: expectedSourceIdentityDigest("issue", "I_live_193")
      })
    ]);
  });

  it("classifies an invalid provider item identity without logging its value", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    vi.stubEnv(
      "GITHUB_APP_PRIVATE_KEY",
      privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const connection = liveRefreshConnection(connectionId);
    const replaceInstallationItems = vi.fn(async () => undefined);
    const repository = {
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => "b".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      listInstallationLinkRepairCandidates: vi.fn(async () => []),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;
    const invalidProviderIdentity = " I_must_not_reach_logs ";
    const responses = liveRefreshResponses(invalidProviderIdentity);
    const fetchProvider = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId)
    ).rejects.toThrow("GitHub refresh failed.");

    expect(replaceInstallationItems).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith("github_work_source_refresh_failed", {
      event: "github_work_source_refresh_failed",
      stage: "work_persistence",
      reason: "invalid_response"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(invalidProviderIdentity);
  });

  it("repairs a bounded set of retained closed and merged items through exact fetches", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    vi.stubEnv(
      "GITHUB_APP_PRIVATE_KEY",
      privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const connection = liveRefreshConnection(connectionId);
    const listInstallationLinkRepairCandidates = vi.fn(async () => [
      {
        itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b701",
        repositoryNodeId: "R_live",
        itemNodeId: "I_live_193",
        itemKind: "issue" as const,
        itemNumber: 193
      },
      {
        itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b702",
        repositoryNodeId: "R_live",
        itemNodeId: "I_closed_194",
        itemKind: "issue" as const,
        itemNumber: 194
      },
      {
        itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b703",
        repositoryNodeId: "R_live",
        itemNodeId: "PR_merged_195",
        itemKind: "pull_request" as const,
        itemNumber: 195
      },
      {
        itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b704",
        repositoryNodeId: "R_no_longer_accessible",
        itemNodeId: "I_inaccessible",
        itemKind: "issue" as const,
        itemNumber: 196
      }
    ]);
    const replaceInstallationItems = vi.fn(
      async (
        _ownerId: string,
        _connectionId: string,
        _installationHash: string,
        _items: readonly unknown[]
      ) => undefined
    );
    const repository = {
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => "b".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      listInstallationLinkRepairCandidates,
      replaceInstallationItems
    } as unknown as WorkSourceRepository;
    const responses = [
      ...liveRefreshResponses("I_live_193"),
      Response.json({
        node_id: "I_closed_194",
        number: 194,
        title: "Repair a retained closed issue",
        state: "closed",
        html_url: "https://github.com/uredan-app/uredan/issues/194",
        updated_at: "2026-08-24T08:01:00.000Z",
        user: { login: "uredan-user" },
        assignees: [{ login: "uredan-user" }]
      }),
      Response.json({
        node_id: "PR_merged_195",
        number: 195,
        title: "Repair a retained merged pull request",
        state: "closed",
        draft: false,
        merged_at: "2026-08-24T08:02:00.000Z",
        html_url: "https://github.com/uredan-app/uredan/pull/195",
        updated_at: "2026-08-24T08:02:00.000Z",
        user: { login: "uredan-user" },
        assignees: [],
        requested_reviewers: []
      })
    ];
    const fetchProvider = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);

    await createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId);

    expect(listInstallationLinkRepairCandidates).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      "b".repeat(64),
      { limit: 100, repositoryNodeIds: ["R_live"] }
    );
    expect(fetchProvider).toHaveBeenCalledTimes(7);
    expect(fetchProvider).toHaveBeenCalledWith(
      "https://api.github.com/repos/uredan-app/uredan/issues/194",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer installation-token" })
      })
    );
    expect(fetchProvider).toHaveBeenCalledWith(
      "https://api.github.com/repos/uredan-app/uredan/pulls/195",
      expect.any(Object)
    );
    expect(replaceInstallationItems).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      "b".repeat(64),
      expect.arrayContaining([
        expect.objectContaining({
          itemNodeId: "I_live_193",
          lifecycleState: "open"
        }),
        expect.objectContaining({
          itemNodeId: "I_closed_194",
          lifecycleState: "closed",
          sourceIdentityDigest: expectedSourceIdentityDigest("issue", "I_closed_194")
        }),
        expect.objectContaining({
          itemNodeId: "PR_merged_195",
          lifecycleState: "merged",
          sourceIdentityDigest: expectedSourceIdentityDigest("pull_request", "PR_merged_195")
        })
      ])
    );
    expect(replaceInstallationItems.mock.calls[0]?.[3]).toHaveLength(3);
  });

  it("skips a permanently unavailable repair candidate without poisoning open discovery", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    vi.stubEnv(
      "GITHUB_APP_PRIVATE_KEY",
      privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const connection = liveRefreshConnection(connectionId);
    const markConnectionStatus = vi.fn(async () => true);
    const replaceInstallationItems = vi.fn(async () => undefined);
    const repository = {
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => "b".repeat(64)),
      markConnectionStatus,
      replaceInstallations: vi.fn(async () => undefined),
      listInstallationLinkRepairCandidates: vi.fn(async () => [
        {
          itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b705",
          repositoryNodeId: "R_live",
          itemNodeId: "I_deleted_194",
          itemKind: "issue" as const,
          itemNumber: 194
        }
      ]),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;
    const responses = [
      ...liveRefreshResponses("I_live_193"),
      new Response(JSON.stringify({ message: "not found" }), {
        status: 404,
        headers: { "content-type": "application/json" }
      })
    ];
    const fetchProvider = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);
    const consoleInfo = vi.spyOn(console, "info").mockImplementation(() => undefined);

    await createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId);

    expect(replaceInstallationItems).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      "b".repeat(64),
      [
        expect.objectContaining({
          itemNodeId: "I_live_193",
          lifecycleState: "open"
        })
      ],
      undefined,
      ["40cc9fd4-9cc2-4c0a-8609-c5eab9f8b705"]
    );
    expect(markConnectionStatus).toHaveBeenLastCalledWith(ownerId, connectionId, "healthy", null);
    expect(consoleInfo).toHaveBeenCalledWith("github_work_source_link_repair_skipped", {
      event: "github_work_source_link_repair_skipped",
      reason: "resource_unavailable",
      count: 1
    });
  });

  it("keeps an exact-fetch identity mismatch out of refresh logs and persistence", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2_048 });
    vi.stubEnv(
      "GITHUB_APP_PRIVATE_KEY",
      privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const connection = liveRefreshConnection(connectionId);
    const replaceInstallationItems = vi.fn(async () => undefined);
    const repository = {
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => "b".repeat(64)),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      listInstallationLinkRepairCandidates: vi.fn(async () => [
        {
          itemId: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b706",
          repositoryNodeId: "R_live",
          itemNodeId: "I_expected_closed",
          itemKind: "issue" as const,
          itemNumber: 194
        }
      ]),
      replaceInstallationItems
    } as unknown as WorkSourceRepository;
    const unexpectedProviderIdentity = "I_private_provider_identity";
    const responses = [
      ...liveRefreshResponses("I_live_193"),
      Response.json({
        node_id: unexpectedProviderIdentity,
        number: 194,
        title: "Private provider title",
        state: "closed",
        html_url: "https://github.com/uredan-app/uredan/issues/194",
        updated_at: "2026-08-24T08:01:00.000Z",
        user: { login: "uredan-user" },
        assignees: []
      })
    ];
    const fetchProvider = vi.fn<typeof fetch>().mockImplementation(async () => responses.shift()!);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId)
    ).rejects.toThrow("GitHub refresh failed.");

    expect(replaceInstallationItems).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith("github_work_source_refresh_failed", {
      event: "github_work_source_refresh_failed",
      stage: "work_repair_fetch",
      reason: "provider_response"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(unexpectedProviderIdentity);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("Private provider title");
  });

  it("migrates a retained provider identity during scheduled refresh", async () => {
    const newIdentityKey = Buffer.alloc(32, 19);
    const newIdentityKeyVersion = `sha256-${createHash("sha256")
      .update(newIdentityKey)
      .digest("base64url")
      .slice(0, 16)}`;
    vi.stubEnv("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY", newIdentityKeyVersion);
    vi.stubEnv(
      "UREDAN_WORK_SOURCES_IDENTITY_KEYS",
      JSON.stringify({
        [identityKeyVersion]: identityKey,
        [newIdentityKeyVersion]: newIdentityKey.toString("base64url")
      })
    );
    const connectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const secret = encryptWorkSourceSecret(
      JSON.stringify({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        accessTokenExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        refreshTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString()
      }),
      { ownerId, connectionId, purpose: "provider-token" },
      {
        activeKeyVersion: credentialKeyVersion,
        keys: new Map([[credentialKeyVersion, Buffer.alloc(32, 11)]])
      },
      Buffer.alloc(12, 17)
    );
    const connection = {
      id: connectionId,
      ownerId,
      provider: "github",
      providerSubjectKeyVersion: identityKeyVersion,
      displayLogin: "uredan-user",
      consecutiveFailures: 0,
      secretAuthTag: secret.authTag,
      secretCiphertext: secret.ciphertext,
      secretKeyVersion: secret.keyVersion,
      secretNonce: secret.nonce
    } as WorkSourceConnection;
    const repository = {
      getConnection: vi.fn(async () => connection),
      getConnectionByProviderSubjectHashes: vi.fn(async () => connection),
      confirmConnection: vi.fn(async () => connection),
      markConnectionStatus: vi.fn(async () => true)
    } as unknown as WorkSourceRepository;
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 123456, login: "uredan-user" }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).refresh(ownerId, connectionId)
    ).rejects.toThrow("GitHub refresh failed.");

    const candidates = vi.mocked(repository.getConnectionByProviderSubjectHashes).mock
      .calls[0]?.[0];
    expect(candidates?.map(({ keyVersion }) => keyVersion)).toEqual([
      newIdentityKeyVersion,
      identityKeyVersion
    ]);
    expect(repository.confirmConnection).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        connectionId,
        providerSubjectHash: candidates?.[0]?.hash,
        providerSubjectKeyVersion: newIdentityKeyVersion,
        providerSubjectCandidates: candidates
      })
    );
  });

  it("reuses a retained-key connection and migrates it to the active identity hash", async () => {
    const newIdentityKey = Buffer.alloc(32, 19);
    const newIdentityKeyVersion = `sha256-${createHash("sha256")
      .update(newIdentityKey)
      .digest("base64url")
      .slice(0, 16)}`;
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    vi.stubEnv("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY", newIdentityKeyVersion);
    vi.stubEnv(
      "UREDAN_WORK_SOURCES_IDENTITY_KEYS",
      JSON.stringify({
        [identityKeyVersion]: identityKey,
        [newIdentityKeyVersion]: newIdentityKey.toString("base64url")
      })
    );
    expect(
      githubInstallationIdentityHashes("155335442", resolveWorkSourceConfig()).map(
        ({ keyVersion }) => keyVersion
      )
    ).toEqual([newIdentityKeyVersion, identityKeyVersion]);

    const existingConnectionId = "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    let connection = {
      id: existingConnectionId,
      ownerId,
      provider: "github",
      providerSubjectHash: "f".repeat(64),
      providerSubjectKeyVersion: identityKeyVersion,
      displayLogin: "uredan-user",
      status: "healthy",
      consecutiveFailures: 0
    } as WorkSourceConnection;
    const repository = {
      getConnectionByProviderSubjectHashes: vi.fn(async () => connection),
      confirmConnection: vi.fn(async (_ownerId, input) => {
        connection = {
          ...connection,
          providerInstance: "github.com",
          providerSubjectHash: input.providerSubjectHash,
          providerSubjectKeyVersion: input.providerSubjectKeyVersion,
          displayLogin: input.displayLogin,
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          refreshTokenExpiresAt: input.refreshTokenExpiresAt
        };
        return connection;
      }),
      getConnection: vi.fn(async () => connection),
      getInstallationHash: vi.fn(async () => null),
      markConnectionStatus: vi.fn(async () => true),
      replaceInstallations: vi.fn(async () => undefined),
      replaceInstallationItems: vi.fn(async () => undefined)
    } as unknown as WorkSourceRepository;
    const service = createGithubWorkSourceService(repository, vi.fn<typeof fetch>());
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    const oauthCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? null;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state,
        code: "mock",
        error: null,
        oauthCookie
      })
    ).resolves.toEqual({ kind: "connected", accountId: existingConnectionId });

    const candidates = vi.mocked(repository.getConnectionByProviderSubjectHashes).mock
      .calls[0]?.[0];
    expect(candidates?.map(({ keyVersion }) => keyVersion)).toEqual([
      newIdentityKeyVersion,
      identityKeyVersion
    ]);
    expect(repository.confirmConnection).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        connectionId: existingConnectionId,
        providerSubjectHash: candidates?.[0]?.hash,
        providerSubjectKeyVersion: newIdentityKeyVersion,
        providerSubjectCandidates: candidates
      })
    );
  });

  it.each([
    {
      name: "a different connected identity",
      claimed: {
        id: "40cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3",
        ownerId,
        provider: "github"
      } as WorkSourceConnection
    },
    { name: "a new identity", claimed: null }
  ])("rejects reconnecting an account with $name before mutation", async ({ claimed }) => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    const reconnectConnectionId = "50cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const reconnectTarget = {
      id: reconnectConnectionId,
      ownerId,
      provider: "github",
      providerSubjectHash: "e".repeat(64),
      providerSubjectKeyVersion: identityKeyVersion
    } as WorkSourceConnection;
    const repository = {
      getConnection: vi.fn(async () => reconnectTarget),
      getConnectionByProviderSubjectHashes: vi.fn(async () => claimed),
      confirmConnection: vi.fn()
    } as unknown as WorkSourceRepository;
    const service = createGithubWorkSourceService(repository, vi.fn<typeof fetch>());
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId: reconnectConnectionId
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    const oauthCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? null;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state,
        code: "mock",
        error: null,
        oauthCookie
      })
    ).rejects.toMatchObject({
      code: "conflict",
      message: "The authorized GitHub identity does not match the account being reconnected."
    });
    expect(repository.confirmConnection).not.toHaveBeenCalled();
  });

  it("requires the reconnect target to remain present in the persistence transaction", async () => {
    vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
    const reconnectConnectionId = "50cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e3";
    const reconnectTarget = {
      id: reconnectConnectionId,
      ownerId,
      provider: "github",
      providerSubjectHash: "e".repeat(64),
      providerSubjectKeyVersion: identityKeyVersion
    } as WorkSourceConnection;
    const repository = {
      getConnection: vi.fn(async () => reconnectTarget),
      getConnectionByProviderSubjectHashes: vi.fn(async () => reconnectTarget),
      confirmConnection: vi.fn(async () => {
        throw new WorkSourceConflictError("The GitHub connection changed. Refresh and try again.");
      })
    } as unknown as WorkSourceRepository;
    const service = createGithubWorkSourceService(repository, vi.fn<typeof fetch>());
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId: reconnectConnectionId
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    const oauthCookie = authorization.setCookie.match(/^uredan_github_oauth=([^;]+)/)?.[1] ?? null;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state,
        code: "mock",
        error: null,
        oauthCookie
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(state).toMatch(/^r\.[A-Za-z0-9_-]{43}$/);
    expect(state).not.toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(repository.confirmConnection).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ connectionId: reconnectConnectionId, requireExisting: true })
    );
  });

  it("does not revoke a provider grant when local disconnect contention rolls back", async () => {
    const connectionId = "50cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e4";
    const fetchProvider = vi.fn<typeof fetch>();
    const repository = {
      getConnection: vi.fn(async () => liveRefreshConnection(connectionId)),
      disconnect: vi.fn(async () => {
        throw new WorkSourceConflictError("Another work-source update is already in progress.");
      })
    } as unknown as WorkSourceRepository;

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).disconnect(ownerId, connectionId)
    ).rejects.toMatchObject({ name: "WorkSourceConflictError" });
    expect(fetchProvider).not.toHaveBeenCalled();
  });

  it("revokes a provider grant only after local disconnect commits", async () => {
    const connectionId = "50cc9fd4-9cc2-4c0a-8609-c5eab9f8b6e5";
    const disconnect = vi.fn(async () => true);
    const fetchProvider = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const repository = {
      getConnection: vi.fn(async () => liveRefreshConnection(connectionId)),
      disconnect
    } as unknown as WorkSourceRepository;

    await expect(
      createGithubWorkSourceService(repository, fetchProvider).disconnect(ownerId, connectionId)
    ).resolves.toEqual({ remoteRevocation: "confirmed" });
    expect(disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      fetchProvider.mock.invocationCallOrder[0]!
    );
  });
});
