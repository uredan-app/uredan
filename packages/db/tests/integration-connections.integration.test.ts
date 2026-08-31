import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createIntegrationConnectionRepository,
  createProfileRepository,
  createWorkSourceRepository,
  INTEGRATION_OAUTH_TRANSACTION_LIMIT_PER_OWNER,
  type ConfirmIntegrationConnectionInput,
  type IntegrationProviderIdentityHash
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "a1000000-0000-4000-8000-000000000001";
const otherOwnerId = "a1000000-0000-4000-8000-000000000002";
const firstConnectionId = "a2000000-0000-4000-8000-000000000001";
const secondConnectionId = "a2000000-0000-4000-8000-000000000002";
const otherConnectionId = "a2000000-0000-4000-8000-000000000003";
const firstTransactionId = "a3000000-0000-4000-8000-000000000001";
const secondTransactionId = "a3000000-0000-4000-8000-000000000002";
const issuer = "https://login.microsoftonline.com/11111111-1111-4111-8111-111111111111/v2.0";
const now = new Date("2026-08-24T08:00:00.000Z");
const grantedScopes = ["vso.profile", "vso.work", "vso.code"] as const;
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};

let harness: PostgresTestHarness;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function identity(value: string, keyVersion = "v1"): IntegrationProviderIdentityHash {
  return { hash: digest(`${keyVersion}:${value}`), keyVersion };
}

function confirmation(
  overrides: Partial<ConfirmIntegrationConnectionInput> = {}
): ConfirmIntegrationConnectionInput {
  const providerSubject = identity("entra-subject-a");
  const providerAccount = identity("azure-profile-a");
  return {
    id: firstConnectionId,
    provider: "azure_devops",
    providerInstance: issuer,
    providerSubjectHash: providerSubject.hash,
    providerSubjectKeyVersion: providerSubject.keyVersion,
    providerSubjectCandidates: [providerSubject],
    providerAccountHash: providerAccount.hash,
    providerAccountKeyVersion: providerAccount.keyVersion,
    providerAccountCandidates: [providerAccount],
    accountLabel: "Azure work account",
    grantedScopes,
    secret,
    accessTokenExpiresAt: new Date(now.getTime() + 60 * 60_000),
    refreshTokenExpiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60_000),
    now,
    ...overrides
  };
}

function session(value = "session-a", keyVersion = "v1"): IntegrationProviderIdentityHash {
  return identity(value, keyVersion);
}

async function waitUntilBlockedBy(
  blockerPid: number,
  minimumBlocked: number,
  label: string,
  timeoutMilliseconds = 2_000
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const [result] = await harness.queryRows<{ blocked: number }>(
      `select count(*)::integer as blocked
         from pg_stat_activity
        where $1::integer = any(pg_blocking_pids(pid))`,
      [blockerPid]
    );
    if ((result?.blocked ?? 0) >= minimumBlocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${label} did not block within ${timeoutMilliseconds}ms.`);
}

async function settleWithin<T>(
  promise: Promise<T>,
  label: string,
  timeoutMilliseconds = 3_000
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${label} did not settle within ${timeoutMilliseconds}ms.`)),
          timeoutMilliseconds
        );
      })
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

