import { createHash, randomUUID } from "node:crypto";
import { createLinearConnectionRepository, createProfileRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/cron/purge-linear-retention/route";
import { seedLinearPostgresAccount } from "../../test-fixtures/linear-postgres";
import { linearObservationFixture as f } from "../../test-fixtures/linear-observations";

const blob = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@vercel/blob", () => ({
  ...blob,
  BlobPreconditionFailedError: class extends Error {}
}));

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
const original = { ...process.env };
const otherOwner = "a1000000-0000-4000-8000-000000000002";
const cronSecret = "synthetic-linear-retention-cron-secret-0001";
async function seedOAuth(owner: string = f.ownerId, expired = true) {
  const id = randomUUID();
  const hash = (v: string) => createHash("sha256").update(v).digest("hex");
  await createLinearConnectionRepository(harness.database).createOAuthTransaction(owner, {
    id,
    provider: "linear",
    stateHash: hash(id),
    sessionIdHash: hash("session"),
    sessionIdKeyVersion: "v1",
    mode: "connect",
    authorizationIntent: "connect",
    payload: {
      ciphertext: "A".repeat(32),
      nonce: "B".repeat(16),
      authTag: "C".repeat(22),
      keyVersion: "v1"
    },
    expiresAt: new Date(Date.now() + 600000)
  });
  if (expired)
    await harness.queryRows(
      "update integration_oauth_transactions set created_at=now()-interval '20 minutes',expires_at=now()-interval '10 minutes' where owner_id=$1 and id=$2",
      [owner, id]
    );
  return id;
}
const run = (authorization = `Bearer ${cronSecret}`) =>
  GET(
    new Request("https://app.uredan.example/api/cron/purge-linear-retention", {
      headers: { authorization }
    })
  );
