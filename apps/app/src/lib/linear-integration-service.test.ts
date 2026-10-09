import { createHash, randomUUID } from "node:crypto";

import type {
  IntegrationConnectionProjection,
  IntegrationConnectionRepository,
  IntegrationOAuthTransaction,
  LinearAdministrationRepository,
  LinearCredentialRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  resolveLinearIntegrationSecretsForCleanup,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import { createLinearIntegrationService } from "./linear-integration-service";
import { LinearOAuthProviderError } from "./linear-oauth-provider";
import {
  decryptLinearSecret,
  encryptLinearSecret,
  linearIdentityHashCandidates,
  linearKeyVersion
} from "./linear-secret-envelope";

const ownerId = "91000000-0000-4000-8000-000000000001";
const otherOwner = "91000000-0000-4000-8000-000000000002";
const accountId = "92000000-0000-4000-8000-000000000001";
const workspaceId = "93000000-0000-4000-8000-000000000001";
const viewerId = "94000000-0000-4000-8000-000000000001";
const claimToken = "95000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-09T00:00:00Z");
const expiry = new Date(now.getTime() + 3_600_000);
const identity = {
  viewerId,
  viewerName: "Synthetic User",
  workspaceId,
  workspaceName: "Synthetic Workspace",
  workspaceUrlKey: "synthetic"
};
const credentialKey = Buffer.alloc(32, 41);
const identityKey = Buffer.alloc(32, 43);
const credentialVersion = linearKeyVersion(credentialKey);
const identityVersion = linearKeyVersion(identityKey);
const environment: LinearIntegrationEnvironment = {
  NEXT_PUBLIC_APP_URL: "https://preview.uredan.test",
  VERCEL_ENV: "preview",
  UREDAN_WORK_SOURCES_ENABLED: "true",
  UREDAN_LINEAR_ENABLED: "true",
  UREDAN_LINEAR_MODE: "live",
  UREDAN_LINEAR_ROLLOUT_OWNER_IDS: ownerId,
  UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false",
  LINEAR_OAUTH_CLIENT_ID: "synthetic-client",
  LINEAR_OAUTH_CLIENT_SECRET: "synthetic-secret",
  UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY: credentialVersion,
  UREDAN_LINEAR_CREDENTIAL_KEYS: JSON.stringify({
    [credentialVersion]: credentialKey.toString("base64url")
  }),
  UREDAN_LINEAR_IDENTITY_ACTIVE_KEY: identityVersion,
  UREDAN_LINEAR_IDENTITY_KEYS: JSON.stringify({
    [identityVersion]: identityKey.toString("base64url")
  })
};
const secrets = resolveLinearIntegrationSecretsForCleanup(environment);
const stored = {
  accessToken: "synthetic-access",
  refreshToken: "synthetic-refresh",
  expiresAt: expiry.toISOString(),
  grantedScopes: ["read"],
  identity
};

function connection() {
  const envelope = encryptLinearSecret(
    JSON.stringify(stored),
    { ownerId, connectionId: accountId, purpose: "provider-token" },
    secrets.credentialKeys
  );
  const subject = linearIdentityHashCandidates(
    "provider_subject",
    viewerId,
    secrets.identityKeys
  )[0]!;
  const account = linearIdentityHashCandidates(
    "provider_account",
    viewerId,
    secrets.identityKeys
  )[0]!;
  return {
    id: accountId,
    ownerId,
    provider: "linear",
    providerSubjectId: randomUUID(),
    providerInstance: workspaceId,
    providerSubjectHash: subject.hash,
    providerSubjectKeyVersion: subject.keyVersion,
    providerAccountHash: account.hash,
    providerAccountKeyVersion: account.keyVersion,
    grantRevision: 1,
    accountLabel: "Synthetic User · Synthetic Workspace",
    grantedScopes: ["read"],
    secretCiphertext: envelope.ciphertext,
    secretNonce: envelope.nonce,
    secretAuthTag: envelope.authTag,
    secretKeyVersion: envelope.keyVersion,
    accessTokenExpiresAt: expiry,
    refreshTokenExpiresAt: null,
    health: "healthy",
    state: null,
    statusReason: null,
    lastConfirmedAt: now,
    connectedAt: now,
    createdAt: now,
    updatedAt: now,
    consecutiveFailures: 0,
    retryNotBefore: null,
    discoveryClaimToken: null,
    discoveryClaimExpiresAt: null
  } as IntegrationConnectionProjection;
}

