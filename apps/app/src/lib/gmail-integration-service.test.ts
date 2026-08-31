import { gmailConnectionBaseScopesV1, gmailDraftScopeV1 } from "@uredan/application";
import type {
  GmailIntegrationConnectionRepository,
  IntegrationConnectionProjection
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  resolveGmailIntegrationConfig,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import {
  createGmailIntegrationService,
  GmailIntegrationServiceError
} from "./gmail-integration-service";
import { createGmailDraftProviderAdapter } from "./gmail-draft-provider";
import {
  encryptGmailSecret,
  gmailIdentityHashCandidates,
  gmailKeyVersion
} from "./gmail-secret-envelope";

const ownerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const connectionId = "15d26bd6-cde8-4bb5-979a-9e0d71c84432";
const transactionId = "c9b0c54e-aaf0-46d8-8e44-c4b52395194a";
const secondProviderSubjectId = "ad5552c3-1b63-4ea4-b9ae-d8f9ee59989d";
const credential = Buffer.alloc(32, 21);
const identity = Buffer.alloc(32, 23);
const credentialVersion = gmailKeyVersion(credential);
const identityVersion = gmailKeyVersion(identity);
const now = new Date("2026-08-30T10:00:00.000Z");

const environment: GmailIntegrationEnvironment = {
  NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
  UREDAN_GMAIL_PLATFORM_ENABLED: "true",
  UREDAN_GMAIL_ENABLED: "true",
  UREDAN_GMAIL_DRAFT_ENABLED: "true",
  UREDAN_GMAIL_MODE: "live",
  UREDAN_GMAIL_ROLLOUT_OWNER_IDS: ownerId,
  GOOGLE_GMAIL_OAUTH_CLIENT_ID: "gmail-client.apps.googleusercontent.com",
  GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "gmail-client-secret-value",
  UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: credentialVersion,
  UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
    [credentialVersion]: credential.toString("base64url")
  }),
  UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: identityVersion,
  UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
    [identityVersion]: identity.toString("base64url")
  })
};

