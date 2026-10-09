import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearMaintenanceRepository,
  createLinearTaskSourceRepository,
  createProfileRepository,
  createTaskRepository,
  createTaskListRepository,
  createTaskLabelRepository,
  TaskConflictError,
  type CreateLinearWorkResourceTaskInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { seedLinearAccount } from "./fixtures/linear-account";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;
const allowed = vi.fn(async (_owner: string, _kind: "new" | "replay") => {});
const repository = () =>
  createTaskRepository(harness.database, { assertLinearCaptureAllowed: allowed });
async function seed(kind: "issue" | "project" = "issue") {
  const resource = syntheticLinearResource(kind);
  const { connection, resourceIds } = await seedLinearAccount(harness, [resource]);
  return { connection, resource, resourceId: resourceIds[0]! };
}
async function inputFor(seeded: Awaited<ReturnType<typeof seed>>, viewer: string = f.viewer) {
  const claim = await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
    f.owner,
    seeded.connection.id,
    { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
  );
  if (claim.kind !== "claimed") throw new Error("Synthetic claim missing.");
  return {
    itemId: seeded.resourceId,
    idempotencyKey: randomUUID(),
    requestDigest: hash(randomUUID()),
    title: seeded.resource.title,
    listId: null,
    labelIds: [],
    plannedDate: null,
    plannedMinutes: null,
    authority: {
      connectionId: seeded.connection.id,
      expectedProviderSubjectId: seeded.connection.providerSubjectId,
      expectedWorkspaceId: f.workspace,
      expectedViewerId: viewer,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      expectedObservationVersion: 1,
      claimToken: claim.claim.claimToken,
      // Mint synthetic authority from the same database clock as the lease;
      // host/VM clock skew must not exceed the strict ten-minute server fence.
      handleExpiresAt: new Date(claim.claim.claimExpiresAt.getTime() + 480_000),
      verifiedWorkspace: {
        workspaceId: f.workspace,
        workspaceName: "Synthetic workspace",
        workspaceUrlKey: "synthetic"
      },
      resource: seeded.resource
    }
  } satisfies CreateLinearWorkResourceTaskInput;
}
async function counts() {
  return (
    await harness.queryRows(
      `select
    (select count(*)::int from tasks where owner_id=$1) as tasks,
    (select count(*)::int from task_integration_source_links where owner_id=$1) as links,
    (select count(*)::int from linear_task_capture_receipts where owner_id=$1) as receipts,
    (select count(*)::int from task_changes where owner_id=$1) as changes`,
      [f.owner]
    )
  )[0];
}
async function observationState() {
  return harness.queryRows(
    `select o.connection_id,o.resource_id,o.version,o.stale,o.projection,
    m.version as metadata_version,m.title from linear_work_observations o join linear_source_metadata m
    on m.owner_id=o.owner_id and m.resource_id=o.resource_id where o.owner_id=$1 order by o.connection_id,o.resource_id`,
    [f.owner]
  );
}

async function unrelatedSource(owner: string, provider: "linear" | "gmail") {
  const task = await createTaskRepository(harness.database).create(owner, {
    title: "Unrelated canonical task",
    plannedDate: null,
    plannedMinutes: null
  });
  const resourceId = randomUUID();
  const immutableId = randomUUID();
  const resourceType = provider === "linear" ? "issue" : "message";
  const digest = hash(
    JSON.stringify([
      "uredan-source-identity-v1",
      owner,
      provider,
      f.workspace,
      resourceType,
      immutableId
    ])
  );
  await harness.queryRows(
    `insert into integration_source_resources
    (id,owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest)
    values ($1,$2,$3,$4,$5,$6,$7)`,
    [resourceId, owner, provider, f.workspace, resourceType, immutableId, digest]
  );
  const [link] = await harness.queryRows<{ id: string }>(
    `insert into task_integration_source_links
    (owner_id,task_id,resource_id,provider,direction_policy_version)
    values ($1,$2,$3,$4,$5) returning id`,
    [owner, task.id, resourceId, provider, `${provider}.read-only.v1`]
  );
  return { taskId: task.id, resourceId, linkId: link!.id };
}