describePostgres("Linear retention route → application → PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30000);
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId, otherOwner]);
    for (const userId of [f.ownerId, otherOwner])
      await createProfileRepository(harness.database).ensure({
        userId,
        timezone: "Europe/Zagreb"
      });
    for (const key of Object.keys(process.env))
      if (key.startsWith("UREDAN_LINEAR_")) delete process.env[key];
    process.env.UREDAN_LINEAR_ENABLED = "false";
    process.env.CRON_SECRET = cronSecret;
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  });
  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
  });
  it("purges expired OAuth and both projection kinds without provider keys or network I/O", async () => {
    const account = await seedLinearPostgresAccount(harness);
    const valid = await seedOAuth(f.ownerId, false);
    await seedOAuth();
    await harness.queryRows(
      "update linear_work_observations set last_confirmed_at=now()-interval '8 days',retention_expires_at=now()-interval '1 day' where owner_id=$1",
      [f.ownerId]
    );
    await harness.queryRows(
      "update linear_source_metadata set last_confirmed_at=now()-interval '8 days' where owner_id=$1",
      [f.ownerId]
    );
    const before = await createLinearConnectionRepository(harness.database).getConnection(
      f.ownerId,
      account.connection.id
    );
    const fetch = vi.spyOn(globalThis, "fetch");
    const response = await run();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      claimed: 1,
      processed: 1,
      expiredOAuthTransactions: 1,
      expiredObservations: 2,
      expiredUnlinkedMetadata: 2,
      pendingOwners: 0,
      healthy: true
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await harness.queryRows("select id from integration_oauth_transactions where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([{ id: valid }]);
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(
        f.ownerId,
        account.connection.id
      )
    ).toEqual(before);
    expect(
      await harness.queryRows("select id from integration_source_resources where owner_id=$1", [
        f.ownerId
      ])
    ).toHaveLength(2);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(f.ownerId);
  });
  it("leaves database/queue untouched when internal authentication is absent", async () => {
    const id = await seedOAuth();
    expect((await run("Bearer wrong-secret")).status).toBe(401);
    expect(
      await harness.queryRows("select id from integration_oauth_transactions where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([{ id }]);
    expect(await harness.queryRows("select * from linear_maintenance_owners")).toEqual([]);
  });
  it("finds rows that became due between idle checks at the next aligned repair", async () => {
    const start = Date.parse("2026-12-07T06:00:07Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    process.env.VERCEL_ENV = "production";
    process.env.VERCEL_DEPLOYMENT_ID = "test-linear-retention";
    process.env.UREDAN_DUE_WORK_WAKEUPS_DISABLED = "false";
    process.env.BLOB_READ_WRITE_TOKEN = "test-private-blob-token";
    let body: string | undefined;
    blob.get.mockImplementation(async () =>
      body
        ? {
            statusCode: 200,
            blob: { etag: '"linear-test"', size: body.length },
            stream: new Response(body).body
          }
        : null
    );
    blob.put.mockImplementation(async (_path, content) => {
      body = content;
    });

    expect(await (await run()).json()).toMatchObject({ claimed: 0, healthy: true });
    clock.mockRestore();
    const expired = await seedOAuth();
    const rows = () =>
      harness.queryRows("select id from integration_oauth_transactions where owner_id=$1", [
        f.ownerId
      ]);
    vi.spyOn(Date, "now").mockReturnValue(start + 5 * 60_000);
    expect(await (await run()).json()).toEqual({ skipped: true });
    expect(await rows()).toEqual([{ id: expired }]);
    vi.spyOn(Date, "now").mockReturnValue(start + 10 * 60_000);
    expect(await (await run()).json()).toMatchObject({
      claimed: 1,
      expiredOAuthTransactions: 1,
      healthy: true
    });
    expect(await rows()).toEqual([]);
  });
  it("rolls back all owner categories if the last metadata deletion fails, while another owner succeeds", async () => {
    await seedLinearPostgresAccount(harness);
    const first = await seedOAuth();
    await seedOAuth(otherOwner);
    await harness.queryRows(
      "update linear_work_observations set last_confirmed_at=now()-interval '8 days',retention_expires_at=now()-interval '1 day' where owner_id=$1",
      [f.ownerId]
    );
    await harness.queryRows(
      "update linear_source_metadata set last_confirmed_at=now()-interval '8 days' where owner_id=$1",
      [f.ownerId]
    );
    await harness.queryRows(
      "create function synthetic_route_retention_failure() returns trigger language plpgsql as $$begin raise exception 'private synthetic provider payload'; end$$"
    );
    await harness.queryRows(
      "create trigger synthetic_route_retention_failure before delete on linear_source_metadata for each row execute function synthetic_route_retention_failure()"
    );
    try {
      const response = await run();
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        claimed: 2,
        processed: 1,
        failed: 1,
        expiredOAuthTransactions: 1,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0,
        pendingOwners: 1,
        healthy: false
      });
      expect(
        await harness.queryRows("select id from integration_oauth_transactions where owner_id=$1", [
          f.ownerId
        ])
      ).toEqual([{ id: first }]);
      expect(
        await harness.queryRows(
          "select resource_id from linear_work_observations where owner_id=$1",
          [f.ownerId]
        )
      ).toHaveLength(2);
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
        "private synthetic"
      );
    } finally {
      await harness.queryRows(
        "drop trigger synthetic_route_retention_failure on linear_source_metadata"
      );
      await harness.queryRows("drop function synthetic_route_retention_failure()");
    }
    expect((await run()).status).toBe(200);
  });
  it("rotates a busy owner and drains it on a later run", async () => {
    await seedOAuth();
    await seedOAuth(otherOwner);
    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text,31))", [
        f.ownerId
      ]);
      const response = await run();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        processed: 1,
        skipped: 1,
        pendingOwners: 1,
        healthy: true
      });
    } finally {
      await blocker.queryRows("rollback");
      await blocker.close();
    }
    const response = await run();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 1, pendingOwners: 0, healthy: true });
  });
});
