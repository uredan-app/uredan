import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearObservationRepository,
  createLinearTaskSourceRepository,
  createProfileRepository,
  createTaskRepository
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
let harness: PostgresTestHarness;
let connectionId: string;
let taskId: string;
let linkId: string;
let resourceId: string;
async function seed(kind: "issue" | "project" = "issue", viewer: string = f.viewer) {
  const candidate = { hash: hash(viewer), keyVersion: "v1" };
  const account = await createLinearConnectionRepository(harness.database).confirmConnection(
    f.owner,
    {
      id: randomUUID(),
      provider: "linear",
      providerInstance: f.workspace,
      providerSubjectHash: candidate.hash,
      providerSubjectKeyVersion: "v1",
      providerSubjectCandidates: [candidate],
      providerAccountHash: candidate.hash,
      providerAccountKeyVersion: "v1",
      providerAccountCandidates: [candidate],
      accountLabel: viewer === f.viewer ? "Synthetic first account" : "Synthetic second account",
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
  const connection = account.connection;
  await harness.queryRows(
    `insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      f.owner,
      connection.id,
      connection.providerSubjectId,
      f.workspace,
      viewer,
      JSON.stringify({ teams: [{ teamId: f.team, projectIds: null, includeUnprojected: true }] })
    ]
  );
  const claim = await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
    f.owner,
    connection.id,
    { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
  );
  if (claim.kind !== "claimed") throw new Error("Synthetic claim missing.");
  const observed = await createLinearObservationRepository(harness.database).confirmSnapshot(
    f.owner,
    connection.id,
    {
      expectedProviderSubjectId: connection.providerSubjectId,
      expectedWorkspaceId: f.workspace,
      expectedViewerId: viewer,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      claimToken: claim.claim.claimToken,
      resources: [syntheticLinearResource(kind)]
    }
  );
  return { connectionId: connection.id, resourceId: observed.resourceIds[0]! };
}
async function link(kind: "issue" | "project" = "issue") {
  const seeded = await seed(kind);
  connectionId = seeded.connectionId;
  resourceId = seeded.resourceId;
  const task = await createTaskRepository(harness.database).create(f.owner, {
    title: "Local task",
    plannedDate: null,
    plannedMinutes: null
  });
  taskId = task.id;
  const [saved] = await harness.queryRows<{ id: string }>(
    `insert into task_integration_source_links (owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,'linear','linear.read-only.v1') returning id`,
    [f.owner, taskId, resourceId]
  );
  linkId = saved!.id;
}
const sources = () =>
  createLinearTaskSourceRepository(harness.database).listForTask(f.owner, taskId);
const detachInput = () => ({
  taskId,
  linkId,
  expectedLinkVersion: 1,
  idempotencyKey: randomUUID()
});

describePostgres("retained Linear task sources", () => {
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
    await harness.seedAuthUsers([f.owner, f.otherOwner]);
    for (const userId of [f.owner, f.otherOwner])
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now: new Date()
      });
  });

  it.each(["issue", "project"] as const)(
    "returns bounded %s provenance with an authoritative backlink",
    async (kind) => {
      await link(kind);
      const result = await sources();
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        kind: "linear",
        linkId,
        resourceKind: kind,
        title: kind === "issue" ? "Synthetic issue" : "Synthetic project",
        workspaceName: "Synthetic workspace",
        connectionState: "connected",
        sourceState: "available",
        accountLabels: ["Synthetic first account"],
        relationshipMode: "created_from",
        linkVersion: 1
      });
      expect(result[0]!.externalHref).toContain("https://linear.app/synthetic/");
      const text = JSON.stringify(result);
      for (const excluded of [
        "accessToken",
        "providerSubjectId",
        "resourceId",
        "scopeVersion",
        "draftThreadAvailable"
      ])
        expect(text).not.toContain(excluded);
      expect(text).not.toContain(f.workspace);
      expect(text).not.toContain(f.resource);
    }
  );

  it("keeps one exact link available through another independently authorized account", async () => {
    await link();
    const second = await seed("issue", f.otherViewer);
    expect(second.resourceId).toBe(resourceId);
    await createLinearConnectionRepository(harness.database).purgeConnection(f.owner, connectionId);
    expect((await sources())[0]).toMatchObject({
      sourceState: "available",
      connectionState: "connected",
      accountLabels: ["Synthetic second account"]
    });
  });

  it("retains minimal provenance after disconnect while removing its active backlink", async () => {
    await link();
    await createLinearConnectionRepository(harness.database).purgeConnection(f.owner, connectionId);
    expect((await sources())[0]).toMatchObject({
      title: "Synthetic issue",
      externalHref: null,
      workspaceName: null,
      accountLabels: [],
      sourceState: "unavailable",
      connectionState: "disconnected"
    });
    expect(
      await harness.queryRows("select state from task_integration_source_links where owner_id=$1", [
        f.owner
      ])
    ).toEqual([{ state: "active" }]);
  });

  it.each(["stale", "expired", "grant", "scope", "permission", "tombstoned", "unselected", "slug"])(
    "suppresses a backlink after %s authority loss",
    async (reason) => {
      await link();
      const commands: Record<string, string> = {
        stale: "update linear_work_observations set stale=true where owner_id=$1",
        expired:
          "update linear_work_observations set last_confirmed_at=now()-interval '8 days',retention_expires_at=now()-interval '1 day' where owner_id=$1",
        grant: "update integration_connections set grant_revision=2 where owner_id=$1",
        scope: "update linear_connection_scopes set version=2 where owner_id=$1",
        permission:
          "update integration_connections set health='reauthorization_required',state='permission_required' where owner_id=$1",
        tombstoned:
          "update integration_source_resources set lifecycle_state='tombstoned',tombstoned_at=clock_timestamp(),tombstone_reason='provider_deleted',lifecycle_version=lifecycle_version+1 where owner_id=$1",
        unselected: `update linear_connection_scopes set selected_scope='{"teams":[]}'::jsonb where owner_id=$1`,
        slug: "update linear_connection_scopes set workspace_url_key='renamed' where owner_id=$1"
      };
      await harness.queryRows(commands[reason]!, [f.owner]);
      expect((await sources())[0]).toMatchObject({
        externalHref: null,
        sourceState: "unavailable",
        title: "Synthetic issue"
      });
    }
  );

  it("rejects a foreign owner/task and preserves a source through completion and Trash", async () => {
    await link();
    await expect(
      createLinearTaskSourceRepository(harness.database).listForTask(f.otherOwner, taskId)
    ).rejects.toMatchObject({ name: "TaskNotFoundError" });
    await expect(
      createLinearTaskSourceRepository(harness.database).listForTask(f.owner, randomUUID())
    ).rejects.toMatchObject({ name: "TaskNotFoundError" });
    await createTaskRepository(harness.database).setCompletion(f.owner, taskId, true);
    await createTaskRepository(harness.database).trash(f.owner, taskId);
    expect((await sources())[0]).toMatchObject({ linkId, sourceState: "available" });
  });

  it("rejects exhausted link versions and preserves their retained source", async () => {
    await link();
    await harness.queryRows(
      "update task_integration_source_links set version=2147483647 where owner_id=$1",
      [f.owner]
    );
    await expect(
      createTaskRepository(harness.database).detachIntegrationSourceV2(f.owner, {
        ...detachInput(),
        expectedLinkVersion: 2_147_483_647
      })
    ).rejects.toMatchObject({ name: "TaskConflictError" });
    expect((await sources())[0]).toMatchObject({ linkVersion: 2_147_483_647 });
  });

  it("permanent task deletion removes its local association without deleting provider work", async () => {
    await link();
    const tasks = createTaskRepository(harness.database);
    await tasks.trash(f.owner, taskId);
    await tasks.permanentlyDelete(f.owner, taskId);
    expect(
      await harness.queryRows("select id from task_integration_source_links where owner_id=$1", [
        f.owner
      ])
    ).toEqual([]);
    await expect(sources()).rejects.toMatchObject({ name: "TaskNotFoundError" });
  });

  it("detaches once locally, preserves task/provider metadata and rejects v1 or conflicting replay", async () => {
    await link();
    const tasks = createTaskRepository(harness.database);
    const input = detachInput();
    await expect(tasks.detachIntegrationSource(f.owner, input)).rejects.toMatchObject({
      name: "TaskConflictError"
    });
    await expect(
      tasks.detachIntegrationSourceV2(f.owner, { ...input, expectedLinkVersion: 2 })
    ).rejects.toMatchObject({ name: "TaskConflictError" });
    await expect(tasks.detachIntegrationSourceV2(f.otherOwner, input)).rejects.toBeDefined();
    expect(await sources()).toHaveLength(1);
    const first = await tasks.detachIntegrationSourceV2(f.owner, input);
    expect(first).toEqual({ taskId, linkId, detached: true });
    expect(await tasks.detachIntegrationSourceV2(f.owner, input)).toEqual(first);
    expect(await sources()).toEqual([]);
    await expect(tasks.detachIntegrationSource(f.owner, input)).rejects.toMatchObject({
      name: "TaskConflictError"
    });
    await expect(
      tasks.detachIntegrationSourceV2(f.owner, { ...input, linkId: randomUUID() })
    ).rejects.toMatchObject({ name: "TaskConflictError" });
    expect(
      await harness.queryRows("select title from tasks where owner_id=$1 and id=$2", [
        f.owner,
        taskId
      ])
    ).toEqual([{ title: "Local task" }]);
    expect(
      await harness.queryRows("select resource_id from linear_source_metadata where owner_id=$1", [
        f.owner
      ])
    ).toEqual([{ resource_id: resourceId }]);
    expect(
      await harness.queryRows(
        "select state,version from task_integration_source_links where owner_id=$1",
        [f.owner]
      )
    ).toEqual([{ state: "detached", version: 2 }]);
  });
});
