import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearAvailableWorkRepository,
  createLinearCaptureResourceRepository,
  createLinearMaintenanceRepository,
  createLinearObservationRepository,
  createLinearTaskSourceRepository,
  createProfileRepository,
  createTaskRepository,
  TaskConflictError,
  type ConfirmLinearObservationSnapshotInput,
  type LinearObservationResourceInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { linearFixture as fixture, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;
let connectionId: string;

async function seedConnection(
  viewer: string = fixture.viewer,
  owner: string = fixture.owner,
  workspace: string = fixture.workspace
) {
  const subject = { hash: hash(viewer), keyVersion: "v1" };
  const account = { hash: hash(`${viewer}:${workspace}`), keyVersion: "v1" };
  const { connection } = await createLinearConnectionRepository(harness.database).confirmConnection(
    owner,
    {
      id: randomUUID(),
      provider: "linear",
      providerInstance: workspace,
      providerSubjectHash: subject.hash,
      providerSubjectKeyVersion: "v1",
      providerSubjectCandidates: [subject],
      providerAccountHash: account.hash,
      providerAccountKeyVersion: "v1",
      providerAccountCandidates: [account],
      accountLabel: "Synthetic account",
      grantedScopes: ["read"],
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      refreshTokenExpiresAt: null
    }
  );
  await harness.queryRows(
    `insert into linear_connection_scopes
    (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope)
    values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      owner,
      connection.id,
      connection.providerSubjectId,
      workspace,
      viewer,
      JSON.stringify({
        teams: [fixture.team, fixture.otherTeam].map((teamId) => ({
          teamId,
          projectIds: null,
          includeUnprojected: true
        }))
      })
    ]
  );
  return connection.id;
}
async function review(
  resources: LinearObservationResourceInput[],
  connection = connectionId,
  owner: string = fixture.owner
) {
  const scope = await createLinearAdministrationRepository(harness.database).getScope(
    owner,
    connection
  );
  if (!scope) throw new Error("Synthetic scope missing.");
  const claimed = await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
    owner,
    connection,
    { expectedGrantRevision: scope.grantRevision, leaseMilliseconds: 120_000 }
  );
  if (claimed.kind !== "claimed") throw new Error("Synthetic claim missing.");
  return {
    expectedProviderSubjectId: scope.providerSubjectId,
    expectedWorkspaceId: scope.workspaceId,
    expectedViewerId: scope.viewerId,
    expectedGrantRevision: scope.grantRevision,
    expectedScopeVersion: scope.version,
    claimToken: claimed.claim.claimToken,
    resources
  } satisfies ConfirmLinearObservationSnapshotInput;
}
const confirm = (
  input: ConfirmLinearObservationSnapshotInput,
  connection = connectionId,
  owner: string = fixture.owner
) => createLinearObservationRepository(harness.database).confirmSnapshot(owner, connection, input);
async function counts() {
  return harness.queryRows(
    `select
    (select count(*)::int from integration_source_resources where owner_id=$1) as resources,
    (select count(*)::int from linear_source_metadata where owner_id=$1) as metadata,
    (select count(*)::int from linear_work_observations where owner_id=$1) as observations,
    (select count(*)::int from tasks where owner_id=$1) as tasks,
    (select count(*)::int from task_integration_source_links where owner_id=$1) as links`,
    [fixture.owner]
  );
}

async function expire(
  connection = connectionId,
  owner: string = fixture.owner,
  minutes = 1440,
  metadata = true
) {
  await harness.queryRows(
    `update linear_work_observations set
    last_confirmed_at=statement_timestamp()-interval '7 days'-($3::int*interval '1 minute'),
    retention_expires_at=statement_timestamp()-($3::int*interval '1 minute')
    where owner_id=$1 and connection_id=$2`,
    [owner, connection, minutes]
  );
  if (metadata)
    await harness.queryRows(
      `update linear_source_metadata set
      last_confirmed_at=statement_timestamp()-interval '7 days'-($3::int*interval '1 minute')
      where owner_id=$1 and resource_id in
      (select resource_id from linear_work_observations where owner_id=$1 and connection_id=$2)`,
      [owner, connection, minutes]
    );
}
const maintenance = (owner: string = fixture.owner, limit = 100) =>
  createLinearMaintenanceRepository(harness.database).purgeExpiredUnlinked(owner, limit);
const available = (owner: string = fixture.owner) =>
  createLinearAvailableWorkRepository(harness.database).list(owner, {
    provider: "linear",
    pageSize: 50,
    state: "active",
    includeArchived: false,
    subIssues: "all",
    unprojectedOnly: false
  });

describePostgres("Linear complete observation snapshots", () => {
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
    await harness.seedAuthUsers([fixture.owner, fixture.otherOwner]);
    for (const userId of [fixture.owner, fixture.otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
    connectionId = await seedConnection();
  });

  it("retains distinct issue/project UUID identities and bounded context without creating tasks", async () => {
    const issue = syntheticLinearResource("issue", {
      parentId: fixture.parent,
      parentIdentifier: "SYN-2",
      estimate: 5,
      relationships: ["assigned"]
    });
    const project = syntheticLinearResource("project", {
      teams: [...issue.teams, { id: fixture.otherTeam, key: "OTHER", name: "Other team" }],
      relationships: ["lead", "member"],
      targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" }
    });
    const result = await confirm(await review([issue, project]));
    expect(result.resourceIds).toHaveLength(2);
    expect(result.resourceIds[0]).not.toBe(result.resourceIds[1]);
    expect(await counts()).toEqual([
      { resources: 2, metadata: 2, observations: 2, tasks: 0, links: 0 }
    ]);
    const observations = await harness.queryRows<{
      projection: Record<string, unknown>;
      stale: boolean;
      retention: number;
    }>(
      `select projection, stale, extract(epoch from retention_expires_at-last_confirmed_at)::int as retention from linear_work_observations where owner_id=$1`,
      [fixture.owner]
    );
    expect(
      observations.every(
        ({ stale, retention, projection }) =>
          !stale &&
          retention === 7 * 86_400 &&
          projection.lastConfirmedAt === result.confirmedAt.toISOString()
      )
    ).toBe(true);
    expect(observations[0]?.projection).not.toHaveProperty("description");
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(
        fixture.owner,
        connectionId
      )
    ).toMatchObject({
      health: "healthy",
      state: null,
      consecutiveFailures: 0,
      retryNotBefore: null,
      lastConfirmedAt: result.confirmedAt
    });
    expect(
      await harness.queryRows(
        "select * from integration_connection_discovery_claims where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([]);
  });

  it("coalesces the same workspace/resource across concurrent accounts and preserves identity on rename/team moves", async () => {
    const second = await seedConnection(fixture.otherViewer);
    const resource = syntheticLinearResource();
    const [firstInput, secondInput] = await Promise.all([
      review([resource]),
      review([resource], second)
    ]);
    const results = await Promise.all([confirm(firstInput), confirm(secondInput, second)]);
    expect(results[0]?.resourceIds).toEqual(results[1]?.resourceIds);
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 2, tasks: 0, links: 0 }
    ]);
    const moved = {
      ...resource,
      title: "Moved synthetic issue",
      identifier: "OTHER-8",
      teams: [{ id: fixture.otherTeam, key: "OTHER", name: "Other team" }],
      externalUrl: "https://linear.app/synthetic/issue/OTHER-8/renamed",
      providerUpdatedAt: new Date(Date.now() - 1_000).toISOString()
    };
    expect((await confirm(await review([moved]))).resourceIds).toEqual(results[0]?.resourceIds);
    expect(
      await harness.queryRows(
        "select title, identifier, external_url from linear_source_metadata where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([
      { title: moved.title, identifier: moved.identifier, external_url: moved.externalUrl }
    ]);
    expect((await counts())[0]).toMatchObject({ resources: 1, observations: 2 });
  });

  it("rejects an older overlapping response atomically and preserves the complete snapshot and lease", async () => {
    const resource = syntheticLinearResource("issue", {
      providerUpdatedAt: new Date(Date.now() - 1_000).toISOString()
    });
    await confirm(await review([resource]));
    const second = await seedConnection(fixture.otherViewer);
    const input = await review([syntheticLinearResource()], second);
    await expect(confirm(input, second)).rejects.toMatchObject({ code: "older_projection" });
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
    expect(
      await harness.queryRows(
        "select version, stale from linear_work_observations where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ version: 1, stale: false }]);
    expect(
      await harness.queryRows(
        "select claim_token from integration_connection_discovery_claims where owner_id=$1 and connection_id=$2",
        [fixture.owner, second]
      )
    ).toEqual([{ claim_token: input.claimToken }]);
  });

  it("marks omission stale, preserves retained links through Trash and advances versions when a row returns", async () => {
    const resource = syntheticLinearResource();
    const { resourceIds } = await confirm(await review([resource]));
    const taskRepository = createTaskRepository(harness.database);
    const task = await taskRepository.create(fixture.owner, { title: "Independent local task" });
    const linkId = randomUUID();
    await harness.queryRows(
      `insert into task_integration_source_links (id,owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,$4,'linear','linear-v1')`,
      [linkId, fixture.owner, task.id, resourceIds[0]]
    );
    await taskRepository.trash(fixture.owner, task.id);
    await confirm(await review([]));
    expect(
      await harness.queryRows(
        "select lifecycle_state from integration_source_resources where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ lifecycle_state: "available" }]);
    expect(
      await harness.queryRows(
        "select state, task_id from task_integration_source_links where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ state: "active", task_id: task.id }]);
    expect(
      await harness.queryRows(
        "select stale, version from linear_work_observations where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ stale: true, version: 2 }]);
    await confirm(await review([resource]));
    expect(
      await harness.queryRows(
        "select stale, version from linear_work_observations where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ stale: false, version: 3 }]);
    expect((await counts())[0]).toMatchObject({ tasks: 1, links: 1, resources: 1 });
  });

  it("rejects unselected teams, project exclusions, duplicates and unsafe/raw projections before retaining content", async () => {
    const resource = syntheticLinearResource();
    const input = await review([resource]);
    const cases = [
      { ...resource, teams: [{ id: randomUUID(), key: "NO", name: "Unselected" }] },
      { ...resource, description: "Private body" },
      { ...resource, externalUrl: "https://evil.example/issue/SYN-1" },
      { ...resource, externalUrl: "https://linear.app/other/issue/SYN-1" },
      { ...resource, providerUpdatedAt: new Date(Date.now() + 3_600_000).toISOString() },
      { ...resource, teams: [{ ...resource.teams[0]!, name: "unsafe\u202e" }] }
    ];
    for (const value of cases)
      await expect(confirm({ ...input, resources: [value] })).rejects.toBeDefined();
    await expect(confirm({ ...input, resources: [resource, resource] })).rejects.toMatchObject({
      code: "identity_mismatch"
    });
    await expect(
      confirm({
        ...input,
        resources: [
          syntheticLinearResource("project", {
            teams: [...resource.teams, { id: randomUUID(), key: "OUT", name: "Unselected team" }]
          })
        ]
      })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
    expect(await counts()).toEqual([
      { resources: 0, metadata: 0, observations: 0, tasks: 0, links: 0 }
    ]);
    await harness.queryRows(
      `update linear_connection_scopes set selected_scope=$1::jsonb where owner_id=$2 and connection_id=$3`,
      [
        JSON.stringify({
          teams: [{ teamId: fixture.team, projectIds: [], includeUnprojected: false }]
        }),
        fixture.owner,
        connectionId
      ]
    );
    await expect(confirm(input)).rejects.toMatchObject({ code: "identity_mismatch" });
    await expect(
      confirm({ ...input, resources: [syntheticLinearResource("project")] })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
  });

  it.each([
    "scope",
    "grant",
    "paused",
    "expired_claim",
    "replaced_claim",
    "subject",
    "workspace",
    "viewer",
    "owner",
    "account",
    "backoff",
    "revoked",
    "broad_scope",
    "deleting"
  ])("fences %s changes before any resource write", async (kind) => {
    const input = await review([syntheticLinearResource()]);
    if (kind === "scope")
      await createLinearAdministrationRepository(harness.database).updateScope(
        fixture.owner,
        connectionId,
        { expectedGrantRevision: 1, expectedScopeVersion: 1, selectedScope: { teams: [] } }
      );
    if (kind === "grant")
      await harness.queryRows(
        "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1 and id=$2",
        [fixture.owner, connectionId]
      );
    if (kind === "paused")
      await harness.queryRows(
        "update linear_connection_scopes set paused=true where owner_id=$1 and connection_id=$2",
        [fixture.owner, connectionId]
      );
    if (kind === "expired_claim")
      await harness.queryRows(
        "update integration_connection_discovery_claims set claim_expires_at=clock_timestamp()-interval '1 second', updated_at=clock_timestamp()-interval '2 seconds' where owner_id=$1",
        [fixture.owner]
      );
    if (kind === "replaced_claim") input.claimToken = randomUUID();
    if (kind === "subject") input.expectedProviderSubjectId = randomUUID();
    if (kind === "workspace") input.expectedWorkspaceId = randomUUID();
    if (kind === "viewer") input.expectedViewerId = randomUUID();
    if (kind === "backoff")
      await harness.queryRows(
        "update integration_connections set retry_not_before=clock_timestamp()+interval '5 minutes' where owner_id=$1 and id=$2",
        [fixture.owner, connectionId]
      );
    if (kind === "revoked")
      await harness.queryRows(
        "update integration_connections set health='revoked' where owner_id=$1 and id=$2",
        [fixture.owner, connectionId]
      );
    if (kind === "broad_scope")
      await harness.queryRows(
        "update integration_connections set granted_scopes=array['read','write'] where owner_id=$1 and id=$2",
        [fixture.owner, connectionId]
      );
    if (kind === "deleting")
      await harness.queryRows(
        `insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,$2,clock_timestamp()+interval '5 minutes')`,
        [fixture.owner, randomUUID()]
      );
    await expect(
      confirm(
        input,
        kind === "account" ? randomUUID() : connectionId,
        kind === "owner" ? fixture.otherOwner : fixture.owner
      )
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await counts()).toEqual([
      { resources: 0, metadata: 0, observations: 0, tasks: 0, links: 0 }
    ]);
  });

  it("separates the same external UUID by owner and workspace and never replays a committed lease", async () => {
    const resource = syntheticLinearResource();
    const input = await review([resource]);
    const first = await confirm(input);
    await expect(confirm(input)).rejects.toMatchObject({ code: "conflict" });
    const foreignConnection = await seedConnection(fixture.otherViewer, fixture.otherOwner);
    const second = await confirm(
      await review([resource], foreignConnection, fixture.otherOwner),
      foreignConnection,
      fixture.otherOwner
    );
    const otherWorkspace = randomUUID();
    const thirdConnection = await seedConnection(fixture.viewer, fixture.owner, otherWorkspace);
    const thirdResource = {
      ...resource,
      identity: { ...resource.identity, providerInstanceId: otherWorkspace },
      workspace: { ...resource.workspace, id: otherWorkspace }
    };
    const third = await confirm(await review([thirdResource], thirdConnection), thirdConnection);
    expect(new Set([...first.resourceIds, ...second.resourceIds, ...third.resourceIds]).size).toBe(
      3
    );
  });

  it("rolls back earlier batches if the final resource is tombstoned", async () => {
    const original = syntheticLinearResource();
    await confirm(await review([original]));
    const many = Array.from({ length: 251 }, (_, index) =>
      syntheticLinearResource("issue", {
        identity: { ...original.identity, immutableResourceId: randomUUID() },
        identifier: `SYN-${index + 2}`,
        externalUrl: `https://linear.app/synthetic/issue/SYN-${index + 2}`
      })
    );
    const last = many[250]!.identity;
    await harness.queryRows(
      `insert into integration_source_resources
      (owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest,lifecycle_state,tombstoned_at,tombstone_reason)
      values ($1,'linear',$2,'issue',$3,$4,'tombstoned',clock_timestamp(),'provider_deleted')`,
      [
        fixture.owner,
        fixture.workspace,
        last.immutableResourceId,
        hash(
          JSON.stringify([
            "uredan-source-identity-v1",
            fixture.owner,
            "linear",
            fixture.workspace,
            "issue",
            last.immutableResourceId
          ])
        )
      ]
    );
    await expect(confirm(await review(many))).rejects.toMatchObject({
      code: "resource_tombstoned"
    });
    expect(await counts()).toEqual([
      { resources: 2, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
    expect(
      await harness.queryRows(
        "select stale, version from linear_work_observations where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ stale: false, version: 1 }]);
  });

  it("rejects unsafe or different verified workspace authority without changing the stored scope", async () => {
    const input = await review([syntheticLinearResource()]);
    await expect(
      confirm({
        ...input,
        verifiedWorkspace: {
          workspaceId: fixture.otherTeam,
          workspaceName: "Different workspace",
          workspaceUrlKey: "synthetic"
        }
      })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
    await expect(
      confirm({
        ...input,
        verifiedWorkspace: {
          workspaceId: fixture.workspace,
          workspaceName: "Synthetic workspace",
          workspaceUrlKey: "unsafe/path"
        }
      })
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(await counts()).toEqual([
      { resources: 0, metadata: 0, observations: 0, tasks: 0, links: 0 }
    ]);
    expect(
      await createLinearAdministrationRepository(harness.database).getScope(
        fixture.owner,
        connectionId
      )
    ).toMatchObject({ workspaceUrlKey: "synthetic", version: 1 });
  });

  it("commits a complete refresh across the batching boundary", async () => {
    const base = syntheticLinearResource();
    const resources = Array.from({ length: 251 }, (_, index) => ({
      ...base,
      identity: { ...base.identity, immutableResourceId: randomUUID() },
      identifier: `SYN-${index + 1}`,
      externalUrl: `https://linear.app/synthetic/issue/SYN-${index + 1}`
    }));
    const result = await confirm(await review(resources));
    expect(new Set(result.resourceIds).size).toBe(251);
    expect(await counts()).toEqual([
      { resources: 251, metadata: 251, observations: 251, tasks: 0, links: 0 }
    ]);
  });

  it("rolls back content when the lease expires during the write", async () => {
    const input = await review([syntheticLinearResource()]);
    const prior = await createLinearConnectionRepository(harness.database).getConnection(
      fixture.owner,
      connectionId
    );
    await harness.queryRows(
      `create function linear_test_delay() returns trigger language plpgsql as $$ begin perform pg_sleep(0.2); return new; end $$`
    );
    await harness.queryRows(
      `create trigger linear_test_delay before insert on linear_source_metadata for each row execute function linear_test_delay()`
    );
    try {
      await harness.queryRows(
        `update integration_connection_discovery_claims set claim_expires_at=clock_timestamp()+interval '100 milliseconds' where owner_id=$1`,
        [fixture.owner]
      );
      await expect(confirm(input)).rejects.toMatchObject({ code: "conflict" });
      expect(await counts()).toEqual([
        { resources: 0, metadata: 0, observations: 0, tasks: 0, links: 0 }
      ]);
      expect(
        (
          await createLinearConnectionRepository(harness.database).getConnection(
            fixture.owner,
            connectionId
          )
        )?.lastConfirmedAt
      ).toEqual(prior?.lastConfirmedAt);
    } finally {
      await harness.queryRows("drop trigger linear_test_delay on linear_source_metadata");
      await harness.queryRows("drop function linear_test_delay()");
    }
  });

  it("rejects version overflow without partially renewing confirmation or retention", async () => {
    const resource = syntheticLinearResource();
    await confirm(await review([resource]));
    const input = await review([resource]);
    await harness.queryRows(
      "update linear_work_observations set version=2147483647 where owner_id=$1",
      [fixture.owner]
    );
    await expect(confirm(input)).rejects.toMatchObject({ code: "conflict" });
    await harness.queryRows("update linear_work_observations set version=1 where owner_id=$1", [
      fixture.owner
    ]);
    await harness.queryRows(
      "update linear_source_metadata set version=2147483647 where owner_id=$1",
      [fixture.owner]
    );
    await expect(confirm(input)).rejects.toMatchObject({ code: "conflict" });
    expect(
      await harness.queryRows(
        "select version, stale from linear_work_observations where owner_id=$1",
        [fixture.owner]
      )
    ).toEqual([{ version: 1, stale: false }]);
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
  });

  it("rejects a reset deadline beyond the provider's bounded backoff", async () => {
    const input = await review([syntheticLinearResource()]);
    await expect(
      confirm({ ...input, retryNotBefore: new Date(Date.now() + 901_000) })
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(await counts()).toEqual([
      { resources: 0, metadata: 0, observations: 0, tasks: 0, links: 0 }
    ]);
  });

  it.each(["issue", "project"] as const)(
    "purges expired unlinked %s content without deleting its identity",
    async (kind) => {
      const resource = syntheticLinearResource(kind);
      const result = await confirm(await review([resource]));
      await expire();
      expect((await available()).items[0]?.binding).toBeNull();
      expect(await maintenance()).toEqual({
        skipped: false,
        expiredObservations: 1,
        expiredUnlinkedMetadata: 1
      });
      expect((await available()).items).toEqual([]);
      expect(await counts()).toEqual([
        { resources: 1, metadata: 0, observations: 0, tasks: 0, links: 0 }
      ]);
      expect(await maintenance()).toEqual({
        skipped: false,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      });
      const renewed = await confirm(await review([resource]));
      expect(renewed.resourceIds).toEqual(result.resourceIds);
      expect((await available()).items[0]?.binding).not.toBeNull();
    }
  );

  it.each([1, 10])(
    "keeps data %s minutes into expiry and renews the original observation version",
    async (minutes) => {
      const resource = syntheticLinearResource();
      await confirm(await review([resource]));
      const before = await available();
      const binding = before.items[0]!.binding!;
      await expire(connectionId, fixture.owner, minutes);
      expect((await available()).items[0]?.binding).toBeNull();
      expect(await createLinearMaintenanceRepository(harness.database).claimDueOwners()).toEqual(
        []
      );
      expect(await maintenance()).toEqual({
        skipped: false,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      });
      await expect(
        createLinearCaptureResourceRepository(harness.database).resolve(fixture.owner, {
          ...binding,
          expiresAt: before.captureExpiresAt
        })
      ).rejects.toBeInstanceOf(TaskConflictError);
      await confirm(await review([resource]));
      expect((await available()).items[0]?.binding?.observationVersion).toBe(2);
      await expect(
        createLinearCaptureResourceRepository(harness.database).resolve(fixture.owner, {
          ...binding,
          expiresAt: before.captureExpiresAt
        })
      ).rejects.toBeInstanceOf(TaskConflictError);
      expect(await maintenance()).toEqual({
        skipped: false,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      });
    }
  );

  it("purges unlinked metadata after the eleven-minute authority grace", async () => {
    await confirm(await review([syntheticLinearResource()]));
    await expire(connectionId, fixture.owner, 11);
    expect(await maintenance()).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 1
    });
  });

  it("purges only the expired account while a fresh account preserves shared metadata", async () => {
    const resource = syntheticLinearResource();
    await confirm(await review([resource]));
    const second = await seedConnection(fixture.otherViewer);
    await confirm(await review([resource], second), second);
    await expire(connectionId, fixture.owner, 1440, false);
    expect(await maintenance()).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 0
    });
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
    expect((await available()).items[0]?.binding?.connectionId).toBe(second);
  });

  it("does not let metadata's cascade bypass the per-account batch bound", async () => {
    const resource = syntheticLinearResource();
    await confirm(await review([resource]));
    const second = await seedConnection(fixture.otherViewer);
    await confirm(await review([resource], second), second);
    await expire();
    await expire(second);
    expect(await maintenance(fixture.owner, 1)).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 0
    });
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
    expect(await maintenance(fixture.owner, 1)).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 1
    });
    expect(await counts()).toEqual([
      { resources: 1, metadata: 0, observations: 0, tasks: 0, links: 0 }
    ]);
  });

  it.each(["active", "completed", "trashed"] as const)(
    "protects expired provenance for a %s task",
    async (state) => {
      const result = await confirm(await review([syntheticLinearResource()]));
      const tasks = createTaskRepository(harness.database);
      const task = await tasks.create(fixture.owner, {
        title: "Canonical local task",
        plannedDate: null,
        plannedMinutes: null
      });
      await harness.queryRows(
        "insert into task_integration_source_links(owner_id,task_id,resource_id,provider,direction_policy_version) values($1,$2,$3,'linear','linear.read-only.v1')",
        [fixture.owner, task.id, result.resourceIds[0]!]
      );
      if (state === "completed")
        await tasks.setCompletion(fixture.owner, task.id, true, new Date(), {
          expectedVersion: task.version
        });
      if (state === "trashed")
        await tasks.trash(fixture.owner, task.id, { expectedVersion: task.version });
      await expire();
      const before = await harness.queryRows("select * from tasks where owner_id=$1", [
        fixture.owner
      ]);
      expect(await createLinearMaintenanceRepository(harness.database).claimDueOwners()).toEqual(
        []
      );
      expect(await maintenance()).toEqual({
        skipped: false,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      });
      expect(
        await harness.queryRows("select * from tasks where owner_id=$1", [fixture.owner])
      ).toEqual(before);
      expect(await counts()).toEqual([
        { resources: 1, metadata: 1, observations: 1, tasks: 1, links: 1 }
      ]);
      expect(
        await createLinearTaskSourceRepository(harness.database).listForTask(fixture.owner, task.id)
      ).toMatchObject([
        {
          connectionState: "connected",
          sourceState: "unavailable",
          externalHref: null,
          title: "Synthetic issue"
        }
      ]);
    }
  );

  it("keeps another owner's expired provider data and other provider identities unchanged", async () => {
    const resource = syntheticLinearResource();
    await confirm(await review([resource]));
    const foreign = await seedConnection(fixture.otherViewer, fixture.otherOwner);
    await confirm(
      await review([resource], foreign, fixture.otherOwner),
      foreign,
      fixture.otherOwner
    );
    await expire();
    await expire(foreign, fixture.otherOwner);
    const gmailId = randomUUID();
    const digest = hash(
      JSON.stringify([
        "uredan-source-identity-v1",
        fixture.owner,
        "gmail",
        "mail.google.com",
        "message",
        gmailId
      ])
    );
    await harness.queryRows(
      "insert into integration_source_resources(owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest) values($1,'gmail','mail.google.com','message',$2,$3)",
      [fixture.owner, gmailId, digest]
    );
    const before = await harness.queryRows(
      "select * from integration_source_resources order by owner_id,id"
    );
    const foreignBefore = await harness.queryRows(
      "select * from linear_work_observations where owner_id=$1",
      [fixture.otherOwner]
    );
    expect(await maintenance()).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 1
    });
    expect(
      await harness.queryRows("select * from integration_source_resources order by owner_id,id")
    ).toEqual(before);
    expect(
      await harness.queryRows("select * from linear_work_observations where owner_id=$1", [
        fixture.otherOwner
      ])
    ).toEqual(foreignBefore);
    expect((await available(fixture.otherOwner)).items).toHaveLength(1);
  });

  it.each([31, 19])("skips an owner with a busy namespace %s lock", async (namespace) => {
    await confirm(await review([syntheticLinearResource()]));
    await expire();
    const connection = await harness.connect();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof maintenance> | undefined;
    try {
      await connection.queryRows("begin");
      await connection.queryRows(
        "select pg_advisory_xact_lock(hashtextextended($1::text,$2::bigint))",
        [fixture.owner, namespace]
      );
      pending = maintenance();
      expect(
        await Promise.race([
          pending,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("Cleanup waited behind an owner lock.")),
              3000
            );
          })
        ])
      ).toEqual({ skipped: true, expiredObservations: 0, expiredUnlinkedMetadata: 0 });
    } finally {
      if (timer) clearTimeout(timer);
      await connection.queryRows("rollback");
      await connection.close();
      await pending;
    }
    expect(await maintenance()).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 1
    });
  });

  it("skips an active owner deletion fence and resumes after expiry", async () => {
    await confirm(await review([syntheticLinearResource()]));
    await expire();
    await harness.queryRows(
      "insert into calendar_account_deletion_fences(owner_id,claim_token,claim_expires_at) values($1,gen_random_uuid(),clock_timestamp()+interval '1 minute')",
      [fixture.owner]
    );
    expect(await maintenance()).toEqual({
      skipped: true,
      expiredObservations: 0,
      expiredUnlinkedMetadata: 0
    });
    await harness.queryRows(
      "update calendar_account_deletion_fences set claim_expires_at=clock_timestamp()-interval '1 minute',updated_at=clock_timestamp()-interval '2 minutes' where owner_id=$1",
      [fixture.owner]
    );
    expect(await maintenance()).toEqual({
      skipped: false,
      expiredObservations: 1,
      expiredUnlinkedMetadata: 1
    });
  });

  it("rolls back expired observation deletion if metadata cleanup fails", async () => {
    await confirm(await review([syntheticLinearResource()]));
    await expire();
    const before = await harness.queryRows(
      "select * from linear_work_observations where owner_id=$1",
      [fixture.owner]
    );
    await harness.queryRows(
      "create function linear_retention_test_failure() returns trigger language plpgsql as $$ begin raise exception 'synthetic retention failure'; end $$"
    );
    await harness.queryRows(
      "create trigger linear_retention_test_failure before delete on linear_source_metadata for each row execute function linear_retention_test_failure()"
    );
    try {
      await expect(maintenance()).rejects.toMatchObject({
        cause: { code: "P0001", message: "synthetic retention failure" }
      });
      expect(
        await harness.queryRows("select * from linear_work_observations where owner_id=$1", [
          fixture.owner
        ])
      ).toEqual(before);
      expect(await counts()).toEqual([
        { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
      ]);
    } finally {
      await harness.queryRows(
        "drop trigger linear_retention_test_failure on linear_source_metadata"
      );
      await harness.queryRows("drop function linear_retention_test_failure()");
    }
  });

  it("rejects malformed owners and unsafe cleanup batch bounds without deleting data", async () => {
    await confirm(await review([syntheticLinearResource()]));
    await expire();
    await expect(maintenance("not-an-owner")).rejects.toMatchObject({ name: "ZodError" });
    for (const limit of [0, 501, 1.5, Number.NaN])
      await expect(maintenance(fixture.owner, limit)).rejects.toMatchObject({ name: "ZodError" });
    expect(await counts()).toEqual([
      { resources: 1, metadata: 1, observations: 1, tasks: 0, links: 0 }
    ]);
  });
});