function projection(
  input: {
    accessToken?: string;
    connectionId?: string;
    draft?: boolean;
    email?: string;
    expiresAt?: Date;
    providerSubjectId?: string;
    refreshToken?: string;
    subject?: string;
  } = {}
): IntegrationConnectionProjection {
  const config = resolveGmailIntegrationConfig(environment);
  if (!config.secrets) throw new Error("Expected Gmail secrets.");
  const selectedConnectionId = input.connectionId ?? connectionId;
  const selectedSubject = input.subject ?? "google-subject";
  const subject = gmailIdentityHashCandidates(
    "provider_subject",
    selectedSubject,
    config.secrets.identityKeys
  )[0]!;
  const account = gmailIdentityHashCandidates(
    "provider_account",
    selectedSubject,
    config.secrets.identityKeys
  )[0]!;
  const expiresAt = input.expiresAt ?? new Date("2026-08-30T12:00:00.000Z");
  const grantedScopes = input.draft
    ? [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
    : [...gmailConnectionBaseScopesV1];
  const secret = encryptGmailSecret(
    JSON.stringify({
      accessToken: input.accessToken ?? "stored-access-token",
      refreshToken: input.refreshToken ?? "stored-refresh-token",
      expiresAt: expiresAt.toISOString(),
      grantedScopes,
      identity: {
        issuer: "https://accounts.google.com",
        subject: selectedSubject,
        email: input.email ?? "owner@example.com"
      }
    }),
    { ownerId, connectionId: selectedConnectionId, purpose: "provider-token" },
    config.secrets.credentialKeys,
    Buffer.alloc(12, 5)
  );
  return {
    id: selectedConnectionId,
    ownerId,
    providerSubjectId: input.providerSubjectId ?? "11f7578a-3181-435a-8283-eeab1b0117cc",
    providerAccountHash: account.hash,
    providerAccountKeyVersion: account.keyVersion,
    grantRevision: 1,
    accountLabel: input.email ?? "owner@example.com",
    grantedScopes,
    secretCiphertext: secret.ciphertext,
    secretNonce: secret.nonce,
    secretAuthTag: secret.authTag,
    secretKeyVersion: secret.keyVersion,
    accessTokenExpiresAt: expiresAt,
    refreshTokenExpiresAt: null,
    health: "healthy",
    state: null,
    statusReason: null,
    consecutiveFailures: 0,
    retryNotBefore: null,
    connectedAt: now,
    lastConfirmedAt: now,
    createdAt: now,
    updatedAt: now,
    provider: "gmail",
    providerInstance: "gmail.google.com",
    providerSubjectHash: subject.hash,
    providerSubjectKeyVersion: subject.keyVersion,
    discoveryClaimToken: null,
    discoveryClaimExpiresAt: null
  };
}

function repository(existing: IntegrationConnectionProjection[] = []) {
  let transaction: Record<string, unknown> | null = null;
  const listConnections = vi.fn(async () => existing);
  const getConnection = vi.fn(
    async (_owner: string, id: string) =>
      existing.find((connection) => connection.id === id) ?? null
  );
  const createOAuthTransaction = vi.fn(async (_owner: string, input: Record<string, unknown>) => {
    const payload = input.payload as {
      authTag: string;
      ciphertext: string;
      keyVersion: string;
      nonce: string;
    };
    transaction = {
      ...input,
      ownerId,
      payloadAuthTag: payload.authTag,
      payloadCiphertext: payload.ciphertext,
      payloadKeyVersion: payload.keyVersion,
      payloadNonce: payload.nonce,
      consumedAt: null,
      outcome: null,
      resultingConnectionId: null,
      expectedConnectionId: input.expectedConnectionId ?? null,
      expectedGrantRevision: input.expectedConnectionId ? 1 : null
    };
    return transaction;
  });
  const consumeOAuthTransaction = vi.fn(async () => {
    if (!transaction) return null;
    transaction.consumedAt = now;
    return transaction;
  });
  const completeOAuthTransaction = vi.fn(async (_owner: string, _id: string, outcome: string) => ({
    ...transaction,
    outcome,
    resultingConnectionId: null
  }));
  const finalizeOAuthConnection = vi.fn(
    async (_owner: string, _id: string, confirmation: Record<string, unknown>) => ({
      ...transaction,
      outcome: existing.length ? "connected" : "connected",
      resultingConnectionId: confirmation.id
    })
  );
  const confirmConnection = vi.fn(async () => ({
    connection: { ...(existing[0] ?? projection({ draft: true })), grantRevision: 2 },
    replayed: false
  }));
  const findConnectionByProviderSubjectHashes = vi.fn(async () =>
    existing[0] ? { connectionId: existing[0].id, ownership: "same_owner" as const } : null
  );
  const refreshConnectionCredentials = vi.fn(
    async (
      owner: string,
      id: string,
      input: Parameters<GmailIntegrationConnectionRepository["refreshConnectionCredentials"]>[2]
    ) => {
      const connection = existing.find((candidate) => candidate.id === id);
      if (
        owner !== ownerId ||
        !connection ||
        connection.grantRevision !== input.expectedGrantRevision ||
        JSON.stringify(connection.grantedScopes) !== JSON.stringify(input.expectedGrantedScopes)
      ) {
        return null;
      }
      return {
        ...connection,
        secretCiphertext: input.secret.ciphertext,
        secretNonce: input.secret.nonce,
        secretAuthTag: input.secret.authTag,
        secretKeyVersion: input.secret.keyVersion,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        refreshTokenExpiresAt: input.refreshTokenExpiresAt,
        health: "healthy" as const,
        state: null,
        statusReason: null,
        consecutiveFailures: 0,
        retryNotBefore: null,
        lastConfirmedAt: input.confirmedAt ?? input.now ?? now,
        updatedAt: input.now ?? now
      };
    }
  );
  const updateConnectionHealth = vi.fn(
    async (
      owner: string,
      id: string,
      input: Parameters<GmailIntegrationConnectionRepository["updateConnectionHealth"]>[2]
    ) => {
      const connection = existing.find((candidate) => candidate.id === id);
      if (
        owner !== ownerId ||
        !connection ||
        connection.grantRevision !== input.expectedGrantRevision
      ) {
        return null;
      }
      return {
        ...connection,
        health: input.health,
        state: input.state,
        statusReason: input.statusReason,
        consecutiveFailures: input.consecutiveFailures,
        retryNotBefore: input.retryNotBefore,
        lastConfirmedAt: input.confirmedAt ?? connection.lastConfirmedAt,
        updatedAt: input.now ?? now
      };
    }
  );
  const purgeConnection = vi.fn(async () => true);
  return {
    value: {
      listConnections,
      getConnection,
      createOAuthTransaction,
      consumeOAuthTransaction,
      getOAuthTransactionResult: vi.fn(async () => null),
      completeOAuthTransaction,
      finalizeOAuthConnection,
      confirmConnection,
      findConnectionByProviderSubjectHashes,
      refreshConnectionCredentials,
      updateConnectionHealth,
      purgeConnection
    } as unknown as GmailIntegrationConnectionRepository,
    calls: {
      listConnections,
      getConnection,
      createOAuthTransaction,
      consumeOAuthTransaction,
      completeOAuthTransaction,
      finalizeOAuthConnection,
      confirmConnection,
      findConnectionByProviderSubjectHashes,
      refreshConnectionCredentials,
      updateConnectionHealth,
      purgeConnection
    },
    transaction: () => transaction
  };
}

function deterministicService(
  repo: ReturnType<typeof repository>,
  overrides: Parameters<typeof createGmailIntegrationService>[0] = {}
) {
  const uuids = [connectionId, transactionId];
  return createGmailIntegrationService({
    connections: repo.value,
    draftCommands: {
      purgeConnectionWithCommands: vi.fn(async () => ({
        connectionDeleted: true,
        purged: 0,
        settledUncertain: 0
      })),
      purgeOwnerProviderData: vi.fn(async () => ({
        commandsPurged: 0,
        receiptsPurged: 0,
        oauthTransactionsPurged: 0,
        connectionsPurged: 0,
        providerSubjectsPurged: 0,
        sourceResourcesPurged: 0,
        settledUncertain: 0
      }))
    },
    environment,
    now: () => now,
    ownerDeletionFence: {
      isCalendarOwnerDeletionInProgress: vi.fn(async () => false)
    },
    randomUuid: () => uuids.shift() ?? transactionId,
    randomBytes: (size) => Buffer.alloc(size, 7),
    ...overrides
  });
}

describe("Gmail integration service", () => {
  it("projects zero, one, and many independently authorized accounts", async () => {
    const empty = repository();
    await expect(deterministicService(empty).accounts(ownerId, false)).resolves.toMatchObject({
      available: true,
      captureEnabled: false,
      accounts: []
    });

    const rows = [projection(), { ...projection({ draft: true }), id: transactionId }];
    const many = repository(rows);
    const state = await deterministicService(many).accounts(ownerId, true);
    expect(state.accounts).toHaveLength(2);
    expect(state.accounts.map(({ draftGranted }) => draftGranted)).toEqual([false, true]);
    expect(state.readOnly).toBe(true);
  });

  it("starts a base connection without compose and requires write entitlement", async () => {
    const repo = repository();
    const service = deterministicService(repo);

    await expect(
      service.beginAuthorization({ ownerId, sessionId: "session", canWrite: false })
    ).rejects.toMatchObject({ code: "read_only" });
    const result = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const url = new URL(result.authorizationUrl);
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(gmailConnectionBaseScopesV1);
    expect(repo.calls.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ mode: "connect", authorizationIntent: "connect" })
    );
  });

  it("requests compose only for the exact existing account", async () => {
    const repo = repository([projection()]);
    const result = await deterministicService(repo).beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId,
      enableDraft: true
    });
    expect(new URL(result.authorizationUrl).searchParams.get("scope")?.split(" ")).toEqual([
      ...gmailConnectionBaseScopesV1,
      gmailDraftScopeV1
    ]);
    expect(repo.calls.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        mode: "reconnect",
        authorizationIntent: "repair_permissions",
        expectedConnectionId: connectionId
      })
    );
  });

  it("fails Gmail authorization, provider access, and connection mutation closed during account deletion", async () => {
    const repo = repository([projection({ draft: true })]);
    const isCalendarOwnerDeletionInProgress = vi.fn(async () => true);
    const service = deterministicService(repo, {
      ownerDeletionFence: { isCalendarOwnerDeletionInProgress }
    });

    await expect(
      service.beginAuthorization({ ownerId, sessionId: "session", canWrite: true })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state: "a".repeat(43),
        code: "4/authorization-code",
        error: null
      })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(service.draftAccess(ownerId, connectionId)).rejects.toMatchObject({
      code: "conflict"
    });
    await expect(
      service.recordDraftProviderOutcome(ownerId, {
        connectionId,
        connectionGrantRevision: 1,
        outcome: "provider_acknowledged",
        occurredAt: now
      })
    ).rejects.toMatchObject({ code: "conflict" });

    expect(isCalendarOwnerDeletionInProgress).toHaveBeenCalledTimes(4);
    expect(repo.calls.createOAuthTransaction).not.toHaveBeenCalled();
    expect(repo.calls.consumeOAuthTransaction).not.toHaveBeenCalled();
    expect(repo.calls.updateConnectionHealth).not.toHaveBeenCalled();
  });

  it("completes an owner/session-bound OAuth transaction with encrypted credentials", async () => {
    const repo = repository();
    const exchangeAuthorizationCode = vi.fn(async () => ({
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
      expiresAt: new Date("2026-08-30T11:00:00.000Z"),
      grantedScopes: [...gmailConnectionBaseScopesV1],
      identity: {
        issuer: "https://accounts.google.com" as const,
        subject: "google-subject",
        email: "owner@example.com"
      }
    }));
    const service = deterministicService(repo, { exchangeAuthorizationCode });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state,
        code: "4/authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "connected", accountId: connectionId });
    expect(repo.calls.finalizeOAuthConnection).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      expect.objectContaining({
        provider: "gmail",
        providerInstance: "gmail.google.com",
        accountLabel: "owner@example.com",
        grantedScopes: gmailConnectionBaseScopesV1
      })
    );
    const persisted = repo.calls.finalizeOAuthConnection.mock.calls[0]?.[2] as {
      secret: { ciphertext: string };
    };
    expect(persisted.secret.ciphertext).not.toContain("new-refresh-token");
  });

  it("rejects a verified Gmail email label longer than the deployed storage bound", async () => {
    const repo = repository();
    const longEmail = `owner@${"a".repeat(63)}.${"b".repeat(40)}.com`;
    expect(longEmail.length).toBeGreaterThan(100);
    const exchangeAuthorizationCode = vi.fn(async () => ({
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
      expiresAt: new Date("2026-08-30T11:00:00.000Z"),
      grantedScopes: [...gmailConnectionBaseScopesV1],
      identity: {
        issuer: "https://accounts.google.com" as const,
        subject: "google-subject",
        email: longEmail
      }
    }));
    const revokeToken = vi.fn(async () => "unconfirmed" as const);
    const service = deterministicService(repo, { exchangeAuthorizationCode, revokeToken });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state,
        code: "4/authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "unsupported_account", accountId: null });
    expect(repo.calls.completeOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      "unsupported_account",
      now
    );
    expect(repo.calls.finalizeOAuthConnection).not.toHaveBeenCalled();
    expect(repo.calls.findConnectionByProviderSubjectHashes).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        provider: "gmail",
        providerInstance: "gmail.google.com"
      })
    );
    expect(revokeToken).toHaveBeenCalledWith({
      token: "new-refresh-token",
      fetch: expect.any(Function)
    });
    expect(repo.calls.completeOAuthTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      revokeToken.mock.invocationCallOrder[0]!
    );
  });

  it("does not revoke an unsupported reconnect grant that may back the existing account", async () => {
    const repo = repository([projection()]);
    const longEmail = `owner@${"a".repeat(63)}.${"b".repeat(40)}.com`;
    const revokeToken = vi.fn(async () => "revoked" as const);
    const service = deterministicService(repo, {
      exchangeAuthorizationCode: vi.fn(async () => ({
        accessToken: "new-access-token",
        refreshToken: null,
        expiresAt: new Date("2026-08-30T11:00:00.000Z"),
        grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1],
        identity: {
          issuer: "https://accounts.google.com" as const,
          subject: "google-subject",
          email: longEmail
        }
      })),
      revokeToken
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId,
      enableDraft: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state: new URL(authorization.authorizationUrl).searchParams.get("state")!,
        code: "4/authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "unsupported_account", accountId: null });
    expect(revokeToken).not.toHaveBeenCalled();
    expect(repo.calls.findConnectionByProviderSubjectHashes).not.toHaveBeenCalled();
  });

  it("best-effort revokes a wrong-account grant only when its immutable subject is globally unbound", async () => {
    const repo = repository([projection()]);
    repo.calls.finalizeOAuthConnection.mockResolvedValueOnce({
      ...(repo.transaction() ?? {}),
      outcome: "wrong_account",
      resultingConnectionId: null
    });
    repo.calls.findConnectionByProviderSubjectHashes.mockResolvedValueOnce(null);
    const revokeToken = vi.fn(async () => "revoked" as const);
    const service = deterministicService(repo, {
      exchangeAuthorizationCode: vi.fn(async () => ({
        accessToken: "wrong-account-access-token",
        refreshToken: "wrong-account-refresh-token",
        expiresAt: new Date("2026-08-30T11:00:00.000Z"),
        grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1],
        identity: {
          issuer: "https://accounts.google.com" as const,
          subject: "different-google-subject",
          email: "different@example.com"
        }
      })),
      revokeToken
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId,
      enableDraft: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state: new URL(authorization.authorizationUrl).searchParams.get("state")!,
        code: "4/authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "wrong_account", accountId: null });
    expect(repo.calls.findConnectionByProviderSubjectHashes).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        provider: "gmail",
        providerInstance: "gmail.google.com"
      })
    );
    expect(revokeToken).toHaveBeenCalledWith({
      token: "wrong-account-refresh-token",
      fetch: expect.any(Function)
    });
    expect(repo.calls.finalizeOAuthConnection.mock.invocationCallOrder[0]).toBeLessThan(
      revokeToken.mock.invocationCallOrder[0]!
    );
  });

  it("does not revoke a wrong-account grant whose subject already backs a stored connection", async () => {
    const repo = repository([projection()]);
    repo.calls.finalizeOAuthConnection.mockResolvedValueOnce({
      ...(repo.transaction() ?? {}),
      outcome: "wrong_account",
      resultingConnectionId: null
    });
    const revokeToken = vi.fn(async () => "revoked" as const);
    const service = deterministicService(repo, {
      exchangeAuthorizationCode: vi.fn(async () => ({
        accessToken: "existing-account-access-token",
        refreshToken: null,
        expiresAt: new Date("2026-08-30T11:00:00.000Z"),
        grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1],
        identity: {
          issuer: "https://accounts.google.com" as const,
          subject: "google-subject",
          email: "owner@example.com"
        }
      })),
      revokeToken
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId,
      enableDraft: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state: new URL(authorization.authorizationUrl).searchParams.get("state")!,
        code: "4/authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "wrong_account", accountId: null });
    expect(repo.calls.findConnectionByProviderSubjectHashes).toHaveBeenCalledOnce();
    expect(revokeToken).not.toHaveBeenCalled();
  });

  it("returns cancellation and partial-grant outcomes without creating a connection", async () => {
    const cancelledRepo = repository();
    const cancelled = deterministicService(cancelledRepo);
    const authorization = await cancelled.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    await expect(
      cancelled.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state,
        code: null,
        error: "access_denied"
      })
    ).resolves.toEqual({ kind: "cancelled", accountId: null });
    expect(cancelledRepo.calls.finalizeOAuthConnection).not.toHaveBeenCalled();

    const partialRepo = repository();
    const partial = deterministicService(partialRepo, {
      exchangeAuthorizationCode: vi.fn(async () => {
        throw Object.assign(new Error("partial grant"), {
          name: "GmailOAuthProviderError",
          code: "missing_scope"
        });
      }) as never
    });
    const next = await partial.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    const nextState = new URL(next.authorizationUrl).searchParams.get("state")!;
    await expect(
      partial.completeAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        state: nextState,
        code: "4/code",
        error: null
      })
    ).resolves.toEqual({ kind: "error", accountId: null });
  });

  it("refreshes draft access with the stored identity and never exposes it in account state", async () => {
    const expired = projection({ draft: true, expiresAt: new Date("2026-08-30T10:00:30.000Z") });
    const repo = repository([expired]);
    const refreshAccessToken = vi.fn(async () => ({
      accessToken: "refreshed-access-token",
      expiresAt: new Date("2026-08-30T11:00:00.000Z"),
      grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
    }));
    const access = await deterministicService(repo, { refreshAccessToken }).draftAccess(
      ownerId,
      connectionId
    );

    expect(access).toEqual({
      accessToken: "refreshed-access-token",
      connectionId,
      grantRevision: 1
    });
    expect(refreshAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: "stored-refresh-token", includeDraft: true })
    );
    expect(repo.calls.refreshConnectionCredentials).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        expectedGrantRevision: 1,
        expectedGrantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1],
        confirmedAt: now,
        now
      })
    );
    expect(repo.calls.confirmConnection).not.toHaveBeenCalled();
  });

  it("refreshes an expiring exact grant without invalidating the bound draft revision", async () => {
    const expired = projection({ draft: true, expiresAt: new Date("2026-08-30T10:00:30.000Z") });
    const repo = repository([expired]);
    const fetchProvider = vi.fn(async () => Response.json({ id: "provider-draft-id" }));
    const service = deterministicService(repo, {
      refreshAccessToken: vi.fn(async () => ({
        accessToken: "refreshed-access-token",
        expiresAt: new Date("2026-08-30T11:00:00.000Z"),
        grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
      }))
    });

    await expect(
      createGmailDraftProviderAdapter({ gmail: service, fetchProvider }).createDraft({
        ownerId,
        connectionId,
        connectionGrantRevision: 1,
        taskId: transactionId,
        taskVersion: 4,
        providerContext: { kind: "new_message" },
        fields: {
          to: ["recipient@example.com"],
          cc: [],
          bcc: [],
          subject: "Reviewed subject",
          body: "Reviewed body"
        },
        contentDigest: "a".repeat(64)
      })
    ).resolves.toEqual({
      kind: "provider_acknowledged",
      providerDraftId: "provider-draft-id",
      externalUrl: null
    });
    expect(repo.calls.refreshConnectionCredentials).toHaveBeenCalledOnce();
    expect(fetchProvider).toHaveBeenCalledOnce();
  });

  it("refuses provider dispatch when a credential refresh loses its exact grant race", async () => {
    const expired = projection({ draft: true, expiresAt: new Date("2026-08-30T10:00:30.000Z") });
    const repo = repository([expired]);
    repo.calls.refreshConnectionCredentials.mockResolvedValueOnce(null);
    const fetchProvider = vi.fn();
    const service = deterministicService(repo, {
      refreshAccessToken: vi.fn(async () => ({
        accessToken: "refreshed-access-token",
        expiresAt: new Date("2026-08-30T11:00:00.000Z"),
        grantedScopes: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
      }))
    });

    await expect(
      createGmailDraftProviderAdapter({ gmail: service, fetchProvider }).createDraft({
        ownerId,
        connectionId,
        connectionGrantRevision: 1,
        taskId: transactionId,
        taskVersion: 4,
        providerContext: { kind: "new_message" },
        fields: {
          to: ["recipient@example.com"],
          cc: [],
          bcc: [],
          subject: "Reviewed subject",
          body: "Reviewed body"
        },
        contentDigest: "a".repeat(64)
      })
    ).resolves.toEqual({ kind: "rejected_before_creation" });
    expect(fetchProvider).not.toHaveBeenCalled();
  });

  it("records exact grant-scoped draft success and permission recovery health", async () => {
    const repo = repository([projection({ draft: true })]);
    const service = deterministicService(repo);

    await expect(
      service.recordDraftProviderOutcome(ownerId, {
        connectionId,
        connectionGrantRevision: 1,
        outcome: "provider_acknowledged",
        occurredAt: now
      })
    ).resolves.toBe(true);
    await expect(
      service.recordDraftProviderOutcome(ownerId, {
        connectionId,
        connectionGrantRevision: 1,
        outcome: "permission_required",
        occurredAt: now
      })
    ).resolves.toBe(true);
    await expect(
      service.recordDraftProviderOutcome(ownerId, {
        connectionId,
        connectionGrantRevision: 2,
        outcome: "provider_acknowledged",
        occurredAt: now
      })
    ).resolves.toBe(false);

    expect(repo.calls.updateConnectionHealth).toHaveBeenNthCalledWith(1, ownerId, connectionId, {
      expectedGrantRevision: 1,
      health: "healthy",
      state: null,
      statusReason: null,
      consecutiveFailures: 0,
      retryNotBefore: null,
      confirmedAt: now,
      now
    });
    expect(repo.calls.updateConnectionHealth).toHaveBeenNthCalledWith(2, ownerId, connectionId, {
      expectedGrantRevision: 1,
      health: "reauthorization_required",
      state: "permission_required",
      statusReason: "permission_required",
      consecutiveFailures: 1,
      retryNotBefore: null,
      now
    });
  });

  it("purges every local Gmail account before best-effort parallel revocation with rollout off", async () => {
    const rows = [
      projection({ refreshToken: "first-refresh-token" }),
      projection({
        connectionId: transactionId,
        providerSubjectId: secondProviderSubjectId,
        subject: "second-google-subject",
        email: "second@example.com",
        accessToken: "second-access-token",
        refreshToken: "second-refresh-token"
      })
    ];
    const repo = repository(rows);
    const purgeOwnerProviderData = vi.fn(async () => ({
      commandsPurged: 2,
      receiptsPurged: 2,
      oauthTransactionsPurged: 1,
      connectionsPurged: 2,
      providerSubjectsPurged: 2,
      sourceResourcesPurged: 1,
      settledUncertain: 1
    }));
    const revokeToken = vi.fn(async ({ token }: { token: string }) =>
      token === "second-refresh-token" ? ("unconfirmed" as const) : ("revoked" as const)
    );
    const service = deterministicService(repo, {
      draftCommands: {
        purgeConnectionWithCommands: vi.fn(),
        purgeOwnerProviderData
      },
      environment: {
        ...environment,
        UREDAN_GMAIL_PLATFORM_ENABLED: "false",
        UREDAN_GMAIL_ENABLED: "false",
        UREDAN_GMAIL_DRAFT_ENABLED: "false"
      },
      revokeToken: revokeToken as never
    });

    await expect(service.accountDeletion(ownerId)).resolves.toEqual({ remoteUnconfirmed: 1 });
    expect(purgeOwnerProviderData).toHaveBeenCalledWith(ownerId, "gmail", now);
    expect(revokeToken).toHaveBeenCalledTimes(2);
    expect(revokeToken).toHaveBeenCalledWith({
      token: "first-refresh-token",
      fetch: expect.any(Function)
    });
    expect(revokeToken).toHaveBeenCalledWith({
      token: "second-refresh-token",
      fetch: expect.any(Function)
    });
    expect(purgeOwnerProviderData.mock.invocationCallOrder[0]).toBeLessThan(
      Math.min(...revokeToken.mock.invocationCallOrder)
    );
  });

  it("stops account deletion before remote revocation when atomic local Gmail purge fails", async () => {
    const repo = repository([projection()]);
    const revokeToken = vi.fn(async () => "revoked" as const);
    const service = deterministicService(repo, {
      draftCommands: {
        purgeConnectionWithCommands: vi.fn(),
        purgeOwnerProviderData: vi.fn(async () => {
          throw new Error("database unavailable");
        })
      },
      revokeToken
    });

    await expect(service.accountDeletion(ownerId)).rejects.toMatchObject({ code: "unavailable" });
    expect(revokeToken).not.toHaveBeenCalled();
  });

  it("atomically purges encrypted commands and the local connection before best-effort revocation", async () => {
    const repo = repository([projection()]);
    const purgeConnectionWithCommands = vi.fn(async () => ({
      connectionDeleted: true,
      purged: 1,
      settledUncertain: 1
    }));
    const revokeToken = vi.fn(async () => "unconfirmed" as const);
    const service = deterministicService(repo, {
      draftCommands: {
        purgeConnectionWithCommands,
        purgeOwnerProviderData: vi.fn()
      },
      revokeToken
    });
    await expect(service.disconnect(ownerId, connectionId)).resolves.toEqual({
      remoteRevocation: "unconfirmed"
    });
    expect(purgeConnectionWithCommands).toHaveBeenCalledWith(ownerId, connectionId, "gmail", now);
    expect(purgeConnectionWithCommands.mock.invocationCallOrder[0]).toBeLessThan(
      revokeToken.mock.invocationCallOrder[0]!
    );
    expect(repo.calls.purgeConnection).not.toHaveBeenCalled();
  });

  it("retains the connection and does not revoke remotely when command cleanup fails", async () => {
    const repo = repository([projection()]);
    const revokeToken = vi.fn(async () => "revoked" as const);
    const service = deterministicService(repo, {
      draftCommands: {
        purgeConnectionWithCommands: vi.fn(async () => {
          throw new Error("cleanup unavailable");
        }),
        purgeOwnerProviderData: vi.fn()
      },
      revokeToken
    });

    await expect(service.disconnect(ownerId, connectionId)).rejects.toBeInstanceOf(
      GmailIntegrationServiceError
    );
    expect(repo.calls.purgeConnection).not.toHaveBeenCalled();
    expect(revokeToken).not.toHaveBeenCalled();
  });

  it("reports remote revocation as unconfirmed when a connection disappears during cleanup", async () => {
    const repo = repository([projection()]);
    const purgeConnectionWithCommands = vi.fn(async () => ({
      connectionDeleted: false,
      purged: 0,
      settledUncertain: 0
    }));
    const revokeToken = vi.fn(async () => "revoked" as const);

    await expect(
      deterministicService(repo, {
        draftCommands: {
          purgeConnectionWithCommands,
          purgeOwnerProviderData: vi.fn()
        },
        revokeToken
      }).disconnect(ownerId, connectionId)
    ).resolves.toEqual({ remoteRevocation: "unconfirmed" });
    expect(revokeToken).not.toHaveBeenCalled();
    expect(repo.calls.purgeConnection).not.toHaveBeenCalled();
  });

  it("keeps an absent connection idempotent without claiming remote revocation", async () => {
    const repo = repository();
    const purgeConnectionWithCommands = vi.fn();
    await expect(
      deterministicService(repo, {
        draftCommands: {
          purgeConnectionWithCommands,
          purgeOwnerProviderData: vi.fn()
        }
      }).disconnect(ownerId, connectionId)
    ).resolves.toEqual({
      remoteRevocation: "unconfirmed"
    });
    expect(purgeConnectionWithCommands).not.toHaveBeenCalled();
    expect(repo.calls.purgeConnection).not.toHaveBeenCalled();
  });
});
