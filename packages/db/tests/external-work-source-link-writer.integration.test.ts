import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createProfileRepository,
  createTaskRepository,
  TaskConflictError,
  type ExternalWorkSourceIdentityDigestInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "a1000000-0000-4000-8000-000000000001";
const firstItemId = "a2000000-0000-4000-8000-000000000001";
const secondItemId = "a2000000-0000-4000-8000-000000000002";
const firstTaskId = "a3000000-0000-4000-8000-000000000001";
const firstMutationId = "a4000000-0000-4000-8000-000000000001";
const secondMutationId = "a4000000-0000-4000-8000-000000000002";
const now = new Date("2026-08-24T10:00:00.000Z");

let harness: PostgresTestHarness;

function sourceIdentityDigest(input: ExternalWorkSourceIdentityDigestInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        input.ownerId,
        input.identity.provider,
        input.identity.providerInstanceId,
        input.identity.resourceType,
        input.identity.immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

async function seedItem(
  itemId: string,
  input: Readonly<{
    repositoryNodeId: string;
    itemNodeId: string;
    providerResourceId?: string | null;
    itemNumber: number;
  }>
): Promise<void> {
  await harness.queryRows(
    `insert into external_work_items (
       id, owner_id, provider, provider_instance, resource_type, provider_resource_id,
       repository_node_id, item_node_id, repository_owner, repository_name,
       item_number, item_kind, title, lifecycle_state, external_url,
       provider_updated_at, last_confirmed_at, stale, created_at, updated_at
     ) values (
       $1::uuid, $2::uuid, 'github', 'github.com', 'issue', $3,
       $4, $5, 'uredan-app', 'uredan', $6, 'issue', $7, 'open', $8,
       $9::timestamptz, $9::timestamptz, false, $9::timestamptz, $9::timestamptz
     )`,
    [
      itemId,
      ownerId,
      input.providerResourceId === undefined ? input.itemNodeId : input.providerResourceId,
      input.repositoryNodeId,
      input.itemNodeId,
      input.itemNumber,
      `GitHub issue ${input.itemNumber}`,
      `https://github.com/uredan-app/uredan/issues/${input.itemNumber}`,
      now
    ]
  );
}

function createInput(itemId: string, idempotencyKey: string) {
  return {
    itemId,
    idempotencyKey,
    title: "Create the linked Uredan task",
    plannedDate: null,
    backlogWeekStart: null,
    listId: null,
    labelIds: []
  };
}

async function seedDetachedLink(itemId: string, sourceIdentityDigest: string): Promise<void> {
  await harness.queryRows(
    `insert into tasks (id, owner_id, title, created_at, updated_at)
     values ($1::uuid, $2::uuid, 'Detached linked task', $3::timestamptz, $3::timestamptz)`,
    [firstTaskId, ownerId, now]
  );
  await harness.queryRows(
    `insert into task_external_work_links (
       owner_id, task_id, item_id, provider, provider_instance, resource_type,
       provider_resource_id, source_identity_digest, repository_owner, repository_name,
       item_number, item_kind, lifecycle_state, relationship, title, external_url,
       stale, state, relationship_mode, direction_policy_version, created_at, updated_at
     ) values (
       $1::uuid, $2::uuid, $3::uuid, 'github', 'github.com', 'issue',
       'I_writer_detached_shared', $4, 'uredan-app', 'uredan', 509, 'issue',
       'open', 'none', 'Detached linked task',
       'https://github.com/uredan-app/uredan/issues/509', false, 'detached',
       'created_from', 'github-read-only-v1', $5::timestamptz, $5::timestamptz
     )`,
    [ownerId, firstTaskId, itemId, sourceIdentityDigest, now]
  );
}

describePostgres("external-work source-link writer compatibility", () => {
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
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensureWithTrial({ userId: ownerId, now });
  });

  it("dual-writes the exact canonical identity and injected digest, then replays the receipt", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_1",
      itemNodeId: "I_writer_1",
      itemNumber: 501
    });
    const createDigest = vi.fn(sourceIdentityDigest);
    const input = createInput(firstItemId, firstMutationId);
    const created = await createTaskRepository(harness.database, {
      createSourceIdentityDigest: createDigest
    }).createFromExternalWorkItem(ownerId, input);

    expect(created).toMatchObject({ itemId: firstItemId, result: "created" });
    expect(createDigest).toHaveBeenCalledExactlyOnceWith({
      ownerId,
      identity: {
        provider: "github",
        providerInstanceId: "github.com",
        resourceType: "issue",
        immutableResourceId: "I_writer_1"
      }
    });
    const expectedDigest = sourceIdentityDigest({
      ownerId,
      identity: {
        provider: "github",
        providerInstanceId: "github.com",
        resourceType: "issue",
        immutableResourceId: "I_writer_1"
      }
    });
    await expect(
      harness.queryRows<{
        provider: string;
        providerInstance: string | null;
        resourceType: string | null;
        providerResourceId: string | null;
        sourceIdentityDigest: string | null;
      }>(
        `select provider, provider_instance as "providerInstance", resource_type as "resourceType",
                provider_resource_id as "providerResourceId",
                source_identity_digest as "sourceIdentityDigest"
         from task_external_work_links
         where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([
      {
        provider: "github",
        providerInstance: "github.com",
        resourceType: "issue",
        providerResourceId: "I_writer_1",
        sourceIdentityDigest: expectedDigest
      }
    ]);

    await harness.queryRows(
      `update external_work_items set stale = true where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, firstItemId]
    );
    await expect(
      createTaskRepository(harness.database).createFromExternalWorkItem(ownerId, input)
    ).resolves.toEqual(created);
    await expect(
      harness.queryRows<{ count: number }>(
        `select count(*)::int as count from tasks where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([{ count: 1 }]);
  });

  it.each([
    {
      label: "the trusted digester is absent",
      dependency: undefined
    },
    {
      label: "the trusted digester returns a malformed digest",
      dependency: { createSourceIdentityDigest: () => "not-a-digest" }
    },
    {
      label: "the trusted digester rejects the canonical identity",
      dependency: {
        createSourceIdentityDigest: () => {
          throw new Error("provider detail that must not escape");
        }
      }
    }
  ])("fails closed with a static error when $label", async ({ dependency }) => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_2",
      itemNodeId: "I_writer_2",
      itemNumber: 502
    });
    const repository = createTaskRepository(harness.database, dependency);

    await expect(
      repository.createFromExternalWorkItem(ownerId, createInput(firstItemId, firstMutationId))
    ).rejects.toEqual(
      new TaskConflictError("The external work item identity could not be verified.")
    );
    await expect(
      harness.queryRows<{ count: number }>(
        `select count(*)::int as count from tasks where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([{ count: 0 }]);
  });

  it("rejects a canonical identity that disagrees with the retained GitHub identity", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_mismatch",
      itemNodeId: "I_writer_mismatch",
      providerResourceId: "I_disagrees_with_legacy",
      itemNumber: 508
    });

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(firstItemId, firstMutationId))
    ).rejects.toEqual(
      new TaskConflictError("The external work item identity could not be verified.")
    );
  });

  it("deduplicates two legacy item rows that carry the same exact provider identity", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_3a",
      itemNodeId: "I_exact_shared",
      itemNumber: 503
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_3b",
      itemNodeId: "I_exact_shared",
      itemNumber: 504
    });
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: sourceIdentityDigest
    });
    const created = await repository.createFromExternalWorkItem(
      ownerId,
      createInput(firstItemId, firstMutationId)
    );

    await expect(
      repository.createFromExternalWorkItem(ownerId, createInput(secondItemId, secondMutationId))
    ).resolves.toEqual({ ...created, result: "already_linked" });
    await expect(
      harness.queryRows<{ links: number; tasks: number }>(
        `select
           (select count(*)::int from task_external_work_links where owner_id = $1::uuid) as links,
           (select count(*)::int from tasks where owner_id = $1::uuid) as tasks`,
        [ownerId]
      )
    ).resolves.toEqual([{ links: 1, tasks: 1 }]);
  });

  it("deduplicates a duplicate physical row against an unrepaired legacy link", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_legacy_duplicate_a",
      itemNodeId: "I_writer_legacy_duplicate",
      itemNumber: 513
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_legacy_duplicate_b",
      itemNodeId: "I_writer_legacy_duplicate",
      itemNumber: 514
    });
    await harness.queryRows(
      `insert into tasks (id, owner_id, title, created_at, updated_at)
       values ($1::uuid, $2::uuid, 'Existing legacy duplicate', $3::timestamptz, $3::timestamptz)`,
      [firstTaskId, ownerId, now]
    );
    const [legacyLink] = await harness.queryRows<{ id: string }>(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, repository_owner, repository_name,
         item_number, item_kind, lifecycle_state, relationship, title, external_url,
         stale, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'uredan-app', 'uredan', 513,
         'issue', 'open', 'none', 'Existing legacy duplicate',
         'https://github.com/uredan-app/uredan/issues/513', false,
         $4::timestamptz, $4::timestamptz
       ) returning id`,
      [ownerId, firstTaskId, firstItemId, now]
    );
    if (!legacyLink) throw new Error("The legacy duplicate link was not created.");

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(secondItemId, firstMutationId))
    ).resolves.toEqual({
      taskId: firstTaskId,
      itemId: firstItemId,
      linkId: legacyLink.id,
      result: "already_linked"
    });
    await expect(
      harness.queryRows<{ links: number; tasks: number }>(
        `select
           (select count(*)::int from task_external_work_links where owner_id = $1::uuid) as links,
           (select count(*)::int from tasks where owner_id = $1::uuid) as tasks`,
        [ownerId]
      )
    ).resolves.toEqual([{ links: 1, tasks: 1 }]);
  });

  it("retains the legacy item-id dedupe path for an unrepaired link", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_4",
      itemNodeId: "I_writer_4",
      itemNumber: 505
    });
    await harness.queryRows(
      `insert into tasks (id, owner_id, title, created_at, updated_at)
       values ($1::uuid, $2::uuid, 'Existing linked task', $3::timestamptz, $3::timestamptz)`,
      [firstTaskId, ownerId, now]
    );
    const [legacyLink] = await harness.queryRows<{ id: string }>(
      `insert into task_external_work_links (
         owner_id, task_id, item_id, provider, repository_owner, repository_name,
         item_number, item_kind, lifecycle_state, relationship, title, external_url,
         stale, created_at, updated_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, 'github', 'uredan-app', 'uredan', 505,
         'issue', 'open', 'none', 'Existing linked task',
         'https://github.com/uredan-app/uredan/issues/505', false,
         $4::timestamptz, $4::timestamptz
       ) returning id`,
      [ownerId, firstTaskId, firstItemId, now]
    );
    if (!legacyLink) throw new Error("The legacy source link was not created.");

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(firstItemId, firstMutationId))
    ).resolves.toEqual({
      taskId: firstTaskId,
      itemId: firstItemId,
      linkId: legacyLink.id,
      result: "already_linked"
    });
  });

  it("does not let detached history block a new active link for the same raw identity", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_detached_a",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 509
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_detached_b",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 510
    });
    const digest = sourceIdentityDigest({
      ownerId,
      identity: {
        provider: "github",
        providerInstanceId: "github.com",
        resourceType: "issue",
        immutableResourceId: "I_writer_detached_shared"
      }
    });
    await seedDetachedLink(firstItemId, digest);

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(secondItemId, firstMutationId))
    ).resolves.toMatchObject({ itemId: secondItemId, result: "created" });
    await expect(
      harness.queryRows<{ active: number; detached: number }>(
        `select
           count(*) filter (where state = 'active')::int as active,
           count(*) filter (where state = 'detached')::int as detached
         from task_external_work_links where owner_id = $1::uuid`,
        [ownerId]
      )
    ).resolves.toEqual([{ active: 1, detached: 1 }]);
  });

  it("fails closed when detached history has the same raw identity but a corrupt digest", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_detached_corrupt_a",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 511
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_detached_corrupt_b",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 512
    });
    await seedDetachedLink(firstItemId, "malformed-digest");

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(secondItemId, firstMutationId))
    ).rejects.toEqual(
      new TaskConflictError("The external work item identity conflicts with an existing task link.")
    );
  });

  it("fails closed when detached legacy history references the identity with a corrupt digest", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_detached_legacy_a",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 516
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_detached_legacy_b",
      itemNodeId: "I_writer_detached_shared",
      itemNumber: 517
    });
    await seedDetachedLink(firstItemId, "malformed-digest");
    await harness.queryRows(
      `update task_external_work_links
          set provider_instance = null, resource_type = null, provider_resource_id = null
        where owner_id = $1::uuid and task_id = $2::uuid`,
      [ownerId, firstTaskId]
    );

    await expect(
      createTaskRepository(harness.database, {
        createSourceIdentityDigest: sourceIdentityDigest
      }).createFromExternalWorkItem(ownerId, createInput(secondItemId, firstMutationId))
    ).rejects.toEqual(
      new TaskConflictError("The external work item identity conflicts with an existing task link.")
    );
  });

  it("fails closed instead of merging different raw identities with the same digest", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_5a",
      itemNodeId: "I_writer_5a",
      itemNumber: 506
    });
    await seedItem(secondItemId, {
      repositoryNodeId: "R_writer_5b",
      itemNodeId: "I_writer_5b",
      itemNumber: 507
    });
    const collidingDigest = "c".repeat(64);
    const repository = createTaskRepository(harness.database, {
      createSourceIdentityDigest: () => collidingDigest
    });
    await repository.createFromExternalWorkItem(ownerId, createInput(firstItemId, firstMutationId));
    await harness.queryRows(
      `update task_external_work_links set state = 'detached' where owner_id = $1::uuid`,
      [ownerId]
    );

    await expect(
      repository.createFromExternalWorkItem(ownerId, createInput(secondItemId, secondMutationId))
    ).rejects.toEqual(
      new TaskConflictError("The external work item identity conflicts with an existing task link.")
    );
    await expect(
      harness.queryRows<{ links: number; receipts: number; tasks: number }>(
        `select
           (select count(*)::int from task_external_work_links where owner_id = $1::uuid) as links,
           (select count(*)::int from work_source_mutation_receipts where owner_id = $1::uuid) as receipts,
           (select count(*)::int from tasks where owner_id = $1::uuid) as tasks`,
        [ownerId]
      )
    ).resolves.toEqual([{ links: 1, receipts: 1, tasks: 1 }]);
  });

  it("fails closed on a future active link whose legacy item reference is null", async () => {
    await seedItem(firstItemId, {
      repositoryNodeId: "R_writer_nullable_link",
      itemNodeId: "I_writer_nullable_link",
      itemNumber: 515
    });
    await harness.queryRows(
      `insert into tasks (id, owner_id, title, created_at, updated_at)
       values ($1::uuid, $2::uuid, 'Future nullable link', $3::timestamptz, $3::timestamptz)`,
      [firstTaskId, ownerId, now]
    );
    await harness.queryRows(
      `alter table task_external_work_links alter column item_id drop not null`
    );
    try {
      const digest = sourceIdentityDigest({
        ownerId,
        identity: {
          provider: "github",
          providerInstanceId: "github.com",
          resourceType: "issue",
          immutableResourceId: "I_writer_nullable_link"
        }
      });
      await harness.queryRows(
        `insert into task_external_work_links (
           owner_id, task_id, item_id, provider, provider_instance, resource_type,
           provider_resource_id, source_identity_digest, repository_owner, repository_name,
           item_number, item_kind, lifecycle_state, relationship, title, external_url,
           stale, state, relationship_mode, direction_policy_version, created_at, updated_at
         ) values (
           $1::uuid, $2::uuid, null, 'github', 'github.com', 'issue',
           'I_writer_nullable_link', $3, 'uredan-app', 'uredan', 515, 'issue',
           'open', 'none', 'Future nullable link',
           'https://github.com/uredan-app/uredan/issues/515', false, 'active',
           'created_from', 'github-read-only-v1', $4::timestamptz, $4::timestamptz
         )`,
        [ownerId, firstTaskId, digest, now]
      );

      await expect(
        createTaskRepository(harness.database, {
          createSourceIdentityDigest: sourceIdentityDigest
        }).createFromExternalWorkItem(ownerId, createInput(firstItemId, firstMutationId))
      ).rejects.toEqual(
        new TaskConflictError(
          "The external work item identity conflicts with an existing task link."
        )
      );
      await expect(
        createTaskRepository(harness.database).unlinkExternalWorkItem(ownerId, {
          taskId: firstTaskId,
          expectedLinkVersion: 1,
          idempotencyKey: secondMutationId
        })
      ).rejects.toEqual(
        new TaskConflictError(
          "The task link is not compatible with this GitHub action. Refresh and try again."
        )
      );
      await expect(
        harness.queryRows<{ links: number; receipts: number }>(
          `select
             (select count(*)::int from task_external_work_links where owner_id = $1::uuid) as links,
             (select count(*)::int from work_source_mutation_receipts where owner_id = $1::uuid) as receipts`,
          [ownerId]
        )
      ).resolves.toEqual([{ links: 1, receipts: 0 }]);
    } finally {
      await harness.queryRows(`delete from task_external_work_links where owner_id = $1::uuid`, [
        ownerId
      ]);
      await harness.queryRows(
        `alter table task_external_work_links alter column item_id set not null`
      );
    }
  });
});