function fixture(overrides: LinearIntegrationEnvironment = {}) {
  const current = connection();
  let oauth: IntegrationOAuthTransaction | null = null;
  let completed: IntegrationOAuthTransaction | null = null;
  const createOAuthTransaction = vi.fn(
    async (
      owner: string,
      input: Parameters<IntegrationConnectionRepository["createOAuthTransaction"]>[1]
    ) => {
      oauth = {
        id: input.id,
        ownerId: owner,
        provider: "linear",
        stateHash: input.stateHash,
        sessionIdHash: input.sessionIdHash,
        sessionIdKeyVersion: input.sessionIdKeyVersion,
        mode: input.mode,
        authorizationIntent: input.authorizationIntent,
        expectedConnectionId: input.expectedConnectionId ?? null,
        expectedProviderSubjectId: input.expectedConnectionId ? current.providerSubjectId : null,
        expectedGrantRevision: input.expectedConnectionId ? current.grantRevision : null,
        payloadCiphertext: input.payload.ciphertext,
        payloadNonce: input.payload.nonce,
        payloadAuthTag: input.payload.authTag,
        payloadKeyVersion: input.payload.keyVersion,
        consumedAt: now,
        outcome: null,
        resultingConnectionId: null,
        expiresAt: input.expiresAt,
        createdAt: now,
        updatedAt: now
      };
      return oauth;
    }
  );
  const consumeOAuthTransaction = vi.fn(async () => (completed ? null : oauth));
  const completeOAuthTransaction = vi.fn(
    async (
      _owner: string,
      _id: string,
      value: "cancelled" | "permission_required" | "unsupported_account" | "error"
    ) => {
      if (!oauth) throw new Error("Missing fixture transaction");
      completed = { ...oauth, outcome: value };
      return completed;
    }
  );
  const finalizeOAuthConnection = vi.fn(
    async (
      _owner: string,
      _id: string,
      input: Parameters<LinearAdministrationRepository["finalizeOAuthConnection"]>[2],
      _context: Parameters<LinearAdministrationRepository["finalizeOAuthConnection"]>[3]
    ) => {
      if (!oauth) throw new Error("Missing fixture transaction");
      completed = { ...oauth, outcome: "connected", resultingConnectionId: input.id };
      return completed;
    }
  );
  const connections = {
    createOAuthTransaction,
    consumeOAuthTransaction,
    completeOAuthTransaction,
    getOAuthTransactionResult: vi.fn(async () => completed),
    getConnection: vi.fn(async (_owner: string, id: string) => (id === accountId ? current : null)),
    listConnections: vi.fn(async () => [current]),
    purgeConnection: vi.fn(async () => true)
  };
  const administration = {
    finalizeOAuthConnection,
    getScope: vi.fn(async () => ({
      workspaceId,
      viewerId,
      paused: false,
      grantRevision: 1
    })),
    accountContexts: vi.fn(async () => [
      {
        integration_connections: current,
        linear_connection_scopes: {
          workspaceId,
          workspaceName: identity.workspaceName,
          workspaceUrlKey: "synthetic",
          paused: false,
          selectedScope: { teams: [] },
          version: 1
        }
      }
    ]),
    purgeOwnerData: vi.fn(async () => {})
  };
  const credentials = {
    claimRefresh: vi.fn(async () => ({ kind: "usable" as const, connection: current })),
    completeRefresh: vi.fn(async () => current),
    failRefresh: vi.fn(async () => true),
    releaseRefresh: vi.fn(async () => {})
  };
  const exchangeCode = vi.fn(async () => ({
    accessToken: stored.accessToken,
    refreshToken: stored.refreshToken,
    expiresAt: expiry,
    grantedScopes: ["read"]
  }));
  const readIdentity = vi.fn(async () => identity);
  const refreshAccessToken = vi.fn(async () => ({
    accessToken: "rotated-access",
    refreshToken: "rotated-refresh",
    expiresAt: expiry,
    grantedScopes: ["read"]
  }));
  const revokeToken = vi.fn(async () => "revoked" as "revoked" | "unconfirmed");
  const ownerDeletionFence = { isCalendarOwnerDeletionInProgress: vi.fn(async () => false) };
  const service = createLinearIntegrationService({
    connections: connections as unknown as IntegrationConnectionRepository,
    administration: administration as unknown as LinearAdministrationRepository,
    credentials: credentials as unknown as LinearCredentialRepository,
    environment: { ...environment, ...overrides },
    now: () => now,
    exchangeCode,
    readIdentity,
    refreshAccessToken,
    revokeToken,
    ownerDeletionFence
  });
  async function begin(connectionId?: string) {
    const { authorizationUrl } = await service.beginAuthorization({
      ownerId,
      sessionId: "synthetic-session",
      canWrite: true,
      connectionId
    });
    return new URL(authorizationUrl).searchParams.get("state")!;
  }
  const finish = (state: string, error: string | null = null) =>
    service.completeAuthorization({
      ownerId,
      sessionId: "synthetic-session",
      canWrite: true,
      state,
      code: error ? null : "synthetic-code",
      error
    });
  const claimed = () => {
    credentials.claimRefresh.mockResolvedValue({
      kind: "claimed",
      claim: {
        connection: current,
        claimToken,
        credentialDigest: "a".repeat(64),
        replayExpiresAt: new Date(now.getTime() + 1_500_000)
      }
    } as never);
  };
  return {
    service,
    current,
    connections,
    administration,
    credentials,
    exchangeCode,
    readIdentity,
    refreshAccessToken,
    revokeToken,
    ownerDeletionFence,
    begin,
    finish,
    claimed
  };
}

