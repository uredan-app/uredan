import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createAccountExportRepository,
  createProfileRepository,
  createTaskRepository,
  createTaskAttachmentCleanupRepository,
  type OwnerDataExportSnapshot
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "e1000000-0000-4000-8000-000000000001";
const otherOwnerId = "e1000000-0000-4000-8000-000000000002";
const now = new Date("2026-11-03T08:00:00.000Z");

const secrets = {
  stripeCustomerId: "cus_ExportSecret123",
  stripeSubscriptionId: "sub_ExportSecret123",
  pushEndpoint: "https://push.example.test/send/export-secret-endpoint",
  pushKey: `export-secret-p256dh-${"k".repeat(70)}`,
  pushAuth: "export-secret-auth-value",
  blobPath: "task-attachments/export-secret-blob-path.png",
  oauthClientId: "client_export_secret",
  workReferenceId: "export-secret-reference",
  providerResourceId: "export-secret-provider-resource"
};

const vapidPublicKey = `vapid-public-${"v".repeat(80)}`;

let harness: PostgresTestHarness;

function sourceIdentityDigest(owner: string, immutableResourceId: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        owner,
        "linear",
        "linear.app",
        "issue",
        immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

/** Seeds one owner with a recognizable title prefix and owner-specific secrets. */
async function seedOwner(owner: string, prefix: string) {
  const tasks = createTaskRepository(harness.database);
  const first = await tasks.create(owner, { title: `${prefix} first`, plannedDate: "2026-11-03" });
  const second = await tasks.create(owner, {
    title: `${prefix} second`,
    plannedDate: "2026-11-03"
  });
  const trashed = await tasks.create(owner, { title: `${prefix} trashed` });

  const [list] = await harness.queryRows<{ id: string }>(
    "insert into task_lists (owner_id, name) values ($1, $2) returning id",
    [owner, `${prefix} list`]
  );
  const [label] = await harness.queryRows<{ id: string }>(
    `insert into task_labels (id, owner_id, name, normalized_name, sort_key)
     values (gen_random_uuid(), $1, $2, lower($2), 1) returning id`,
    [owner, `${prefix} label`]
  );
  await harness.queryRows(
    "update task_organization set list_id = $3 where task_id = $1 and owner_id = $2",
    [first.id, owner, list!.id]
  );
  await harness.queryRows(
    "insert into task_label_assignments (owner_id, task_id, label_id) values ($1, $2, $3)",
    [owner, first.id, label!.id]
  );
  await harness.queryRows(
    "insert into task_due (task_id, owner_id, due_date, due_time) values ($1, $2, '2026-11-05', '17:30:00')",
    [first.id, owner]
  );
  await harness.queryRows(
    `insert into task_checklist_items (id, task_id, owner_id, title, sort_key)
     values (gen_random_uuid(), $1, $2, $3, 1)`,
    [first.id, owner, `${prefix} step`]
  );
  await harness.queryRows("insert into task_trash (task_id, owner_id) values ($1, $2)", [
    trashed.id,
    owner
  ]);
  await harness.queryRows(
    `insert into subscriptions (owner_id, stripe_customer_id, stripe_subscription_id, plan, provider_status, cancel_at_period_end)
     values ($1, $2, $3, 'weekly_eur', 'active', false)`,
    [owner, `${secrets.stripeCustomerId}-${prefix}`, `${secrets.stripeSubscriptionId}-${prefix}`]
  );
  await harness.queryRows(
    `insert into push_subscriptions (owner_id, endpoint, p256dh, auth, vapid_public_key)
     values ($1, $2, $3, $4, $5)`,
    [owner, `${secrets.pushEndpoint}-${prefix}`, secrets.pushKey, secrets.pushAuth, vapidPublicKey]
  );
  await harness.queryRows(
    `insert into task_attachments (id, owner_id, task_id, filename, content_type, size_bytes, pathname)
     values (gen_random_uuid(), $1, $2, 'plan.png', 'image/png', 128, $3)`,
    [owner, first.id, `${secrets.blobPath}-${prefix}`]
  );
  await harness.queryRows(
    `insert into task_work_sessions (id, owner_id, task_id, oauth_client_id, provider, client_name, role, status, reference_id)
     values (gen_random_uuid(), $1, $2, $3, 'codex', 'Codex', 'worker', 'working', $4)`,
    [owner, first.id, secrets.oauthClientId, secrets.workReferenceId]
  );
  const [resource] = await harness.queryRows<{ id: string }>(
    `insert into integration_source_resources
       (owner_id, provider, provider_instance, resource_type, immutable_resource_id, source_identity_digest)
     values ($1, 'linear', 'linear.app', 'issue', $2, $3) returning id`,
    [
      owner,
      `${secrets.providerResourceId}-${prefix}`,
      sourceIdentityDigest(owner, `${secrets.providerResourceId}-${prefix}`)
    ]
  );
  await harness.queryRows(
    `insert into task_integration_source_links
       (owner_id, task_id, resource_id, provider, direction_policy_version)
     values ($1, $2, $3, 'linear', 'observe-only-v1')`,
    [owner, second.id, resource!.id]
  );
  await harness.queryRows(
    "insert into daily_planning_sessions (owner_id, local_date, current_step) values ($1, '2026-11-03', 'choose')",
    [owner]
  );

  return { first, second, trashed, listId: list!.id, labelId: label!.id };
}

function allIds(snapshot: OwnerDataExportSnapshot): string[] {
  return [
    ...snapshot.tasks.map(({ id }) => id),
    ...snapshot.lists.map(({ id }) => id),
    ...snapshot.labels.map(({ id }) => id),
    ...snapshot.tasks.flatMap(({ checklist }) => checklist.map(({ id }) => id)),
    ...snapshot.tasks.flatMap(({ attachments }) => attachments.map(({ id }) => id))
  ];
}

describePostgres("account export with disposable PostgreSQL", () => {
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
      await createProfileRepository(harness.database).ensure({ userId, now });
    }
  });

  it("exports only the requested owner's records, never another owner's", async () => {
    const mine = await seedOwner(ownerId, "Mine");
    const theirs = await seedOwner(otherOwnerId, "Theirs");
    const repository = createAccountExportRepository(harness.database);

    const exported = await repository.readOwnerSnapshot(ownerId);
    const serialized = JSON.stringify(exported);

    expect(exported.tasks.map(({ title }) => title).sort()).toEqual([
      "Mine first",
      "Mine second",
      "Mine trashed"
    ]);
    expect(serialized).not.toContain("Theirs");
    const theirIds = [
      theirs.first.id,
      theirs.second.id,
      theirs.trashed.id,
      theirs.listId,
      theirs.labelId
    ];
    for (const id of theirIds) expect(serialized).not.toContain(id);
    expect(serialized).not.toContain(otherOwnerId);
    expect(allIds(exported)).toEqual(expect.arrayContaining([mine.first.id, mine.listId]));

    const other = await repository.readOwnerSnapshot(otherOwnerId);
    expect(JSON.stringify(other)).not.toContain("Mine");
    expect(other.tasks).toHaveLength(3);
  });

  it("never reads credentials, payment identifiers, push keys, or blob paths", async () => {
    await seedOwner(ownerId, "Mine");

    const serialized = JSON.stringify(
      await createAccountExportRepository(harness.database).readOwnerSnapshot(ownerId)
    );

    for (const secret of Object.values(secrets)) expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain(vapidPublicKey);
    expect(serialized).not.toContain(ownerId);
  });

  it("carries ordering, organization, completion, trash, and provenance metadata", async () => {
    const mine = await seedOwner(ownerId, "Mine");
    await createTaskRepository(harness.database).setCompletion(ownerId, mine.second.id, true, now);

    const exported = await createAccountExportRepository(harness.database).readOwnerSnapshot(
      ownerId
    );
    const byTitle = new Map(exported.tasks.map((task) => [task.title, task]));
    const first = byTitle.get("Mine first")!;
    const second = byTitle.get("Mine second")!;
    const trashed = byTitle.get("Mine trashed")!;

    expect(first).toMatchObject({
      placement: { kind: "date", plannedDate: "2026-11-03" },
      listId: mine.listId,
      listPosition: 1,
      due: { date: "2026-11-05", time: "17:30" },
      labelIds: [mine.labelId],
      checklist: [{ title: "Mine step", completed: false, position: 1 }],
      attachments: [{ filename: "plan.png", contentType: "image/png", sizeBytes: 128 }],
      workSessions: [{ provider: "codex", clientName: "Codex", role: "worker" }]
    });
    expect([first.placementPosition, second.placementPosition].sort()).toEqual([1, 2]);
    expect(second.completedAt).not.toBeNull();
    expect(second.sources).toEqual([
      expect.objectContaining({ kind: "integration_source", provider: "linear" })
    ]);
    expect(trashed).toMatchObject({ placement: { kind: "braindump" }, placementPosition: null });
    expect(trashed.trashedAt).not.toBeNull();
    expect(exported.subscription).toEqual({
      plan: "weekly_eur",
      status: "active",
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pastDueSince: null
    });
    expect(exported.profile).toMatchObject({ timezone: "UTC", locale: "en" });
    expect(exported.dailyPlanningSessions).toEqual([
      { localDate: "2026-11-03", currentStep: "choose", completedAt: null }
    ]);
  });

  it("returns an empty, valid snapshot for an owner without planner data", async () => {
    const exported = await createAccountExportRepository(harness.database).readOwnerSnapshot(
      ownerId
    );

    expect(exported.profile).not.toBeNull();
    expect(exported.subscription).toBeNull();
    expect(exported.tasks).toEqual([]);
    expect(exported.lists).toEqual([]);
  });

  it("cascades one Auth identity through all seeded product records and preserves the other owner", async () => {
    await seedOwner(ownerId, "Mine");
    await seedOwner(otherOwnerId, "Theirs");
    const cleanup = createTaskAttachmentCleanupRepository(harness.database);
    await cleanup.prepareOwnerDeletion(ownerId);
    expect(await cleanup.list()).toEqual([]);
    const otherBefore = await createAccountExportRepository(harness.database).readOwnerSnapshot(
      otherOwnerId
    );

    await harness.queryRows('delete from neon_auth."user" where id = $1', [ownerId]);

    // Include every owner column in the migrated schema, not just the fixture's
    // current tables. The blob-deletion outbox deliberately survives the owner,
    // and so does the upload ledger, whose sweep deletes the owner's retried
    // uploads after the account is gone (ADR 0056, "Retry").
    const ownerTables = await harness.queryRows<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
       where table_schema = 'public' and data_type = 'uuid'
         and (column_name = 'owner_id' or (table_name = 'profiles' and column_name = 'user_id'))
         and table_name not in ('task_attachment_cleanup', 'task_attachment_uploads')`
    );
    expect(ownerTables.length).toBeGreaterThan(30);
    for (const { table_name: table, column_name: column } of ownerTables) {
      const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`;
      const [row] = await harness.queryRows<{ remaining: number }>(
        `select count(*)::integer as remaining from ${identifier(table)} where ${identifier(column)} = $1`,
        [ownerId]
      );
      expect(row?.remaining, table).toBe(0);
    }
    const [auth] = await harness.queryRows<{ remaining: number }>(
      'select count(*)::integer as remaining from neon_auth."user" where id = $1',
      [ownerId]
    );
    expect(auth?.remaining).toBe(0);
    expect(
      await createAccountExportRepository(harness.database).readOwnerSnapshot(otherOwnerId)
    ).toEqual(otherBefore);
    expect(await cleanup.list()).toEqual([
      expect.objectContaining({
        ownerId,
        pathname: `${secrets.blobPath}-Mine`,
        readyAt: null
      })
    ]);
    // The orphan-profile predicate makes response loss or activation failure
    // recoverable: the worker can drain this row without the deleted session.
    await cleanup.complete(`${secrets.blobPath}-Mine`);
    expect(await cleanup.list()).toEqual([]);
  });

  it("rolls back Auth deletion on a database failure and safely retries without losing planner data", async () => {
    await seedOwner(ownerId, "Mine");
    const cleanup = createTaskAttachmentCleanupRepository(harness.database);
    await cleanup.prepareOwnerDeletion(ownerId);
    const before = await createAccountExportRepository(harness.database).readOwnerSnapshot(ownerId);
    const connection = await harness.connect();
    try {
      await connection.queryRows("begin");
      // An ephemeral trigger models a database-side Auth deletion failure. Its
      // whole transaction is rolled back; nothing touches a managed live schema.
      await connection.queryRows(`create function public.reject_test_account_delete() returns trigger
        language plpgsql as $$ begin raise exception 'synthetic deletion failure'; end $$`);
      await connection.queryRows(`create trigger reject_test_account_delete before delete on neon_auth."user"
        for each row execute function public.reject_test_account_delete()`);
      await expect(
        connection.queryRows('delete from neon_auth."user" where id = $1', [ownerId])
      ).rejects.toThrow("synthetic deletion failure");
      await connection.queryRows("rollback");
    } finally {
      await connection.queryRows("rollback");
      await connection.close();
    }
    expect(
      await createAccountExportRepository(harness.database).readOwnerSnapshot(ownerId)
    ).toEqual(before);
    expect(await cleanup.list()).toEqual([]);
    const [identity] = await harness.queryRows<{ id: string }>(
      'select id from neon_auth."user" where id = $1',
      [ownerId]
    );
    expect(identity?.id).toBe(ownerId);
    await cleanup.prepareOwnerDeletion(ownerId);
    await harness.queryRows('delete from neon_auth."user" where id = $1', [ownerId]);
    expect((await cleanup.list()).map(({ pathname }) => pathname)).toEqual([
      `${secrets.blobPath}-Mine`
    ]);
    await cleanup.complete(`${secrets.blobPath}-Mine`);
  });
});