async function cleanupState() {
  const tables = [
    "integration_connections",
    "integration_provider_subjects",
    "linear_connection_scopes",
    "linear_work_observations",
    "integration_source_resources",
    "linear_source_metadata",
    "task_integration_source_links",
    "linear_task_capture_receipts"
  ] as const;
  return Promise.all(
    tables.map(async (table) => ({
      table,
      rows: await harness.queryRows(
        `select to_jsonb(t) as row from ${table} t where owner_id=$1 order by to_jsonb(t)::text`,
        [f.owner]
      )
    }))
  );
}

describePostgres("atomic canonical Linear task capture", () => {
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
    allowed.mockReset();
    allowed.mockResolvedValue(undefined);
    await harness.seedAuthUsers([f.owner, f.otherOwner]);
    for (const userId of [f.owner, f.otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
  });

  it.each(["issue", "project"] as const)(
    "captures one %s with canonical task defaults and retained provenance",
    async (kind) => {
      const seeded = await seed(kind);
      if (kind === "issue") {
        seeded.resource.estimate = 8;
        seeded.resource.priority = 1;
        seeded.resource.dueDate = "2026-10-12";
        seeded.resource.parentId = f.parent;
        seeded.resource.parentIdentifier = "SYN-2";
      } else {
        seeded.resource.targetDate = { kind: "timeframe", label: "Q4 2026", precision: "quarter" };
      }
      const input = await inputFor(seeded);
      const result = await repository().createFromLinearWorkResource(f.owner, input);
      expect(result.result).toBe("created");
      expect(result.resourceId).toBe(seeded.resourceId);
      const task = await repository().getById(f.owner, result.taskId);
      expect(task).toMatchObject({
        title: seeded.resource.title,
        notes: null,
        plannedDate: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        completedAt: null,
        listId: null,
        dueDate: null
      });
      const [source] = await createLinearTaskSourceRepository(harness.database).listForTask(
        f.owner,
        result.taskId
      );
      expect(source).toMatchObject({
        kind: "linear",
        resourceKind: kind,
        relationshipMode: "created_from",
        sourceState: "available"
      });
      expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
      expect(
        await harness.queryRows(
          "select connection_id from integration_connection_discovery_claims where owner_id=$1",
          [f.owner]
        )
      ).toEqual([]);
      expect(allowed.mock.calls.map((call) => call[1])).toEqual(["new", "new"]);
    }
  );

  it.each(["before", "after"] as const)(
    "uses the canonical %s anchor, List, due date and explicit task draft",
    async (direction) => {
      const input = await inputFor(await seed());
      const list = await createTaskListRepository(harness.database).create(f.owner, {
        name: "Synthetic List"
      });
      const label = await createTaskLabelRepository(harness.database).create(f.owner, {
        id: randomUUID(),
        name: "Synthetic label",
        listId: list.id,
        expectedCount: 0
      });
      const anchor = await repository().createWithTaskSystemMetadata(f.owner, {
        title: "Anchor",
        listId: list.id,
        plannedDate: "2026-10-12",
        plannedMinutes: null,
        sortKey: 1024,
        organizationSortKey: 2048
      });
      const result = await repository().createFromLinearWorkResource(f.owner, {
        ...input,
        title: "My local planning task",
        notes: "Explicit owner notes",
        plannedMinutes: 25,
        plannedStartMinutes: 570,
        priority: "high",
        plannedDate: "2026-10-12",
        listId: list.id,
        dueDate: "2026-10-13",
        dueTime: "12:30",
        labelIds: [label.id],
        ...(direction === "before" ? { beforeTaskId: anchor.id } : { afterTaskId: anchor.id })
      });
      const task = await repository().getById(f.owner, result.taskId);
      expect(task).toMatchObject({
        title: "My local planning task",
        notes: "Explicit owner notes",
        plannedMinutes: 25,
        plannedStartMinutes: 570,
        priority: "high",
        plannedDate: "2026-10-12",
        listId: list.id,
        dueDate: "2026-10-13",
        dueTime: "12:30"
      });
      expect(
        direction === "before" ? task!.sortKey < anchor.sortKey : task!.sortKey > anchor.sortKey
      ).toBe(true);
      expect(
        direction === "before"
          ? task!.organizationSortKey < anchor.organizationSortKey
          : task!.organizationSortKey > anchor.organizationSortKey
      ).toBe(true);
      expect(
        await harness.queryRows(
          "select label_id from task_label_assignments where owner_id=$1 and task_id=$2",
          [f.owner, result.taskId]
        )
      ).toEqual([{ label_id: label.id }]);
    }
  );

  it("creates a Monday backlog task without copying Linear dates or points", async () => {
    const input = await inputFor(await seed());
    const result = await repository().createFromLinearWorkResource(f.owner, {
      ...input,
      backlogWeekStart: "2026-10-12"
    });
    expect(await repository().getById(f.owner, result.taskId)).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-10-12",
      dueDate: null,
      plannedMinutes: null
    });
  });

  it("stores only minimal receipt fields and replays without authority, projection or task writes", async () => {
    const input = await inputFor(await seed());
    const result = await repository().createFromLinearWorkResource(f.owner, input);
    const before = await observationState();
    await harness.queryRows(
      "update integration_connections set state='disconnected',health='revoked' where owner_id=$1",
      [f.owner]
    );
    expect(
      await repository().getLinearTaskCaptureReceipt(
        f.owner,
        input.idempotencyKey,
        input.requestDigest
      )
    ).toEqual(result);
    expect(await repository().createFromLinearWorkResource(f.owner, input)).toEqual(result);
    expect(await observationState()).toEqual(before);
    expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
    const [receipt] = await harness.queryRows(
      "select * from linear_task_capture_receipts where owner_id=$1",
      [f.owner]
    );
    expect(Object.keys(receipt!).sort()).toEqual(
      [
        "owner_id",
        "idempotency_key",
        "request_digest",
        "provider",
        "resource_id",
        "task_id",
        "link_id",
        "created",
        "created_at"
      ].sort()
    );
    expect(
      await repository().getLinearTaskCaptureReceipt(
        f.otherOwner,
        input.idempotencyKey,
        input.requestDigest
      )
    ).toBeNull();
    await expect(
      repository().getLinearTaskCaptureReceipt(f.owner, input.idempotencyKey, hash("different"))
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(
      repository().createFromLinearWorkResource(f.owner, {
        ...input,
        requestDigest: hash("different")
      })
    ).rejects.toBeInstanceOf(TaskConflictError);
  });

  it("preserves canonical tasks and committed replay after real account purge", async () => {
    const input = await inputFor(await seed());
    const result = await repository().createFromLinearWorkResource(f.owner, input);
    await createLinearConnectionRepository(harness.database).purgeConnection(
      f.owner,
      input.authority.connectionId
    );
    expect(
      await repository().getLinearTaskCaptureReceipt(
        f.owner,
        input.idempotencyKey,
        input.requestDigest
      )
    ).toEqual(result);
    expect(await repository().createFromLinearWorkResource(f.owner, input)).toEqual(result);
    expect((await counts())?.tasks).toBe(1);
    expect(
      await createLinearTaskSourceRepository(harness.database).listForTask(f.owner, result.taskId)
    ).toMatchObject([
      { sourceState: "unavailable", connectionState: "disconnected", externalHref: null }
    ]);
  });

  it("keeps entitlement and account-deletion fences authoritative for committed replay", async () => {
    const input = await inputFor(await seed());
    await repository().createFromLinearWorkResource(f.owner, input);
    allowed.mockRejectedValue(new TaskConflictError("Read-only"));
    await expect(
      repository().getLinearTaskCaptureReceipt(f.owner, input.idempotencyKey, input.requestDigest)
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    allowed.mockResolvedValue(undefined);
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,gen_random_uuid(),clock_timestamp()+interval '1 hour')",
      [f.owner]
    );
    await expect(
      repository().getLinearTaskCaptureReceipt(f.owner, input.idempotencyKey, input.requestDigest)
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
  });

  it.each([
    { plannedDate: "2026-02-30" },
    { plannedDate: "2026-10-12", backlogWeekStart: "2026-10-12" },
    { backlogWeekStart: "2026-10-13" },
    { plannedStartMinutes: 570 },
    { dueTime: "12:30" }
  ])("rejects invalid canonical draft before any writes: %j", async (change) => {
    const input = await inputFor(await seed());
    const before = await observationState();
    await expect(
      repository().createFromLinearWorkResource(f.owner, { ...input, ...change })
    ).rejects.toThrow();
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(await observationState()).toEqual(before);
  });

  it("coalesces concurrent exact retries before any duplicate task or observation write", async () => {
    const input = await inputFor(await seed());
    const results = await Promise.all([
      repository().createFromLinearWorkResource(f.owner, input),
      repository().createFromLinearWorkResource(f.owner, input)
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
    expect((await observationState())[0]).toMatchObject({ version: 2, metadata_version: 2 });
  });

  it("returns the same exact task across accounts and never moves, completes or restores it", async () => {
    const first = await seed();
    const other = await seedLinearAccount(harness, [first.resource], f.otherViewer);
    const second = { ...first, connection: other.connection, resourceId: other.resourceIds[0]! };
    const firstInput = await inputFor(first);
    const secondInput = {
      ...(await inputFor(second, f.otherViewer)),
      plannedDate: "2026-10-20",
      title: "Different explicit intent"
    };
    const [a, b] = await Promise.all([
      repository().createFromLinearWorkResource(f.owner, firstInput),
      repository().createFromLinearWorkResource(f.owner, secondInput)
    ]);
    expect(a.taskId).toBe(b.taskId);
    expect([a.result, b.result].sort()).toEqual(["already_linked", "created"]);
    const task = await repository().getById(f.owner, a.taskId);
    await repository().trash(f.owner, a.taskId, { expectedVersion: task!.version });
    const again = await inputFor(first);
    expect(await repository().createFromLinearWorkResource(f.owner, again)).toMatchObject({
      taskId: a.taskId,
      linkId: a.linkId,
      result: "already_linked"
    });
    expect(await repository().getById(f.owner, a.taskId)).toBeNull();
    expect(await repository().getByIdIncludingTrash(f.owner, a.taskId)).toMatchObject({
      id: a.taskId,
      title: task!.title,
      plannedDate: task!.plannedDate
    });
    expect((await counts())?.tasks).toBe(1);
  });

  it("reconfirms only the exact source and leaves neighboring observations unchanged", async () => {
    const resource = syntheticLinearResource();
    const neighbor = syntheticLinearResource("issue", {
      identity: { ...resource.identity, immutableResourceId: f.parent },
      identifier: "SYN-2",
      externalUrl: "https://linear.app/synthetic/issue/SYN-2/neighbor"
    });
    const { connection, resourceIds } = await seedLinearAccount(harness, [resource, neighbor]);
    const before = await observationState();
    await repository().createFromLinearWorkResource(
      f.owner,
      await inputFor({ connection, resource, resourceId: resourceIds[0]! })
    );
    expect((await observationState()).find((row) => row.resource_id === resourceIds[1])).toEqual(
      before.find((row) => row.resource_id === resourceIds[1])
    );
  });

  it.each([
    ["scope", "update linear_connection_scopes set version=2 where owner_id=$1"],
    ["grant", "update integration_connections set grant_revision=2 where owner_id=$1"],
    ["pause", "update linear_connection_scopes set paused=true where owner_id=$1"],
    [
      "permission",
      "update integration_connections set state='permission_required' where owner_id=$1"
    ],
    ["degraded", "update integration_connections set health='degraded' where owner_id=$1"],
    [
      "backoff",
      "update integration_connections set retry_not_before=clock_timestamp()+interval '1 hour' where owner_id=$1"
    ],
    ["revoked", "update integration_connections set health='revoked' where owner_id=$1"],
    ["disconnected", "update integration_connections set state='disconnected' where owner_id=$1"],
    [
      "expired lease",
      "update integration_connection_discovery_claims set claim_expires_at=statement_timestamp()-interval '1 second',updated_at=statement_timestamp()-interval '2 seconds' where owner_id=$1"
    ],
    [
      "superseded lease",
      "update integration_connection_discovery_claims set claim_token=gen_random_uuid() where owner_id=$1"
    ],
    ["stale", "update linear_work_observations set stale=true where owner_id=$1"],
    [
      "expired",
      "update linear_work_observations set last_confirmed_at=statement_timestamp()-interval '8 days',retention_expires_at=statement_timestamp()-interval '1 day' where owner_id=$1"
    ],
    ["observation", "update linear_work_observations set version=2 where owner_id=$1"],
    [
      "tombstone",
      "update integration_source_resources set lifecycle_state='tombstoned',tombstoned_at=clock_timestamp() where owner_id=$1"
    ],
    [
      "deleting",
      "insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,gen_random_uuid(),clock_timestamp()+interval '1 hour')"
    ]
  ])("rejects changed %s with no partial writes", async (_label, sql) => {
    const input = await inputFor(await seed());
    await harness.queryRows(sql, [f.owner]);
    const before = await observationState();
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(await observationState()).toEqual(before);
  });

  it("rejects foreign owners and missing trusted gate", async () => {
    const input = await inputFor(await seed());
    await expect(
      repository().createFromLinearWorkResource(f.otherOwner, input)
    ).rejects.toBeInstanceOf(TaskConflictError);
    await expect(
      createTaskRepository(harness.database).createFromLinearWorkResource(f.owner, input)
    ).rejects.toBeInstanceOf(TaskConflictError);
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
  });

  it.each([
    "identity",
    "unknown status",
    "team",
    "workspace",
    "url",
    "future",
    "older",
    "viewer",
    "permission",
    "overflow",
    "metadata overflow",
    "expired handle",
    "old confirmation"
  ])("rejects %s mismatch atomically", async (kind) => {
    const seeded = await seed();
    const input: CreateLinearWorkResourceTaskInput = await inputFor(seeded);
    if (kind === "identity") input.authority.resource.identity.immutableResourceId = f.parent;
    if (kind === "unknown status") input.authority.resource.providerState.type = "unknown";
    if (kind === "team")
      input.authority.resource.teams = [{ id: f.otherTeam, key: "OTHER", name: "Other" }];
    if (kind === "workspace") input.authority.expectedWorkspaceId = randomUUID();
    if (kind === "url")
      input.authority.resource.externalUrl = "https://linear.app/other/issue/SYN-1/issue";
    if (kind === "future")
      input.authority.resource.providerUpdatedAt = new Date(Date.now() + 120_000).toISOString();
    if (kind === "older")
      input.authority.resource.providerUpdatedAt = new Date(Date.now() - 120_000).toISOString();
    if (kind === "viewer") input.authority.expectedViewerId = f.otherViewer;
    if (kind === "expired handle") input.authority.handleExpiresAt = new Date(Date.now() - 1_000);
    if (kind === "old confirmation")
      input.authority.resource.lastConfirmedAt = new Date(Date.now() - 180_000).toISOString();
    if (kind === "permission")
      await harness.queryRows(
        "update integration_connections set granted_scopes=ARRAY['issues:create']::text[] where owner_id=$1",
        [f.owner]
      );
    if (kind === "overflow")
      await harness.queryRows(
        "update linear_work_observations set version=2147483647 where owner_id=$1",
        [f.owner]
      );
    if (kind === "overflow") input.authority.expectedObservationVersion = 2147483647;
    if (kind === "metadata overflow")
      await harness.queryRows(
        "update linear_source_metadata set version=2147483647 where owner_id=$1",
        [f.owner]
      );
    const before = await observationState();
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(await observationState()).toEqual(before);
  });

  it("rolls back projection, task, link and receipt when the final server gate closes", async () => {
    const input = await inputFor(await seed());
    const before = await observationState();
    allowed
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new TaskConflictError("Disabled"));
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(await observationState()).toEqual(before);
  });

  it("rolls back exact confirmation when the canonical destination or anchor is invalid", async () => {
    const input = { ...(await inputFor(await seed())), listId: randomUUID() };
    const before = await observationState();
    await expect(repository().createFromLinearWorkResource(f.owner, input)).rejects.toBeInstanceOf(
      TaskConflictError
    );
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(await observationState()).toEqual(before);
    await expect(
      repository().createFromLinearWorkResource(f.owner, {
        ...input,
        listId: null,
        beforeTaskId: randomUUID()
      })
    ).rejects.toBeInstanceOf(TaskConflictError);
    expect(await observationState()).toEqual(before);
  });

  it("cascades receipts on permanent task deletion", async () => {
    const input = await inputFor(await seed());
    const result = await repository().createFromLinearWorkResource(f.owner, input);
    const task = await repository().getById(f.owner, result.taskId);
    await repository().trash(f.owner, result.taskId, { expectedVersion: task!.version });
    const trashed = await repository().getByIdIncludingTrash(f.owner, result.taskId);
    await repository().permanentlyDelete(f.owner, result.taskId, {
      expectedVersion: trashed!.version
    });
    expect(
      await repository().getLinearTaskCaptureReceipt(
        f.owner,
        input.idempotencyKey,
        input.requestDigest
      )
    ).toBeNull();
    expect((await counts())?.receipts).toBe(0);
  });

  it("cascades minimal receipts on owner deletion", async () => {
    const input = await inputFor(await seed());
    await repository().createFromLinearWorkResource(f.owner, input);
    await harness.queryRows("delete from profiles where user_id=$1", [f.owner]);
    expect((await counts())?.receipts).toBe(0);
  });

  it.each([false, true])(
    "keeps capture replay after unlink/expiry with disconnected=%s",
    async (disconnected) => {
      const input = await inputFor(await seed());
      const result = await repository().createFromLinearWorkResource(f.owner, input);
      await repository().detachIntegrationSourceV2(f.owner, {
        taskId: result.taskId,
        linkId: result.linkId,
        expectedLinkVersion: 1,
        idempotencyKey: randomUUID()
      });
      if (disconnected)
        expect(
          await createLinearConnectionRepository(harness.database).purgeConnection(
            f.owner,
            input.authority.connectionId
          )
        ).toBe(true);
      await harness.queryRows(
        "update linear_work_observations set last_confirmed_at=statement_timestamp()-interval '8 days',retention_expires_at=statement_timestamp()-interval '1 day' where owner_id=$1",
        [f.owner]
      );
      await harness.queryRows(
        "update linear_source_metadata set last_confirmed_at=statement_timestamp()-interval '8 days' where owner_id=$1",
        [f.owner]
      );
      const before = await harness.queryRows("select * from tasks where owner_id=$1", [f.owner]);
      expect(
        await createLinearMaintenanceRepository(harness.database).purgeExpiredUnlinked(f.owner)
      ).toEqual({
        skipped: false,
        expiredObservations: disconnected ? 0 : 1,
        expiredUnlinkedMetadata: 1
      });
      expect(
        await repository().getLinearTaskCaptureReceipt(
          f.owner,
          input.idempotencyKey,
          input.requestDigest
        )
      ).toMatchObject({ taskId: result.taskId, linkId: result.linkId });
      expect(await repository().createFromLinearWorkResource(f.owner, input)).toEqual(result);
      expect(await harness.queryRows("select * from tasks where owner_id=$1", [f.owner])).toEqual(
        before
      );
      expect(
        await harness.queryRows(
          "select state,version from task_integration_source_links where owner_id=$1 and id=$2",
          [f.owner, result.linkId]
        )
      ).toEqual([{ state: "detached", version: 2 }]);
    }
  );

  it.each(
    (["issue", "project"] as const).flatMap((kind) =>
      (["active", "detached", "trashed", "disconnected"] as const).map((state) => ({ kind, state }))
    )
  )("purges an owner's $state captured $kind before identity deletion", async ({ kind, state }) => {
    const seeded = await seed(kind);
    const input = await inputFor(seeded);
    const result = await repository().createFromLinearWorkResource(f.owner, input);
    if (state === "detached")
      await repository().detachIntegrationSourceV2(f.owner, {
        taskId: result.taskId,
        linkId: result.linkId,
        expectedLinkVersion: 1,
        idempotencyKey: randomUUID()
      });
    if (state === "trashed") {
      const task = await repository().getById(f.owner, result.taskId);
      await repository().trash(f.owner, result.taskId, { expectedVersion: task!.version });
    }
    if (state === "disconnected") {
      expect(
        await createLinearConnectionRepository(harness.database).purgeConnection(
          f.owner,
          seeded.connection.id
        )
      ).toBe(true);
      expect(
        await repository().getLinearTaskCaptureReceipt(
          f.owner,
          input.idempotencyKey,
          input.requestDigest
        )
      ).not.toBeNull();
    }
    const otherOwner = await unrelatedSource(f.otherOwner, "linear");
    const otherProvider = await unrelatedSource(f.owner, "gmail");
    const beforeTasks = await harness.queryRows("select * from tasks order by id");
    const beforeChanges = await harness.queryRows(
      "select * from task_changes order by owner_id,revision,task_id"
    );
    const beforeOrganization = await harness.queryRows(
      "select * from task_organization order by task_id"
    );
    const beforeTrash = await harness.queryRows("select * from task_trash order by task_id");
    const untouched = await harness.queryRows(
      "select * from task_integration_source_links where id = any($1::uuid[]) order by id",
      [`{${otherOwner.linkId},${otherProvider.linkId}}`]
    );
    const administration = createLinearAdministrationRepository(harness.database);
    await administration.purgeOwnerData(f.owner);
    await administration.purgeOwnerData(f.owner);

    expect(await harness.queryRows("select * from tasks order by id")).toEqual(beforeTasks);
    expect(
      await harness.queryRows("select * from task_changes order by owner_id,revision,task_id")
    ).toEqual(beforeChanges);
    expect(await harness.queryRows("select * from task_organization order by task_id")).toEqual(
      beforeOrganization
    );
    expect(await harness.queryRows("select * from task_trash order by task_id")).toEqual(
      beforeTrash
    );
    expect(
      await harness.queryRows(
        "select * from task_integration_source_links where id = any($1::uuid[]) order by id",
        [`{${otherOwner.linkId},${otherProvider.linkId}}`]
      )
    ).toEqual(untouched);
    expect(
      await harness.queryRows(
        "select id from integration_source_resources where id = any($1::uuid[]) order by id",
        [`{${otherOwner.resourceId},${otherProvider.resourceId}}`]
      )
    ).toHaveLength(2);
    const remaining = await cleanupState();
    for (const { table, rows } of remaining)
      if (table === "task_integration_source_links" || table === "integration_source_resources")
        expect(rows).toHaveLength(1);
      else expect(rows).toEqual([]);
    expect(
      await repository().getLinearTaskCaptureReceipt(
        f.owner,
        input.idempotencyKey,
        input.requestDigest
      )
    ).toBeNull();
    expect(await createProfileRepository(harness.database).get(f.owner)).not.toBeNull();
  });

  it("rolls back all Linear cleanup if resource deletion fails", async () => {
    const input = await inputFor(await seed());
    await repository().createFromLinearWorkResource(f.owner, input);
    const before = await cleanupState();
    await harness.queryRows(
      "create function linear_cleanup_test_failure() returns trigger language plpgsql as $$ begin raise exception 'synthetic cleanup failure'; end $$"
    );
    await harness.queryRows(
      "create trigger linear_cleanup_test_failure before delete on integration_source_resources for each row execute function linear_cleanup_test_failure()"
    );
    try {
      await expect(
        createLinearAdministrationRepository(harness.database).purgeOwnerData(f.owner)
      ).rejects.toMatchObject({
        cause: { code: "P0001", message: "synthetic cleanup failure" }
      });
      expect(await cleanupState()).toEqual(before);
      expect(
        await repository().getLinearTaskCaptureReceipt(
          f.owner,
          input.idempotencyKey,
          input.requestDigest
        )
      ).not.toBeNull();
    } finally {
      await harness.queryRows(
        "drop trigger linear_cleanup_test_failure on integration_source_resources"
      );
      await harness.queryRows("drop function linear_cleanup_test_failure()");
    }
  });

  it.each(["lease", "handle"] as const)(
    "rolls back a capture whose %s expires during task insertion",
    async (expiry) => {
      const input = await inputFor(await seed());
      const before = await observationState();
      await harness.queryRows(
        "create function linear_capture_test_delay() returns trigger language plpgsql as $$ begin perform pg_sleep(0.2); return new; end $$"
      );
      await harness.queryRows(
        "create trigger linear_capture_test_delay before insert on tasks for each row execute function linear_capture_test_delay()"
      );
      try {
        if (expiry === "lease")
          await harness.queryRows(
            "update integration_connection_discovery_claims set claim_expires_at=clock_timestamp()+interval '100 milliseconds' where owner_id=$1",
            [f.owner]
          );
        else input.authority.handleExpiresAt = new Date(Date.now() + 100);
        await expect(
          repository().createFromLinearWorkResource(f.owner, input)
        ).rejects.toBeInstanceOf(TaskConflictError);
        expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
        expect(await observationState()).toEqual(before);
      } finally {
        await harness.queryRows("drop trigger linear_capture_test_delay on tasks");
        await harness.queryRows("drop function linear_capture_test_delay()");
      }
    }
  );
});
