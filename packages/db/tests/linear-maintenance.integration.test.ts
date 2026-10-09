import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearMaintenanceRepository,
  createProfileRepository
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const owner = "91000000-0000-4000-8000-000000000001";
const otherOwner = "91000000-0000-4000-8000-000000000002";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;
const repository = () => createLinearMaintenanceRepository(harness.database);
async function seedOwners(owners: string[]) {
  await harness.seedAuthUsers(owners);
  for (const userId of owners)
    await createProfileRepository(harness.database).ensureWithTrial({
      userId,
      timezone: "Europe/Zagreb",
      now: new Date()
    });
}
async function oauth(
  user = owner,
  expired = true,
  provider = "linear",
  outcome: string | null = null
) {
  const id = randomUUID();
  await harness.queryRows(
    `insert into integration_oauth_transactions
    (id,owner_id,provider,state_hash,session_id_hash,session_id_key_version,mode,authorization_intent,
     payload_ciphertext,payload_nonce,payload_auth_tag,payload_key_version,created_at,updated_at,expires_at,consumed_at,outcome)
    values ($1,$2,$3,$4,$5,'v1','connect','connect',$6,$7,$8,'lost-test-key',
      case when $9 then now()-interval '20 minutes' else now() end, now(),
      case when $9 then now()-interval '10 minutes' else now()+interval '10 minutes' end,
      case when $10::text is null then null else now() end,$10)`,
    [
      id,
      user,
      provider,
      hash(id),
      hash("session"),
      "A".repeat(32),
      "B".repeat(16),
      "C".repeat(22),
      expired,
      outcome
    ]
  );
  return id;
}
async function remaining(user = owner) {
  return harness.queryRows(
    "select id,provider,outcome from integration_oauth_transactions where owner_id=$1 order by id",
    [user]
  );
}

