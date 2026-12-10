import { createHash } from "node:crypto";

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

function sourceIdentityDigest(
  owner: string,
  resourceType: "issue" | "pull_request",
  providerResourceId: string
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        owner,
        "github",
        "github.com",
        resourceType,
        providerResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

async function settleWithin<T>(
  promise: Promise<T>,
  label: string,
  timeoutMilliseconds = 2_000
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`${label} did not settle within ${timeoutMilliseconds}ms.`));
        }, timeoutMilliseconds);
      })
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function waitUntilBlockedBy(
  blockerPid: number,
  label: string,
  timeoutMilliseconds = 2_000
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const [result] = await harness.queryRows<{ blocked: number }>(
      `select count(*)::integer as blocked
         from pg_stat_activity activity
        where activity.datname = current_database()
          and $1::integer = any(pg_blocking_pids(activity.pid))`,
      [blockerPid]
    );
    if ((result?.blocked ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${label} was not observed waiting for its blocker.`);
}

async function connectInstallation(
  repository: ReturnType<typeof createWorkSourceRepository>,
  owner: string,
  connection: string,
  installationHash: string,
  options: { providerSubjectHash?: string; installationId?: string } = {}
): Promise<void> {
  await repository.confirmConnection(
    owner,
    {
      connectionId: connection,
      providerSubjectHash: options.providerSubjectHash ?? "a".repeat(64),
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
  await repository.replaceInstallations(
    owner,
    connection,
    [
      {
        installationId: options.installationId ?? "155335442",
        installationHash,
        accountLabel: "uredan-app",
        repositorySelection: "selected",
        repositoryCount: 10
      }
    ],
    now
  );
}

async function insertExternalItem(input: {
  id: string;
  owner?: string;
  repositoryNodeId: string;
  itemNodeId: string;
  providerResourceId: string;
  providerUpdatedAt: Date;
  itemNumber: number;
  title: string;
}): Promise<void> {
  await harness.queryRows(
    `insert into external_work_items (
       id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
       repository_node_id, item_node_id, repository_owner, repository_name, item_number,
       item_kind, title, lifecycle_state, external_url, provider_updated_at,
       last_confirmed_at, stale
     ) values (
       $1::uuid, $2::uuid, 'github', 'github.com', 'issue', $5,
       $3, $4, 'uredan-app', 'uredan', $7::integer, 'issue', $8, 'open',
       'https://github.com/uredan-app/uredan/issues/' || $7::text,
       $6::timestamptz, $6::timestamptz, false
     )`,
    [
      input.id,
      input.owner ?? ownerId,
      input.repositoryNodeId,
      input.itemNodeId,
      input.providerResourceId,
      input.providerUpdatedAt,
      input.itemNumber,
      input.title
    ]
  );
}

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
      await createProfileRepository(harness.database).ensure({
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
          relationship: "author",
          sourceIdentityDigest: sourceIdentityDigest(ownerId, "pull_request", "I_test_1")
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
      facets: {
        organizations: ["uredan-app"],
        repositories: [
          { owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }
        ]
      },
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
      new Date("2026-08-21T08:00:30.000Z")
    );
    await expect(
      harness.queryRows(
        `select provider_instance, resource_type, provider_resource_id,
                source_identity_digest, state, version
           from task_external_work_links
          where owner_id = $1::uuid and task_id = $2::uuid`,
        [ownerId, taskId]
      )
    ).resolves.toEqual([
      {
        provider_instance: null,
        resource_type: null,
        provider_resource_id: null,
        source_identity_digest: null,
        state: null,
        version: 1
      }
    ]);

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
          title: "Refreshed GitHub work-source projection",
          lifecycleState: "open",
          externalUrl: "https://github.com/uredan-app/uredan/pull/363",
          providerUpdatedAt: new Date("2026-08-21T07:55:00.000Z"),
          relationship: "author",
          sourceIdentityDigest: sourceIdentityDigest(ownerId, "pull_request", "I_test_1")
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
      sourceIdentityDigest: string | null;
      state: string | null;
      title: string;
      version: number;
    }>(
      `select
         provider_instance as "providerInstance",
         resource_type as "resourceType",
         provider_resource_id as "providerResourceId",
         source_identity_digest as "sourceIdentityDigest",
         state,
         relationship_mode as "relationshipMode",
         direction_policy_version as "directionPolicyVersion",
         title,
         version
       from task_external_work_links
       where owner_id = $1::uuid and task_id = $2::uuid`,
      [ownerId, taskId]
    );
    expect(repairedLink).toEqual({
      providerInstance: "github.com",
      resourceType: "pull_request",
      providerResourceId: "I_test_1",
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "pull_request", "I_test_1"),
      state: "active",
      relationshipMode: "created_from",
      directionPolicyVersion: "github-read-only-v1",
      title: "Refreshed GitHub work-source projection",
      version: 2
    });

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
          title: "Refreshed GitHub work-source projection",
          lifecycleState: "open",
          externalUrl: "https://github.com/uredan-app/uredan/pull/363",
          providerUpdatedAt: new Date("2026-08-21T07:55:00.000Z"),
          relationship: "author",
          sourceIdentityDigest: sourceIdentityDigest(ownerId, "pull_request", "I_test_1")
        }
      ],
      new Date("2026-08-21T08:01:30.000Z")
    );
    await expect(
      harness.queryRows(
        `select version from task_external_work_links
          where owner_id = $1::uuid and task_id = $2::uuid`,
        [ownerId, taskId]
      )
    ).resolves.toEqual([{ version: 2 }]);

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

  it("deduplicates exact identities before pagination and excludes both sides of a legacy mismatch", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const duplicateOlderId = "95000000-0000-4000-8000-000000000101";
    const duplicateRepresentativeId = "95000000-0000-4000-8000-000000000102";
    const linkedItemId = "95000000-0000-4000-8000-000000000103";
    const finalItemId = "95000000-0000-4000-8000-000000000104";
    await insertExternalItem({
      id: duplicateOlderId,
      repositoryNodeId: "R_duplicate_old",
      itemNodeId: "I_duplicate_old",
      providerResourceId: "I_exact_duplicate",
      providerUpdatedAt: new Date("2026-08-21T09:00:00.000Z"),
      itemNumber: 101,
      title: "Older duplicate"
    });
    await insertExternalItem({
      id: duplicateRepresentativeId,
      repositoryNodeId: "R_duplicate_new",
      itemNodeId: "I_duplicate_new",
      providerResourceId: "I_exact_duplicate",
      providerUpdatedAt: new Date("2026-08-21T09:00:00.000Z"),
      itemNumber: 102,
      title: "Deterministic duplicate representative"
    });
    await insertExternalItem({
      id: linkedItemId,
      repositoryNodeId: "R_linked",
      itemNodeId: "I_linked",
      providerResourceId: "I_linked",
      providerUpdatedAt: new Date("2026-08-21T08:00:00.000Z"),
      itemNumber: 103,
      title: "Legacy linked identity"
    });
    await insertExternalItem({
      id: finalItemId,
      repositoryNodeId: "R_final",
      itemNodeId: "I_final",
      providerResourceId: "I_final",
      providerUpdatedAt: new Date("2026-08-21T07:00:00.000Z"),
      itemNumber: 104,
      title: "Final available identity"
    });
    await harness.queryRows(
      `insert into tasks (id, owner_id, title)
       values ($1::uuid, $2::uuid, 'Mismatched retained source')`,
      [taskId, ownerId]
    );
    await harness.queryRows(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, provider_instance, resource_type,
         provider_resource_id, repository_owner, repository_name, item_number,
         item_kind, lifecycle_state, relationship, title, external_url
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'github.com', 'issue',
         'I_exact_duplicate', 'uredan-app', 'uredan', 103, 'issue', 'open',
         'none', 'Mismatched retained source',
         'https://github.com/uredan-app/uredan/issues/103'
       )`,
      [ownerId, taskId, linkedItemId]
    );

    await expect(repository.listAvailable(ownerId, { pageSize: 10 })).resolves.toMatchObject({
      nextCursor: null,
      items: [{ id: finalItemId }]
    });

    await harness.queryRows(
      `update task_external_work_links
          set state = 'detached'
        where owner_id = $1::uuid and task_id = $2::uuid`,
      [ownerId, taskId]
    );
    const firstPage = await repository.listAvailable(ownerId, { pageSize: 1 });
    expect(firstPage.items.map(({ id }) => id)).toEqual([duplicateRepresentativeId]);
    expect(firstPage.nextCursor).toBeTruthy();
    const secondPage = await repository.listAvailable(ownerId, {
      pageSize: 1,
      cursor: firstPage.nextCursor ?? undefined
    });
    expect(secondPage.items.map(({ id }) => id)).toEqual([linkedItemId]);
    expect(secondPage.nextCursor).toBeTruthy();
    const thirdPage = await repository.listAvailable(ownerId, {
      pageSize: 1,
      cursor: secondPage.nextCursor ?? undefined
    });
    expect(thirdPage.items.map(({ id }) => id)).toEqual([finalItemId]);
    expect(thirdPage.nextCursor).toBeNull();
  });

  it("ranks an exact identity before public filters and aggregates its current observations", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const firstInstallationHash = "4".repeat(64);
    const secondInstallationHash = "5".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, firstInstallationHash);
    await repository.replaceInstallations(
      ownerId,
      connectionId,
      [
        {
          installationId: "155335442",
          installationHash: firstInstallationHash,
          accountLabel: "account-a",
          repositorySelection: "selected",
          repositoryCount: 1
        },
        {
          installationId: "155335443",
          installationHash: secondInstallationHash,
          accountLabel: "account-b",
          repositorySelection: "selected",
          repositoryCount: 1
        }
      ],
      now
    );
    const olderId = "95000000-0000-4000-8000-000000000151";
    const representativeId = "95000000-0000-4000-8000-000000000152";
    await insertExternalItem({
      id: olderId,
      repositoryNodeId: "R_filter_old",
      itemNodeId: "I_filter_old",
      providerResourceId: "I_filter_shared",
      providerUpdatedAt: new Date("2026-08-21T09:00:00.000Z"),
      itemNumber: 151,
      title: "Outdated open duplicate"
    });
    await insertExternalItem({
      id: representativeId,
      repositoryNodeId: "R_filter_new",
      itemNodeId: "I_filter_new",
      providerResourceId: "I_filter_shared",
      providerUpdatedAt: new Date("2026-08-21T10:00:00.000Z"),
      itemNumber: 152,
      title: "Authoritative closed duplicate"
    });
    await harness.queryRows(
      `update external_work_items
          set repository_owner = 'new-owner', repository_name = 'new-repository',
              lifecycle_state = 'closed',
              external_url = 'https://github.com/new-owner/new-repository/issues/152'
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, representativeId]
    );
    await harness.queryRows(
      `insert into external_work_item_observations (
         owner_id, item_id, connection_id, installation_hash, relationship,
         last_confirmed_at, stale, created_at, updated_at
       ) values
         ($1::uuid, $2::uuid, $4::uuid, $5, 'assigned', $6::timestamptz,
          false, $6::timestamptz, $6::timestamptz),
         ($1::uuid, $3::uuid, $4::uuid, $7, 'review_requested', $6::timestamptz,
          false, $6::timestamptz, $6::timestamptz)`,
      [
        ownerId,
        olderId,
        representativeId,
        connectionId,
        firstInstallationHash,
        now,
        secondInstallationHash
      ]
    );

    await expect(repository.listAvailable(ownerId, { pageSize: 10 })).resolves.toMatchObject({
      items: []
    });
    await expect(
      repository.listAvailable(ownerId, {
        pageSize: 10,
        lifecycleState: "closed",
        sourceContainer: "uredan-app/uredan"
      })
    ).resolves.toMatchObject({ items: [] });
    await expect(
      repository.listAvailable(ownerId, {
        pageSize: 10,
        lifecycleState: "closed",
        relationship: "assigned"
      })
    ).resolves.toMatchObject({ items: [] });
    await expect(
      repository.listAvailable(ownerId, {
        pageSize: 10,
        lifecycleState: "closed",
        sourceOrganization: "new-owner",
        sourceContainer: "new-owner/new-repository",
        connectionId,
        updatedAfter: "2026-08-21T09:30:00.000Z"
      })
    ).resolves.toMatchObject({
      items: [
        expect.objectContaining({
          id: representativeId,
          relationship: "review_requested",
          accountLabels: ["account-a", "account-b"]
        })
      ]
    });
    await expect(
      repository.listAvailable(ownerId, {
        pageSize: 10,
        lifecycleState: "closed",
        sourceOrganization: "new-owner",
        updatedAfter: "2026-08-21T10:00:01.000Z"
      })
    ).resolves.toMatchObject({ items: [] });
  });

  it("reuses the canonical item across container metadata changes and rejects an invalid digest", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "6".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const retainedItemId = "95000000-0000-4000-8000-000000000201";
    await insertExternalItem({
      id: retainedItemId,
      repositoryNodeId: "R_before_transfer",
      itemNodeId: "I_transfer",
      providerResourceId: "I_transfer",
      providerUpdatedAt: new Date("2026-08-21T07:00:00.000Z"),
      itemNumber: 201,
      title: "Before transfer"
    });
    await harness.queryRows(
      `update external_work_items
          set provider_instance = null, resource_type = null, provider_resource_id = null
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, retainedItemId]
    );
    const observation = {
      repositoryNodeId: "R_after_transfer",
      itemNodeId: "I_transfer",
      repositoryOwner: "uredan-next",
      repositoryName: "uredan",
      itemNumber: 201,
      itemKind: "issue" as const,
      title: "After transfer",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-next/uredan/issues/201",
      providerUpdatedAt: new Date("2026-08-21T08:00:00.000Z"),
      relationship: "assigned" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_transfer")
    };
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [observation],
      now
    );
    await expect(
      harness.queryRows(
        `select id, repository_node_id as "repositoryNodeId",
                repository_owner as "repositoryOwner", title
           from external_work_items where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([
      {
        id: retainedItemId,
        repositoryNodeId: "R_before_transfer",
        repositoryOwner: "uredan-next",
        title: "After transfer"
      }
    ]);

    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [
        {
          ...observation,
          repositoryNodeId: "R_stale_container",
          repositoryOwner: "stale-owner",
          itemNumber: 999,
          title: "Stale provider snapshot",
          lifecycleState: "closed",
          externalUrl: "https://github.com/stale-owner/uredan/issues/999",
          providerUpdatedAt: new Date("2026-08-21T07:00:00.000Z")
        }
      ],
      new Date("2026-08-21T08:00:30.000Z")
    );
    await expect(
      harness.queryRows(
        `select repository_node_id as "repositoryNodeId",
                repository_owner as "repositoryOwner", item_number as "itemNumber",
                title, lifecycle_state as "lifecycleState", external_url as "externalUrl",
                provider_updated_at as "providerUpdatedAt"
           from external_work_items where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, retainedItemId]
      )
    ).resolves.toEqual([
      {
        repositoryNodeId: "R_before_transfer",
        repositoryOwner: "uredan-next",
        itemNumber: 201,
        title: "After transfer",
        lifecycleState: "open",
        externalUrl: "https://github.com/uredan-next/uredan/issues/201",
        providerUpdatedAt: new Date("2026-08-21T08:00:00.000Z")
      }
    ]);

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [
          {
            ...observation,
            title: "Earlier duplicate page",
            providerUpdatedAt: new Date("2026-08-21T07:59:00.000Z")
          },
          observation
        ],
        new Date("2026-08-21T08:01:00.000Z")
      )
    ).resolves.toBeUndefined();

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [
          {
            ...observation,
            itemKind: "pull_request",
            externalUrl: "https://github.com/uredan-next/uredan/pull/201",
            sourceIdentityDigest: sourceIdentityDigest(ownerId, "pull_request", "I_transfer")
          }
        ],
        new Date("2026-08-21T08:01:15.000Z")
      )
    ).rejects.toMatchObject({
      name: "WorkSourceConflictError",
      reason: "source_identity_mismatch",
      message: "Provider-confirmed source identity conflicts with retained data."
    });

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [{ ...observation, sourceIdentityDigest: "0".repeat(64) }],
        new Date("2026-08-21T08:01:30.000Z")
      )
    ).rejects.toMatchObject({
      name: "WorkSourceConflictError",
      reason: "source_identity_invalid",
      message: "Provider-confirmed source identity conflicts with retained data."
    });

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [{ ...observation, sourceIdentityDigest: "A".repeat(64) }],
        new Date("2026-08-21T08:02:00.000Z")
      )
    ).rejects.toMatchObject({
      name: "WorkSourceConflictError",
      reason: "source_identity_invalid",
      message: "Provider-confirmed source identity conflicts with retained data."
    });
  });

  it("checks digest collisions in detached history without repairing detached links", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "7".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const observedItemId = "95000000-0000-4000-8000-000000000301";
    const historyItemId = "95000000-0000-4000-8000-000000000302";
    const historyTaskId = "93000000-0000-4000-8000-000000000302";
    await insertExternalItem({
      id: observedItemId,
      repositoryNodeId: "R_observed",
      itemNodeId: "I_observed",
      providerResourceId: "I_observed",
      providerUpdatedAt: now,
      itemNumber: 301,
      title: "Observed identity"
    });
    await insertExternalItem({
      id: historyItemId,
      repositoryNodeId: "R_history",
      itemNodeId: "I_history",
      providerResourceId: "I_history",
      providerUpdatedAt: now,
      itemNumber: 302,
      title: "Detached identity"
    });
    await harness.queryRows(
      `insert into tasks (id, owner_id, title)
       values ($1::uuid, $2::uuid, 'Detached identity')`,
      [historyTaskId, ownerId]
    );
    await harness.queryRows(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, provider_instance, resource_type,
         provider_resource_id, source_identity_digest, repository_owner,
         repository_name, item_number, item_kind, lifecycle_state, relationship,
         title, external_url, state
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'github.com', 'issue',
         'I_history', $4, 'uredan-app', 'uredan', 302, 'issue', 'open', 'none',
         'Detached identity', 'https://github.com/uredan-app/uredan/issues/302',
         'detached'
       )`,
      [ownerId, historyTaskId, historyItemId, sourceIdentityDigest(ownerId, "issue", "I_observed")]
    );

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [
          {
            repositoryNodeId: "R_observed",
            itemNodeId: "I_observed",
            repositoryOwner: "uredan-app",
            repositoryName: "uredan",
            itemNumber: 301,
            itemKind: "issue",
            title: "Observed identity",
            lifecycleState: "open",
            externalUrl: "https://github.com/uredan-app/uredan/issues/301",
            providerUpdatedAt: now,
            relationship: "none",
            sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_observed")
          }
        ],
        now
      )
    ).rejects.toMatchObject({
      name: "WorkSourceConflictError",
      reason: "source_identity_digest_collision",
      message: "A source identity digest collision requires repair."
    });
    await expect(
      harness.queryRows(
        `select provider_resource_id as "providerResourceId", source_identity_digest as "digest",
                state, version
           from task_external_work_links where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([
      {
        providerResourceId: "I_history",
        digest: sourceIdentityDigest(ownerId, "issue", "I_observed"),
        state: "detached",
        version: 1
      }
    ]);
  });

  it("retains stale items referenced by detached history during maintenance", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const itemId = "95000000-0000-4000-8000-000000000401";
    const historyTaskId = "93000000-0000-4000-8000-000000000401";
    await insertExternalItem({
      id: itemId,
      repositoryNodeId: "R_retained_history",
      itemNodeId: "I_retained_history",
      providerResourceId: "I_retained_history",
      providerUpdatedAt: new Date("2026-08-01T08:00:00.000Z"),
      itemNumber: 401,
      title: "Retained detached history"
    });
    await harness.queryRows(
      `update external_work_items
          set last_confirmed_at = '2026-08-01T08:00:00.000Z'::timestamptz, stale = true
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, itemId]
    );
    await harness.queryRows(
      `insert into tasks (id, owner_id, title)
       values ($1::uuid, $2::uuid, 'Retained detached history')`,
      [historyTaskId, ownerId]
    );
    await harness.queryRows(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, provider_instance, resource_type,
         provider_resource_id, source_identity_digest, repository_owner,
         repository_name, item_number, item_kind, lifecycle_state, relationship,
         title, external_url, state
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'github.com', 'issue',
         'I_retained_history', $4, 'uredan-app', 'uredan', 401, 'issue', 'closed',
         'none', 'Retained detached history',
         'https://github.com/uredan-app/uredan/issues/401', 'detached'
       )`,
      [ownerId, historyTaskId, itemId, sourceIdentityDigest(ownerId, "issue", "I_retained_history")]
    );

    await expect(repository.maintenance(now)).resolves.toMatchObject({ expiredUnlinkedItems: 0 });
    await harness.queryRows(
      `delete from task_external_work_links
        where owner_id = $1::uuid and task_id = $2::uuid`,
      [ownerId, historyTaskId]
    );
    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(
        `select id from external_work_items
          where owner_id = $1::uuid and id = $2::uuid
          for update`,
        [ownerId, itemId]
      );
      await expect(repository.maintenance(now)).resolves.toMatchObject({
        expiredUnlinkedItems: 0
      });
      await blocker.queryRows("commit");
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
    }
    await expect(repository.maintenance(now)).resolves.toMatchObject({ expiredUnlinkedItems: 1 });
  });

  it("returns bounded historical repair candidates only for repositories still in the installation", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "8".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [
        {
          repositoryNodeId: "R_closed_repair",
          itemNodeId: "I_closed_repair",
          repositoryOwner: "uredan-app",
          repositoryName: "uredan",
          itemNumber: 451,
          itemKind: "issue",
          title: "Closed retained link",
          lifecycleState: "closed",
          externalUrl: "https://github.com/uredan-app/uredan/issues/451",
          providerUpdatedAt: now,
          relationship: "author",
          sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_closed_repair")
        }
      ],
      now
    );
    const [item] = await harness.queryRows<{ id: string }>(
      `select id from external_work_items
        where owner_id = $1::uuid and item_node_id = 'I_closed_repair'`,
      [ownerId]
    );
    if (!item) throw new Error("The retained repair item was not created.");
    await harness.queryRows(
      `insert into tasks (id, owner_id, title) values ($1::uuid, $2::uuid, 'Closed retained link')`,
      [taskId, ownerId]
    );
    await harness.queryRows(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, repository_owner, repository_name,
         item_number, item_kind, lifecycle_state, relationship, title, external_url, stale
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'uredan-app', 'uredan', 451,
         'issue', 'closed', 'author', 'Closed retained link',
         'https://github.com/uredan-app/uredan/issues/451', false
       )`,
      [ownerId, taskId, item.id]
    );
    await harness.queryRows(
      `update external_work_item_observations
          set stale = true
        where owner_id = $1::uuid and item_id = $2::uuid`,
      [ownerId, item.id]
    );
    await expect(
      repository.listInstallationLinkRepairCandidates(ownerId, connectionId, installationHash, {
        limit: 10,
        repositoryNodeIds: ["R_closed_repair"]
      })
    ).resolves.toEqual([
      {
        itemId: item.id,
        repositoryNodeId: "R_closed_repair",
        itemNodeId: "I_closed_repair",
        itemKind: "issue",
        itemNumber: 451
      }
    ]);
    await insertExternalItem({
      id: "95000000-0000-4000-8000-000000000452",
      repositoryNodeId: "R_closed_repair_current",
      itemNodeId: "I_closed_repair",
      providerResourceId: "I_closed_repair",
      providerUpdatedAt: new Date("2026-08-21T08:01:00.000Z"),
      itemNumber: 452,
      title: "Closed retained link after transfer"
    });
    await expect(
      repository.listInstallationLinkRepairCandidates(ownerId, connectionId, installationHash, {
        limit: 10,
        repositoryNodeIds: ["R_closed_repair_current"]
      })
    ).resolves.toEqual([]);
    await expect(
      repository.listInstallationLinkRepairCandidates(ownerId, connectionId, installationHash, {
        limit: 10,
        repositoryNodeIds: ["R_no_longer_accessible"]
      })
    ).resolves.toEqual([]);
  });

  it("rotates an unavailable repair attempt behind a later candidate", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "e".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [1, 2].map((value) => ({
        repositoryNodeId: `R_repair_rotation_${value}`,
        itemNodeId: `I_repair_rotation_${value}`,
        repositoryOwner: "uredan-app",
        repositoryName: "uredan",
        itemNumber: 460 + value,
        itemKind: "issue" as const,
        title: `Unavailable repair candidate ${value}`,
        lifecycleState: "closed" as const,
        externalUrl: `https://github.com/uredan-app/uredan/issues/${460 + value}`,
        providerUpdatedAt: now,
        relationship: "author" as const,
        sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", `I_repair_rotation_${value}`)
      })),
      now
    );
    const items = await harness.queryRows<{
      id: string;
      itemNodeId: string;
      itemNumber: number;
    }>(
      `select id, item_node_id as "itemNodeId", item_number as "itemNumber"
         from external_work_items
        where owner_id = $1::uuid and item_node_id like 'I_repair_rotation_%'
        order by id`,
      [ownerId]
    );
    expect(items).toHaveLength(2);
    for (const [index, item] of items.entries()) {
      const linkedTaskId = `93000000-0000-4000-8000-${String(460 + index).padStart(12, "0")}`;
      await harness.queryRows(
        `insert into tasks (id, owner_id, title)
         values ($1::uuid, $2::uuid, $3)`,
        [linkedTaskId, ownerId, `Unavailable repair candidate ${index + 1}`]
      );
      await harness.queryRows(
        `insert into task_external_work_links (
           owner_id, task_id, item_id, provider, repository_owner, repository_name,
           item_number, item_kind, lifecycle_state, relationship, title, external_url
         ) values (
           $1::uuid, $2::uuid, $3::uuid, 'github', 'uredan-app', 'uredan',
           $4::integer, 'issue', 'closed', 'author', $5,
           'https://github.com/uredan-app/uredan/issues/' || $4::text
         )`,
        [ownerId, linkedTaskId, item.id, item.itemNumber, `Unavailable ${item.itemNodeId}`]
      );
    }

    const repositoryNodeIds = ["R_repair_rotation_1", "R_repair_rotation_2"];
    const firstCandidates = await repository.listInstallationLinkRepairCandidates(
      ownerId,
      connectionId,
      installationHash,
      { limit: 1, repositoryNodeIds }
    );
    expect(firstCandidates).toHaveLength(1);
    const firstCandidate = firstCandidates[0];
    if (!firstCandidate) throw new Error("The first repair candidate was not returned.");

    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [],
      new Date("2026-08-21T08:01:00.000Z"),
      [firstCandidate.itemId]
    );

    const laterCandidates = await repository.listInstallationLinkRepairCandidates(
      ownerId,
      connectionId,
      installationHash,
      { limit: 1, repositoryNodeIds }
    );
    expect(laterCandidates).toHaveLength(1);
    expect(laterCandidates[0]?.itemId).not.toBe(firstCandidate.itemId);
    await expect(
      harness.queryRows(
        `select identity_repair_attempted_at is not null as attempted
           from external_work_items
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, firstCandidate.itemId]
      )
    ).resolves.toEqual([{ attempted: true }]);
    await expect(
      harness.queryRows(
        `select identity_repair_attempted_at is not null as attempted
           from external_work_items
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, laterCandidates[0]?.itemId ?? null]
      )
    ).resolves.toEqual([{ attempted: false }]);
  });

  it("drains stale unlinked items in bounded maintenance batches", async () => {
    const repository = createWorkSourceRepository(harness.database);
    await harness.queryRows(
      `insert into external_work_items (
         id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
         repository_node_id, item_node_id, repository_owner, repository_name, item_number,
         item_kind, title, lifecycle_state, external_url, provider_updated_at,
         last_confirmed_at, stale
       )
       select ('96000000-0000-4000-8000-' || lpad(value::text, 12, '0'))::uuid,
              $1::uuid, 'github', 'github.com', 'issue', 'I_cleanup_' || value::text,
              'R_cleanup_' || value::text, 'I_cleanup_' || value::text,
              'uredan-app', 'uredan', value, 'issue', 'Cleanup ' || value::text,
              'closed', 'https://github.com/uredan-app/uredan/issues/' || value::text,
              '2026-08-01T08:00:00.000Z'::timestamptz,
              '2026-08-01T08:00:00.000Z'::timestamptz, true
         from generate_series(1, 501) value`,
      [ownerId]
    );

    await expect(repository.maintenance(now)).resolves.toMatchObject({
      expiredUnlinkedItems: 500
    });
    await expect(repository.maintenance(now)).resolves.toMatchObject({
      expiredUnlinkedItems: 1
    });
  });

  it("fails projection contention without waiting into a mixed-version deadlock", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "9".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const itemId = "95000000-0000-4000-8000-000000000499";
    await insertExternalItem({
      id: itemId,
      repositoryNodeId: "R_projection_contention",
      itemNodeId: "I_projection_contention",
      providerResourceId: "I_projection_contention",
      providerUpdatedAt: now,
      itemNumber: 499,
      title: "Projection contention"
    });
    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(
        `select id from external_work_items
          where owner_id = $1::uuid and id = $2::uuid
          for update`,
        [ownerId, itemId]
      );

      await expect(
        repository.replaceInstallations(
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
          new Date("2026-08-21T08:02:00.000Z")
        )
      ).rejects.toMatchObject({
        name: "WorkSourceConflictError",
        reason: "conflict",
        message: "Another work-source update is already in progress."
      });
      await blocker.queryRows("commit");
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
    }

    await expect(
      repository.replaceInstallations(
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
        new Date("2026-08-21T08:03:00.000Z")
      )
    ).resolves.toBeUndefined();
  });

  it("preserves legacy observation-before-item locking across a two-session refresh", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "e".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const originalObservation = {
      repositoryNodeId: "R_legacy_refresh_order",
      itemNodeId: "I_legacy_refresh_order",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 500,
      itemKind: "issue" as const,
      title: "Before legacy refresh ordering",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-app/uredan/issues/500",
      providerUpdatedAt: now,
      relationship: "none" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_legacy_refresh_order")
    };
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      [originalObservation],
      now
    );
    const [item] = await harness.queryRows<{ id: string }>(
      `select id from external_work_items
        where owner_id = $1::uuid and item_node_id = $2`,
      [ownerId, originalObservation.itemNodeId]
    );
    if (!item) throw new Error("The retained work item was not seeded.");

    const legacyWriter = await harness.connect();
    let operation: Promise<void> | undefined;
    try {
      await legacyWriter.queryRows("begin");
      const [legacySession] = await legacyWriter.queryRows<{ pid: number }>(
        `select pg_backend_pid()::integer as pid`
      );
      if (!legacySession) throw new Error("The legacy writer session was not identified.");
      await legacyWriter.queryRows(
        `update external_work_item_observations
            set updated_at = updated_at
          where owner_id = $1::uuid and item_id = $2::uuid
            and connection_id = $3::uuid and installation_hash = $4`,
        [ownerId, item.id, connectionId, installationHash]
      );

      operation = repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [
          {
            ...originalObservation,
            title: "After legacy refresh ordering",
            providerUpdatedAt: new Date("2026-08-21T08:04:00.000Z")
          }
        ],
        new Date("2026-08-21T08:04:00.000Z")
      );
      await waitUntilBlockedBy(legacySession.pid, "new refresh observation update");

      await expect(
        legacyWriter.queryRows(
          `select id from external_work_items
            where owner_id = $1::uuid and id = $2::uuid
            for update nowait`,
          [ownerId, item.id]
        )
      ).resolves.toEqual([{ id: item.id }]);

      await legacyWriter.queryRows("commit");
      await expect(settleWithin(operation, "legacy/new refresh ordering", 4_000)).resolves.toBe(
        undefined
      );
    } finally {
      await legacyWriter.queryRows("rollback").catch(() => undefined);
      await operation?.catch(() => undefined);
      await legacyWriter.close();
    }

    await expect(
      harness.queryRows(
        `select title from external_work_items
          where owner_id = $1::uuid and id = $2::uuid`,
        [ownerId, item.id]
      )
    ).resolves.toEqual([{ title: "After legacy refresh ordering" }]);
  });

  it("fails fast at the refresh gate, rolls back, and succeeds on retry", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "a".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const observation = {
      repositoryNodeId: "R_refresh_gate",
      itemNodeId: "I_refresh_gate",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 501,
      itemKind: "issue" as const,
      title: "Refresh gate contention",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-app/uredan/issues/501",
      providerUpdatedAt: now,
      relationship: "assigned" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_refresh_gate")
    };
    const blocker = await harness.connect();
    let operation: Promise<void> | undefined;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(`select pg_advisory_xact_lock(hashtextextended($1::text, 31))`, [
        ownerId
      ]);
      operation = repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:04:00.000Z")
      );
      await expect(settleWithin(operation, "refresh-gate contention")).rejects.toMatchObject({
        name: "WorkSourceConflictError",
        reason: "conflict",
        message: "Another work-source update is already in progress."
      });
      await expect(
        harness.queryRows(
          `select count(*)::integer as count
             from external_work_items
            where owner_id = $1::uuid and item_node_id = 'I_refresh_gate'`,
          [ownerId]
        )
      ).resolves.toEqual([{ count: 0 }]);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await operation?.catch(() => undefined);
      await blocker.close();
    }

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:05:00.000Z")
      )
    ).resolves.toBeUndefined();
    await expect(
      harness.queryRows(
        `select item.title,
                (select count(*)::integer
                   from external_work_item_observations observation
                  where observation.owner_id = item.owner_id
                    and observation.item_id = item.id) as "observationCount"
           from external_work_items item
          where item.owner_id = $1::uuid and item.item_node_id = 'I_refresh_gate'`,
        [ownerId]
      )
    ).resolves.toEqual([{ title: "Refresh gate contention", observationCount: 1 }]);
  });

  it("fails fast when a retained item is held, preserves it, and succeeds on retry", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "b".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const retainedItemId = "95000000-0000-4000-8000-000000000502";
    await insertExternalItem({
      id: retainedItemId,
      repositoryNodeId: "R_retained_lock",
      itemNodeId: "I_retained_lock",
      providerResourceId: "I_retained_lock",
      providerUpdatedAt: new Date("2026-08-21T07:00:00.000Z"),
      itemNumber: 502,
      title: "Before retained-item contention"
    });
    const observation = {
      repositoryNodeId: "R_retained_lock",
      itemNodeId: "I_retained_lock",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 502,
      itemKind: "issue" as const,
      title: "After retained-item contention",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-app/uredan/issues/502",
      providerUpdatedAt: now,
      relationship: "author" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_retained_lock")
    };
    const blocker = await harness.connect();
    let operation: Promise<void> | undefined;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(
        `select id from external_work_items
          where owner_id = $1::uuid and id = $2::uuid
          for update`,
        [ownerId, retainedItemId]
      );
      operation = repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:04:00.000Z")
      );
      await expect(settleWithin(operation, "retained-item contention")).rejects.toMatchObject({
        name: "WorkSourceConflictError",
        reason: "conflict",
        message: "Another work-source update is already in progress."
      });
      await expect(
        harness.queryRows(
          `select item.title,
                  (select count(*)::integer
                     from external_work_item_observations observation
                    where observation.owner_id = item.owner_id
                      and observation.item_id = item.id) as "observationCount"
             from external_work_items item
            where item.owner_id = $1::uuid and item.id = $2::uuid`,
          [ownerId, retainedItemId]
        )
      ).resolves.toEqual([{ title: "Before retained-item contention", observationCount: 0 }]);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await operation?.catch(() => undefined);
      await blocker.close();
    }

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:05:00.000Z")
      )
    ).resolves.toBeUndefined();
    await expect(
      harness.queryRows(
        `select item.title,
                (select count(*)::integer
                   from external_work_item_observations observation
                  where observation.owner_id = item.owner_id
                    and observation.item_id = item.id) as "observationCount"
           from external_work_items item
          where item.owner_id = $1::uuid and item.id = $2::uuid`,
        [ownerId, retainedItemId]
      )
    ).resolves.toEqual([{ title: "After retained-item contention", observationCount: 1 }]);
  });

  it("rolls back quickly under task-owner advisory contention and succeeds on retry", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "c".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const observation = {
      repositoryNodeId: "R_task_owner_lock",
      itemNodeId: "I_task_owner_lock",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 503,
      itemKind: "issue" as const,
      title: "Task-owner advisory contention",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-app/uredan/issues/503",
      providerUpdatedAt: now,
      relationship: "review_requested" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_task_owner_lock")
    };
    const blocker = await harness.connect();
    let operation: Promise<void> | undefined;
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(`select pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        ownerId
      ]);
      operation = repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:04:00.000Z")
      );
      await expect(settleWithin(operation, "task-owner advisory contention")).rejects.toMatchObject(
        {
          name: "WorkSourceConflictError",
          reason: "conflict",
          message: "Another work-source update is already in progress."
        }
      );
      await expect(
        harness.queryRows(
          `select count(*)::integer as count
             from external_work_items
            where owner_id = $1::uuid and item_node_id = 'I_task_owner_lock'`,
          [ownerId]
        )
      ).resolves.toEqual([{ count: 0 }]);
      await expect(
        harness.queryRows(
          `select count(*)::integer as count
             from external_work_item_observations
            where owner_id = $1::uuid`,
          [ownerId]
        )
      ).resolves.toEqual([{ count: 0 }]);
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await operation?.catch(() => undefined);
      await blocker.close();
    }

    await expect(
      repository.replaceInstallationItems(
        ownerId,
        connectionId,
        installationHash,
        [observation],
        new Date("2026-08-21T08:05:00.000Z")
      )
    ).resolves.toBeUndefined();
  });

  it("persists 251 observations exactly once across every bounded write chunk", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "d".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const observations = Array.from({ length: 251 }, (_unused, index) => {
      const itemNumber = 1_000 + index;
      const itemNodeId = `I_chunk_${String(index + 1).padStart(4, "0")}`;
      return {
        repositoryNodeId: `R_chunk_${String(index + 1).padStart(4, "0")}`,
        itemNodeId,
        repositoryOwner: "uredan-app",
        repositoryName: "uredan",
        itemNumber,
        itemKind: "issue" as const,
        title: `Chunked observation ${index + 1}`,
        lifecycleState: "open" as const,
        externalUrl: `https://github.com/uredan-app/uredan/issues/${itemNumber}`,
        providerUpdatedAt: new Date(now.getTime() + index),
        relationship: "none" as const,
        sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", itemNodeId)
      };
    });

    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      observations,
      new Date("2026-08-21T08:04:00.000Z")
    );
    await repository.replaceInstallationItems(
      ownerId,
      connectionId,
      installationHash,
      observations,
      new Date("2026-08-21T08:05:00.000Z")
    );

    await expect(
      harness.queryRows(
        `select count(*)::integer as "itemCount",
                count(distinct provider_resource_id)::integer as "identityCount"
           from external_work_items
          where owner_id = $1::uuid and provider_resource_id like 'I_chunk_%'`,
        [ownerId]
      )
    ).resolves.toEqual([{ itemCount: 251, identityCount: 251 }]);
    await expect(
      harness.queryRows(
        `select count(*)::integer as "observationCount",
                count(distinct item_id)::integer as "observedItemCount",
                count(*) filter (where stale)::integer as "staleCount"
           from external_work_item_observations
          where owner_id = $1::uuid
            and connection_id = $2::uuid
            and installation_hash = $3`,
        [ownerId, connectionId, installationHash]
      )
    ).resolves.toEqual([{ observationCount: 251, observedItemCount: 251, staleCount: 0 }]);
  }, 30_000);

  it("keeps unchanged rows on an exact replay and advances confirmation on a fresh snapshot", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "b".repeat(64);
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    const item = {
      repositoryNodeId: "R_replay",
      itemNodeId: "I_replay",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 23,
      itemKind: "issue" as const,
      title: "Test refresh",
      lifecycleState: "open" as const,
      externalUrl: "https://github.com/uredan-app/uredan/issues/23",
      providerUpdatedAt: now,
      relationship: "none" as const,
      sourceIdentityDigest: sourceIdentityDigest(ownerId, "issue", "I_replay")
    };
    const replace = (at: Date, items: readonly (typeof item)[]) =>
      repository.replaceInstallationItems(ownerId, connectionId, installationHash, items, at);
    const rows = () =>
      harness.queryRows(
        `select item.ctid::text as item_row, observation.ctid::text as observation_row,
              item.last_confirmed_at as item_confirmation,
              observation.last_confirmed_at as observation_confirmation,
              item.updated_at as item_updated_at, observation.updated_at as observation_updated_at,
              item.stale as item_stale, observation.stale as observation_stale
         from external_work_items item
         join external_work_item_observations observation
           on observation.owner_id = item.owner_id and observation.item_id = item.id
        where item.owner_id = $1::uuid and observation.connection_id = $2::uuid
          and observation.installation_hash = $3`,
        [ownerId, connectionId, installationHash]
      );

    await replace(now, [item]);
    const initial = await rows();
    await replace(now, [item]);
    await expect(rows()).resolves.toEqual(initial);

    const refreshedAt = new Date(now.getTime() + 300_000);
    await replace(refreshedAt, [item]);
    await expect(rows()).resolves.toMatchObject([
      {
        item_confirmation: refreshedAt,
        observation_confirmation: refreshedAt,
        item_updated_at: now,
        observation_updated_at: now,
        item_stale: false,
        observation_stale: false
      }
    ]);

    await replace(refreshedAt, []);
    const absent = await rows();
    expect(absent).toMatchObject([
      {
        item_confirmation: refreshedAt,
        observation_confirmation: refreshedAt,
        item_stale: true,
        observation_stale: true
      }
    ]);
    await replace(new Date(refreshedAt.getTime() + 300_000), []);
    await expect(rows()).resolves.toEqual(absent);

    await repository.replaceInstallations(ownerId, connectionId, [], refreshedAt);
    await expect(replace(refreshedAt, [item])).rejects.toThrow(
      "installation is no longer available"
    );
    await expect(rows()).resolves.toEqual(absent);
  });

  it("coalesces durable delivery hints, preserves concurrent work, and recovers claims", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const installationHash = "b".repeat(64);
    const unrelated = "92000000-0000-4000-8000-000000000002";
    await connectInstallation(repository, ownerId, connectionId, installationHash);
    await connectInstallation(repository, otherOwnerId, unrelated, "c".repeat(64), {
      providerSubjectHash: "d".repeat(64),
      installationId: "42"
    });
    const target = { ownerId, connectionId };
    const queue = (delivery: string, at: Date, urgent = false) =>
      repository.recordWebhookDelivery(
        {
          deliveryHash: delivery.repeat(64),
          event: urgent ? "installation" : "issues",
          action: urgent ? "deleted" : "edited",
          outcome: "accepted",
          target: {
            kind: "installation",
            installationId: "155335442",
            installationHashes: [installationHash]
          },
          urgent
        },
        at
      );
    const markers = () =>
      harness.queryRows(
        "select owner_id, webhook_refresh_requested_at as requested_at, webhook_refresh_urgent as urgent from work_source_connections order by owner_id"
      );
    const minute = (count: number) => new Date(now.getTime() + count * 60_000);

    await expect(queue("1", now)).resolves.toEqual({
      recorded: true,
      queued: true,
      urgentTargets: []
    });
    await expect(queue("1", minute(1))).resolves.toEqual({
      recorded: false,
      queued: false,
      urgentTargets: []
    });
    await expect(queue("2", minute(1))).resolves.toEqual({
      recorded: true,
      queued: false,
      urgentTargets: []
    });
    await expect(markers()).resolves.toEqual([
      { owner_id: ownerId, requested_at: now, urgent: false },
      { owner_id: otherOwnerId, requested_at: null, urgent: null }
    ]);
    await expect(repository.claimUrgentWebhookRefreshTarget(target, minute(1))).resolves.toBe(
      false
    );
    await expect(
      repository.claimScheduledRefreshTargets({ now: minute(1), limit: 1 })
    ).resolves.toEqual([target]);

    await expect(queue("3", minute(2), true)).resolves.toEqual({
      recorded: true,
      queued: true,
      urgentTargets: [target]
    });
    await expect(queue("4", minute(3), true)).resolves.toEqual({
      recorded: true,
      queued: false,
      urgentTargets: []
    });
    await expect(repository.claimUrgentWebhookRefreshTarget(target, minute(3))).resolves.toBe(
      false
    );
    await expect(markers()).resolves.toMatchObject([{ requested_at: minute(2), urgent: true }, {}]);

    await repository.markConnectionStatus(
      ownerId,
      connectionId,
      "stale",
      "rate_limited",
      minute(3),
      {
        consecutiveFailures: 1,
        notBefore: minute(5)
      }
    );
    await expect(repository.claimUrgentWebhookRefreshTarget(target, minute(4))).resolves.toBe(
      false
    );
    await expect(repository.claimUrgentWebhookRefreshTarget(target, minute(5))).resolves.toBe(true);
    await expect(markers()).resolves.toMatchObject([{ requested_at: null, urgent: null }, {}]);

    await expect(repository.claimScheduledRefreshTargets({ now: minute(9) })).resolves.toEqual([
      { ownerId: otherOwnerId, connectionId: unrelated }
    ]);
    await expect(repository.claimScheduledRefreshTargets({ now: minute(10) })).resolves.toEqual([
      target
    ]);
  });

  it("uses the same retry and abandoned-claim eligibility to decide whether to sleep", async () => {
    const repository = createWorkSourceRepository(harness.database);
    await connectInstallation(repository, ownerId, connectionId, "b".repeat(64));
    const minute = (count: number) => new Date(now.getTime() + count * 60_000);
    await repository.markConnectionStatus(ownerId, connectionId, "stale", "rate_limited", now, {
      consecutiveFailures: 1,
      notBefore: minute(5)
    });
    await expect(repository.hasScheduledRefreshDueBy(minute(4))).resolves.toBe(false);
    await expect(repository.hasScheduledRefreshDueBy(minute(5))).resolves.toBe(true);
    await expect(repository.claimScheduledRefreshTargets({ now: minute(5) })).resolves.toEqual([
      { ownerId, connectionId }
    ]);
    await expect(repository.hasScheduledRefreshDueBy(minute(9))).resolves.toBe(false);
    await expect(repository.hasScheduledRefreshDueBy(minute(10))).resolves.toBe(true);
  });

  it("claims at most one scheduled connection per owner", async () => {
    const repository = createWorkSourceRepository(harness.database);
    const secondConnectionId = "92000000-0000-4000-8000-000000000002";
    const otherOwnerConnectionId = "92000000-0000-4000-8000-000000000003";
    const confirm = async (owner: string, id: string, identityHash: string, login: string) => {
      await repository.confirmConnection(
        owner,
        {
          connectionId: id,
          providerSubjectHash: identityHash,
          providerSubjectKeyVersion: "v1",
          displayLogin: login,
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
    };
    await confirm(ownerId, connectionId, "1".repeat(64), "owner-account-a");
    await confirm(ownerId, secondConnectionId, "2".repeat(64), "owner-account-b");
    await confirm(otherOwnerId, otherOwnerConnectionId, "3".repeat(64), "other-owner-account");

    const claimed = await repository.claimScheduledRefreshTargets({
      now: new Date("2026-08-21T08:05:00.000Z"),
      limit: 10,
      leaseMilliseconds: 30_000
    });

    expect(claimed).toHaveLength(2);
    expect(new Set(claimed.map(({ ownerId: claimedOwnerId }) => claimedOwnerId))).toEqual(
      new Set([ownerId, otherOwnerId])
    );
    expect(
      claimed.filter(({ ownerId: claimedOwnerId }) => claimedOwnerId === ownerId)
    ).toHaveLength(1);
    expect(claimed).toContainEqual({ ownerId, connectionId });
    expect(claimed).toContainEqual({ ownerId: otherOwnerId, connectionId: otherOwnerConnectionId });
    await expect(
      harness.queryRows(
        `select id, status
           from work_source_connections
          where owner_id = $1::uuid
          order by id`,
        [ownerId]
      )
    ).resolves.toEqual([
      { id: connectionId, status: "syncing" },
      { id: secondConnectionId, status: "healthy" }
    ]);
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

  it("leaves every public table empty after the harness reset, webhook deliveries included", async () => {
    // Deliveries reference no owner, so only an explicit truncate clears them; a row left
    // behind made the next run's first delivery look like a duplicate.
    await createWorkSourceRepository(harness.database).recordWebhookDelivery(
      {
        deliveryHash: "f".repeat(64),
        event: "issues",
        action: "edited",
        outcome: "ignored",
        urgent: false
      },
      now
    );
    await expect(
      harness.queryRows("select count(*)::int as count from github_webhook_deliveries")
    ).resolves.toEqual([{ count: 1 }]);

    await harness.reset();

    const tables = await harness.queryRows<{ name: string }>(
      `select table_name as name
       from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'
       order by table_name`
    );
    expect(tables.length).toBeGreaterThan(50);
    const nonEmpty: string[] = [];
    for (const { name } of tables) {
      const [row] = await harness.queryRows<{ found: boolean }>(
        `select exists (select 1 from "${name}") as found`
      );
      if (row?.found) nonEmpty.push(name);
    }
    expect(nonEmpty).toEqual([]);
  });
});
