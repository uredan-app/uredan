import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createWorkSourceRepository } from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "9f000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-10T08:00:00.000Z");

let harness: PostgresTestHarness;

async function publicTables(): Promise<string[]> {
  const rows = await harness.queryRows<{ name: string }>(
    `select format('%I.%I', table_schema, table_name) as name
     from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'
     order by table_name`
  );
  return rows.map(({ name }) => name);
}

async function nonEmptyTables(): Promise<string[]> {
  const nonEmpty: string[] = [];
  for (const name of await publicTables()) {
    const [row] = await harness.queryRows<{ found: boolean }>(
      `select exists (select 1 from ${name}) as found`
    );
    if (row?.found) nonEmpty.push(name);
  }
  return nonEmpty;
}

describePostgres("PostgreSQL test harness reset", () => {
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

  it("empties every public table, including tables no owner cascade reaches", async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    // Neither table references an owner, so only a reset that covers the whole schema clears
    // them. A delivery left behind made the next run's first delivery look like a duplicate.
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
    await harness.queryRows("insert into task_attachment_cleanup (pathname) values ($1)", [
      `attachments/${ownerId}/harness-reset`
    ]);
    await expect(nonEmptyTables()).resolves.toEqual([
      "public.github_webhook_deliveries",
      "public.task_attachment_cleanup"
    ]);

    await harness.reset();

    expect((await publicTables()).length).toBeGreaterThan(50);
    await expect(nonEmptyTables()).resolves.toEqual([]);
    await expect(harness.queryRows('select id from neon_auth."user"')).resolves.toEqual([]);
  });
});
