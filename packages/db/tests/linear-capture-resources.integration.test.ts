import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearAvailableWorkRepository,
  createLinearCaptureResourceRepository,
  createLinearConnectionRepository,
  createProfileRepository,
  createTaskRepository,
  TaskConflictError,
  type ResolveLinearCaptureResourceInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { seedLinearAccount } from "./fixtures/linear-account";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
async function seed(kind: "issue" | "project" = "issue") {
  const resource = syntheticLinearResource(kind);
  const seeded = await seedLinearAccount(harness, [resource]);
  const page = await createLinearAvailableWorkRepository(harness.database).list(f.owner, {
    provider: "linear",
    pageSize: 50,
    state: "active",
    includeArchived: false,
    subIssues: "all",
    unprojectedOnly: false
  });
  const binding = page.items[0]?.binding;
  if (!binding) throw new Error("Synthetic capture binding missing.");
  return {
    ...seeded,
    resource,
    input: {
      ...binding,
      expiresAt: page.captureExpiresAt
    } satisfies ResolveLinearCaptureResourceInput
  };
}
const resolve = (input: ResolveLinearCaptureResourceInput, owner: string = f.owner) =>
  createLinearCaptureResourceRepository(harness.database).resolve(owner, input);

describePostgres("owner-scoped Linear capture authority resolution", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
  afterAll(async () => {
    if (harness)
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.owner, f.otherOwner]);
    for (const userId of [f.owner, f.otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
  });
  it.each(["issue", "project"] as const)(
    "resolves only the signed local %s to its immutable provider identity without writes",
    async (kind) => {
      const { input, resource } = await seed(kind);
      expect(input.resourceId).not.toBe(resource.identity.immutableResourceId);
      const before = await harness.queryRows(
        "select version,projection,updated_at from linear_work_observations where owner_id=$1",
        [f.owner]
      );
      expect(await resolve(input)).toMatchObject({
        identity: resource.identity,
        title: resource.title
      });
      expect(
        await harness.queryRows(
          "select version,projection,updated_at from linear_work_observations where owner_id=$1",
          [f.owner]
        )
      ).toEqual(before);
      expect(
        await harness.queryRows("select count(*)::int as count from tasks where owner_id=$1", [
          f.owner
        ])
      ).toEqual([{ count: 0 }]);
    }
  );
  it.each([
    [
      "unknown status",
      "update linear_work_observations set projection=jsonb_set(projection,'{providerState,type}',to_jsonb('unknown'::text)) where owner_id=$1"
    ],
    ["grant", "update integration_connections set grant_revision=2 where owner_id=$1"],
    ["scope", "update linear_connection_scopes set version=2 where owner_id=$1"],
    ["paused", "update linear_connection_scopes set paused=true where owner_id=$1"],
    [
      "unhealthy",
      "update integration_connections set health='degraded',state='stale' where owner_id=$1"
    ],
    ["state", "update integration_connections set state='permission_required' where owner_id=$1"],
    [
      "quota",
      "update integration_connections set retry_not_before=clock_timestamp()+interval '1 minute' where owner_id=$1"
    ],
    [
      "scope removal",
      "update linear_connection_scopes set selected_scope='{\"teams\":[]}'::jsonb where owner_id=$1"
    ],
    [
      "read permission",
      "update integration_connections set granted_scopes=ARRAY['issues:create']::text[] where owner_id=$1"
    ],
    ["stale", "update linear_work_observations set stale=true where owner_id=$1"],
    [
      "expired observation",
      "update linear_work_observations set last_confirmed_at=now()-interval '8 days',retention_expires_at=now()-interval '1 day' where owner_id=$1"
    ],
    ["version", "update linear_work_observations set version=2 where owner_id=$1"],
    [
      "retained identity",
      "update linear_work_observations set projection=jsonb_set(projection,'{identity,immutableResourceId}', to_jsonb('95000000-0000-4000-8000-000000000002'::text)) where owner_id=$1"
    ],
    [
      "resource lifecycle",
      "update integration_source_resources set lifecycle_state='tombstoned',tombstoned_at=clock_timestamp() where owner_id=$1"
    ],
    [
      "deletion",
      "insert into calendar_account_deletion_fences(owner_id,claim_token,claim_expires_at) values($1,gen_random_uuid(),clock_timestamp()+interval '1 minute')"
    ],
    [
      "malformed projection",
      "update linear_work_observations set projection=jsonb_set(projection,'{title}','42'::jsonb) where owner_id=$1"
    ],
    [
      "unselected projected team",
      'update linear_work_observations set projection=jsonb_set(projection,\'{teams}\', \'[{"id":"94000000-0000-4000-8000-000000000002","key":"OTHER","name":"Other"}]\'::jsonb) where owner_id=$1'
    ],
    [
      "backlink workspace",
      "update linear_work_observations set projection=jsonb_set(projection,'{externalUrl}', '\"https://linear.app/other/issue/SYN-1\"'::jsonb) where owner_id=$1"
    ]
  ])("rejects changed %s before a provider read", async (_kind, statement) => {
    const { input } = await seed();
    await harness.queryRows(statement, [f.owner]);
    await expect(resolve(input)).rejects.toBeInstanceOf(TaskConflictError);
  });
  it("rejects foreign authority, raw provider IDs, expired and overlong deadlines", async () => {
    const { input, resource } = await seed();
    await expect(resolve(input, f.otherOwner)).rejects.toBeInstanceOf(TaskConflictError);
    await expect(
      resolve({ ...input, resourceId: resource.identity.immutableResourceId })
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(resolve({ ...input, connectionId: randomUUID() })).rejects.toBeInstanceOf(
      TaskConflictError
    );
    await expect(
      resolve({ ...input, expiresAt: new Date(Date.now() - 1_000) })
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(
      resolve({ ...input, expiresAt: new Date(Date.now() + 660_000) })
    ).rejects.toBeInstanceOf(TaskConflictError);
  });
  it("permits an older observation version only for an existing exact owned association, including Trash", async () => {
    const { input, connection, resource } = await seed();
    const accounts = createLinearConnectionRepository(harness.database);
    const claim = await accounts.claimConnectionDiscovery(f.owner, connection.id, {
      expectedGrantRevision: 1,
      leaseMilliseconds: 120_000
    });
    if (claim.kind !== "claimed") throw new Error();
    const tasks = createTaskRepository(harness.database, {
      assertLinearCaptureAllowed: async () => {}
    });
    const created = await tasks.createFromLinearWorkResource(f.owner, {
      itemId: input.resourceId,
      idempotencyKey: randomUUID(),
      requestDigest: createHash("sha256").update("synthetic request").digest("hex"),
      title: resource.title,
      listId: null,
      labelIds: [],
      plannedDate: null,
      authority: {
        connectionId: connection.id,
        expectedProviderSubjectId: connection.providerSubjectId,
        expectedWorkspaceId: f.workspace,
        expectedViewerId: f.viewer,
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        expectedObservationVersion: 1,
        claimToken: claim.claim.claimToken,
        handleExpiresAt: input.expiresAt,
        resource,
        verifiedWorkspace: {
          workspaceId: f.workspace,
          workspaceName: "Synthetic workspace",
          workspaceUrlKey: "synthetic"
        }
      }
    });
    const task = await tasks.getById(f.owner, created.taskId);
    await tasks.trash(f.owner, created.taskId, { expectedVersion: task!.version });
    expect(await resolve(input)).toMatchObject({ identity: resource.identity });
    await harness.queryRows("update linear_work_observations set stale=true where owner_id=$1", [
      f.owner
    ]);
    await expect(resolve(input)).rejects.toBeInstanceOf(TaskConflictError);
  });
});
