import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createLinearAvailableWorkRepository,
  createProfileRepository,
  createTaskRepository,
  type LinearAvailableWorkQuery
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";
import { seedLinearAccount } from "./fixtures/linear-account";
import { linearFixture as f, syntheticLinearResource } from "./fixtures/linear-work";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
let harness: PostgresTestHarness;
const query: LinearAvailableWorkQuery = {
  provider: "linear",
  pageSize: 50,
  state: "active",
  includeArchived: false,
  subIssues: "all",
  unprojectedOnly: false
};
const list = (overrides: Partial<LinearAvailableWorkQuery> = {}, owner: string = f.owner) =>
  createLinearAvailableWorkRepository(harness.database).list(owner, { ...query, ...overrides });
describePostgres("Linear Available work projection", () => {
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
  it("keeps issue points and project timeframes as distinct bounded context", async () => {
    await seedLinearAccount(harness, [
      syntheticLinearResource("issue", { estimate: 5 }),
      syntheticLinearResource("project", {
        targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" }
      })
    ]);
    const page = await list();
    expect(page.items).toHaveLength(2);
    expect(
      page.items.find(({ resource }) => resource.identity.resourceType === "issue")?.resource
        .estimate
    ).toBe(5);
    expect(
      page.items.find(({ resource }) => resource.identity.resourceType === "project")?.resource
        .targetDate
    ).toEqual({ kind: "timeframe", label: "Q4 2026", precision: "quarter" });
    expect(page.items.every(({ binding }) => binding?.grantRevision === 1)).toBe(true);
    expect(page.facets.teams).toHaveLength(1);
    expect(page.facets.projects).toHaveLength(1);
    expect((await list({}, f.otherOwner)).items).toEqual([]);
    expect((await list({ connectionId: randomUUID() })).items).toEqual([]);
  });
  it("deduplicates resources while preserving account relationships and independent recovery", async () => {
    const providerUpdatedAt = new Date(Date.now() - 60_000).toISOString();
    const first = await seedLinearAccount(harness, [
      syntheticLinearResource("issue", { relationships: ["author"], providerUpdatedAt })
    ]);
    await seedLinearAccount(
      harness,
      [syntheticLinearResource("issue", { relationships: ["assigned"], providerUpdatedAt })],
      f.otherViewer
    );
    await harness.queryRows(
      "update integration_connections set health='degraded',state='needs_attention' where owner_id=$1 and id=$2",
      [f.owner, first.connection.id]
    );
    const page = await list({ relationship: "author" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.accountLabels).toEqual([
      "Synthetic first account",
      "Synthetic second account"
    ]);
    expect(page.items[0]?.relationships).toEqual(["assigned", "author"]);
    expect(page.items[0]?.binding?.connectionId).not.toBe(first.connection.id);
  });
  it("uses the latest resource state rather than an older account's active projection", async () => {
    const old = syntheticLinearResource("issue", {
      providerUpdatedAt: new Date(Date.now() - 120_000).toISOString()
    });
    await seedLinearAccount(harness, [old]);
    await seedLinearAccount(
      harness,
      [
        syntheticLinearResource("issue", {
          providerState: { id: f.state, name: "Done", type: "completed" }
        })
      ],
      f.otherViewer
    );
    expect((await list()).items).toEqual([]);
    expect((await list({ state: "completed" })).items).toHaveLength(1);
  });
  it("pages exact resources without duplicates and fences refreshed snapshots", async () => {
    const resources = Array.from({ length: 5 }, (_, index) =>
      syntheticLinearResource("issue", {
        identity: {
          provider: "linear",
          providerInstanceId: f.workspace,
          resourceType: "issue",
          immutableResourceId: randomUUID()
        },
        identifier: `SYN-${index + 1}`,
        externalUrl: `https://linear.app/synthetic/issue/SYN-${index + 1}`,
        title: `Page ${index + 1}`
      })
    );
    await seedLinearAccount(harness, resources);
    const first = await list({ pageSize: 2 });
    expect(first.nextPosition).not.toBeNull();
    const second = await list({
      pageSize: 2,
      position: first.nextPosition!,
      expectedSnapshot: first.snapshot
    });
    expect(new Set([...first.items, ...second.items].map(({ id }) => id)).size).toBe(4);
    const third = await list({
      pageSize: 2,
      position: second.nextPosition!,
      expectedSnapshot: second.snapshot
    });
    expect(third.items).toHaveLength(1);
    expect(third.nextPosition).toBeNull();
    await harness.queryRows(
      "update linear_work_observations set stale=true,version=version+1,updated_at=clock_timestamp() where owner_id=$1",
      [f.owner]
    );
    await expect(
      list({ position: first.nextPosition!, expectedSnapshot: first.snapshot })
    ).rejects.toMatchObject({ code: "conflict" });
  });
  it.each(["stale", "expired", "paused", "degraded", "slug"])(
    "keeps %s current-scope metadata readable without capture authority",
    async (state) => {
      await seedLinearAccount(harness, [syntheticLinearResource()]);
      const changes: Record<string, string> = {
        stale: "update linear_work_observations set stale=true where owner_id=$1",
        expired:
          "update linear_work_observations set last_confirmed_at=now()-interval '8 days',retention_expires_at=now()-interval '1 day' where owner_id=$1",
        paused: "update linear_connection_scopes set paused=true where owner_id=$1",
        degraded:
          "update integration_connections set health='degraded',state='needs_attention' where owner_id=$1",
        slug: "update linear_connection_scopes set workspace_url_key='renamed' where owner_id=$1"
      };
      await harness.queryRows(changes[state]!, [f.owner]);
      const page = await list();
      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.binding).toBeNull();
    }
  );
  it.each(["grant", "scope", "permission", "disconnected", "unselected", "tombstone"])(
    "excludes %s authority from discovery",
    async (state) => {
      await seedLinearAccount(harness, [syntheticLinearResource()]);
      const changes: Record<string, string> = {
        grant: "update integration_connections set grant_revision=2 where owner_id=$1",
        scope: "update linear_connection_scopes set version=2 where owner_id=$1",
        permission:
          "update integration_connections set health='reauthorization_required',state='permission_required' where owner_id=$1",
        disconnected: "update integration_connections set state='disconnected' where owner_id=$1",
        unselected: `update linear_connection_scopes set selected_scope='{"teams":[]}'::jsonb where owner_id=$1`,
        tombstone:
          "update integration_source_resources set lifecycle_state='tombstoned',tombstoned_at=clock_timestamp(),tombstone_reason='provider_deleted',lifecycle_version=lifecycle_version+1 where owner_id=$1"
      };
      await harness.queryRows(changes[state]!, [f.owner]);
      expect((await list()).items).toEqual([]);
    }
  );
  it("excludes active links in Trash and admits explicitly detached work", async () => {
    const seeded = await seedLinearAccount(harness, [syntheticLinearResource()]);
    const tasks = createTaskRepository(harness.database);
    const task = await tasks.create(f.owner, {
      title: "Retained task",
      plannedDate: null,
      plannedMinutes: null
    });
    await harness.queryRows(
      "insert into task_integration_source_links (owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,'linear','linear.read-only.v1')",
      [f.owner, task.id, seeded.resourceIds[0]]
    );
    expect((await list()).items).toEqual([]);
    await tasks.trash(f.owner, task.id, { expectedVersion: task.version });
    expect((await list()).items).toEqual([]);
    await harness.queryRows(
      "update task_integration_source_links set state='detached',detached_at=clock_timestamp(),detached_reason='user_unlinked',version=version+1 where owner_id=$1",
      [f.owner]
    );
    expect((await list()).items).toHaveLength(1);
  });
  it("rejects discovery during owner deletion", async () => {
    await seedLinearAccount(harness, [syntheticLinearResource()]);
    await harness.queryRows(
      "insert into calendar_account_deletion_fences (owner_id,claim_token,claim_expires_at) values ($1,$2,clock_timestamp()+interval '1 minute')",
      [f.owner, randomUUID()]
    );
    await expect(list()).rejects.toMatchObject({ code: "conflict" });
  });
  it("keeps unknown status readable without capture authority until a supported confirmation", async () => {
    await seedLinearAccount(harness, [
      syntheticLinearResource("issue", {
        providerState: { id: f.state, name: "Future provider state", type: "unknown" }
      })
    ]);
    expect((await list()).items).toEqual([]);
    const page = await list({ state: "all" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.resource.providerState).toMatchObject({ type: "unknown" });
    expect(page.items[0]?.binding).toBeNull();
  });
  it("applies literal search, parent, project, team and updated filters", async () => {
    await seedLinearAccount(harness, [
      syntheticLinearResource("issue", {
        title: "Review %_ source",
        project: { id: f.parent, name: "Source project" },
        parentId: f.parent,
        parentIdentifier: "SYN-2"
      })
    ]);
    expect(
      (await list({ query: "%_", teamId: f.team, projectId: f.parent, subIssues: "sub_issues" }))
        .items
    ).toHaveLength(1);
    for (const refinement of [
      { teamId: f.otherTeam },
      { unprojectedOnly: true },
      { subIssues: "parents" as const },
      { updatedAfter: new Date(Date.now() + 60_000).toISOString() },
      { relationship: "assigned" as const }
    ])
      expect((await list(refinement)).items).toEqual([]);
    expect((await list({ relationship: "none" })).items).toHaveLength(1);
  });
  it("excludes archive/unknown/terminal states by default and exposes explicit refinements", async () => {
    await seedLinearAccount(harness, [
      syntheticLinearResource("issue", {
        archivedAt: new Date().toISOString(),
        providerState: { id: f.state, name: "New type", type: "unknown" }
      })
    ]);
    expect((await list()).items).toEqual([]);
    expect((await list({ state: "all", includeArchived: true })).items).toHaveLength(1);
  });
  it("bounds facets and keeps one latest label per exact project", async () => {
    const resources = Array.from({ length: 101 }, (_, index) =>
      syntheticLinearResource("project", {
        identity: {
          provider: "linear",
          providerInstanceId: f.workspace,
          resourceType: "project",
          immutableResourceId: randomUUID()
        },
        title: `Project ${String(index).padStart(3, "0")}`,
        externalUrl: `https://linear.app/synthetic/project/project-${index}/overview`
      })
    );
    await seedLinearAccount(harness, resources);
    const page = await list({ pageSize: 10 });
    expect(page.items).toHaveLength(10);
    expect(page.nextPosition).not.toBeNull();
    expect(page.facets.projects).toHaveLength(100);
    expect(page.facets.limited.projects).toBe(true);
    const searched = await list({ facetQuery: "Project 100" });
    expect(searched.facets.projects).toEqual([
      {
        id: resources[100]!.identity.immutableResourceId,
        name: "Project 100",
        workspaceId: f.workspace
      }
    ]);
    expect(searched.facets.limited.projects).toBe(false);
    const current = {
      ...resources[0]!,
      title: "AAA Renamed project",
      providerUpdatedAt: new Date().toISOString()
    };
    await seedLinearAccount(harness, [current], f.otherViewer);
    const renamed = await list({ query: "Renamed" });
    expect(renamed.items).toHaveLength(1);
    const labels = (renamed.facets.projects as Array<{ id: string; name: string }>).filter(
      ({ id }) => id === current.identity.immutableResourceId
    );
    // The exact resource receives one current label across accounts.
    expect(labels).toHaveLength(1);
    expect(labels[0]!.name).toBe("AAA Renamed project");
  });
  it("rejects an oversized multi-account page before returning provider projections", async () => {
    const teams = Array.from({ length: 100 }, (_, index) => ({
      id: index === 0 ? f.team : randomUUID(),
      key: "K".repeat(32),
      name: "N".repeat(220)
    }));
    const resources = Array.from({ length: 100 }, (_, index) =>
      syntheticLinearResource("project", {
        identity: {
          provider: "linear",
          providerInstanceId: f.workspace,
          resourceType: "project",
          immutableResourceId: randomUUID()
        },
        title: `Bounded project ${index}`,
        teams,
        externalUrl: `https://linear.app/synthetic/project/bounded-${index}/overview`
      })
    );
    for (const viewer of [f.viewer, randomUUID(), randomUUID()])
      await seedLinearAccount(
        harness,
        resources,
        viewer,
        teams.map(({ id }) => id)
      );
    await expect(list({ pageSize: 100 })).rejects.toMatchObject({ code: "conflict" });
    expect((await list({ pageSize: 1 })).items).toHaveLength(1);
  });
});
