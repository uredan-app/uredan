import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearObservationRepository,
  createLinearReconciliationRepository,
  createProfileRepository,
  createTaskRepository,
  type ConfirmLinearObservationRefreshInput,
  type LinearObservationResourceInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
let account: string;
const repo = () => createLinearReconciliationRepository(harness.database);
const writer = () => createLinearObservationRepository(harness.database);
async function seed(owner: string = f.owner, viewer: string = f.viewer) {
  const identity = { hash: createHash("sha256").update(viewer).digest("hex"), keyVersion: "v1" };
  const { connection } = await createLinearConnectionRepository(harness.database).confirmConnection(
    owner,
    {
      id: randomUUID(),
      provider: "linear",
      providerInstance: f.workspace,
      providerSubjectHash: identity.hash,
      providerSubjectKeyVersion: "v1",
      providerSubjectCandidates: [identity],
      providerAccountHash: identity.hash,
      providerAccountKeyVersion: "v1",
      providerAccountCandidates: [identity],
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
  await harness.queryRows(
    "insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)",
    [
      owner,
      connection.id,
      connection.providerSubjectId,
      f.workspace,
      viewer,
      JSON.stringify({ teams: [{ teamId: f.team, projectIds: null, includeUnprojected: true }] })
    ]
  );
  return connection.id;
}
async function review(
  resources: LinearObservationResourceInput[],
  connection = account,
  owner: string = f.owner
): Promise<ConfirmLinearObservationRefreshInput> {
  const scope = await createLinearAdministrationRepository(harness.database).getScope(
    owner,
    connection
  );
  if (!scope) throw new Error("Missing synthetic scope");
  const lease = await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
    owner,
    connection,
    { expectedGrantRevision: scope.grantRevision, leaseMilliseconds: 120000 }
  );
  if (lease.kind !== "claimed") throw new Error("Missing synthetic lease");
  const plan = await repo().prepare(owner, connection, lease.claim.claimToken);
  const { linked: _linked, ...progress } = plan;
  return {
    expectedProviderSubjectId: scope.providerSubjectId,
    expectedWorkspaceId: scope.workspaceId,
    expectedViewerId: scope.viewerId,
    expectedGrantRevision: scope.grantRevision,
    expectedScopeVersion: scope.version,
    claimToken: lease.claim.claimToken,
    resources,
    progress: { ...progress, unavailableResourceIds: [] }
  } satisfies ConfirmLinearObservationRefreshInput;
}
const state = (connection = account, owner: string = f.owner) =>
  harness.queryRows(
    "select version,watermark,complete_reconciled_at,linked_cursor,grant_revision,scope_version from linear_connection_sync_states where owner_id=$1 and connection_id=$2",
    [owner, connection]
  );
const observations = () =>
  harness.queryRows(
    "select connection_id,resource_id,version,stale,projection from linear_work_observations where owner_id=$1 order by connection_id,resource_id",
    [f.owner]
  );
async function forceDue() {
  await harness.queryRows(
    "update linear_connection_sync_states set next_sync_at=now()-interval '1 minute' where owner_id=$1",
    [f.owner]
  );
}

describePostgres("scheduled Linear progress and account isolation", () => {
  it("measures stalled sync and complete reconciliation independently without returning identities", async () => {
    await repo().claimDueConnections([f.owner]);
    await writer().confirmRefresh(f.owner, account, await review([]));
    await harness.queryRows(
      "update linear_connection_sync_states set watermark=now()-interval '2 hours',complete_reconciled_at=now()-interval '5 hours' where owner_id=$1",
      [f.owner]
    );
    const backlog = await repo().backlog([f.owner]);
    expect(backlog.oldestSyncSeconds).toBeGreaterThanOrEqual(7200);
    expect(backlog.oldestReconciliationSeconds).toBeGreaterThanOrEqual(18000);
    expect(JSON.stringify(backlog)).not.toContain(f.owner);
    expect(JSON.stringify(backlog)).not.toContain(account);
    await harness.queryRows("update linear_connection_scopes set paused=true where owner_id=$1", [
      f.owner
    ]);
    expect(await repo().backlog([f.owner])).toEqual({
      pendingConnections: 0,
      oldestSyncSeconds: 0,
      oldestReconciliationSeconds: 0,
      backlogLimited: false
    });
  });
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30000);
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.owner, f.otherOwner]);
    for (const userId of [f.owner, f.otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb"
      });
    account = await seed();
  });
  afterAll(async () => {
    if (harness)
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
  });
  it("selects only the explicit owner cohort and rotates bounded batches without duplicates", async () => {
    await seed(f.otherOwner, randomUUID());
    for (let i = 0; i < 5; i++) await seed(f.owner, randomUUID());
    const [first, second] = await Promise.all([
      repo().claimDueConnections([f.owner]),
      repo().claimDueConnections([f.owner])
    ]);
    expect([first.length, second.length].sort()).toEqual([2, 4]);
    expect(new Set([...first, ...second].map((x) => x.connectionId)).size).toBe(6);
    expect([...first, ...second].every((x) => x.ownerId === f.owner)).toBe(true);
    expect(await repo().claimDueConnections([f.owner])).toEqual([]);
  });
  it("honors pause, persisted backoff and active discovery leases", async () => {
    const paused = await seed(f.owner, randomUUID()),
      backoff = await seed(f.owner, randomUUID());
    await harness.queryRows(
      "update linear_connection_scopes set paused=true where owner_id=$1 and connection_id=$2",
      [f.owner, paused]
    );
    await harness.queryRows(
      "update integration_connections set retry_not_before=now()+interval '10 minutes' where owner_id=$1 and id=$2",
      [f.owner, backoff]
    );
    await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
      f.owner,
      account,
      { expectedGrantRevision: 1, leaseMilliseconds: 120000 }
    );
    expect(await repo().claimDueConnections([f.owner])).toEqual([]);
  });
  it("uses the database lease start as watermark and retains omissions during incremental reads", async () => {
    await repo().claimDueConnections([f.owner]);
    const input = await review([syntheticLinearResource(), syntheticLinearResource("project")]);
    expect(input.progress.mode).toBe("complete");
    await writer().confirmRefresh(f.owner, account, input);
    const before = await observations();
    const next = await review([]);
    expect(next.progress.mode).toBe("incremental");
    expect(next.progress.updatedSince).toBe(
      new Date(input.progress.startedAt.getTime() - 120000).toISOString()
    );
    await writer().confirmRefresh(f.owner, account, next);
    expect(await observations()).toEqual(before);
    expect((await state())[0]).toMatchObject({ version: 3, watermark: next.progress.startedAt });
  });
  it("periodic complete reconciliation makes only this account's omissions stale", async () => {
    const second = await seed(f.owner, f.otherViewer);
    await repo().claimDueConnections([f.owner]);
    const resource = syntheticLinearResource();
    await writer().confirmRefresh(f.owner, account, await review([resource]));
    await writer().confirmRefresh(f.owner, second, await review([resource], second));
    await harness.queryRows(
      "update linear_connection_sync_states set complete_reconciled_at=now()-interval '2 hours' where owner_id=$1 and connection_id=$2",
      [f.owner, account]
    );
    const next = await review([]);
    expect(next.progress.mode).toBe("complete");
    await writer().confirmRefresh(f.owner, account, next);
    const rows = await harness.queryRows<{ connection_id: string; stale: boolean }>(
      "select connection_id,stale from linear_work_observations where owner_id=$1",
      [f.owner]
    );
    expect(rows.find((x) => x.connection_id === account)?.stale).toBe(true);
    expect(rows.find((x) => x.connection_id === second)?.stale).toBe(false);
    expect(
      await harness.queryRows(
        "select lifecycle_state from integration_source_resources where owner_id=$1",
        [f.owner]
      )
    ).toEqual([{ lifecycle_state: "available" }]);
  });
  it.each(["grant", "scope", "generation", "lease"])(
    "rejects changed %s authority without committing projections or progress",
    async (change) => {
      await repo().claimDueConnections([f.owner]);
      const input = await review([syntheticLinearResource()]);
      if (change === "grant")
        await harness.queryRows(
          "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1 and id=$2",
          [f.owner, account]
        );
      if (change === "scope")
        await harness.queryRows(
          "update linear_connection_scopes set version=version+1 where owner_id=$1 and connection_id=$2",
          [f.owner, account]
        );
      if (change === "generation")
        await harness.queryRows(
          "update linear_connection_sync_states set version=version+1 where owner_id=$1 and connection_id=$2",
          [f.owner, account]
        );
      if (change === "lease")
        await harness.queryRows(
          "update integration_connection_discovery_claims set claim_token=$3 where owner_id=$1 and connection_id=$2",
          [f.owner, account, randomUUID()]
        );
      const before = await state();
      await expect(writer().confirmRefresh(f.owner, account, input)).rejects.toMatchObject({
        code: "conflict"
      });
      expect(await state()).toEqual(before);
      expect(await observations()).toEqual([]);
    }
  );
  it("forces a new complete read after the selected scope changes", async () => {
    await repo().claimDueConnections([f.owner]);
    await writer().confirmRefresh(f.owner, account, await review([]));
    await harness.queryRows(
      "update linear_connection_scopes set version=version+1 where owner_id=$1 and connection_id=$2",
      [f.owner, account]
    );
    expect((await review([])).progress).toMatchObject({ mode: "complete", updatedSince: null });
  });
  it("rolls back source data and progress if final connection acknowledgement fails", async () => {
    await repo().claimDueConnections([f.owner]);
    const input = await review([syntheticLinearResource()]);
    const before = await state();
    await harness.queryRows(
      "create function synthetic_sync_failure() returns trigger language plpgsql as $$begin raise exception 'synthetic failure'; end$$"
    );
    await harness.queryRows(
      "create trigger synthetic_sync_failure before update on integration_connections for each row execute function synthetic_sync_failure()"
    );
    try {
      await expect(writer().confirmRefresh(f.owner, account, input)).rejects.toThrow();
      expect(await state()).toEqual(before);
      expect(await observations()).toEqual([]);
    } finally {
      await harness.queryRows("drop trigger synthetic_sync_failure on integration_connections");
      await harness.queryRows("drop function synthetic_sync_failure()");
    }
    await writer().confirmRefresh(f.owner, account, input);
    expect(await observations()).toHaveLength(1);
  });
  it("refuses an older overlapping projection without advancing the existing watermark", async () => {
    await repo().claimDueConnections([f.owner]);
    const current = syntheticLinearResource("issue", {
      providerUpdatedAt: new Date(Date.now() - 1000).toISOString()
    });
    await writer().confirmRefresh(f.owner, account, await review([current]));
    const before = await state(),
      old = await observations();
    await expect(
      writer().confirmRefresh(f.owner, account, await review([syntheticLinearResource()]))
    ).rejects.toMatchObject({ code: "older_projection" });
    expect(await state()).toEqual(before);
    expect(await observations()).toEqual(old);
  });
  it("rotates exact linked identities including completed and trashed tasks without changing task fields", async () => {
    await repo().claimDueConnections([f.owner]);
    const resources = Array.from({ length: 12 }, () =>
      syntheticLinearResource("issue", {
        identity: {
          provider: "linear",
          providerInstanceId: f.workspace,
          resourceType: "issue",
          immutableResourceId: randomUUID()
        }
      })
    );
    const confirmed = await writer().confirmRefresh(f.owner, account, await review(resources));
    for (let i = 0; i < confirmed.resourceIds.length; i++) {
      const task = await createTaskRepository(harness.database).create(f.owner, {
        title: `Independent task ${i}`,
        notes: "Local notes",
        plannedMinutes: 25,
        plannedDate: null
      });
      await harness.queryRows(
        "insert into task_integration_source_links (owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,'linear','linear-v1')",
        [f.owner, task.id, confirmed.resourceIds[i]]
      );
      if (i === 0) await createTaskRepository(harness.database).trash(f.owner, task.id);
      if (i === 1)
        await createTaskRepository(harness.database).setCompletion(f.owner, task.id, true);
    }
    const before = await harness.queryRows("select * from tasks where owner_id=$1 order by id", [
      f.owner
    ]);
    const input = await review([]);
    const first = await repo().prepare(f.owner, account, input.claimToken);
    expect(first.linked).toHaveLength(10);
    input.progress.unavailableResourceIds = first.linked.map((x) => x.resourceId);
    await writer().confirmRefresh(f.owner, account, input);
    const next = await review([]);
    const second = await repo().prepare(f.owner, account, next.claimToken);
    expect(second.linked).toHaveLength(2);
    expect(new Set([...first.linked, ...second.linked].map((x) => x.resourceId)).size).toBe(12);
    expect(
      await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.owner])
    ).toEqual(before);
    expect(
      await harness.queryRows("select state from task_integration_source_links where owner_id=$1", [
        f.owner
      ])
    ).toHaveLength(12);
  });
  it("rejects unavailable resource authority from another account and never advances progress", async () => {
    const second = await seed(f.owner, f.otherViewer);
    await repo().claimDueConnections([f.owner]);
    const observed = await writer().confirmRefresh(
      f.owner,
      second,
      await review([syntheticLinearResource()], second)
    );
    const task = await createTaskRepository(harness.database).create(f.owner, {
      title: "Independent local task"
    });
    await harness.queryRows(
      "insert into task_integration_source_links (owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,'linear','linear-v1')",
      [f.owner, task.id, observed.resourceIds[0]]
    );
    const input = await review([]);
    input.progress.unavailableResourceIds = observed.resourceIds;
    const before = await state();
    await expect(writer().confirmRefresh(f.owner, account, input)).rejects.toMatchObject({
      code: "conflict"
    });
    expect(await state()).toEqual(before);
  });
  it("removes scheduling state when its owned connection is deleted", async () => {
    await repo().claimDueConnections([f.owner]);
    expect(await state()).toHaveLength(1);
    await harness.queryRows("delete from integration_connections where owner_id=$1 and id=$2", [
      f.owner,
      account
    ]);
    expect(await state()).toEqual([]);
    await forceDue();
    expect(await repo().claimDueConnections([f.owner])).toEqual([]);
  });
  it("does not seed, claim or report an owner whose account deletion is in progress", async () => {
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,$2,now()+interval '10 minutes')",
      [f.owner, randomUUID()]
    );
    expect(await repo().claimDueConnections([f.owner])).toEqual([]);
    expect(await state()).toEqual([]);
    expect(await repo().backlog([f.owner])).toEqual({
      pendingConnections: 0,
      oldestSyncSeconds: 0,
      oldestReconciliationSeconds: 0,
      backlogLimited: false
    });
  });
  it("cascades scheduling state through the supported owner cleanup without touching another owner", async () => {
    const other = await seed(f.otherOwner, randomUUID());
    await repo().claimDueConnections([f.owner, f.otherOwner]);
    await createLinearAdministrationRepository(harness.database).purgeOwnerData(f.owner);
    expect(await state()).toEqual([]);
    expect(await state(other, f.otherOwner)).toHaveLength(1);
  });
  it("skips a valid team selection that excludes every project and unprojected issue", async () => {
    await createLinearAdministrationRepository(harness.database).updateScope(f.owner, account, {
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      selectedScope: { teams: [{ teamId: f.team, projectIds: [], includeUnprojected: false }] }
    });
    expect(await repo().claimDueConnections([f.owner])).toEqual([]);
    expect(await state()).toEqual([]);
    expect(await repo().backlog([f.owner])).toEqual({
      pendingConnections: 0,
      oldestSyncSeconds: 0,
      oldestReconciliationSeconds: 0,
      backlogLimited: false
    });
  });
});
