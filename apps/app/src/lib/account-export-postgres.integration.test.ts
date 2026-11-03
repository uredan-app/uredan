import { createHash } from "node:crypto";

import {
  accountExportOutputSchemaV1,
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal
} from "@uredan/application";
import { createProfileRepository, createTaskRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createAccountExportApplicationRuntime } from "./account-export-server";

vi.mock("server-only", () => ({}));

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "f1000000-0000-4000-8000-000000000001";
const otherOwnerId = "f1000000-0000-4000-8000-000000000002";
const now = new Date("2026-11-03T08:00:00.000Z");

let harness: PostgresTestHarness;

function linearDigest(owner: string, immutableResourceId: string): string {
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

async function seed(owner: string, prefix: string) {
  const tasks = createTaskRepository(harness.database);
  const task = await tasks.create(owner, { title: `${prefix} task`, plannedDate: "2026-11-03" });
  const [list] = await harness.queryRows<{ id: string }>(
    "insert into task_lists (owner_id, name, icon, color_token) values ($1, $2, 'house', 'teal') returning id",
    [owner, `${prefix} list`]
  );
  await harness.queryRows(
    "insert into task_list_custom_icons (owner_id, list_id, content_type, content_base64, byte_size) values ($1, $2, 'image/png', 'iVBORw0KGgo=', 8)",
    [owner, list!.id]
  );
  const [label] = await harness.queryRows<{ id: string }>(
    `insert into task_labels (id, owner_id, name, normalized_name, color_token, sort_key)
     values (gen_random_uuid(), $1, $2, lower($2), 'amber', 1) returning id`,
    [owner, `${prefix} label`]
  );
  await harness.queryRows(
    "update task_organization set list_id = $3 where task_id = $1 and owner_id = $2",
    [task.id, owner, list!.id]
  );
  await harness.queryRows(
    "insert into task_label_assignments (owner_id, task_id, label_id) values ($1, $2, $3)",
    [owner, task.id, label!.id]
  );
  await harness.queryRows(
    "insert into task_due (task_id, owner_id, due_date) values ($1, $2, '2026-11-06')",
    [task.id, owner]
  );
  await harness.queryRows(
    `insert into task_work_sessions (id, owner_id, task_id, oauth_client_id, provider, client_name, role, status, reference_url)
     values (gen_random_uuid(), $1, $2, 'client_secret_value', 'codex', 'Codex', 'worker', 'working', 'codex://task/1')`,
    [owner, task.id]
  );
  const immutableId = `${prefix}-linear-issue`;
  const [resource] = await harness.queryRows<{ id: string }>(
    `insert into integration_source_resources
       (owner_id, provider, provider_instance, resource_type, immutable_resource_id, source_identity_digest)
     values ($1, 'linear', 'linear.app', 'issue', $2, $3) returning id`,
    [owner, immutableId, linearDigest(owner, immutableId)]
  );
  await harness.queryRows(
    `insert into task_integration_source_links (owner_id, task_id, resource_id, provider, direction_policy_version)
     values ($1, $2, $3, 'linear', 'observe-only-v1')`,
    [owner, task.id, resource!.id]
  );
  await harness.queryRows(
    `insert into subscriptions (owner_id, stripe_customer_id, stripe_subscription_id, plan, provider_status, cancel_at_period_end, current_period_end)
     values ($1, $2, $3, 'annual_eur', 'canceled', true, '2026-10-30T00:00:00Z')`,
    [owner, `cus_secret_value_${prefix}`, `sub_secret_value_${prefix}`]
  );
  return { task, listId: list!.id };
}

describePostgres("account export runtime with disposable PostgreSQL", () => {
  const previousBillingMode = process.env.UREDAN_BILLING_MODE;

  beforeAll(async () => {
    process.env.UREDAN_BILLING_MODE = "mock";
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (previousBillingMode === undefined) delete process.env.UREDAN_BILLING_MODE;
    else process.env.UREDAN_BILLING_MODE = previousBillingMode;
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
      // A trial that ended a month ago makes both planners read-only.
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        now: new Date("2026-10-01T08:00:00.000Z")
      });
    }
  });

  it("exports a strict v1 document for a read-only owner without other owners' data", async () => {
    const mine = await seed(ownerId, "Mine");
    await seed(otherOwnerId, "Theirs");
    const principal = createTrustedBrowserPrincipal(ownerId);

    const document = await createAccountExportApplicationRuntime(
      principal,
      new Headers(),
      now
    ).exportAccountData(principal, {});
    const serialized = JSON.stringify(document);

    expect(accountExportOutputSchemaV1.parse(document)).toEqual(document);
    expect(document.access).toMatchObject({ canWrite: false, entitlementState: "read_only" });
    expect(document.subscription).toEqual({
      plan: "annual_eur",
      status: "canceled",
      currentPeriodEnd: "2026-10-30T00:00:00.000Z",
      cancelAtPeriodEnd: true,
      pastDueSince: null
    });
    expect(document.tasks).toEqual([
      expect.objectContaining({
        id: mine.task.id,
        title: "Mine task",
        listId: mine.listId,
        due: { date: "2026-11-06", time: null },
        sources: [expect.objectContaining({ kind: "integration_source", provider: "linear" })]
      })
    ]);
    expect(document.lists[0]?.customIcon).toEqual({
      contentType: "image/png",
      contentBase64: "iVBORw0KGgo="
    });
    expect(serialized).not.toContain("Theirs");
    expect(serialized).not.toMatch(/secret_value|cus_|sub_|Mine-linear-issue/);
    expect(serialized).not.toContain(ownerId);
  });

  it("serves the same document to an MCP principal with both read scopes", async () => {
    await seed(ownerId, "Mine");
    const browser = createTrustedBrowserPrincipal(ownerId);
    const mcp = createTrustedApplicationPrincipal({
      subject: ownerId,
      transport: "mcp",
      clientId: "client_export",
      scopes: ["tasks:read", "preferences:read"]
    });

    const [fromBrowser, fromMcp] = await Promise.all([
      createAccountExportApplicationRuntime(browser, new Headers(), now).exportAccountData(
        browser,
        {}
      ),
      createAccountExportApplicationRuntime(mcp, new Headers(), now).exportAccountData(mcp, {})
    ]);

    expect(fromMcp).toEqual(fromBrowser);
  });
});
