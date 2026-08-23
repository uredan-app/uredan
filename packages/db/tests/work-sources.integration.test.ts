import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createProfileRepository,
  createTaskRepository,
  createWorkSourceRepository,
  integrationProviderSubjects
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "91000000-0000-4000-8000-000000000001";
const otherOwnerId = "91000000-0000-4000-8000-000000000002";
const connectionId = "92000000-0000-4000-8000-000000000001";
const taskId = "93000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-21T08:00:00.000Z");

let harness: PostgresTestHarness;

describePostgres("GitHub work-source persistence", () => {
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

  it("persists installations and their available work through the owner projection refresh", async () => {
    const repository = createWorkSourceRepository(harness.database);
    await repository.confirmConnection(
      ownerId,
      {
        connectionId,
        providerSubjectHash: "a".repeat(64),
        providerSubjectKeyVersion: "v1",
        displayLogin: "uredan-user",
        secret: {
          ciphertext: "A".repeat(32),
          nonce: "B".repeat(16),
          authTag: "C".repeat(22),
          keyVersion: "v1"
        },
        accessTokenExpiresAt: new Date("2026-08-22T08:00:00.000Z"),
        refreshTokenExpiresAt: new Date("2027-02-17T08:00:00.000Z")
      },
      now
    );

    const installationHash = "b".repeat(64);
    await repository.replaceInstallations(
      ownerId,
      connectionId,
      [
        {
          installationId: "155335442",
          installationHash,
          accountLabel: "uredan-app",
          repositorySelection: "selected",
          repositoryCount: 1
        }
      ],
      now
    );
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [
        {
          repositoryNodeId: "R_test",
          itemNodeId: "I_test_1",
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 363,
          itemKind: "pull_request",
          title: "Verify the GitHub work-source projection",
          lifecycleState: "open",
          externalUrl: "https://github.com/uredan-app/uredan/pull/363",
          providerUpdatedAt: new Date("2026-08-21T07:55:00.000Z"),
          relationship: "author"
        }
      ],
      now
    );

    await expect(repository.listInstallations(ownerId, connectionId)).resolves.toMatchObject([
      {
        installationHash,
        repositoryCount: 1,
        status: "healthy"
      }
    ]);
    const available = await repository.listAvailable(ownerId, { pageSize: 10 });
    expect(available).toMatchObject({
      nextCursor: null,
      items: [
        {
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 363,
          relationship: "author",
          accountLabels: ["uredan-app"],
          stale: false
        }
      ]
    });

    const itemId = available.items[0]?.id;
    expect(itemId).toBeDefined();
    await harness.queryRows(
      `insert into tasks (id, owner_id, title)
       values ($1::uuid, $2::uuid, 'Legacy GitHub task')`,
      [taskId, ownerId]
    );
    const [legacyLink] = await harness.queryRows<{
      directionPolicyVersion: string | null;
      providerInstance: string | null;
      providerResourceId: string | null;
      relationshipMode: string | null;
      resourceType: string | null;
      state: string | null;
    }>(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, repository_owner, repository_name,
         item_number, item_kind, lifecycle_state, relationship, title, external_url
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'uredan-app', 'uredan',
         363, 'pull_request', 'open', 'author',
         'Verify the GitHub work-source projection',
         'https://github.com/uredan-app/uredan/pull/363'
       )
       returning
         provider_instance as "providerInstance",
         resource_type as "resourceType",
         provider_resource_id as "providerResourceId",
         state,
         relationship_mode as "relationshipMode",
         direction_policy_version as "directionPolicyVersion"`,
      [ownerId, taskId, itemId ?? null]
    );

    expect(legacyLink).toEqual({
      providerInstance: null,
      resourceType: null,
      providerResourceId: null,
      state: null,
      relationshipMode: null,
      directionPolicyVersion: null
    });

    await expect(repository.listAvailable(ownerId, { pageSize: 10 })).resolves.toMatchObject({
      items: []
    });

    const repairedAt = new Date("2026-08-21T08:01:00.000Z");
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [
        {
          repositoryNodeId: "R_test",
          itemNodeId: "I_test_1",
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 363,
          itemKind: "pull_request",
          title: "Verify the GitHub work-source projection",
          lifecycleState: "open",
          externalUrl: "https://github.com/uredan-app/uredan/pull/363",
          providerUpdatedAt: new Date("2026-08-21T07:55:00.000Z"),
          relationship: "author"
        }
      ],
      repairedAt
    );
    const [repairedLink] = await harness.queryRows<{
      directionPolicyVersion: string | null;
      providerInstance: string | null;
      providerResourceId: string | null;
      relationshipMode: string | null;
      resourceType: string | null;
      state: string | null;
      version: number;
    }>(
      `select
         provider_instance as "providerInstance",
         resource_type as "resourceType",
         provider_resource_id as "providerResourceId",
         state,
         relationship_mode as "relationshipMode",
         direction_policy_version as "directionPolicyVersion",
         version
       from task_external_work_links
       where owner_id = $1::uuid and task_id = $2::uuid`,
      [ownerId, taskId]
    );
    expect(repairedLink).toEqual({
      providerInstance: "github.com",
      resourceType: "pull_request",
      providerResourceId: "I_test_1",
      state: "active",
      relationshipMode: "created_from",
      directionPolicyVersion: "github-read-only-v1",
      version: 2
    });

    await expect(
      createTaskRepository(harness.database).unlinkExternalWorkItem(ownerId, {
        taskId,
        expectedLinkVersion: repairedLink?.version ?? 0,
        idempotencyKey: "94000000-0000-4000-8000-000000000001"
      })
    ).resolves.toEqual({ taskId, itemId, unlinked: true });
    await expect(repository.listAvailable(ownerId, { pageSize: 10 })).resolves.toMatchObject({
      items: [expect.objectContaining({ id: itemId })]
    });
  });

  it("reuses a provider subject across a retained identity-key rotation", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const oldIdentity = { hash: "d".repeat(64), keyVersion: "old-v1" };
    const activeIdentity = { hash: "e".repeat(64), keyVersion: "active-v2" };
    const connectionInput = {
      connectionId,
      displayLogin: "uredan-user",
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      accessTokenExpiresAt: new Date("2026-08-22T08:00:00.000Z"),
      refreshTokenExpiresAt: new Date("2027-02-17T08:00:00.000Z")
    };

    await harness.queryRows(
      `insert into work_source_connections (
         id, owner_id, provider, provider_subject_hash, provider_subject_key_version,
         display_login, secret_ciphertext, secret_nonce, secret_auth_tag,
         secret_key_version, access_token_expires_at, refresh_token_expires_at,
         last_confirmed_at, connected_at, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, 'github', $3, $4, 'uredan-user', $5, $6, $7, 'v1',
         $8::timestamptz, $9::timestamptz, $10::timestamptz, $10::timestamptz,
         $10::timestamptz, $10::timestamptz
       )`,
      [
        connectionId,
        ownerId,
        oldIdentity.hash,
        oldIdentity.keyVersion,
        connectionInput.secret.ciphertext,
        connectionInput.secret.nonce,
        connectionInput.secret.authTag,
        connectionInput.accessTokenExpiresAt,
        connectionInput.refreshTokenExpiresAt,
        now
      ]
    );
    const original = await repository.getConnection(ownerId, connectionId);
    if (!original) throw new Error("The legacy GitHub connection was not saved.");
    expect(original).toMatchObject({
      id: connectionId,
      providerInstance: null,
      providerSubjectId: null,
      providerSubjectHash: oldIdentity.hash,
      providerSubjectKeyVersion: oldIdentity.keyVersion
    });
    await expect(
      harness.queryRows(`select id from integration_provider_subjects where owner_id = $1::uuid`, [
        ownerId
      ])
    ).resolves.toEqual([]);
    await expect(
      repository.getConnectionByProviderSubjectHashes([activeIdentity, oldIdentity])
    ).resolves.toMatchObject({
      id: original.id,
      providerSubjectKeyVersion: oldIdentity.keyVersion
    });
    await expect(
      repository.listRefreshTargetsByProviderSubjectHashes([activeIdentity, oldIdentity])
    ).resolves.toEqual([{ ownerId, connectionId }]);

    const oldInstallationHash = "1".repeat(64);
    const activeInstallationHash = "2".repeat(64);
    await repository.replaceInstallations(
      ownerId,
      connectionId,
      [
        {
          installationId: "155335442",
          installationHash: oldInstallationHash,
          accountLabel: "uredan-app",
          repositorySelection: "selected",
          repositoryCount: 1
        }
      ],
      now
    );
    await expect(repository.getInstallationHash(ownerId, connectionId, "155335442")).resolves.toBe(
      oldInstallationHash
    );
    await expect(
      repository.listRefreshTargetsByInstallationHashes([
        activeInstallationHash,
        oldInstallationHash
      ])
    ).resolves.toEqual([{ ownerId, connectionId }]);
    await expect(
      repository.listRefreshTargetsByInstallationIdentity({
        installationId: "155335442",
        installationHashes: [activeInstallationHash]
      })
    ).resolves.toEqual([{ ownerId, connectionId }]);

    const migrated = await repository.confirmConnection(
      ownerId,
      {
        ...connectionInput,
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity]
      },
      new Date("2026-08-21T08:02:00.000Z")
    );
    expect(migrated).toMatchObject({
      id: original.id,
      providerInstance: "github.com",
      providerSubjectHash: activeIdentity.hash,
      providerSubjectKeyVersion: activeIdentity.keyVersion
    });
    expect(migrated.providerSubjectId).toBeTruthy();
    await expect(
      repository.getConnectionByProviderSubjectHashes([activeIdentity, oldIdentity])
    ).resolves.toMatchObject({ id: original.id });
    await expect(
      repository.confirmConnection(otherOwnerId, {
        ...connectionInput,
        connectionId: "92000000-0000-4000-8000-000000000002",
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity]
      })
    ).rejects.toThrow("already connected to another Uredan account");

    await harness.queryRows(
      `delete from work_source_connections where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, connectionId]
    );
    await expect(
      repository.confirmConnection(ownerId, {
        ...connectionInput,
        requireExisting: true,
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity]
      })
    ).rejects.toThrow("The GitHub connection changed. Refresh and try again.");
    await expect(repository.getConnection(ownerId, connectionId)).resolves.toBeNull();
    const reclaimedConnectionId = "92000000-0000-4000-8000-000000000002";
    await expect(
      repository.confirmConnection(otherOwnerId, {
        ...connectionInput,
        connectionId: reclaimedConnectionId,
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: [activeIdentity, oldIdentity]
      })
    ).resolves.toMatchObject({ ownerId: otherOwnerId, id: reclaimedConnectionId });
    await expect(
      harness.queryRows(`select id from integration_provider_subjects where owner_id = $1::uuid`, [
        ownerId
      ])
    ).resolves.toEqual([]);
    await expect(repository.disconnect(otherOwnerId, reclaimedConnectionId)).resolves.toBe(true);
  });

  it("deduplicates provider subjects by provider instance across owners", async () => {
    const sharedIdentity = {
      provider: "github",
      providerInstance: "github.com",
      providerSubjectHash: "c".repeat(64),
      providerSubjectKeyVersion: "v1"
    };

    await harness.database.insert(integrationProviderSubjects).values({
      ownerId,
      ...sharedIdentity
    });
    await expect(
      harness.database.insert(integrationProviderSubjects).values({
        ownerId: otherOwnerId,
        ...sharedIdentity,
        providerInstance: "github.example.test"
      })
    ).resolves.toBeDefined();
    await expect(
      harness.database.insert(integrationProviderSubjects).values({
        ownerId: otherOwnerId,
        ...sharedIdentity
      })
    ).rejects.toMatchObject({
      cause: {
        code: "23505",
        constraint: "integration_provider_subjects_identity_unique"
      }
    });
  });
});