describePostgres("provider-neutral integration connection persistence", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
  });

  it("supports zero, one, and many accounts while isolating owners and duplicate callbacks", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await expect(repository.listConnections(ownerId)).resolves.toEqual([]);

    const first = await repository.confirmConnection(ownerId, confirmation());
    expect(first).toMatchObject({
      replayed: false,
      connection: {
        id: firstConnectionId,
        ownerId,
        provider: "azure_devops",
        providerInstance: issuer,
        accountLabel: "Azure work account",
        grantedScopes,
        health: "healthy",
        state: null
      }
    });

    const replacementSecret = {
      ciphertext: "D".repeat(32),
      nonce: "E".repeat(16),
      authTag: "F".repeat(22),
      keyVersion: "v2"
    };
    const replay = await repository.confirmConnection(
      ownerId,
      confirmation({ id: secondConnectionId, secret: replacementSecret })
    );
    expect(replay).toMatchObject({ replayed: true, connection: { id: firstConnectionId } });
    expect(replay.connection.secretKeyVersion).toBe("v1");

    const secondSubject = identity("entra-subject-b");
    const secondAccount = identity("azure-profile-b");
    await repository.confirmConnection(
      ownerId,
      confirmation({
        id: secondConnectionId,
        providerSubjectHash: secondSubject.hash,
        providerSubjectKeyVersion: secondSubject.keyVersion,
        providerSubjectCandidates: [secondSubject],
        providerAccountHash: secondAccount.hash,
        providerAccountKeyVersion: secondAccount.keyVersion,
        providerAccountCandidates: [secondAccount],
        accountLabel: "Azure consulting account"
      })
    );
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(2);
    await expect(repository.listConnections(otherOwnerId)).resolves.toEqual([]);
    await expect(repository.getConnection(otherOwnerId, firstConnectionId)).resolves.toBeNull();
    await expect(
      repository.confirmConnection(
        otherOwnerId,
        confirmation({ id: otherConnectionId, accountLabel: "Wrong owner" })
      )
    ).rejects.toMatchObject({
      code: "identity_ownership_conflict"
    });

    const unboundSubjectId = "a4000000-0000-4000-8000-000000000001";
    await harness.queryRows(
      `insert into integration_provider_subjects (
         id, owner_id, provider, provider_instance,
         provider_subject_hash, provider_subject_key_version
       ) values ($1::uuid, $2::uuid, 'azure_devops', $3, $4, 'v1')`,
      [unboundSubjectId, ownerId, issuer, digest("unbound-subject")]
    );
    await expect(
      harness.queryRows(
        `insert into integration_connections (
           id, owner_id, provider_subject_id, provider_account_hash,
           provider_account_key_version, account_label, granted_scopes,
           secret_ciphertext, secret_nonce, secret_auth_tag, secret_key_version
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4, 'v1', 'Cross-owner account',
           array['vso.profile', 'vso.work', 'vso.code']::text[],
           $5, $6, $7, 'v1'
         )`,
        [
          otherConnectionId,
          otherOwnerId,
          unboundSubjectId,
          digest("cross-owner-profile"),
          secret.ciphertext,
          secret.nonce,
          secret.authTag
        ]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "integration_connections_owner_subject_fk"
    });
    await harness.queryRows(
      `delete from integration_provider_subjects
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, unboundSubjectId]
    );

    const [connectionAnchors] = await harness.queryRows<{
      firstSubjectId: string;
      secondSubjectId: string;
    }>(
      `select
         max(provider_subject_id::text) filter (where id = $1::uuid) as "firstSubjectId",
         max(provider_subject_id::text) filter (where id = $2::uuid) as "secondSubjectId"
       from integration_connections
      where owner_id = $3::uuid`,
      [firstConnectionId, secondConnectionId, ownerId]
    );
    if (!connectionAnchors?.firstSubjectId || !connectionAnchors.secondSubjectId) {
      throw new Error("Expected both integration connection anchors.");
    }
    await expect(
      harness.queryRows(
        `insert into integration_oauth_transactions (
           id, owner_id, provider, state_hash, session_id_hash,
           session_id_key_version, mode, authorization_intent,
           expected_connection_id, expected_provider_subject_id, expected_grant_revision,
           payload_ciphertext, payload_nonce, payload_auth_tag, payload_key_version,
           expires_at, created_at, updated_at
         ) values (
           $1::uuid, $2::uuid, 'azure_devops', $3, $4, 'v1', 'reconnect', 'connect',
           $5::uuid, $6::uuid, 1, $7, $8, $9, 'v1', $10::timestamptz, $11::timestamptz, $11::timestamptz
         )`,
        [
          "a3000000-0000-4000-8000-000000000009",
          ownerId,
          digest("mismatched-reconnect-state"),
          digest("mismatched-reconnect-session"),
          firstConnectionId,
          connectionAnchors.secondSubjectId,
          secret.ciphertext,
          secret.nonce,
          secret.authTag,
          new Date(now.getTime() + 5 * 60_000),
          now
        ]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "integration_oauth_transactions_expected_connection_subject_fk"
    });

    await expect(
      harness.queryRows(
        `select
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
           (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid and provider = 'azure_devops') as "subjectCount"`,
        [ownerId]
      )
    ).resolves.toEqual([{ connectionCount: 2, subjectCount: 2 }]);
  });

  it("coalesces concurrent discovery claims and fences renewal, release, and expired-lease takeover by token", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());

    const [firstClaimResult, secondClaimResult] = await Promise.all([
      repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
        expectedGrantRevision: 1,
        now,
        leaseMilliseconds: 10_000
      }),
      repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
        expectedGrantRevision: 1,
        now,
        leaseMilliseconds: 10_000
      })
    ]);
    expect([firstClaimResult.kind, secondClaimResult.kind].sort()).toEqual([
      "claimed",
      "coalesced"
    ]);
    const claimedResult = [firstClaimResult, secondClaimResult].find(
      (result) => result.kind === "claimed"
    );
    if (!claimedResult || claimedResult.kind !== "claimed") {
      throw new Error("Expected exactly one discovery claimant.");
    }
    const originalToken = claimedResult.claim.claimToken;
    const wrongToken = "a5000000-0000-4000-8000-000000000001";

    await expect(
      repository.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: wrongToken,
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toBe(false);

    const renewedAt = new Date(now.getTime() + 5_000);
    const renewedExpiry = await repository.renewConnectionDiscoveryClaim(
      ownerId,
      firstConnectionId,
      {
        claimToken: originalToken,
        expectedGrantRevision: 1,
        now: renewedAt,
        leaseMilliseconds: 10_000
      }
    );
    expect(renewedExpiry).toBeInstanceOf(Date);
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      discoveryClaimToken: originalToken,
      discoveryClaimExpiresAt: renewedExpiry
    });

    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp() - interval '2 seconds',
              claim_expires_at = clock_timestamp() - interval '1 second'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );
    await expect(
      repository.renewConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: originalToken,
        expectedGrantRevision: 1,
        now: renewedAt,
        leaseMilliseconds: 10_000
      })
    ).resolves.toBeNull();
    await expect(
      repository.completeConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: originalToken,
        expectedGrantRevision: 1,
        health: "degraded",
        state: "needs_attention",
        statusReason: "provider_unavailable",
        consecutiveFailures: 1,
        retryNotBefore: null,
        now: renewedAt
      })
    ).resolves.toBeNull();
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      health: "healthy",
      state: null
    });

    const reclaimed = await repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: renewedAt,
      leaseMilliseconds: 10_000
    });
    expect(reclaimed.kind).toBe("claimed");
    if (reclaimed.kind !== "claimed")
      throw new Error("Expected the expired lease to be reclaimed.");
    expect(reclaimed.claim.claimToken).not.toBe(originalToken);
    await expect(
      repository.renewConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: originalToken,
        expectedGrantRevision: 1,
        now: renewedAt,
        leaseMilliseconds: 10_000
      })
    ).resolves.toBeNull();
    await expect(
      repository.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: originalToken,
        now: renewedAt
      })
    ).resolves.toBe(false);
    await expect(
      repository.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: reclaimed.claim.claimToken,
        now: renewedAt
      })
    ).resolves.toBe(true);
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      discoveryClaimToken: null,
      discoveryClaimExpiresAt: null
    });
  });

  it("preserves an active discovery claim while a claimed token grant is refreshed", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const claim = await repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now,
      leaseMilliseconds: 60_000
    });
    if (claim.kind !== "claimed") throw new Error("Expected the discovery claim.");

    const refreshTime = new Date(now.getTime() + 1_000);
    const refreshedSecret = {
      ciphertext: "D".repeat(32),
      nonce: "E".repeat(16),
      authTag: "F".repeat(22),
      keyVersion: "v2"
    };
    const refreshed = await repository.confirmConnection(
      ownerId,
      confirmation({
        reconnectConnectionId: firstConnectionId,
        expectedGrantRevision: 1,
        discoveryClaimToken: claim.claim.claimToken,
        secret: refreshedSecret,
        accessTokenExpiresAt: new Date(refreshTime.getTime() + 60 * 60_000),
        now: refreshTime
      })
    );

    expect(refreshed).toMatchObject({
      replayed: false,
      connection: {
        id: firstConnectionId,
        grantRevision: 2,
        secretCiphertext: refreshedSecret.ciphertext,
        discoveryClaimToken: claim.claim.claimToken,
        discoveryClaimExpiresAt: claim.claim.claimExpiresAt
      }
    });
    await expect(
      repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
        expectedGrantRevision: 1,
        now: refreshTime,
        leaseMilliseconds: 60_000
      })
    ).resolves.toEqual({
      kind: "coalesced",
      retryAt: claim.claim.claimExpiresAt
    });
    await expect(
      repository.renewConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: claim.claim.claimToken,
        expectedGrantRevision: 2,
        now: refreshTime,
        leaseMilliseconds: 60_000
      })
    ).resolves.toBeInstanceOf(Date);

    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp() - interval '2 seconds',
              claim_expires_at = clock_timestamp() - interval '1 second'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );
    await expect(
      repository.confirmConnection(
        ownerId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 2,
          discoveryClaimToken: claim.claim.claimToken,
          secret: { ...refreshedSecret, ciphertext: "G".repeat(32) },
          accessTokenExpiresAt: new Date(refreshTime.getTime() + 2 * 60 * 60_000),
          now: refreshTime
        })
      )
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      grantRevision: 2,
      secretCiphertext: refreshedSecret.ciphertext
    });
  });

  it("decides expired-lease takeover from the database clock after an owner-lock wait", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const firstClaim = await repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now,
      leaseMilliseconds: 10_000
    });
    if (firstClaim.kind !== "claimed") throw new Error("Expected the initial discovery claim.");
    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp(),
              claim_expires_at = clock_timestamp() + interval '1500 milliseconds'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );

    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      const [backend] = await blocker.queryRows<{ pid: number }>("select pg_backend_pid() as pid");
      if (!backend) throw new Error("Expected a PostgreSQL blocker backend.");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 31))", [
        ownerId
      ]);
      const takeover = repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
        expectedGrantRevision: 1,
        now,
        leaseMilliseconds: 10_000
      });
      await waitUntilBlockedBy(backend.pid, 1, "queued discovery claimant");
      await new Promise((resolve) => setTimeout(resolve, 1_700));
      await blocker.queryRows("commit");

      const result = await settleWithin(takeover, "expired discovery takeover");
      expect(result.kind).toBe("claimed");
      if (result.kind !== "claimed") throw new Error("Expected an expired-lease takeover.");
      expect(result.claim.claimToken).not.toBe(firstClaim.claim.claimToken);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
    }
  });

  it("does not renew a lease that expires while its atomic update is waiting", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const claim = await repository.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now,
      leaseMilliseconds: 10_000
    });
    if (claim.kind !== "claimed") throw new Error("Expected the discovery claim.");
    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp(),
              claim_expires_at = clock_timestamp() + interval '2 seconds'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );

    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      const [backend] = await blocker.queryRows<{ pid: number }>("select pg_backend_pid() as pid");
      if (!backend) throw new Error("Expected a PostgreSQL blocker backend.");
      await blocker.queryRows("lock table integration_connection_discovery_claims in share mode");
      const renewal = repository.renewConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: claim.claim.claimToken,
        expectedGrantRevision: 1,
        now,
        leaseMilliseconds: 10_000
      });
      await waitUntilBlockedBy(backend.pid, 1, "queued discovery renewal");
      await new Promise((resolve) => setTimeout(resolve, 2_200));
      await blocker.queryRows("commit");

      await expect(settleWithin(renewal, "expired discovery renewal")).resolves.toBeNull();
      await expect(
        harness.queryRows<{ active: boolean; claimToken: string }>(
          `select claim_token as "claimToken",
                  claim_expires_at > clock_timestamp() as active
             from integration_connection_discovery_claims
            where owner_id = $1::uuid and connection_id = $2::uuid`,
          [ownerId, firstConnectionId]
        )
      ).resolves.toEqual([{ active: false, claimToken: claim.claim.claimToken }]);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
      await repository.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: claim.claim.claimToken,
        now
      });
    }
  });

  it("persists discovery-pending and owner-scoped connection health transitions", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const confirmed = await repository.confirmConnection(
      ownerId,
      confirmation({
        initialStatus: {
          health: "degraded",
          state: "syncing",
          statusReason: "resource_discovery_pending"
        }
      })
    );
    expect(confirmed.connection).toMatchObject({
      health: "degraded",
      state: "syncing",
      statusReason: "resource_discovery_pending",
      consecutiveFailures: 0
    });

    const confirmedAt = new Date(now.getTime() + 60_000);
    await expect(
      repository.updateConnectionHealth(ownerId, firstConnectionId, {
        expectedGrantRevision: confirmed.connection.grantRevision,
        health: "healthy",
        state: null,
        statusReason: null,
        consecutiveFailures: 0,
        retryNotBefore: null,
        confirmedAt,
        now: confirmedAt
      })
    ).resolves.toMatchObject({
      id: firstConnectionId,
      ownerId,
      health: "healthy",
      state: null,
      statusReason: null,
      lastConfirmedAt: confirmedAt
    });
    await expect(
      repository.updateConnectionHealth(otherOwnerId, firstConnectionId, {
        expectedGrantRevision: confirmed.connection.grantRevision,
        health: "degraded",
        state: "needs_attention",
        statusReason: "resource_discovery_failed",
        consecutiveFailures: 1,
        retryNotBefore: null,
        now: new Date(confirmedAt.getTime() + 60_000)
      })
    ).resolves.toBeNull();
    await expect(
      repository.updateConnectionHealth(ownerId, firstConnectionId, {
        expectedGrantRevision: confirmed.connection.grantRevision + 1,
        health: "degraded",
        state: "needs_attention",
        statusReason: "resource_discovery_failed",
        consecutiveFailures: 1,
        retryNotBefore: null,
        now: new Date(confirmedAt.getTime() + 60_000)
      })
    ).resolves.toBeNull();
  });

  it("refreshes exact credentials and health without changing the capability grant revision", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const confirmed = await repository.confirmConnection(
      ownerId,
      confirmation({
        initialStatus: {
          health: "degraded",
          state: "needs_attention",
          statusReason: "provider_temporarily_unavailable"
        }
      })
    );
    const refreshedAt = new Date(now.getTime() + 60_000);
    const refreshedSecret = {
      ciphertext: "D".repeat(32),
      nonce: "E".repeat(16),
      authTag: "F".repeat(22),
      keyVersion: "v2"
    };

    await expect(
      repository.refreshConnectionCredentials(ownerId, firstConnectionId, {
        expectedGrantRevision: confirmed.connection.grantRevision,
        expectedGrantedScopes: grantedScopes,
        secret: refreshedSecret,
        accessTokenExpiresAt: new Date(refreshedAt.getTime() + 60 * 60_000),
        refreshTokenExpiresAt: new Date(refreshedAt.getTime() + 90 * 24 * 60 * 60_000),
        confirmedAt: refreshedAt,
        now: refreshedAt
      })
    ).resolves.toMatchObject({
      id: firstConnectionId,
      ownerId,
      grantRevision: 1,
      secretCiphertext: refreshedSecret.ciphertext,
      health: "healthy",
      state: null,
      statusReason: null,
      lastConfirmedAt: refreshedAt
    });
    await expect(
      repository.refreshConnectionCredentials(otherOwnerId, firstConnectionId, {
        expectedGrantRevision: 1,
        expectedGrantedScopes: grantedScopes,
        secret: { ...refreshedSecret, ciphertext: "G".repeat(32) },
        accessTokenExpiresAt: new Date(refreshedAt.getTime() + 2 * 60 * 60_000),
        refreshTokenExpiresAt: new Date(refreshedAt.getTime() + 90 * 24 * 60 * 60_000),
        now: refreshedAt
      })
    ).resolves.toBeNull();
    await expect(
      repository.refreshConnectionCredentials(ownerId, firstConnectionId, {
        expectedGrantRevision: 2,
        expectedGrantedScopes: grantedScopes,
        secret: { ...refreshedSecret, ciphertext: "H".repeat(32) },
        accessTokenExpiresAt: new Date(refreshedAt.getTime() + 2 * 60 * 60_000),
        refreshTokenExpiresAt: new Date(refreshedAt.getTime() + 90 * 24 * 60 * 60_000),
        now: refreshedAt
      })
    ).resolves.toBeNull();
  });

  it("survives GitHub work-source maintenance while its provider subject is still referenced", async () => {
    const connections = createIntegrationConnectionRepository(harness.database);
    const workSources = createWorkSourceRepository(harness.database);
    const confirmed = await connections.confirmConnection(ownerId, confirmation());

    await expect(workSources.maintenance(now)).resolves.toMatchObject({
      expiredDeliveries: 0,
      expiredMutationReceipts: 0,
      expiredUnlinkedItems: 0
    });
    await expect(
      connections.getConnection(ownerId, confirmed.connection.id)
    ).resolves.toMatchObject({
      id: confirmed.connection.id,
      providerSubjectId: confirmed.connection.providerSubjectId,
      provider: "azure_devops"
    });
    await expect(
      harness.queryRows(
        `select id from integration_provider_subjects
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, confirmed.connection.providerSubjectId]
      )
    ).resolves.toEqual([{ id: confirmed.connection.providerSubjectId }]);
  });

  it("rekeys an exact reconnect and rejects a changed Entra or Azure profile identity", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const oldSubject = identity("entra-subject-a", "old-v1");
    const activeSubject = identity("entra-subject-a", "active-v2");
    const oldAccount = identity("azure-profile-a", "old-v1");
    const activeAccount = identity("azure-profile-a", "active-v2");
    await repository.confirmConnection(
      ownerId,
      confirmation({
        providerSubjectHash: oldSubject.hash,
        providerSubjectKeyVersion: oldSubject.keyVersion,
        providerSubjectCandidates: [oldSubject],
        providerAccountHash: oldAccount.hash,
        providerAccountKeyVersion: oldAccount.keyVersion,
        providerAccountCandidates: [oldAccount]
      })
    );

    const reconnected = await repository.confirmConnection(
      ownerId,
      confirmation({
        reconnectConnectionId: firstConnectionId,
        expectedGrantRevision: 1,
        providerSubjectHash: activeSubject.hash,
        providerSubjectKeyVersion: activeSubject.keyVersion,
        providerSubjectCandidates: [activeSubject, oldSubject],
        providerAccountHash: activeAccount.hash,
        providerAccountKeyVersion: activeAccount.keyVersion,
        providerAccountCandidates: [activeAccount, oldAccount],
        secret: { ...secret, ciphertext: "D".repeat(32), keyVersion: "v2" },
        now: new Date(now.getTime() + 1_000)
      })
    );
    expect(reconnected).toMatchObject({
      replayed: false,
      connection: {
        id: firstConnectionId,
        providerSubjectHash: activeSubject.hash,
        providerSubjectKeyVersion: activeSubject.keyVersion,
        providerAccountHash: activeAccount.hash,
        providerAccountKeyVersion: activeAccount.keyVersion,
        secretKeyVersion: "v2"
      }
    });
    await expect(
      repository.findConnectionByProviderSubjectHashes({
        ownerId,
        provider: "azure_devops",
        providerInstance: issuer,
        providerSubjectCandidates: [oldSubject, activeSubject]
      })
    ).resolves.toEqual({ connectionId: firstConnectionId, ownership: "same_owner" });
    const otherOwnerClaim = await repository.findConnectionByProviderSubjectHashes({
      ownerId: otherOwnerId,
      provider: "azure_devops",
      providerInstance: issuer,
      providerSubjectCandidates: [oldSubject, activeSubject]
    });
    expect(otherOwnerClaim).toEqual({ connectionId: null, ownership: "other_owner" });
    expect(Object.keys(otherOwnerClaim ?? {}).sort()).toEqual(["connectionId", "ownership"]);

    const wrongSubject = identity("entra-subject-other");
    await expect(
      repository.confirmConnection(
        ownerId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 2,
          providerSubjectHash: wrongSubject.hash,
          providerSubjectKeyVersion: wrongSubject.keyVersion,
          providerSubjectCandidates: [wrongSubject]
        })
      )
    ).rejects.toMatchObject({ code: "wrong_account" });

    const wrongAccount = identity("azure-profile-other");
    await expect(
      repository.confirmConnection(
        ownerId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 2,
          providerSubjectHash: activeSubject.hash,
          providerSubjectKeyVersion: activeSubject.keyVersion,
          providerSubjectCandidates: [activeSubject, oldSubject],
          providerAccountHash: wrongAccount.hash,
          providerAccountKeyVersion: wrongAccount.keyVersion,
          providerAccountCandidates: [wrongAccount]
        })
      )
    ).rejects.toMatchObject({ code: "wrong_account" });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      providerSubjectHash: activeSubject.hash,
      providerAccountHash: activeAccount.hash,
      secretKeyVersion: "v2"
    });
  });

  it("consumes OAuth state once and atomically records the resulting connection", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const sessionIdentity = session();
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-a"),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: digest("state-a"),
        ownerId: otherOwnerId,
        sessionIdCandidates: [sessionIdentity],
        now: new Date(now.getTime() + 500)
      })
    ).resolves.toBeNull();
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: digest("state-a"),
        ownerId,
        sessionIdCandidates: [session("wrong-session")],
        now: new Date(now.getTime() + 500)
      })
    ).resolves.toBeNull();
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: digest("state-a"),
        ownerId,
        sessionIdCandidates: [sessionIdentity],
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ id: firstTransactionId, consumedAt: expect.any(Date) });
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: digest("state-a"),
        ownerId,
        sessionIdCandidates: [sessionIdentity],
        now: new Date(now.getTime() + 2_000)
      })
    ).resolves.toBeNull();

    const finalized = await repository.finalizeOAuthConnection(
      ownerId,
      firstTransactionId,
      confirmation({ now: new Date(now.getTime() + 2_500) })
    );
    expect(finalized).toMatchObject({
      outcome: "connected",
      resultingConnectionId: firstConnectionId
    });
    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        firstTransactionId,
        confirmation({ now: new Date(now.getTime() + 3_000) })
      )
    ).resolves.toMatchObject({ outcome: "connected", resultingConnectionId: firstConnectionId });
    await expect(
      repository.getOAuthTransactionResult({
        stateHash: digest("state-a"),
        ownerId,
        sessionIdCandidates: [sessionIdentity]
      })
    ).resolves.toMatchObject({ outcome: "connected", resultingConnectionId: firstConnectionId });
    await expect(
      harness.queryRows(
        `select
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
           (select count(*)::integer from integration_oauth_transactions where owner_id = $1::uuid and outcome = 'connected') as "terminalCount"`,
        [ownerId]
      )
    ).resolves.toEqual([{ connectionCount: 1, terminalCount: 1 }]);
  });

  it("rejects an OAuth transaction that was queued before the owner-deletion fence committed", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const sessionIdentity = session("session-queued-deletion-fence");
    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      const [backend] = await blocker.queryRows<{ pid: number }>("select pg_backend_pid() as pid");
      if (!backend) throw new Error("Expected a PostgreSQL blocker backend.");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 19))", [
        ownerId
      ]);

      const createAttempt = repository
        .createOAuthTransaction(ownerId, {
          id: firstTransactionId,
          provider: "azure_devops",
          stateHash: digest("state-queued-deletion-fence"),
          sessionIdHash: sessionIdentity.hash,
          sessionIdKeyVersion: sessionIdentity.keyVersion,
          mode: "connect",
          authorizationIntent: "connect",
          payload: secret,
          expiresAt: new Date(now.getTime() + 5 * 60_000),
          now
        })
        .then(
          (value) => ({ status: "fulfilled" as const, value }),
          (reason: unknown) => ({ status: "rejected" as const, reason })
        );
      await waitUntilBlockedBy(backend.pid, 1, "queued OAuth transaction creation");
      await blocker.queryRows(
        `insert into calendar_account_deletion_fences (
           owner_id, claim_token, claim_expires_at, started_at, updated_at
         ) values ($1::uuid, $2::uuid, clock_timestamp() + interval '5 minutes', clock_timestamp(), clock_timestamp())`,
        [ownerId, "a4000000-0000-4000-8000-000000000002"]
      );
      await blocker.queryRows("commit");

      await expect(
        settleWithin(createAttempt, "queued OAuth transaction creation")
      ).resolves.toMatchObject({
        status: "rejected",
        reason: { name: "IntegrationConnectionError", code: "conflict" }
      });
      await expect(
        harness.queryRows(
          `select count(*)::integer as count
             from integration_oauth_transactions
            where owner_id = $1::uuid and provider = 'azure_devops'`,
          [ownerId]
        )
      ).resolves.toEqual([{ count: 0 }]);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
    }
  });

  it("rejects OAuth connection persistence while the durable owner-deletion fence is live", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const sessionIdentity = session("session-deletion-fence");
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-deletion-fence"),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-deletion-fence"),
      ownerId,
      sessionIdCandidates: [sessionIdentity],
      now: new Date(now.getTime() + 1_000)
    });
    await harness.queryRows(
      `insert into calendar_account_deletion_fences (
         owner_id, claim_token, claim_expires_at, started_at, updated_at
       ) values ($1::uuid, $2::uuid, clock_timestamp() + interval '5 minutes', clock_timestamp(), clock_timestamp())`,
      [ownerId, "a4000000-0000-4000-8000-000000000001"]
    );

    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        firstTransactionId,
        confirmation({ now: new Date(now.getTime() + 2_000) })
      )
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      harness.queryRows(
        `select outcome,
                (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount"
           from integration_oauth_transactions
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, firstTransactionId]
      )
    ).resolves.toEqual([{ outcome: null, connectionCount: 0 }]);
  });

  it("records a wrong-account reconnect without changing the retained grant", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const original = await repository.getConnection(ownerId, firstConnectionId);
    const sessionIdentity = session("session-reconnect");
    await repository.createOAuthTransaction(ownerId, {
      id: secondTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-reconnect"),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: firstConnectionId,
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-reconnect"),
      ownerId,
      sessionIdCandidates: [sessionIdentity],
      now: new Date(now.getTime() + 1_000)
    });
    const wrongSubject = identity("entra-subject-wrong");
    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        secondTransactionId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 1,
          providerSubjectHash: wrongSubject.hash,
          providerSubjectKeyVersion: wrongSubject.keyVersion,
          providerSubjectCandidates: [wrongSubject],
          secret: { ...secret, ciphertext: "D".repeat(32), keyVersion: "v2" },
          now: new Date(now.getTime() + 2_000)
        })
      )
    ).resolves.toMatchObject({ outcome: "wrong_account", resultingConnectionId: null });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toEqual(original);
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(1);
  });

  it("rejects an older reconnect after a newer callback advances the grant revision", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const firstSession = session("session-overlap-first");
    const secondSession = session("session-overlap-second");
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-overlap-first"),
      sessionIdHash: firstSession.hash,
      sessionIdKeyVersion: firstSession.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: firstConnectionId,
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.createOAuthTransaction(ownerId, {
      id: secondTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-overlap-second"),
      sessionIdHash: secondSession.hash,
      sessionIdKeyVersion: secondSession.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: firstConnectionId,
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now: new Date(now.getTime() + 100)
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-overlap-first"),
      ownerId,
      sessionIdCandidates: [firstSession],
      now: new Date(now.getTime() + 1_000)
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-overlap-second"),
      ownerId,
      sessionIdCandidates: [secondSession],
      now: new Date(now.getTime() + 1_100)
    });

    const newestSecret = { ...secret, ciphertext: "D".repeat(32), keyVersion: "v2" };
    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        secondTransactionId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 1,
          secret: newestSecret,
          now: new Date(now.getTime() + 2_000)
        })
      )
    ).resolves.toMatchObject({ outcome: "connected", resultingConnectionId: firstConnectionId });
    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        firstTransactionId,
        confirmation({
          reconnectConnectionId: firstConnectionId,
          expectedGrantRevision: 1,
          secret: { ...secret, ciphertext: "E".repeat(32), keyVersion: "stale-v2" },
          now: new Date(now.getTime() + 3_000)
        })
      )
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      grantRevision: 2,
      secretCiphertext: newestSecret.ciphertext,
      secretKeyVersion: newestSecret.keyVersion
    });
    await expect(
      harness.queryRows(
        `select id, outcome from integration_oauth_transactions
          where owner_id = $1::uuid order by id`,
        [ownerId]
      )
    ).resolves.toEqual([
      { id: firstTransactionId, outcome: null },
      { id: secondTransactionId, outcome: "connected" }
    ]);
  });

  it("serializes reconnect finalization before row locks when a local purge is queued", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const sessionIdentity = session("session-lock-order");
    await repository.createOAuthTransaction(ownerId, {
      id: secondTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-lock-order"),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: firstConnectionId,
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-lock-order"),
      ownerId,
      sessionIdCandidates: [sessionIdentity],
      now: new Date(now.getTime() + 1_000)
    });

    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      const [backend] = await blocker.queryRows<{ pid: number }>("select pg_backend_pid() as pid");
      if (!backend) throw new Error("Expected a PostgreSQL blocker backend.");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 31))", [
        ownerId
      ]);

      const purgeAttempt = repository.purgeConnection(ownerId, firstConnectionId);
      await waitUntilBlockedBy(backend.pid, 1, "queued integration connection purge");
      const finalizeAttempt = repository
        .finalizeOAuthConnection(
          ownerId,
          secondTransactionId,
          confirmation({
            reconnectConnectionId: firstConnectionId,
            expectedGrantRevision: 1,
            now: new Date(now.getTime() + 2_000)
          })
        )
        .then(
          (value) => ({ status: "fulfilled" as const, value }),
          (reason: unknown) => ({ status: "rejected" as const, reason })
        );
      await waitUntilBlockedBy(backend.pid, 2, "queued reconnect finalization");
      await blocker.queryRows("commit");

      await expect(settleWithin(purgeAttempt, "integration connection purge")).resolves.toBe(true);
      const finalization = await settleWithin(finalizeAttempt, "reconnect finalization");
      expect(finalization).toMatchObject({
        status: "rejected",
        reason: { name: "IntegrationConnectionError", code: "conflict" }
      });
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
    }
  });

  it("rolls back a failed atomic finalization and cleans an exact owner connection", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const sessionIdentity = session("session-conflict");
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-conflict"),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-conflict"),
      ownerId,
      sessionIdCandidates: [sessionIdentity],
      now: new Date(now.getTime() + 1_000)
    });
    const otherSubject = identity("entra-subject-b");
    const otherAccount = identity("azure-profile-b");
    await expect(
      repository.finalizeOAuthConnection(
        ownerId,
        firstTransactionId,
        confirmation({
          id: firstConnectionId,
          providerSubjectHash: otherSubject.hash,
          providerSubjectKeyVersion: otherSubject.keyVersion,
          providerSubjectCandidates: [otherSubject],
          providerAccountHash: otherAccount.hash,
          providerAccountKeyVersion: otherAccount.keyVersion,
          providerAccountCandidates: [otherAccount],
          now: new Date(now.getTime() + 2_000)
        })
      )
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      harness.queryRows(
        `select outcome,
                (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
                (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid and provider = 'azure_devops') as "subjectCount"
           from integration_oauth_transactions
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, firstTransactionId]
      )
    ).resolves.toEqual([{ outcome: null, connectionCount: 1, subjectCount: 1 }]);

    await expect(repository.purgeConnection(otherOwnerId, firstConnectionId)).resolves.toBe(false);
    await expect(repository.purgeConnection(ownerId, firstConnectionId)).resolves.toBe(true);
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toBeNull();
    await expect(
      harness.queryRows(
        `select
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
           (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid and provider = 'azure_devops') as "subjectCount"`,
        [ownerId]
      )
    ).resolves.toEqual([{ connectionCount: 0, subjectCount: 0 }]);
  });

  it("records terminal OAuth failures idempotently and deletes only expired transactions", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    const firstSession = session("session-terminal");
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-terminal"),
      sessionIdHash: firstSession.hash,
      sessionIdKeyVersion: firstSession.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await repository.consumeOAuthTransaction({
      stateHash: digest("state-terminal"),
      ownerId,
      sessionIdCandidates: [firstSession],
      now: new Date(now.getTime() + 500)
    });
    await expect(
      repository.completeOAuthTransaction(
        ownerId,
        firstTransactionId,
        "cancelled",
        new Date(now.getTime() + 600)
      )
    ).resolves.toMatchObject({ outcome: "cancelled" });
    await expect(
      repository.completeOAuthTransaction(
        ownerId,
        firstTransactionId,
        "cancelled",
        new Date(now.getTime() + 700)
      )
    ).resolves.toMatchObject({ outcome: "cancelled" });
    await expect(
      repository.completeOAuthTransaction(
        ownerId,
        firstTransactionId,
        "error",
        new Date(now.getTime() + 800)
      )
    ).rejects.toMatchObject({ code: "conflict" });

    const secondSession = session("session-expired");
    await repository.createOAuthTransaction(ownerId, {
      id: secondTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-expired"),
      sessionIdHash: secondSession.hash,
      sessionIdKeyVersion: secondSession.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 1_000),
      now
    });
    await expect(
      repository.deleteExpiredOAuthTransactions(new Date(now.getTime() + 2_000), 1)
    ).resolves.toBe(1);
    await expect(
      harness.queryRows(
        `select id, outcome from integration_oauth_transactions
          where owner_id = $1::uuid order by id`,
        [ownerId]
      )
    ).resolves.toEqual([{ id: firstTransactionId, outcome: "cancelled" }]);
  });

  it("bounds owner OAuth transactions and prunes expired rows before accepting another", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    for (let index = 0; index < INTEGRATION_OAUTH_TRANSACTION_LIMIT_PER_OWNER; index += 1) {
      const sessionIdentity = session(`bounded-session-${index}`);
      await repository.createOAuthTransaction(ownerId, {
        id: `c3${String(index).padStart(6, "0")}-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        provider: "azure_devops",
        stateHash: digest(`bounded-state-${index}`),
        sessionIdHash: sessionIdentity.hash,
        sessionIdKeyVersion: sessionIdentity.keyVersion,
        mode: "connect",
        authorizationIntent: "connect",
        payload: secret,
        expiresAt: new Date(now.getTime() + 60_000),
        now
      });
    }
    const overflowSession = session("bounded-session-overflow");
    await expect(
      repository.createOAuthTransaction(ownerId, {
        id: "c3999999-0000-4000-8000-000000000999",
        provider: "azure_devops",
        stateHash: digest("bounded-state-overflow"),
        sessionIdHash: overflowSession.hash,
        sessionIdKeyVersion: overflowSession.keyVersion,
        mode: "connect",
        authorizationIntent: "connect",
        payload: secret,
        expiresAt: new Date(now.getTime() + 60_000),
        now
      })
    ).rejects.toMatchObject({ code: "oauth_transaction_limit" });

    const afterExpiry = new Date(now.getTime() + 60_001);
    await expect(
      repository.createOAuthTransaction(ownerId, {
        id: "c3999999-0000-4000-8000-000000001000",
        provider: "azure_devops",
        stateHash: digest("bounded-state-after-expiry"),
        sessionIdHash: overflowSession.hash,
        sessionIdKeyVersion: overflowSession.keyVersion,
        mode: "connect",
        authorizationIntent: "connect",
        payload: secret,
        expiresAt: new Date(afterExpiry.getTime() + 60_000),
        now: afterExpiry
      })
    ).resolves.toMatchObject({ id: "c3999999-0000-4000-8000-000000001000" });
    await expect(
      harness.queryRows(
        `select count(*)::integer as count
           from integration_oauth_transactions
          where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([{ count: 1 }]);
  });

  it("cascades an account deletion without weakening the shared-subject restriction", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    await repository.confirmConnection(ownerId, confirmation());
    const reconnectSession = session("session-account-delete");
    await repository.createOAuthTransaction(ownerId, {
      id: firstTransactionId,
      provider: "azure_devops",
      stateHash: digest("state-account-delete"),
      sessionIdHash: reconnectSession.hash,
      sessionIdKeyVersion: reconnectSession.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: firstConnectionId,
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });

    await harness.queryRows(`delete from neon_auth."user" where id = $1::uuid`, [ownerId]);
    await expect(
      harness.queryRows(
        `select
           (select count(*)::integer from profiles where user_id = $1::uuid) as "profileCount",
           (select count(*)::integer from integration_provider_subjects where owner_id = $1::uuid) as "subjectCount",
           (select count(*)::integer from integration_connections where owner_id = $1::uuid) as "connectionCount",
           (select count(*)::integer from integration_oauth_transactions where owner_id = $1::uuid) as "transactionCount"`,
        [ownerId]
      )
    ).resolves.toEqual([
      { profileCount: 0, subjectCount: 0, connectionCount: 0, transactionCount: 0 }
    ]);
  });

  it("enforces the manifest connection limit per owner and provider", async () => {
    const repository = createIntegrationConnectionRepository(harness.database);
    for (let index = 0; index < 25; index += 1) {
      const providerSubject = identity(`entra-subject-${index}`);
      const providerAccount = identity(`azure-profile-${index}`);
      await repository.confirmConnection(
        ownerId,
        confirmation({
          id: `a2${String(index).padStart(6, "0")}-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          providerSubjectHash: providerSubject.hash,
          providerSubjectKeyVersion: providerSubject.keyVersion,
          providerSubjectCandidates: [providerSubject],
          providerAccountHash: providerAccount.hash,
          providerAccountKeyVersion: providerAccount.keyVersion,
          providerAccountCandidates: [providerAccount],
          accountLabel: `Azure account ${index + 1}`
        })
      );
    }
    const overflowSubject = identity("entra-subject-overflow");
    const overflowAccount = identity("azure-profile-overflow");
    await expect(
      repository.confirmConnection(
        ownerId,
        confirmation({
          id: otherConnectionId,
          providerSubjectHash: overflowSubject.hash,
          providerSubjectKeyVersion: overflowSubject.keyVersion,
          providerSubjectCandidates: [overflowSubject],
          providerAccountHash: overflowAccount.hash,
          providerAccountKeyVersion: overflowAccount.keyVersion,
          providerAccountCandidates: [overflowAccount]
        })
      )
    ).rejects.toMatchObject({ code: "connection_limit" });
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(25);
  });
});
