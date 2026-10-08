import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createIntegrationConnectionRepository, createProfileRepository } from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const owner = "71000000-0000-4000-8000-000000000001";
const otherOwner = "71000000-0000-4000-8000-000000000002";
const workspace = "72000000-0000-4000-8000-000000000001";
const otherWorkspace = "72000000-0000-4000-8000-000000000002";
const source = "73000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-09T08:00:00.000Z");
let harness: PostgresTestHarness;
let connectionId: string;
let subjectId: string;
let resourceId: string;

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function insertMetadata(
  ownerValue = owner,
  provider = "linear",
  url = "https://linear.app/synthetic/issue/SYN-1/test"
) {
  return harness.queryRows(
    `insert into linear_source_metadata
     (resource_id,owner_id,provider,workspace_id,resource_kind,title,identifier,external_url,last_confirmed_at)
     values ($1,$2,$3,$4,'issue','Synthetic issue','SYN-1',$5,$6)`,
    [resourceId, ownerValue, provider, workspace, url, now]
  );
}

async function insertScope(ownerValue = owner, subject = subjectId) {
  return harness.queryRows(
    `insert into linear_connection_scopes
     (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope)
     values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic','{"teams":[]}'::jsonb)`,
    [ownerValue, connectionId, subject, workspace, source]
  );
}

async function insertObservation(
  workspaceValue = workspace,
  projection?: string,
  retentionDays = 7
) {
  const safeProjection =
    projection ??
    JSON.stringify({
      identity: {
        provider: "linear",
        providerInstanceId: workspaceValue,
        resourceType: "issue",
        immutableResourceId: source
      }
    });
  return harness.queryRows(
    `insert into linear_work_observations
     (owner_id,connection_id,resource_id,workspace_id,resource_kind,confirmed_grant_revision,scope_version,projection,provider_updated_at,last_confirmed_at,retention_expires_at)
     values ($1,$2,$3,$4,'issue',1,1,$5::jsonb,$6,$6,$7)`,
    [
      owner,
      connectionId,
      resourceId,
      workspaceValue,
      safeProjection,
      now,
      new Date(now.getTime() + retentionDays * 86_400_000)
    ]
  );
}

describePostgres("inert Linear storage isolation", () => {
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
    await harness.seedAuthUsers([owner, otherOwner]);
    for (const userId of [owner, otherOwner]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
    const subject = { hash: digest("synthetic-linear-user"), keyVersion: "v1" };
    const account = { hash: digest("synthetic-linear-account"), keyVersion: "v1" };
    const connection = await createIntegrationConnectionRepository(harness.database, {
      provider: "linear",
      providerInstanceSchema: z.uuid(),
      normalizeGrantedScopes: (scopes) => [...scopes]
    }).confirmConnection(owner, {
      id: randomUUID(),
      provider: "linear",
      providerInstance: workspace,
      providerSubjectHash: subject.hash,
      providerSubjectKeyVersion: subject.keyVersion,
      providerSubjectCandidates: [subject],
      providerAccountHash: account.hash,
      providerAccountKeyVersion: account.keyVersion,
      providerAccountCandidates: [account],
      accountLabel: "Synthetic Linear account",
      grantedScopes: ["read"],
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      accessTokenExpiresAt: new Date(now.getTime() + 86_400_000),
      refreshTokenExpiresAt: null,
      now
    });
    connectionId = connection.connection.id;
    subjectId = connection.connection.providerSubjectId;
    resourceId = randomUUID();
    await harness.queryRows(
      `insert into integration_source_resources (id,owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest)
       values ($1,$2,'linear',$3,'issue',$4,$5)`,
      [
        resourceId,
        owner,
        workspace,
        source,
        digest(
          JSON.stringify(["uredan-source-identity-v1", owner, "linear", workspace, "issue", source])
        )
      ]
    );
  });

  it("rejects foreign owners/provider resources and owner/subject connection mismatches", async () => {
    await expect(insertMetadata(otherOwner)).rejects.toMatchObject({ code: "23503" });
    await expect(insertMetadata(owner, "gmail")).rejects.toMatchObject({ code: "23514" });
    await expect(insertScope(otherOwner)).rejects.toMatchObject({ code: "23503" });
    await expect(insertScope(owner, randomUUID())).rejects.toMatchObject({ code: "23503" });
    await insertScope();
    await insertMetadata();
    await insertObservation();
  });

  it("rejects cross-workspace observations, missing identity, raw payload keys and unsafe links", async () => {
    await expect(
      insertMetadata(owner, "linear", "https://evil.example/issue/SYN-1")
    ).rejects.toMatchObject({ code: "23514" });
    await insertMetadata();
    await insertScope();
    await expect(insertObservation(otherWorkspace)).rejects.toMatchObject({ code: "23503" });
    await expect(insertObservation(workspace, "{}")).rejects.toMatchObject({ code: "23514" });
    const raw = JSON.stringify({
      identity: { provider: "linear", providerInstanceId: workspace, resourceType: "issue" },
      description: "Excluded content"
    });
    await expect(insertObservation(workspace, raw)).rejects.toMatchObject({ code: "23514" });
    await expect(insertObservation(workspace, undefined, 8)).rejects.toMatchObject({
      code: "23514"
    });
  });

  it("disconnect cleanup can remove connection projections while retaining canonical provenance", async () => {
    await insertMetadata();
    await insertScope();
    await insertObservation();
    await harness.queryRows("delete from integration_connections where owner_id=$1 and id=$2", [
      owner,
      connectionId
    ]);
    expect(
      await harness.queryRows(
        "select resource_id from linear_work_observations where owner_id=$1",
        [owner]
      )
    ).toEqual([]);
    expect(
      await harness.queryRows("select resource_id from linear_source_metadata where owner_id=$1", [
        owner
      ])
    ).toEqual([{ resource_id: resourceId }]);
  });
});
