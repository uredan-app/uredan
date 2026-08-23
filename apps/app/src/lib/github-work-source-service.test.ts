import { createHash } from "node:crypto";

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
});
