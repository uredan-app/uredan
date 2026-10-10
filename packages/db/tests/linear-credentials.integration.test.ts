import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearConnectionRepository,
  createLinearAdministrationRepository,
  createLinearCredentialRepository,
  createIntegrationConnectionRepository,
  createProfileRepository
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const owner = "81000000-0000-4000-8000-000000000001";
const otherOwner = "81000000-0000-4000-8000-000000000002";
const workspace = "82000000-0000-4000-8000-000000000001";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};
const rotatedSecret = { ...secret, ciphertext: "D".repeat(32) };
let harness: PostgresTestHarness;
let connectionId: string;

async function claim() {
  const result = await createLinearCredentialRepository(harness.database).claimRefresh(
    owner,
    connectionId
  );
  if (result.kind !== "claimed") throw new Error("Expected a credential refresh claim.");
  return result.claim;
}

async function complete(value: Awaited<ReturnType<typeof claim>>) {
  return createLinearCredentialRepository(harness.database).completeRefresh(owner, connectionId, {
    claimToken: value.claimToken,
    credentialDigest: value.credentialDigest,
    expectedGrantRevision: value.connection.grantRevision,
    secret: rotatedSecret,
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000)
  });
}

async function seedScope() {
  const connection = await createLinearConnectionRepository(harness.database).getConnection(
    owner,
    connectionId
  );
  if (!connection) throw new Error("Missing synthetic connection.");
  await harness.queryRows(
    `insert into linear_connection_scopes
    (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope)
    values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic','{"teams":[]}'::jsonb)`,
    [owner, connectionId, connection.providerSubjectId, workspace, randomUUID()]
  );
  return createLinearAdministrationRepository(harness.database);
}

async function seedIndependentAccount(ownerId: string, provider: "linear" | "azure_devops") {
  const repository =
    provider === "linear"
      ? createLinearConnectionRepository(harness.database)
      : createIntegrationConnectionRepository(harness.database);
  const candidate = { hash: hash(`independent-${ownerId}-${provider}`), keyVersion: "v1" };
  const { connection } = await repository.confirmConnection(ownerId, {
    id: randomUUID(),
    provider,
    providerInstance:
      provider === "linear" ? workspace : `https://login.microsoftonline.com/${workspace}/v2.0`,
    providerSubjectHash: candidate.hash,
    providerSubjectKeyVersion: candidate.keyVersion,
    providerSubjectCandidates: [candidate],
    providerAccountHash: candidate.hash,
    providerAccountKeyVersion: candidate.keyVersion,
    providerAccountCandidates: [candidate],
    accountLabel: "Independent synthetic account",
    grantedScopes: provider === "linear" ? ["read"] : ["vso.profile", "vso.work", "vso.code"],
    secret,
    accessTokenExpiresAt: new Date(Date.now() + 30_000),
    refreshTokenExpiresAt: null
  });
  return { repository, connection };
}

