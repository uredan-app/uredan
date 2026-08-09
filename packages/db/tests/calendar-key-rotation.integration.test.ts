import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  CalendarConnectionOwnershipConflictError,
  CalendarProviderSubjectQuarantinedError,
  createCalendarIntegrationRepository,
  createCalendarKeyRotationRepository,
  createProfileRepository
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "a1000000-0000-4000-8000-000000000001";
const otherOwnerId = "a1000000-0000-4000-8000-000000000002";
const connectionId = "a2000000-0000-4000-8000-000000000001";
const oauthTransactionId = "a3000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");
const oldIdentity = { hash: "a".repeat(64), keyVersion: "sha256-cs1uhCLEB_ttCYaQ" };
const activeIdentity = { hash: "b".repeat(64), keyVersion: "sha256-dYd7tB05O1-4RVzm" };
const oldSecret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "sha256-cs1uhCLEB_ttCYaQ"
};
const activeSecret = {
  ciphertext: "D".repeat(32),
  nonce: "E".repeat(16),
  authTag: "F".repeat(22),
  keyVersion: "sha256-dYd7tB05O1-4RVzm"
};

let harness: PostgresTestHarness;

describePostgres("calendar key rotation persistence", () => {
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

  it("matches every retained identity key and atomically migrates one canonical connection", async () => {
    const repository = createCalendarIntegrationRepository(harness.database);
    await repository.confirmConnection(ownerId, {
      id: connectionId,
      provider: "google",
      providerSubjectHash: oldIdentity.hash,
      providerSubjectKeyVersion: oldIdentity.keyVersion,
      providerSubjectCandidates: [oldIdentity],
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret: oldSecret,
      now
    });

    await expect(
      repository.findConnectionBySubjectHashes([activeIdentity, oldIdentity])
    ).resolves.toMatchObject({
      id: connectionId,
      providerSubjectKeyVersion: oldIdentity.keyVersion
    });

    const migrated = await repository.confirmConnection(ownerId, {
      id: "a2000000-0000-4000-8000-000000000002",
      provider: "google",
      providerSubjectHash: activeIdentity.hash,
      providerSubjectKeyVersion: activeIdentity.keyVersion,
      providerSubjectCandidates: [activeIdentity, oldIdentity],
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret: activeSecret,
      now: new Date(now.getTime() + 1_000)
    });
    expect(migrated).toMatchObject({
      replayed: true,
      connection: {
        id: connectionId,
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion
      }
    });
    await expect(repository.findConnectionBySubjectHashes([oldIdentity])).resolves.toBeNull();
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(1);
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: "a2000000-0000-4000-8000-000000000003",
        provider: "google",
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [oldIdentity, activeIdentity],
        accountLabel: "other@example.com",
        grantedScopes: ["openid", "email"],
        secret: activeSecret,
        now: new Date(now.getTime() + 2_000)
      })
    ).rejects.toBeInstanceOf(CalendarConnectionOwnershipConflictError);
  });

  it("serializes old-active and new-active callbacks across owners without creating duplicates", async () => {
    const repository = createCalendarIntegrationRepository(harness.database);
    const results = await Promise.allSettled([
      repository.confirmConnection(ownerId, {
        id: connectionId,
        provider: "google",
        providerSubjectHash: oldIdentity.hash,
        providerSubjectKeyVersion: oldIdentity.keyVersion,
        providerSubjectCandidates: [oldIdentity, activeIdentity],
        accountLabel: "personal@example.com",
        grantedScopes: ["openid", "email"],
        secret: oldSecret,
        now
      }),
      repository.confirmConnection(otherOwnerId, {
        id: "a2000000-0000-4000-8000-000000000004",
        provider: "google",
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity],
        accountLabel: "work@example.com",
        grantedScopes: ["openid", "email"],
        secret: activeSecret,
        now
      })
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejection = results.find((result) => result.status === "rejected");
    expect(rejection).toMatchObject({
      status: "rejected",
      reason: expect.any(CalendarConnectionOwnershipConflictError)
    });
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(
      results[0]?.status === "fulfilled" ? 1 : 0
    );
    await expect(repository.listConnections(otherOwnerId)).resolves.toHaveLength(
      results[1]?.status === "fulfilled" ? 1 : 0
    );
  });

  it("accepts an old OAuth session binding and blocks a new hash through its old quarantine", async () => {
    const repository = createCalendarIntegrationRepository(harness.database);
    await repository.confirmConnection(ownerId, {
      id: connectionId,
      provider: "google",
      providerSubjectHash: oldIdentity.hash,
      providerSubjectKeyVersion: oldIdentity.keyVersion,
      providerSubjectCandidates: [oldIdentity],
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret: oldSecret,
      now
    });
    await repository.createOAuthTransaction(ownerId, {
      id: oauthTransactionId,
      provider: "google",
      stateHash: "c".repeat(64),
      sessionIdHash: "d".repeat(64),
      sessionIdKeyVersion: oldIdentity.keyVersion,
      mode: "reconnect",
      expectedConnectionId: connectionId,
      expectedSubjectHash: oldIdentity.hash,
      expectedSubjectKeyVersion: oldIdentity.keyVersion,
      payload: oldSecret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: "c".repeat(64),
        ownerId,
        sessionIdentities: [
          { hash: "e".repeat(64), keyVersion: activeIdentity.keyVersion },
          { hash: "d".repeat(64), keyVersion: oldIdentity.keyVersion }
        ],
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ sessionIdKeyVersion: oldIdentity.keyVersion });

    await expect(
      repository.quarantineConnectionSubject(ownerId, connectionId, now)
    ).resolves.toMatchObject({ providerSubjectKeyVersion: oldIdentity.keyVersion });
    await expect(
      repository.confirmConnection(ownerId, {
        id: connectionId,
        provider: "google",
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity],
        accountLabel: "personal@example.com",
        grantedScopes: ["openid", "email"],
        secret: activeSecret,
        reconnectConnectionId: connectionId,
        now: new Date(now.getTime() + 2_000)
      })
    ).rejects.toBeInstanceOf(CalendarProviderSubjectQuarantinedError);
  });

  it("rewraps exact owner-scoped envelopes with compare-and-swap and reports retirement inventory", async () => {
    const integrationRepository = createCalendarIntegrationRepository(harness.database);
    const rotationRepository = createCalendarKeyRotationRepository(harness.database);
    await integrationRepository.confirmConnection(ownerId, {
      id: connectionId,
      provider: "google",
      providerSubjectHash: oldIdentity.hash,
      providerSubjectKeyVersion: oldIdentity.keyVersion,
      providerSubjectCandidates: [oldIdentity],
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret: oldSecret,
      now
    });
    await integrationRepository.createOAuthTransaction(ownerId, {
      id: oauthTransactionId,
      provider: "google",
      stateHash: "c".repeat(64),
      sessionIdHash: "d".repeat(64),
      sessionIdKeyVersion: oldIdentity.keyVersion,
      mode: "connect",
      payload: oldSecret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });

    await expect(rotationRepository.keyRotationInventory(now)).resolves.toMatchObject({
      credentialConnections: [{ keyVersion: oldSecret.keyVersion, count: 1 }],
      credentialOAuthTransactions: [{ keyVersion: oldSecret.keyVersion, count: 1 }],
      identityConnections: [{ keyVersion: oldIdentity.keyVersion, count: 1 }],
      identityOAuthSessions: [{ keyVersion: oldIdentity.keyVersion, count: 1 }]
    });
    const candidates = await rotationRepository.listCredentialRotationCandidates({
      historicalKeyVersions: [oldSecret.keyVersion],
      limit: 10,
      now
    });
    expect(candidates.map(({ kind }) => kind)).toEqual(["connection", "oauth_transaction"]);
    for (const candidate of candidates) {
      await expect(
        rotationRepository.replaceCredentialRotationCandidate({
          candidate,
          replacement: activeSecret,
          now: new Date(now.getTime() + 1_000)
        })
      ).resolves.toBe(true);
      await expect(
        rotationRepository.replaceCredentialRotationCandidate({
          candidate,
          replacement: activeSecret,
          now: new Date(now.getTime() + 2_000)
        })
      ).resolves.toBe(false);
    }
    await expect(
      rotationRepository.listCredentialRotationCandidates({
        historicalKeyVersions: [oldSecret.keyVersion],
        limit: 10,
        now: new Date(now.getTime() + 3_000)
      })
    ).resolves.toEqual([]);
    await expect(
      rotationRepository.keyRotationInventory(new Date(now.getTime() + 3_000))
    ).resolves.toMatchObject({
      credentialConnections: [{ keyVersion: activeSecret.keyVersion, count: 1 }],
      credentialOAuthTransactions: [{ keyVersion: activeSecret.keyVersion, count: 1 }]
    });
  });
});