describePostgres("scheduled Linear owner retention", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30000);
  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
  });
  beforeEach(async () => {
    await harness.reset();
    await seedOwners([owner, otherOwner]);
  });

  it.each([null, "cancelled", "permission_required", "unsupported_account", "error"])(
    "removes expired %s OAuth material, preserving valid rows and another owner/provider",
    async (outcome) => {
      await oauth(owner, true, "linear", outcome);
      const valid = await oauth(owner, false, "linear", outcome);
      const gmail = await oauth(owner, true, "gmail");
      const foreign = await oauth(otherOwner);
      expect(await repository().purgeExpired(owner)).toEqual({
        skipped: false,
        expiredOAuthTransactions: 1,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      });
      expect((await remaining()).map(({ id }) => id).sort()).toEqual([valid, gmail].sort());
      expect((await remaining(otherOwner))[0].id).toBe(foreign);
    }
  );

  it("removes consumed and acknowledged state without deleting the referenced connection", async () => {
    const connection = await createLinearConnectionRepository(harness.database).confirmConnection(
      owner,
      {
        id: randomUUID(),
        provider: "linear",
        providerInstance: randomUUID(),
        providerSubjectHash: hash("viewer"),
        providerSubjectKeyVersion: "v1",
        providerSubjectCandidates: [{ hash: hash("viewer"), keyVersion: "v1" }],
        providerAccountHash: hash("account"),
        providerAccountKeyVersion: "v1",
        providerAccountCandidates: [{ hash: hash("account"), keyVersion: "v1" }],
        accountLabel: "Synthetic account",
        grantedScopes: ["read"],
        secret: {
          ciphertext: "A".repeat(32),
          nonce: "B".repeat(16),
          authTag: "C".repeat(22),
          keyVersion: "v1"
        },
        accessTokenExpiresAt: new Date(Date.now() + 3600000),
        refreshTokenExpiresAt: null
      }
    );
    const id = await oauth();
    await harness.queryRows(
      "update integration_oauth_transactions set consumed_at=now(),outcome='connected',resulting_connection_id=$2 where owner_id=$3 and id=$1",
      [id, connection.connection.id, owner]
    );
    const consumed = await oauth();
    await harness.queryRows(
      "update integration_oauth_transactions set consumed_at=now() where owner_id=$2 and id=$1",
      [consumed, owner]
    );
    const before = await createLinearConnectionRepository(harness.database).getConnection(
      owner,
      connection.connection.id
    );
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(2);
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(
        owner,
        connection.connection.id
      )
    ).toEqual(before);
  });

  it("honors row limits and makes repeatable progress", async () => {
    for (let i = 0; i < 5; i++) await oauth();
    expect((await repository().purgeExpired(owner, 2)).expiredOAuthTransactions).toBe(2);
    expect((await repository().purgeExpired(owner, 2)).expiredOAuthTransactions).toBe(2);
    expect((await repository().purgeExpired(owner, 2)).expiredOAuthTransactions).toBe(1);
    expect((await repository().purgeExpired(owner, 2)).expiredOAuthTransactions).toBe(0);
  });

  it.each([31, 19])(
    "skips busy owner namespace %s without waiting or deleting",
    async (namespace) => {
      await oauth();
      const blocker = await harness.connect();
      try {
        await blocker.queryRows("begin");
        await blocker.queryRows(
          "select pg_advisory_xact_lock(hashtextextended($1::text,$2::bigint))",
          [owner, namespace]
        );
        expect(await repository().purgeExpired(owner)).toMatchObject({
          skipped: true,
          expiredOAuthTransactions: 0
        });
        expect(await remaining()).toHaveLength(1);
      } finally {
        await blocker.queryRows("rollback");
        await blocker.close();
      }
    }
  );

  it("skips an active deletion fence and retries after its expiry", async () => {
    await oauth();
    await harness.queryRows(
      "insert into calendar_account_deletion_fences(owner_id,claim_token,updated_at,claim_expires_at) values($1,$2,now(),now()+interval '1 minute')",
      [owner, randomUUID()]
    );
    expect((await repository().purgeExpired(owner)).skipped).toBe(true);
    await harness.queryRows(
      "update calendar_account_deletion_fences set updated_at=now()-interval '2 minutes',claim_expires_at=now()-interval '1 minute' where owner_id=$1",
      [owner]
    );
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(1);
  });

  it("skips row-locked OAuth state and later drains it", async () => {
    const id = await oauth();
    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      await blocker.queryRows(
        "select id from integration_oauth_transactions where owner_id=$1 and id=$2 for update",
        [owner, id]
      );
      expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(0);
    } finally {
      await blocker.queryRows("rollback");
      await blocker.close();
    }
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(1);
  });

  it("preserves a valid state through consume/result replay while retention runs", async () => {
    const id = await oauth(owner, false);
    const connection = createLinearConnectionRepository(harness.database);
    const input = {
      ownerId: owner,
      stateHash: hash(id),
      sessionIdCandidates: [{ hash: hash("session"), keyVersion: "v1" }]
    };
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(0);
    expect((await connection.consumeOAuthTransaction(input))?.id).toBe(id);
    await connection.completeOAuthTransaction(owner, id, "cancelled");
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(0);
    expect((await connection.getOAuthTransactionResult(input))?.outcome).toBe("cancelled");
  });

  it("rolls back a failing OAuth deletion before continuing", async () => {
    await oauth();
    await oauth();
    await harness.queryRows(
      "create function synthetic_linear_retention_fail() returns trigger language plpgsql as $$begin raise exception 'synthetic rollback'; end$$"
    );
    await harness.queryRows(
      "create trigger synthetic_linear_retention_fail before delete on integration_oauth_transactions for each row execute function synthetic_linear_retention_fail()"
    );
    try {
      await expect(repository().purgeExpired(owner)).rejects.toThrow();
      expect(await remaining()).toHaveLength(2);
    } finally {
      await harness.queryRows(
        "drop trigger synthetic_linear_retention_fail on integration_oauth_transactions"
      );
      await harness.queryRows("drop function synthetic_linear_retention_fail()");
    }
    expect((await repository().purgeExpired(owner)).expiredOAuthTransactions).toBe(2);
  });

  it("discovers only expired Linear work and completes a drained queue", async () => {
    await oauth(owner, false);
    await oauth(owner, true, "gmail");
    await oauth(otherOwner);
    const claims = await repository().claimDueOwners();
    expect(claims).toHaveLength(1);
    expect(claims[0].ownerId).toBe(otherOwner);
    expect(await repository().claimDueOwners()).toEqual([]);
    await repository().purgeExpired(otherOwner);
    expect(await repository().completeOwner(otherOwner, claims[0].claimToken)).toBe(true);
    expect(await repository().backlog()).toEqual({
      pendingOwners: 0,
      backlogLimited: false,
      oldestPendingSeconds: 0
    });
  });

  it("bounds claims and prevents overlapping ticks from sharing an owner", async () => {
    const owners = Array.from({ length: 8 }, () => randomUUID());
    await seedOwners(owners);
    for (const user of owners) await oauth(user);
    const [one, two] = await Promise.all([
      repository().claimDueOwners(),
      repository().claimDueOwners()
    ]);
    expect(one.length).toBeLessThanOrEqual(4);
    expect(two.length).toBeLessThanOrEqual(4);
    expect(new Set([...one, ...two].map(({ ownerId }) => ownerId)).size).toBe(
      one.length + two.length
    );
    expect(one.length + two.length).toBe(8);
    expect(await repository().claimDueOwners()).toEqual([]);
  });

  it("rotates busy/partially drained owners behind other queued owners", async () => {
    await oauth(owner);
    await oauth(owner);
    await oauth(otherOwner);
    const [first] = await repository().claimDueOwners(1);
    await repository().purgeExpired(first.ownerId, 1);
    await repository().completeOwner(first.ownerId, first.claimToken);
    const [second] = await repository().claimDueOwners(1);
    expect(second.ownerId).not.toBe(first.ownerId);
    await repository().completeOwner(second.ownerId, second.claimToken);
    const [third] = await repository().claimDueOwners(1);
    expect(third.ownerId).toBe(first.ownerId);
  });

  it("reclaims crashed leases and rejects wrong-owner/token or expired completion", async () => {
    await oauth();
    const [first] = await repository().claimDueOwners();
    expect(await repository().completeOwner(otherOwner, first.claimToken)).toBe(false);
    expect(await repository().completeOwner(owner, randomUUID())).toBe(false);
    await harness.queryRows(
      "update linear_maintenance_owners set last_attempt_at=now()-interval '3 minutes',claim_expires_at=now()-interval '1 minute' where owner_id=$1",
      [owner]
    );
    expect(await repository().completeOwner(owner, first.claimToken)).toBe(false);
    const [second] = await repository().claimDueOwners();
    expect(second.ownerId).toBe(owner);
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(await repository().completeOwner(owner, first.claimToken)).toBe(false);
    expect(await repository().completeOwner(owner, second.claimToken)).toBe(true);
  });

  it("keeps newly remaining work queued and discoverable after completion", async () => {
    await oauth();
    const [claim] = await repository().claimDueOwners();
    await repository().purgeExpired(owner);
    await oauth();
    expect(await repository().completeOwner(owner, claim.claimToken)).toBe(true);
    expect((await repository().claimDueOwners())[0].ownerId).toBe(owner);
  });

  it("reports clipped backlog and bounded age without returning identities", async () => {
    const owners = Array.from({ length: 1001 }, () => randomUUID());
    await harness.seedAuthUsers(owners);
    await harness.queryRows(
      "insert into profiles(user_id,timezone,trial_started_at,trial_ends_at) select value::uuid,'Europe/Zagreb',now(),now()+interval '3 days' from jsonb_array_elements_text($1::jsonb) ids(value)",
      [JSON.stringify(owners)]
    );
    await harness.queryRows(
      "insert into linear_maintenance_owners(owner_id,pending_since) select value::uuid,now()-interval '2 days' from jsonb_array_elements_text($1::jsonb) ids(value)",
      [JSON.stringify(owners)]
    );
    const value = await repository().backlog();
    expect(value).toMatchObject({ pendingOwners: 1000, backlogLimited: true });
    expect(value.oldestPendingSeconds).toBeGreaterThanOrEqual(172800);
    expect(JSON.stringify(value)).not.toContain(owners[0]);
  });

  it("clears the queue in explicit owner data purge and profile deletion", async () => {
    await oauth();
    await oauth(otherOwner);
    await repository().claimDueOwners();
    await createLinearAdministrationRepository(harness.database).purgeOwnerData(owner);
    expect(
      await harness.queryRows("select owner_id from linear_maintenance_owners where owner_id=$1", [
        owner
      ])
    ).toEqual([]);
    expect(
      await harness.queryRows("select owner_id from linear_maintenance_owners where owner_id=$1", [
        otherOwner
      ])
    ).toHaveLength(1);
    await harness.queryRows("delete from profiles where user_id=$1", [otherOwner]);
    expect((await repository().backlog()).pendingOwners).toBe(0);
  });

  it.each([0, 501, 1.5, Number.NaN])("rejects unsafe row limit %s before work", async (limit) => {
    await expect(repository().purgeExpired(owner, limit)).rejects.toMatchObject({
      name: "ZodError"
    });
  });
  it.each([0, 5, 1.5])("rejects unsafe owner limit %s", async (limit) => {
    await expect(repository().claimDueOwners(limit)).rejects.toMatchObject({ name: "ZodError" });
  });
  it("rejects malformed owner and claim authority", async () => {
    await expect(repository().purgeExpired("not-an-owner")).rejects.toMatchObject({
      name: "ZodError"
    });
    await expect(repository().completeOwner(owner, "not-a-token")).rejects.toMatchObject({
      name: "ZodError"
    });
  });
});
