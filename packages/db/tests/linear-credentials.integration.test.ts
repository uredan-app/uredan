import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearConnectionRepository,
  createLinearCredentialRepository,
  createProfileRepository
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const owner = "81000000-0000-4000-8000-000000000001";
const otherOwner = "81000000-0000-4000-8000-000000000002";
const workspace = "82000000-0000-4000-8000-000000000001";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};
const rotatedSecret = { ...secret, ciphertext: "D".repeat(32) };
let harness: PostgresTestHarness;
let connectionId: string;

async function claim() {
  const result = await createLinearCredentialRepository(harness.database).claimRefresh(
    owner,
    connectionId
  );
  if (result.kind !== "claimed") throw new Error("Expected a credential refresh claim.");
  return result.claim;
}

async function complete(value: Awaited<ReturnType<typeof claim>>) {
  return createLinearCredentialRepository(harness.database).completeRefresh(owner, connectionId, {
    claimToken: value.claimToken,
    credentialDigest: value.credentialDigest,
    expectedGrantRevision: value.connection.grantRevision,
    secret: rotatedSecret,
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000)
  });
}

describePostgres("Linear rotating credential fences", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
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
    await harness.seedAuthUsers([owner, otherOwner]);
    for (const userId of [owner, otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
    const subject = { hash: hash("synthetic-viewer"), keyVersion: "v1" };
    const account = { hash: hash("synthetic-account"), keyVersion: "v1" };
    const saved = await createLinearConnectionRepository(harness.database).confirmConnection(
      owner,
      {
        id: randomUUID(),
        provider: "linear",
        providerInstance: workspace,
        providerSubjectHash: subject.hash,
        providerSubjectKeyVersion: subject.keyVersion,
        providerSubjectCandidates: [subject],
        providerAccountHash: account.hash,
        providerAccountKeyVersion: account.keyVersion,
        providerAccountCandidates: [account],
        accountLabel: "Synthetic account",
        grantedScopes: ["read"],
        secret,
        accessTokenExpiresAt: new Date(Date.now() + 30_000),
        refreshTokenExpiresAt: null
      }
    );
    connectionId = saved.connection.id;
  });

  it("allows one worker, coalesces followers and atomically stores rotation without changing grant authority", async () => {
    const repository = createLinearCredentialRepository(harness.database);
    const results = await Promise.all([
      repository.claimRefresh(owner, connectionId),
      repository.claimRefresh(owner, connectionId)
    ]);
    expect(results.map((item) => item.kind).sort()).toEqual(["claimed", "coalesced"]);
    const first = results.find((item) => item.kind === "claimed");
    if (first?.kind !== "claimed") throw new Error("No claim");
    const updated = await complete(first.claim);
    expect(updated?.secretCiphertext).toBe(rotatedSecret.ciphertext);
    expect(updated?.grantRevision).toBe(1);
    expect(updated?.grantedScopes).toEqual(["read"]);
    expect(await repository.claimRefresh(owner, connectionId)).toMatchObject({ kind: "usable" });
    expect(await complete(first.claim)).toBeNull();
    expect(
      await harness.queryRows(
        "select * from linear_credential_refresh_claims where owner_id = $1",
        [owner]
      )
    ).toEqual([]);
  });

  it("preserves the original replay deadline after a lost response and fences the first worker", async () => {
    const repository = createLinearCredentialRepository(harness.database);
    const first = await claim();
    await repository.releaseRefresh(owner, connectionId, first.claimToken);
    const second = await claim();
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(second.credentialDigest).toBe(first.credentialDigest);
    expect(second.replayExpiresAt).toEqual(first.replayExpiresAt);
    expect(second.connection.secretCiphertext).toBe(secret.ciphertext);
    expect(await complete(first)).toBeNull();
    expect((await complete(second))?.secretCiphertext).toBe(rotatedSecret.ciphertext);
  });

  it("stops replay outside the bounded grace instead of extending an uncertain refresh", async () => {
    await claim();
    await harness.queryRows(
      `update linear_credential_refresh_claims
      set first_dispatched_at = statement_timestamp() - interval '26 minutes',
          replay_expires_at = statement_timestamp() - interval '1 minute',
          claim_expires_at = statement_timestamp() - interval '2 minutes', updated_at = statement_timestamp()
      where owner_id = $1 and connection_id = $2`,
      [owner, connectionId]
    );
    expect(
      await createLinearCredentialRepository(harness.database).claimRefresh(owner, connectionId)
    ).toEqual({ kind: "recovery_required" });
  });

  it("rejects wrong owners, changed grants and credentials from a replaced authorization", async () => {
    const first = await claim();
    await expect(
      createLinearCredentialRepository(harness.database).claimRefresh(otherOwner, connectionId)
    ).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows(
      "update integration_connections set grant_revision = grant_revision + 1, secret_ciphertext = $3 where owner_id = $1 and id = $2",
      [owner, connectionId, "E".repeat(32)]
    );
    expect(await complete(first)).toBeNull();
    const fresh = await claim();
    expect(fresh.credentialDigest).not.toBe(first.credentialDigest);
    expect(fresh.connection.grantRevision).toBe(2);
  });

  it("fences revoked grants and disconnect, cascading only local refresh state", async () => {
    const first = await claim();
    await harness.queryRows(
      "update integration_connections set health = 'revoked' where owner_id = $1 and id = $2",
      [owner, connectionId]
    );
    expect(await complete(first)).toBeNull();
    expect(
      await createLinearCredentialRepository(harness.database).claimRefresh(owner, connectionId)
    ).toEqual({ kind: "recovery_required" });
    expect(
      await createLinearConnectionRepository(harness.database).purgeConnection(owner, connectionId)
    ).toBe(true);
    expect(
      await harness.queryRows(
        "select * from linear_credential_refresh_claims where owner_id = $1",
        [owner]
      )
    ).toEqual([]);
    await expect(complete(first)).rejects.toMatchObject({ code: "conflict" });
  });
});