describe("Linear authenticated connection coordinator", () => {
  it("stops paused accounts before refresh and keeps pause visible despite a stale worker health update", async () => {
    const f = fixture();
    f.administration.getScope.mockResolvedValue({
      workspaceId,
      viewerId,
      paused: true,
      grantRevision: 1
    });
    await expect(f.service.access(ownerId, accountId)).rejects.toMatchObject({ code: "conflict" });
    expect(f.credentials.claimRefresh).not.toHaveBeenCalled();
    f.administration.accountContexts.mockResolvedValue([
      {
        integration_connections: { ...f.current, state: "syncing" },
        linear_connection_scopes: {
          workspaceId,
          workspaceName: identity.workspaceName,
          workspaceUrlKey: "synthetic",
          paused: true,
          selectedScope: { teams: [] },
          version: 2
        }
      }
    ]);
    expect((await f.service.accounts(ownerId, false)).accounts[0]).toMatchObject({
      state: "paused",
      statusReason: "owner_paused",
      scopeVersion: 2
    });
  });

  it("rejects stored scope identity or grant revision that disagrees with token authority", async () => {
    for (const values of [
      { workspaceId, viewerId: otherOwner, paused: false, grantRevision: 1 },
      { workspaceId, viewerId, paused: false, grantRevision: 2 }
    ]) {
      const f = fixture();
      f.administration.getScope.mockResolvedValue(values);
      await expect(f.service.access(ownerId, accountId)).rejects.toMatchObject({
        code: "conflict"
      });
      expect(f.refreshAccessToken).not.toHaveBeenCalled();
    }
  });

  it("persists an encrypted, owner/session-bound ten-minute read-only handoff", async () => {
    const f = fixture();
    const state = await f.begin();
    const [owner, input] = f.connections.createOAuthTransaction.mock.calls[0]!;
    expect(owner).toBe(ownerId);
    expect(input.expiresAt).toEqual(new Date(now.getTime() + 600_000));
    expect(input.stateHash).toBe(createHash("sha256").update(state).digest("hex"));
    const payload = JSON.parse(
      decryptLinearSecret(
        input.payload,
        { ownerId, connectionId: input.id, purpose: "oauth-transaction" },
        secrets.credentialKeys
      )
    );
    expect(payload).toMatchObject({ includeCreate: false });
    expect(payload.verifier).toHaveLength(64);
    expect(input.payload.ciphertext).not.toContain(payload.verifier);
  });

  it("fences read-only owners, unavailable cohorts and account deletion before provider work", async () => {
    const f = fixture();
    await expect(
      f.service.beginAuthorization({ ownerId, sessionId: "session", canWrite: false })
    ).rejects.toMatchObject({ code: "read_only" });
    await expect(
      f.service.beginAuthorization({ ownerId: otherOwner, sessionId: "session", canWrite: true })
    ).rejects.toMatchObject({ code: "unavailable" });
    f.ownerDeletionFence.isCalendarOwnerDeletionInProgress.mockResolvedValue(true);
    await expect(f.begin()).rejects.toMatchObject({ code: "conflict" });
    expect(f.connections.createOAuthTransaction).not.toHaveBeenCalled();
    expect(f.exchangeCode).not.toHaveBeenCalled();
  });

  it("returns the exact OAuth receipt on replay without another code exchange", async () => {
    const f = fixture();
    const state = await f.begin();
    const first = await f.finish(state);
    expect(first.kind).toBe("connected");
    expect(await f.finish(state)).toEqual(first);
    expect(f.exchangeCode).toHaveBeenCalledOnce();
    const args = f.administration.finalizeOAuthConnection.mock.calls[0]!;
    expect(args[0]).toBe(ownerId);
    expect(args[2]).toMatchObject({
      provider: "linear",
      providerInstance: workspaceId,
      grantedScopes: ["read"]
    });
    expect(args[3]).toMatchObject({ workspaceId, viewerId });
    const storedResult = JSON.parse(
      decryptLinearSecret(
        args[2].secret,
        { ownerId, connectionId: args[2].id, purpose: "provider-token" },
        secrets.credentialKeys
      )
    );
    expect(storedResult.identity).toEqual(identity);
  });

  it("refuses invalid state/session transactions, cancellation and unexpected create authority", async () => {
    const f = fixture();
    const state = await f.begin();
    f.connections.consumeOAuthTransaction.mockResolvedValueOnce(null);
    await expect(f.finish(state)).rejects.toMatchObject({ code: "invalid_request" });
    expect(f.exchangeCode).not.toHaveBeenCalled();
    expect((await f.finish(state, "access_denied")).kind).toBe("cancelled");
    expect(f.exchangeCode).not.toHaveBeenCalled();
    const other = fixture();
    const otherState = await other.begin();
    other.exchangeCode.mockResolvedValueOnce({
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: expiry,
      grantedScopes: ["read", "issues:create"]
    });
    expect((await other.finish(otherState)).kind).toBe("permission_required");
    expect(other.administration.finalizeOAuthConnection).not.toHaveBeenCalled();
  });

  it("requires an existing account and independent creation gate for permission escalation", async () => {
    const f = fixture();
    await expect(
      f.service.beginAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        connectionId: accountId,
        enableCreate: true
      })
    ).rejects.toMatchObject({ code: "permission_required" });
    const enabled = fixture({ UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true" });
    await expect(
      enabled.service.beginAuthorization({
        ownerId,
        sessionId: "session",
        canWrite: true,
        enableCreate: true
      })
    ).rejects.toMatchObject({ code: "permission_required" });
    const result = await enabled.service.beginAuthorization({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId: accountId,
      enableCreate: true
    });
    expect(new URL(result.authorizationUrl).searchParams.get("scope")).toBe("read,issues:create");
  });

  it("exposes only bounded account metadata and retains cleanup state with rollout off", async () => {
    const f = fixture({ UREDAN_LINEAR_ENABLED: "false", UREDAN_WORK_SOURCES_ENABLED: "false" });
    const state = await f.service.accounts(ownerId, true);
    expect(state).toMatchObject({
      available: false,
      readOnly: true,
      accounts: [{ id: accountId, workspaceId }]
    });
    expect(JSON.stringify(state)).not.toMatch(
      /secretCiphertext|synthetic-access|synthetic-refresh|providerSubjectHash/
    );
  });

  it("authenticates stored identity and grant before returning a usable server-only token", async () => {
    const f = fixture();
    expect(await f.service.access(ownerId, accountId)).toEqual({
      accessToken: stored.accessToken,
      connectionId: accountId,
      grantRevision: 1,
      identity
    });
    f.credentials.claimRefresh.mockResolvedValueOnce({
      kind: "usable",
      connection: { ...f.current, providerInstance: otherOwner }
    });
    await expect(f.service.access(ownerId, accountId)).rejects.toMatchObject({ code: "conflict" });
    expect(f.refreshAccessToken).not.toHaveBeenCalled();
  });

  it("persists a rotated token before returning it and rejects a stale persistence result", async () => {
    const f = fixture();
    f.claimed();
    expect((await f.service.access(ownerId, accountId)).accessToken).toBe("rotated-access");
    const args = (
      f.credentials.completeRefresh.mock.calls[0] as unknown as [
        string,
        string,
        Parameters<LinearCredentialRepository["completeRefresh"]>[2]
      ]
    )[2];
    const rotated = JSON.parse(
      decryptLinearSecret(
        args.secret,
        { ownerId, connectionId: accountId, purpose: "provider-token" },
        secrets.credentialKeys
      )
    );
    expect(rotated.refreshToken).toBe("rotated-refresh");
    f.credentials.completeRefresh.mockResolvedValueOnce(null as never);
    await expect(f.service.access(ownerId, accountId)).rejects.toMatchObject({ code: "conflict" });
  });

  it("records token failures through the fenced health operation and leaves uncertain replay state", async () => {
    const f = fixture();
    f.claimed();
    f.refreshAccessToken.mockRejectedValueOnce(new LinearOAuthProviderError("invalid_grant"));
    await expect(f.service.access(ownerId, accountId)).rejects.toMatchObject({
      code: "permission_required"
    });
    expect(f.credentials.failRefresh).toHaveBeenCalledWith(ownerId, accountId, {
      claimToken,
      credentialDigest: "a".repeat(64),
      reason: "invalid_grant",
      retryAt: null
    });
    expect(f.credentials.completeRefresh).not.toHaveBeenCalled();
  });

  it("purges locally before best-effort revoke with gates off and does not report remote failure as failed disconnect", async () => {
    const f = fixture({ UREDAN_LINEAR_ENABLED: "false", UREDAN_WORK_SOURCES_ENABLED: "false" });
    f.revokeToken.mockImplementationOnce(async () => {
      expect(f.connections.purgeConnection).toHaveBeenCalledWith(ownerId, accountId);
      throw new Error("network error");
    });
    expect(await f.service.disconnect(ownerId, accountId)).toEqual({
      remoteRevocation: "unconfirmed"
    });
    expect(f.revokeToken).toHaveBeenCalledWith({ token: stored.refreshToken, fetch: undefined });
  });

  it("purges account data even with lost keys, while a local purge failure stops deletion", async () => {
    const f = fixture({ UREDAN_LINEAR_CREDENTIAL_KEYS: undefined });
    expect(await f.service.accountDeletion(ownerId)).toEqual({ remoteUnconfirmed: 1 });
    expect(f.administration.purgeOwnerData).toHaveBeenCalledWith(ownerId);
    expect(f.revokeToken).not.toHaveBeenCalled();
    f.administration.purgeOwnerData.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(f.service.accountDeletion(ownerId)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("purges account data with both gates off before revoke and stops remote work on local failure", async () => {
    const f = fixture({
      UREDAN_LINEAR_ENABLED: "false",
      UREDAN_WORK_SOURCES_ENABLED: "false",
      UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false"
    });
    f.revokeToken.mockImplementationOnce(async () => {
      expect(f.administration.purgeOwnerData).toHaveBeenCalledWith(ownerId);
      throw new Error("synthetic remote revoke unavailable");
    });
    expect(await f.service.accountDeletion(ownerId)).toEqual({ remoteUnconfirmed: 1 });
    expect(f.revokeToken).toHaveBeenCalledWith({ token: stored.refreshToken, fetch: undefined });

    f.revokeToken.mockClear();
    f.administration.purgeOwnerData.mockRejectedValueOnce(
      new Error("synthetic local purge failure")
    );
    await expect(f.service.accountDeletion(ownerId)).rejects.toMatchObject({ code: "unavailable" });
    expect(f.revokeToken).not.toHaveBeenCalled();
  });
});