describePostgres("Linear rotating credential fences", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([owner, otherOwner]);
    for (const userId of [owner, otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
    const subject = { hash: hash("synthetic-viewer"), keyVersion: "v1" };
    const account = { hash: hash("synthetic-account"), keyVersion: "v1" };
    const saved = await createLinearConnectionRepository(harness.database).confirmConnection(
      owner,
      {
        id: randomUUID(),
        provider: "linear",
        providerInstance: workspace,
        providerSubjectHash: subject.hash,
        providerSubjectKeyVersion: subject.keyVersion,
        providerSubjectCandidates: [subject],
        providerAccountHash: account.hash,
        providerAccountKeyVersion: account.keyVersion,
        providerAccountCandidates: [account],
        accountLabel: "Synthetic account",
        grantedScopes: ["read"],
        secret,
        accessTokenExpiresAt: new Date(Date.now() + 30_000),
        refreshTokenExpiresAt: null
      }
    );
    connectionId = saved.connection.id;
  });

  it("allows one worker, coalesces followers and atomically stores rotation without changing grant authority", async () => {
    const repository = createLinearCredentialRepository(harness.database);
    const results = await Promise.all([
      repository.claimRefresh(owner, connectionId),
      repository.claimRefresh(owner, connectionId)
    ]);
    expect(results.map((item) => item.kind).sort()).toEqual(["claimed", "coalesced"]);
    const first = results.find((item) => item.kind === "claimed");
    if (first?.kind !== "claimed") throw new Error("No claim");
    const updated = await complete(first.claim);
    expect(updated?.secretCiphertext).toBe(rotatedSecret.ciphertext);
    expect(updated?.grantRevision).toBe(1);
    expect(updated?.grantedScopes).toEqual(["read"]);
    expect(await repository.claimRefresh(owner, connectionId)).toMatchObject({ kind: "usable" });
    expect(await complete(first.claim)).toBeNull();
    expect(
      await harness.queryRows(
        "select * from linear_credential_refresh_claims where owner_id = $1",
        [owner]
      )
    ).toEqual([]);
  });

  it("fences concurrent scope edits and preserves grant authority", async () => {
    const administration = await seedScope();
    expect((await administration.getScope(owner, connectionId))?.paused).toBe(false);
    expect(await administration.getScope(otherOwner, connectionId)).toBeNull();
    const teamId = randomUUID();
    const selectedScope = { teams: [{ teamId, projectIds: null, includeUnprojected: true }] };
    const results = await Promise.allSettled([
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        selectedScope
      }),
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        selectedScope
      })
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((result) => result.status === "rejected");
    expect(failed?.status === "rejected" && failed.reason.code).toBe("conflict");
    const scope = await administration.getScope(owner, connectionId);
    expect(scope).toMatchObject({ version: 2, selectedScope, paused: false, grantRevision: 1 });
    const connection = await createLinearConnectionRepository(harness.database).getConnection(
      owner,
      connectionId
    );
    expect(connection).toMatchObject({
      grantedScopes: ["read"],
      secretCiphertext: secret.ciphertext,
      grantRevision: 1,
      state: "syncing",
      statusReason: "resource_scope_changed"
    });
    // Same selection is a no-op; it does not age a scope or clear an active fetch.
    expect(
      (
        await administration.updateScope(owner, connectionId, {
          expectedGrantRevision: 1,
          expectedScopeVersion: 2,
          selectedScope
        })
      ).version
    ).toBe(2);
    await expect(
      administration.updateScope(otherOwner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 2,
        paused: true
      })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 2,
        expectedScopeVersion: 2,
        paused: true
      })
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("invalidates old observations and discovery claims while retaining source provenance", async () => {
    const administration = await seedScope();
    const resourceId = randomUUID();
    const sourceId = randomUUID();
    await harness.queryRows(
      `insert into integration_source_resources
      (id,owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest)
      values ($1,$2,'linear',$3,'issue',$4,$5)`,
      [
        resourceId,
        owner,
        workspace,
        sourceId,
        hash(
          JSON.stringify([
            "uredan-source-identity-v1",
            owner,
            "linear",
            workspace,
            "issue",
            sourceId
          ])
        )
      ]
    );
    await harness.queryRows(
      `insert into linear_source_metadata
      (resource_id,owner_id,workspace_id,resource_kind,title,identifier,external_url,last_confirmed_at)
      values ($1,$2,$3,'issue','Synthetic issue','SYN-1','https://linear.app/synthetic/issue/SYN-1',statement_timestamp())`,
      [resourceId, owner, workspace]
    );
    await harness.queryRows(
      `insert into linear_work_observations
      (owner_id,connection_id,resource_id,workspace_id,resource_kind,confirmed_grant_revision,scope_version,projection,provider_updated_at,last_confirmed_at,retention_expires_at)
      values ($1,$2,$3,$4,'issue',1,1,$5::jsonb,statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '7 days')`,
      [
        owner,
        connectionId,
        resourceId,
        workspace,
        JSON.stringify({
          identity: {
            provider: "linear",
            providerInstanceId: workspace,
            resourceType: "issue",
            immutableResourceId: sourceId
          }
        })
      ]
    );
    const connections = createLinearConnectionRepository(harness.database);
    const discovery = await connections.claimConnectionDiscovery(owner, connectionId, {
      expectedGrantRevision: 1
    });
    if (discovery.kind !== "claimed") throw new Error("Missing discovery claim.");
    await administration.updateScope(owner, connectionId, {
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      paused: true
    });
    expect(
      await harness.queryRows(
        "select stale, version from linear_work_observations where owner_id=$1 and connection_id=$2",
        [owner, connectionId]
      )
    ).toEqual([{ stale: true, version: 2 }]);
    expect(
      await harness.queryRows("select resource_id from linear_source_metadata where owner_id=$1", [
        owner
      ])
    ).toEqual([{ resource_id: resourceId }]);
    expect(
      await connections.completeConnectionDiscoveryClaim(owner, connectionId, {
        claimToken: discovery.claim.claimToken,
        expectedGrantRevision: 1,
        health: "healthy",
        state: null,
        statusReason: null,
        consecutiveFailures: 0,
        retryNotBefore: null
      })
    ).toBeNull();
    expect((await administration.getScope(owner, connectionId))?.paused).toBe(true);
  });

  it("keeps pause available after permission loss but refuses selection and resume", async () => {
    const administration = await seedScope();
    await harness.queryRows(
      "update integration_connections set health='reauthorization_required',state='permission_required' where owner_id=$1 and id=$2",
      [owner, connectionId]
    );
    expect(
      (
        await administration.updateScope(owner, connectionId, {
          expectedGrantRevision: 1,
          expectedScopeVersion: 1,
          paused: true
        })
      ).paused
    ).toBe(true);
    await expect(
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 2,
        paused: false
      })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 2,
        selectedScope: { teams: [] }
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(
      (await createLinearConnectionRepository(harness.database).getConnection(owner, connectionId))
        ?.health
    ).toBe("reauthorization_required");
  });

  it("rejects malformed scope and owner deletion without a partial update", async () => {
    const administration = await seedScope();
    const teamId = randomUUID();
    const duplicate = {
      teams: [
        { teamId, projectIds: null, includeUnprojected: true },
        { teamId, projectIds: [], includeUnprojected: false }
      ]
    };
    await expect(
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        selectedScope: duplicate
      })
    ).rejects.toThrow();
    await harness.queryRows(
      `insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,$2,statement_timestamp()+interval '1 minute')`,
      [owner, randomUUID()]
    );
    await expect(
      administration.updateScope(owner, connectionId, {
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        paused: true
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await administration.getScope(owner, connectionId))?.version).toBe(1);
  });

  it("preserves the original replay deadline after a lost response and fences the first worker", async () => {
    const repository = createLinearCredentialRepository(harness.database);
    const first = await claim();
    await repository.releaseRefresh(owner, connectionId, first.claimToken);
    const second = await claim();
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(second.credentialDigest).toBe(first.credentialDigest);
    expect(second.replayExpiresAt).toEqual(first.replayExpiresAt);
    expect(second.connection.secretCiphertext).toBe(secret.ciphertext);
    expect(await complete(first)).toBeNull();
    expect((await complete(second))?.secretCiphertext).toBe(rotatedSecret.ciphertext);
  });

  it("stops replay outside the bounded grace instead of extending an uncertain refresh", async () => {
    const first = await claim();
    await harness.queryRows(
      `update linear_credential_refresh_claims
      set first_dispatched_at = statement_timestamp() - interval '26 minutes',
          replay_expires_at = statement_timestamp() - interval '1 minute',
          claim_expires_at = statement_timestamp() - interval '2 minutes', updated_at = statement_timestamp()
      where owner_id = $1 and connection_id = $2`,
      [owner, connectionId]
    );
    expect(
      await createLinearCredentialRepository(harness.database).claimRefresh(owner, connectionId)
    ).toEqual({ kind: "recovery_required" });
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(owner, connectionId)
    ).toMatchObject({
      secretKeyVersion: "linear-erased-v1",
      grantRevision: 2,
      accessTokenExpiresAt: null,
      statusReason: "credential_replay_expired"
    });
    expect(await complete(first)).toBeNull();
    expect(
      await harness.queryRows("select * from linear_credential_refresh_claims where owner_id=$1", [
        owner
      ])
    ).toEqual([]);
  });

  it("rejects wrong owners, changed grants and credentials from a replaced authorization", async () => {
    const first = await claim();
    await expect(
      createLinearCredentialRepository(harness.database).claimRefresh(otherOwner, connectionId)
    ).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows(
      "update integration_connections set grant_revision = grant_revision + 1, secret_ciphertext = $3 where owner_id = $1 and id = $2",
      [owner, connectionId, "E".repeat(32)]
    );
    expect(await complete(first)).toBeNull();
    const fresh = await claim();
    expect(fresh.credentialDigest).not.toBe(first.credentialDigest);
    expect(fresh.connection.grantRevision).toBe(2);
  });

  it("fences revoked grants and disconnect, cascading only local refresh state", async () => {
    const first = await claim();
    await harness.queryRows(
      "update integration_connections set health = 'revoked' where owner_id = $1 and id = $2",
      [owner, connectionId]
    );
    expect(await complete(first)).toBeNull();
    expect(
      await createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
        claimToken: first.claimToken,
        credentialDigest: first.credentialDigest,
        reason: "transient"
      })
    ).toBe(false);
    expect(
      await createLinearCredentialRepository(harness.database).claimRefresh(owner, connectionId)
    ).toEqual({ kind: "recovery_required" });
    expect(
      await createLinearConnectionRepository(harness.database).purgeConnection(owner, connectionId)
    ).toBe(true);
    expect(
      await harness.queryRows(
        "select * from linear_credential_refresh_claims where owner_id = $1",
        [owner]
      )
    ).toEqual([]);
    await expect(complete(first)).rejects.toMatchObject({ code: "conflict" });
  });

  it("cannot mark a newer credential as revoked after an older refresh fails", async () => {
    const first = await claim();
    const repository = createLinearCredentialRepository(harness.database);
    await repository.releaseRefresh(owner, connectionId, first.claimToken);
    const second = await claim();
    await complete(second);
    expect(
      await repository.failRefresh(owner, connectionId, {
        claimToken: first.claimToken,
        credentialDigest: first.credentialDigest,
        reason: "invalid_grant"
      })
    ).toBe(false);
    expect(
      (await createLinearConnectionRepository(harness.database).getConnection(owner, connectionId))
        ?.health
    ).toBe("healthy");
  });

  it("fences an already-dispatched discovery worker after terminal credential loss", async () => {
    const connections = createLinearConnectionRepository(harness.database);
    const discovery = await connections.claimConnectionDiscovery(owner, connectionId, {
      expectedGrantRevision: 1
    });
    if (discovery.kind !== "claimed") throw new Error("Missing discovery claim.");
    const first = await claim();
    expect(
      await createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
        claimToken: first.claimToken,
        credentialDigest: first.credentialDigest,
        reason: "invalid_grant"
      })
    ).toBe(true);
    await expect(
      connections.completeConnectionDiscoveryClaim(owner, connectionId, {
        claimToken: discovery.claim.claimToken,
        expectedGrantRevision: 1,
        health: "healthy",
        state: null,
        statusReason: null,
        consecutiveFailures: 0,
        retryNotBefore: null
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await connections.getConnection(owner, connectionId)).toMatchObject({
      health: "reauthorization_required",
      state: "permission_required"
    });
  });

  it.each(["invalid_grant", "scope_mismatch"] as const)(
    "erases only the exact claimed credential after %s and retains reconnect context",
    async (reason) => {
      const administration = await seedScope();
      const connections = createLinearConnectionRepository(harness.database);
      const original = await connections.getConnection(owner, connectionId);
      const originalScope = await administration.getScope(owner, connectionId);
      const first = await claim();
      const credentials = createLinearCredentialRepository(harness.database);
      expect(
        await credentials.failRefresh(owner, connectionId, {
          claimToken: first.claimToken,
          credentialDigest: first.credentialDigest,
          reason
        })
      ).toBe(true);
      const current = await connections.getConnection(owner, connectionId);
      expect(current).toMatchObject({
        id: connectionId,
        providerSubjectId: original?.providerSubjectId,
        providerSubjectHash: original?.providerSubjectHash,
        providerAccountHash: original?.providerAccountHash,
        grantRevision: 2,
        grantedScopes: ["read"],
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        health: "reauthorization_required",
        state: "permission_required",
        retryNotBefore: null
      });
      expect(current?.secretKeyVersion).toBe("linear-erased-v1");
      expect(current?.secretCiphertext).not.toBe(secret.ciphertext);
      expect(current?.secretNonce).not.toBe(secret.nonce);
      expect(current?.secretAuthTag).not.toBe(secret.authTag);
      expect(await administration.getScope(owner, connectionId)).toMatchObject({
        version: originalScope?.version,
        selectedScope: originalScope?.selectedScope,
        workspaceId: originalScope?.workspaceId,
        viewerId: originalScope?.viewerId
      });
      expect(await credentials.claimRefresh(owner, connectionId)).toEqual({
        kind: "recovery_required"
      });
      expect(await complete(first)).toBeNull();
      expect(
        await harness.queryRows(
          "select connection_id from linear_credential_refresh_claims where owner_id=$1 and connection_id=$2",
          [owner, connectionId]
        )
      ).toEqual([]);
    }
  );

  it.each(["transient", "rate_limited"] as const)(
    "records %s backoff without losing the rotating token's replay deadline",
    async (reason) => {
      const first = await claim();
      const repository = createLinearCredentialRepository(harness.database);
      expect(
        await repository.failRefresh(owner, connectionId, {
          claimToken: first.claimToken,
          credentialDigest: first.credentialDigest,
          reason,
          retryAt: new Date(Date.now() + 300_000)
        })
      ).toBe(true);
      expect(await repository.claimRefresh(owner, connectionId)).toMatchObject({
        kind: "deferred"
      });
      const current = await createLinearConnectionRepository(harness.database).getConnection(
        owner,
        connectionId
      );
      expect(current).toMatchObject({
        health: "degraded",
        state: "stale",
        secretCiphertext: secret.ciphertext,
        secretNonce: secret.nonce,
        secretAuthTag: secret.authTag,
        secretKeyVersion: secret.keyVersion,
        grantRevision: first.connection.grantRevision,
        accessTokenExpiresAt: first.connection.accessTokenExpiresAt
      });
      await harness.queryRows(
        "update integration_connections set retry_not_before = null where owner_id = $1 and id = $2",
        [owner, connectionId]
      );
      const retry = await claim();
      expect(retry.replayExpiresAt).toEqual(first.replayExpiresAt);
      expect((await complete(retry))?.state).toBe("syncing");
    }
  );

  it.each(["wrong_claim", "wrong_digest", "expired_claim", "changed_grant", "changed_secret"])(
    "refuses terminal erasure for %s without a partial change",
    async (condition) => {
      const first = await claim();
      if (condition === "expired_claim")
        await harness.queryRows(
          "update linear_credential_refresh_claims set claim_expires_at=clock_timestamp()-interval '1 second' where owner_id=$1 and connection_id=$2",
          [owner, connectionId]
        );
      if (condition === "changed_grant")
        await harness.queryRows(
          "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1 and id=$2",
          [owner, connectionId]
        );
      if (condition === "changed_secret")
        await harness.queryRows(
          "update integration_connections set secret_ciphertext=$3 where owner_id=$1 and id=$2",
          [owner, connectionId, rotatedSecret.ciphertext]
        );
      const connections = createLinearConnectionRepository(harness.database);
      const before = await connections.getConnection(owner, connectionId);
      expect(
        await createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
          claimToken: condition === "wrong_claim" ? randomUUID() : first.claimToken,
          credentialDigest: condition === "wrong_digest" ? "0".repeat(64) : first.credentialDigest,
          reason: "invalid_grant"
        })
      ).toBe(false);
      expect(await connections.getConnection(owner, connectionId)).toEqual(before);
    }
  );

  it("keeps other owners, providers and independent account workers intact", async () => {
    const second = await seedIndependentAccount(owner, "linear");
    const foreign = await seedIndependentAccount(otherOwner, "linear");
    const azure = await seedIndependentAccount(owner, "azure_devops");
    const credentials = createLinearCredentialRepository(harness.database);
    const secondRefresh = await credentials.claimRefresh(owner, second.connection.id);
    const discovery = await second.repository.claimConnectionDiscovery(
      owner,
      second.connection.id,
      {
        expectedGrantRevision: 1
      }
    );
    expect(secondRefresh.kind).toBe("claimed");
    expect(discovery.kind).toBe("claimed");
    const secondBefore = await second.repository.getConnection(owner, second.connection.id);
    const first = await claim();
    const failure = {
      claimToken: first.claimToken,
      credentialDigest: first.credentialDigest,
      reason: "invalid_grant" as const
    };
    await expect(credentials.failRefresh(otherOwner, connectionId, failure)).rejects.toMatchObject({
      code: "conflict"
    });
    await expect(
      credentials.failRefresh(owner, azure.connection.id, failure)
    ).rejects.toMatchObject({
      code: "conflict"
    });
    expect(await credentials.failRefresh(owner, connectionId, failure)).toBe(true);
    for (const [ownerId, saved] of [
      [owner, second],
      [otherOwner, foreign],
      [owner, azure]
    ] as const)
      expect(await saved.repository.getConnection(ownerId, saved.connection.id)).toEqual(
        saved === second ? secondBefore : saved.connection
      );
    expect(
      await harness.queryRows(
        "select connection_id from linear_credential_refresh_claims where owner_id=$1",
        [owner]
      )
    ).toEqual([{ connection_id: second.connection.id }]);
    expect(
      await harness.queryRows(
        "select connection_id from integration_connection_discovery_claims where owner_id=$1",
        [owner]
      )
    ).toEqual([{ connection_id: second.connection.id }]);
  });

  it("rolls back erasure, authority and refresh cleanup if discovery cleanup fails", async () => {
    const connections = createLinearConnectionRepository(harness.database);
    await connections.claimConnectionDiscovery(owner, connectionId, { expectedGrantRevision: 1 });
    const first = await claim();
    const original = await connections.getConnection(owner, connectionId);
    const refreshRows = await harness.queryRows("select * from linear_credential_refresh_claims");
    const discoveryRows = await harness.queryRows(
      "select * from integration_connection_discovery_claims"
    );
    await harness.queryRows(
      "create function test_linear_erasure_failure() returns trigger language plpgsql as $$ begin raise exception 'synthetic cleanup failure'; end $$"
    );
    try {
      await harness.queryRows(
        "create trigger test_linear_erasure_failure before delete on integration_connection_discovery_claims for each row execute function test_linear_erasure_failure()"
      );
      await expect(
        createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
          claimToken: first.claimToken,
          credentialDigest: first.credentialDigest,
          reason: "invalid_grant"
        })
      ).rejects.toThrow();
      expect(await connections.getConnection(owner, connectionId)).toEqual(original);
      expect(await harness.queryRows("select * from linear_credential_refresh_claims")).toEqual(
        refreshRows
      );
      expect(
        await harness.queryRows("select * from integration_connection_discovery_claims")
      ).toEqual(discoveryRows);
    } finally {
      await harness.queryRows(
        "drop trigger if exists test_linear_erasure_failure on integration_connection_discovery_claims"
      );
      await harness.queryRows("drop function test_linear_erasure_failure()");
    }
  });

  it("keeps an owner deletion fence authoritative before terminal erasure", async () => {
    const first = await claim();
    const connections = createLinearConnectionRepository(harness.database);
    const original = await connections.getConnection(owner, connectionId);
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,$2,clock_timestamp()+interval '1 minute')",
      [owner, randomUUID()]
    );
    await expect(
      createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
        claimToken: first.claimToken,
        credentialDigest: first.credentialDigest,
        reason: "invalid_grant"
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await connections.getConnection(owner, connectionId)).toEqual(original);
  });

  it("reconnects the same identity with a new credential without recovering erased tokens", async () => {
    const administration = await seedScope();
    const scope = await administration.getScope(owner, connectionId);
    const connections = createLinearConnectionRepository(harness.database);
    const original = await connections.getConnection(owner, connectionId);
    if (!original || !scope) throw new Error("Missing synthetic context.");
    const first = await claim();
    await createLinearCredentialRepository(harness.database).failRefresh(owner, connectionId, {
      claimToken: first.claimToken,
      credentialDigest: first.credentialDigest,
      reason: "invalid_grant"
    });
    const subject = {
      hash: original.providerSubjectHash,
      keyVersion: original.providerSubjectKeyVersion
    };
    const account = {
      hash: original.providerAccountHash,
      keyVersion: original.providerAccountKeyVersion
    };
    const { connection } = await connections.confirmConnection(owner, {
      id: connectionId,
      provider: "linear",
      providerInstance: workspace,
      providerSubjectHash: subject.hash,
      providerSubjectKeyVersion: subject.keyVersion,
      providerSubjectCandidates: [subject],
      providerAccountHash: account.hash,
      providerAccountKeyVersion: account.keyVersion,
      providerAccountCandidates: [account],
      accountLabel: original.accountLabel,
      grantedScopes: ["read"],
      secret: rotatedSecret,
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      refreshTokenExpiresAt: null,
      reconnectConnectionId: connectionId,
      expectedGrantRevision: 2
    });
    expect(connection).toMatchObject({
      id: connectionId,
      providerSubjectId: original.providerSubjectId,
      secretCiphertext: rotatedSecret.ciphertext,
      secretKeyVersion: "v1",
      grantRevision: 3,
      health: "healthy"
    });
    expect(await administration.getScope(owner, connectionId)).toMatchObject({
      version: scope.version,
      selectedScope: scope.selectedScope,
      workspaceId: scope.workspaceId,
      viewerId: scope.viewerId
    });
    expect(await complete(first)).toBeNull();
  });

  it("rolls back OAuth confirmation when its retained workspace context conflicts", async () => {
    const repository = createLinearConnectionRepository(harness.database);
    const connection = await repository.getConnection(owner, connectionId);
    if (!connection) throw new Error("No connection");
    const transactionId = randomUUID();
    const session = { hash: hash("session"), keyVersion: "v1" };
    await repository.createOAuthTransaction(owner, {
      id: transactionId,
      provider: "linear",
      stateHash: hash("state"),
      sessionIdHash: session.hash,
      sessionIdKeyVersion: session.keyVersion,
      mode: "reconnect",
      authorizationIntent: "repair_permissions",
      expectedConnectionId: connectionId,
      payload: secret,
      expiresAt: new Date(Date.now() + 600_000)
    });
    await repository.consumeOAuthTransaction({
      ownerId: owner,
      stateHash: hash("state"),
      sessionIdCandidates: [session]
    });
    await harness.queryRows(
      `insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope)
      values ($1,$2,$3,$4,$5,'Synthetic','synthetic','{"teams":[]}'::jsonb)`,
      [owner, connectionId, connection.providerSubjectId, workspace, otherOwner]
    );
    await expect(
      createLinearAdministrationRepository(harness.database).finalizeOAuthConnection(
        owner,
        transactionId,
        {
          id: connectionId,
          provider: "linear",
          providerInstance: workspace,
          providerSubjectHash: connection.providerSubjectHash,
          providerSubjectKeyVersion: connection.providerSubjectKeyVersion,
          providerSubjectCandidates: [
            {
              hash: connection.providerSubjectHash,
              keyVersion: connection.providerSubjectKeyVersion
            }
          ],
          providerAccountHash: connection.providerAccountHash,
          providerAccountKeyVersion: connection.providerAccountKeyVersion,
          providerAccountCandidates: [
            {
              hash: connection.providerAccountHash,
              keyVersion: connection.providerAccountKeyVersion
            }
          ],
          accountLabel: "Reauthorized",
          grantedScopes: ["read"],
          secret: rotatedSecret,
          accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
          refreshTokenExpiresAt: null,
          reconnectConnectionId: connectionId,
          expectedGrantRevision: 1
        },
        {
          viewerId: owner,
          workspaceId: workspace,
          workspaceName: "Synthetic",
          workspaceUrlKey: "synthetic"
        }
      )
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await repository.getConnection(owner, connectionId)).toMatchObject({
      grantRevision: 1,
      secretCiphertext: secret.ciphertext
    });
    expect(
      await repository.getOAuthTransactionResult({
        ownerId: owner,
        stateHash: hash("state"),
        sessionIdCandidates: [session]
      })
    ).toBeNull();
  });

  it("commits the exact duplicate connection and workspace context together without changing a retained selection", async () => {
    const repository = createLinearConnectionRepository(harness.database);
    const connection = await repository.getConnection(owner, connectionId);
    if (!connection) throw new Error("No connection");
    const transactionId = randomUUID();
    const proposedConnectionId = randomUUID();
    const session = { hash: hash("duplicate-session"), keyVersion: "v1" };
    const stateHash = hash("duplicate-state");
    await repository.createOAuthTransaction(owner, {
      id: transactionId,
      provider: "linear",
      stateHash,
      sessionIdHash: session.hash,
      sessionIdKeyVersion: session.keyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      payload: secret,
      expiresAt: new Date(Date.now() + 600_000)
    });
    await repository.consumeOAuthTransaction({
      ownerId: owner,
      stateHash,
      sessionIdCandidates: [session]
    });
    const confirmation = {
      id: proposedConnectionId,
      provider: "linear",
      providerInstance: workspace,
      providerSubjectHash: connection.providerSubjectHash,
      providerSubjectKeyVersion: connection.providerSubjectKeyVersion,
      providerSubjectCandidates: [
        { hash: connection.providerSubjectHash, keyVersion: connection.providerSubjectKeyVersion }
      ],
      providerAccountHash: connection.providerAccountHash,
      providerAccountKeyVersion: connection.providerAccountKeyVersion,
      providerAccountCandidates: [
        { hash: connection.providerAccountHash, keyVersion: connection.providerAccountKeyVersion }
      ],
      accountLabel: "Duplicate",
      grantedScopes: ["read"],
      secret: rotatedSecret,
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      refreshTokenExpiresAt: null
    };
    const accountContext = {
      viewerId: owner,
      workspaceId: workspace,
      workspaceName: "Synthetic",
      workspaceUrlKey: "synthetic"
    };
    const administration = createLinearAdministrationRepository(harness.database);
    const result = await administration.finalizeOAuthConnection(
      owner,
      transactionId,
      confirmation,
      accountContext
    );
    expect(result).toMatchObject({
      outcome: "already_connected",
      resultingConnectionId: connectionId
    });
    expect(
      (await administration.accountContexts(owner))[0]?.linear_connection_scopes
    ).toMatchObject({ connectionId, workspaceId: workspace, selectedScope: { teams: [] } });
    expect(await repository.getConnection(owner, connectionId)).toMatchObject({
      secretCiphertext: secret.ciphertext,
      grantRevision: 1
    });
    await harness.queryRows(
      "update linear_connection_scopes set selected_scope = $3::jsonb, version = 2 where owner_id = $1 and connection_id = $2",
      [
        owner,
        connectionId,
        JSON.stringify({
          teams: [{ teamId: otherOwner, projectIds: null, includeUnprojected: true }]
        })
      ]
    );
    await administration.finalizeOAuthConnection(
      owner,
      transactionId,
      confirmation,
      accountContext
    );
    expect((await administration.accountContexts(owner))[0]?.linear_connection_scopes.version).toBe(
      2
    );
    await harness.queryRows(
      "update integration_oauth_transactions set created_at = statement_timestamp() - interval '11 minutes', expires_at = statement_timestamp() - interval '1 minute' where owner_id = $1 and id = $2",
      [owner, transactionId]
    );
    await expect(
      administration.finalizeOAuthConnection(owner, transactionId, confirmation, accountContext)
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await administration.accountContexts(otherOwner)).toEqual([]);
    await administration.purgeOwnerData(otherOwner);
    expect(await repository.getConnection(owner, connectionId)).not.toBeNull();
    await administration.purgeOwnerData(owner);
    expect(await repository.getConnection(owner, connectionId)).toBeNull();
    expect(
      await repository.getOAuthTransactionResult({
        ownerId: owner,
        stateHash,
        sessionIdCandidates: [session]
      })
    ).toBeNull();
  });
});
