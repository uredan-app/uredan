import { randomUUID } from "node:crypto";
import { createIntegrationProviderRegistry, linearProviderManifestV1 } from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearObservationRepository,
  createLinearReconciliationRepository,
  createLinearTaskSourceRepository,
  createProfileRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/cron/sync-linear-work-sources/route";
import { seedLinearPostgresAccount } from "../../test-fixtures/linear-postgres";
import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { createLinearObservationService } from "./linear-observation-service";
import { createLinearAvailableWorkService } from "./linear-available-work-service";
import { linearWorkQueries } from "./linear-work-provider";
import type { createLinearReconciliationService } from "./linear-reconciliation-service";

const wiring = vi.hoisted(() => ({
  dependencies: undefined as Parameters<typeof createLinearReconciliationService>[0]
}));
vi.mock("./linear-reconciliation-service", async (original) => {
  const actual = await original<typeof import("./linear-reconciliation-service")>();
  return {
    ...actual,
    createLinearReconciliationService: () =>
      actual.createLinearReconciliationService(wiring.dependencies)
  };
});
const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const cronSecret = "synthetic-linear-reconciliation-secret-0001";
let harness: PostgresTestHarness;
let account: Awaited<ReturnType<typeof seedLinearPostgresAccount>>;
const originalSecret = process.env.CRON_SECRET;
const run = (authorization = `Bearer ${cronSecret}`, suffix = "") =>
  GET(
    new Request(`https://app.uredan.example/api/cron/sync-linear-work-sources${suffix}`, {
      headers: { authorization }
    })
  );
const progress = () =>
  harness.queryRows(
    "select version,watermark,complete_reconciled_at,linked_cursor from linear_connection_sync_states where owner_id=$1 order by connection_id",
    [f.ownerId]
  );
const observed = () =>
  harness.queryRows(
    "select resource_id,version,stale,projection from linear_work_observations where owner_id=$1 order by resource_id",
    [f.ownerId]
  );
async function due() {
  await harness.queryRows(
    "update linear_connection_sync_states set next_sync_at=now()-interval '1 minute' where owner_id=$1",
    [f.ownerId]
  );
}
function fixture() {
  const wire = linearObservationWire();
  const environment = linearObservationEnvironment();
  const registry = createIntegrationProviderRegistry([linearProviderManifestV1]);
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, init) => {
    expect(url).toBe("https://api.linear.app/graphql");
    const { query, variables } = JSON.parse(init!.body as string);
    expect(query).not.toMatch(/mutation|description|comments|attachments/);
    if (query === linearWorkQueries.issues)
      return Response.json({
        data: { viewer: wire.viewer, issues: { nodes: [wire.issue], pageInfo: wire.pageInfo } }
      });
    if (query === linearWorkQueries.projects)
      return Response.json({
        data: { viewer: wire.viewer, projects: { nodes: [wire.project], pageInfo: wire.pageInfo } }
      });
    if (query === linearWorkQueries.issue) {
      expect(variables.id).toBe(f.issueId);
      return Response.json({ data: { viewer: wire.viewer, issue: wire.issue } });
    }
    if (query === linearWorkQueries.project) {
      expect(variables.id).toBe(f.projectId);
      return Response.json({ data: { viewer: wire.viewer, project: wire.project } });
    }
    throw new Error("Unexpected synthetic provider read");
  });
  const observation = createLinearObservationService({
    environment,
    registry,
    administration: createLinearAdministrationRepository(harness.database),
    connections: createLinearConnectionRepository(harness.database),
    observations: createLinearObservationRepository(harness.database),
    reconciliation: createLinearReconciliationRepository(harness.database),
    ownerDeletionFence: createCalendarIntegrationRepository(harness.database),
    access: async () => ({
      accessToken: "synthetic-access",
      connectionId: account.connection.id,
      grantRevision: 1,
      identity: wire.identity
    }),
    fetch
  });
  wiring.dependencies = {
    environment,
    registry,
    repository: createLinearReconciliationRepository(harness.database),
    observation
  };
  return { wire, environment, registry, fetch };
}
async function link(
  kind: "issue" | "project" = "issue",
  state: "active" | "completed" | "trash" = "active"
) {
  const task = await createTaskRepository(harness.database).create(f.ownerId, {
    title: "Independent task",
    notes: "Local task notes",
    plannedMinutes: 25
  });
  const [resource] = await harness.queryRows<{ id: string }>(
    "select id from integration_source_resources where owner_id=$1 and provider='linear' and resource_type=$2",
    [f.ownerId, kind]
  );
  await harness.queryRows(
    "insert into task_integration_source_links (owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,'linear','linear-v1')",
    [f.ownerId, task.id, resource!.id]
  );
  if (state === "completed")
    await createTaskRepository(harness.database).setCompletion(f.ownerId, task.id, true);
  if (state === "trash") await createTaskRepository(harness.database).trash(f.ownerId, task.id);
  return harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId]);
}
describePostgres("scheduled route → application → Linear read adapter → PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30000);
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: f.ownerId,
      timezone: "Europe/Zagreb"
    });
    account = await seedLinearPostgresAccount(harness);
    process.env.CRON_SECRET = cronSecret;
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    wiring.dependencies = undefined;
  });
  afterAll(async () => {
    if (harness)
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
  });
  it("performs an initial complete read and advances progress with the same database commit", async () => {
    const t = fixture();
    const response = await run();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      configured: true,
      attempted: 1,
      confirmed: 1,
      resources: 2,
      healthy: true
    });
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect((await progress())[0]).toMatchObject({ version: 2 });
    for (const [_url, init] of t.fetch.mock.calls)
      expect(JSON.parse(init!.body as string).variables.filter).not.toHaveProperty("updatedAt");
    expect(await harness.queryRows("select id from tasks where owner_id=$1", [f.ownerId])).toEqual(
      []
    );
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(f.ownerId);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("Synthetic issue");
  });
  it("uses the confirmed watermark with overlap for a delta and leaves omitted issues/projects intact", async () => {
    const t = fixture();
    await run();
    const before = await observed();
    const [old] = await progress();
    await due();
    t.fetch.mockImplementation(async (_url, init) => {
      const { query, variables } = JSON.parse(init!.body as string);
      expect(variables.filter.and).toContainEqual({
        updatedAt: { gte: new Date((old!.watermark as Date).getTime() - 120000).toISOString() }
      });
      return Response.json({
        data: {
          viewer: t.wire.viewer,
          [query === linearWorkQueries.issues ? "issues" : "projects"]: {
            nodes: [],
            pageInfo: t.wire.pageInfo
          }
        }
      });
    });
    expect((await run()).status).toBe(200);
    expect(await observed()).toEqual(before);
    expect((await progress())[0]).toMatchObject({ version: 3 });
    const available = await createLinearAvailableWorkService({
      environment: t.environment,
      registry: t.registry
    }).list(f.ownerId, {
      provider: "linear",
      pageSize: 50,
      state: "active",
      includeArchived: false,
      subIssues: "all",
      unprojectedOnly: false
    });
    expect(available.items.map((x) => x.itemKind).sort()).toEqual(["issue", "project"]);
    expect(
      available.items.every((x) => x.provider === "linear" && x.captureHandle && !x.stale)
    ).toBe(true);
  });
  it("periodically reconciles complete absence and exposes retained items as stale without deleting identities", async () => {
    const t = fixture();
    await run();
    await due();
    await harness.queryRows(
      "update linear_connection_sync_states set complete_reconciled_at=now()-interval '2 hours' where owner_id=$1",
      [f.ownerId]
    );
    t.fetch.mockImplementation(async (_url, init) => {
      const { query, variables } = JSON.parse(init!.body as string);
      expect(variables.filter).not.toHaveProperty("updatedAt");
      return Response.json({
        data: {
          viewer: t.wire.viewer,
          [query === linearWorkQueries.issues ? "issues" : "projects"]: {
            nodes: [],
            pageInfo: t.wire.pageInfo
          }
        }
      });
    });
    expect((await run()).status).toBe(200);
    expect((await observed()).every((x) => x.stale)).toBe(true);
    expect(
      await harness.queryRows("select id from integration_source_resources where owner_id=$1", [
        f.ownerId
      ])
    ).toHaveLength(2);
  });
  it.each(["active", "completed", "trash"] as const)(
    "refetches the exact linked issue for %s tasks and preserves local fields when Linear closes it",
    async (state) => {
      const t = fixture();
      const before = await link("issue", state);
      await run();
      await due();
      t.wire.issue.state = { ...t.wire.issue.state, name: "Done", type: "completed" };
      t.wire.issue.title = "Renamed source issue";
      t.wire.issue.updatedAt = new Date(Date.now() - 1000).toISOString();
      const response = await run();
      expect(response.status).toBe(200);
      expect(
        t.fetch.mock.calls.some(
          ([_url, init]) => JSON.parse(init!.body as string).query === linearWorkQueries.issue
        )
      ).toBe(true);
      expect(
        await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId])
      ).toEqual(before);
      expect(
        (await observed()).some(
          (row) => (row.projection as { title: string }).title === "Renamed source issue"
        )
      ).toBe(true);
    }
  );
  it("handles an exact inaccessible project as this account's stale source without deleting the task or link", async () => {
    const t = fixture();
    const before = await link("project", "trash");
    await run();
    await due();
    t.fetch.mockImplementation(async (_url, init) => {
      const { query } = JSON.parse(init!.body as string);
      if (query === linearWorkQueries.project)
        return Response.json({ data: { viewer: t.wire.viewer, project: null } });
      return Response.json({
        data: {
          viewer: t.wire.viewer,
          [query === linearWorkQueries.issues ? "issues" : "projects"]: {
            nodes: [],
            pageInfo: t.wire.pageInfo
          }
        }
      });
    });
    expect((await run()).status).toBe(200);
    expect((await observed()).filter((x) => x.stale)).toHaveLength(1);
    expect(
      await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId])
    ).toEqual(before);
    expect(
      await harness.queryRows("select state from task_integration_source_links where owner_id=$1", [
        f.ownerId
      ])
    ).toEqual([{ state: "active" }]);
  });
  it.each(["active", "completed", "trash"] as const)(
    "isolates exact project scope loss and recovery while preserving the %s task",
    async (state) => {
      const t = fixture();
      const before = await link("project", state);
      const taskId = String(before[0]!.id);
      const sources = createLinearTaskSourceRepository(harness.database);
      await run();
      const [originalSource] = await sources.listForTask(f.ownerId, taskId);
      expect(originalSource).toMatchObject({
        sourceState: "available",
        connectionState: "connected"
      });
      const originalTeams = t.wire.project.teams;
      t.wire.project.teams = { nodes: [], pageInfo: t.wire.pageInfo };
      t.fetch.mockImplementation(async (_url, init) => {
        const { query, variables } = JSON.parse(init!.body as string);
        if (query === linearWorkQueries.project) {
          expect(variables).toEqual({ id: f.projectId, teamIds: [f.teamId], viewerId: f.viewerId });
          return Response.json({ data: { viewer: t.wire.viewer, project: t.wire.project } });
        }
        return Response.json({
          data: {
            viewer: t.wire.viewer,
            [query === linearWorkQueries.issues ? "issues" : "projects"]: {
              nodes:
                query === linearWorkQueries.issues
                  ? [t.wire.issue]
                  : t.wire.project.teams.nodes.length
                    ? [t.wire.project]
                    : [],
              pageInfo: t.wire.pageInfo
            }
          }
        });
      });
      await due();
      expect(await (await run()).json()).toMatchObject({ confirmed: 1, failed: 0, healthy: true });
      const rows = await observed();
      expect(rows.filter((row) => row.stale)).toHaveLength(1);
      expect(rows.find((row) => row.stale)?.projection).toMatchObject({
        identity: { immutableResourceId: f.projectId }
      });
      expect(
        await harness.queryRows(
          "select health,state from integration_connections where owner_id=$1",
          [f.ownerId]
        )
      ).toEqual([{ health: "healthy", state: null }]);
      expect((await sources.listForTask(f.ownerId, taskId))[0]).toMatchObject({
        linkId: originalSource!.linkId,
        title: originalSource!.title,
        sourceState: "unavailable",
        connectionState: "connected",
        externalHref: null
      });
      expect(
        await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId])
      ).toEqual(before);
      expect(
        await harness.queryRows(
          "select state from task_integration_source_links where owner_id=$1",
          [f.ownerId]
        )
      ).toEqual([{ state: "active" }]);
      const available = await createLinearAvailableWorkService({
        environment: t.environment,
        registry: t.registry
      }).list(f.ownerId, {
        provider: "linear",
        pageSize: 50,
        state: "active",
        includeArchived: false,
        subIssues: "all",
        unprojectedOnly: false
      });
      expect(available.items.map((item) => item.itemKind)).toEqual(["issue"]);
      t.wire.project.teams = originalTeams;
      t.wire.project.updatedAt = new Date(Date.now() - 1000).toISOString();
      await due();
      expect(await (await run()).json()).toMatchObject({ confirmed: 1, failed: 0, healthy: true });
      expect((await sources.listForTask(f.ownerId, taskId))[0]).toMatchObject({
        linkId: originalSource!.linkId,
        sourceState: "available",
        externalHref: originalSource!.externalHref
      });
      expect(
        await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId])
      ).toEqual(before);
    }
  );
  it("does not advance progress or any projection after partial HTTP-200 GraphQL errors", async () => {
    const t = fixture();
    await run();
    await due();
    const before = await observed(),
      old = await progress();
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: {
            nodes: [{ ...t.wire.issue, title: "Uncommitted source" }],
            pageInfo: t.wire.pageInfo
          }
        }
      })
    );
    t.fetch.mockResolvedValueOnce(
      Response.json({ errors: [{ message: "private source details" }], data: {} })
    );
    const response = await run();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ confirmed: 0, failed: 1, healthy: false });
    expect(await progress()).toEqual(old);
    expect(await observed()).toEqual(before);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private source");
  });
  it.each(["canceled", "archived", "out_of_scope", "inaccessible"])(
    "retains independent task fields and provenance after an exact %s source change",
    async (change) => {
      const t = fixture();
      const before = await link();
      await run();
      await due();
      const exact = {
        ...t.wire.issue,
        updatedAt: new Date(Date.now() - 1000).toISOString(),
        ...(change === "canceled"
          ? { state: { ...t.wire.issue.state, name: "Canceled", type: "canceled" } }
          : {}),
        ...(change === "archived" ? { archivedAt: new Date(Date.now() - 1000).toISOString() } : {}),
        ...(change === "out_of_scope" ? { team: { ...t.wire.team, id: randomUUID() } } : {})
      };
      t.fetch.mockImplementation(async (_url, init) => {
        const { query } = JSON.parse(init!.body as string);
        if (query === linearWorkQueries.issue)
          return Response.json({
            data: { viewer: t.wire.viewer, issue: change === "inaccessible" ? null : exact }
          });
        return Response.json({
          data: {
            viewer: t.wire.viewer,
            [query === linearWorkQueries.issues ? "issues" : "projects"]: {
              nodes: [],
              pageInfo: t.wire.pageInfo
            }
          }
        });
      });
      expect((await run()).status).toBe(200);
      expect(
        await harness.queryRows("select * from tasks where owner_id=$1 order by id", [f.ownerId])
      ).toEqual(before);
      expect(
        await harness.queryRows(
          "select state from task_integration_source_links where owner_id=$1",
          [f.ownerId]
        )
      ).toEqual([{ state: "active" }]);
      expect((await observed()).filter((x) => x.stale)).toHaveLength(
        ["out_of_scope", "inaccessible"].includes(change) ? 1 : 0
      );
    }
  );
  it("keeps the previous watermark and complete snapshot when a later pagination request fails", async () => {
    const t = fixture();
    await run();
    await due();
    const before = await observed(),
      old = await progress();
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: {
            nodes: [t.wire.issue],
            pageInfo: { hasNextPage: true, endCursor: "synthetic-page-2" }
          }
        }
      })
    );
    t.fetch.mockImplementationOnce(async (_url, init) => {
      expect(JSON.parse(init!.body as string).variables.after).toBe("synthetic-page-2");
      return Response.json({ errors: [{ message: "synthetic unavailable" }] }, { status: 503 });
    });
    expect((await run()).status).toBe(503);
    expect(await progress()).toEqual(old);
    expect(await observed()).toEqual(before);
  });
  it.each(["scope", "grant", "rollout"])(
    "stops before the next request if %s authority changes",
    async (change) => {
      const t = fixture();
      const before = await observed();
      t.fetch.mockImplementationOnce(async () => {
        if (change === "scope")
          await harness.queryRows(
            "update linear_connection_scopes set version=version+1 where owner_id=$1",
            [f.ownerId]
          );
        if (change === "grant")
          await harness.queryRows(
            "update integration_connections set grant_revision=grant_revision+1 where owner_id=$1",
            [f.ownerId]
          );
        if (change === "rollout") t.environment.UREDAN_LINEAR_ENABLED = "false";
        return Response.json({
          data: {
            viewer: t.wire.viewer,
            issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
          }
        });
      });
      expect((await run()).status).toBe(503);
      expect(t.fetch).toHaveBeenCalledOnce();
      expect(await observed()).toEqual(before);
      expect((await progress())[0]).toMatchObject({ version: 1, watermark: null });
    }
  );
  it.each(["disabled", "unregistered"])(
    "leaves database and provider untouched when %s",
    async (gate) => {
      const t = fixture();
      if (gate === "disabled") t.environment.UREDAN_LINEAR_ENABLED = "false";
      else wiring.dependencies!.registry = createIntegrationProviderRegistry([]);
      expect(await (await run()).json()).toMatchObject({
        configured: false,
        attempted: 0,
        healthy: true
      });
      expect(t.fetch).not.toHaveBeenCalled();
      expect(await progress()).toEqual([]);
    }
  );
  it("rejects authentication and query overrides before scheduling any database/provider work", async () => {
    const t = fixture();
    expect((await run("Bearer wrong-secret")).status).toBe(401);
    expect((await run(`Bearer ${cronSecret}`, `?ownerId=${randomUUID()}`)).status).toBe(400);
    expect(t.fetch).not.toHaveBeenCalled();
    expect(await progress()).toEqual([]);
  });
  it("requires an explicit cohort even on a local deployment", async () => {
    const t = fixture();
    delete (t.environment as Record<string, unknown>).UREDAN_LINEAR_ROLLOUT_OWNER_IDS;
    expect((await run()).status).toBe(500);
    expect(t.fetch).not.toHaveBeenCalled();
    expect(await progress()).toEqual([]);
  });
  it("persists a quota reset from the last successful exact read and skips requests until recovery", async () => {
    const t = fixture();
    await link();
    const reset = new Date(Date.now() + 60000);
    const original = t.fetch.getMockImplementation()!;
    t.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (JSON.parse(init!.body as string).query !== linearWorkQueries.issue) return response;
      return Response.json(await response.json(), {
        headers: {
          "X-RateLimit-Requests-Remaining": "0",
          "X-RateLimit-Requests-Reset": String(reset.getTime())
        }
      });
    });
    expect((await run()).status).toBe(200);
    expect(
      await createLinearConnectionRepository(harness.database).getConnection(
        f.ownerId,
        account.connection.id
      )
    ).toMatchObject({ health: "healthy", retryNotBefore: reset });
    await due();
    const calls = t.fetch.mock.calls.length;
    expect(await (await run()).json()).toMatchObject({ attempted: 0, confirmed: 0, healthy: true });
    expect(t.fetch).toHaveBeenCalledTimes(calls);
  });
  it("treats a workspace context change during the exact read as an incomplete refresh, not resource absence", async () => {
    const t = fixture();
    await link();
    await run();
    await due();
    const before = await observed(),
      old = await progress();
    const original = t.fetch.getMockImplementation()!;
    t.fetch.mockImplementation(async (url, init) => {
      if (JSON.parse(init!.body as string).query !== linearWorkQueries.issue)
        return original(url, init);
      return Response.json({
        data: {
          viewer: {
            ...t.wire.viewer,
            organization: { ...t.wire.viewer.organization, urlKey: "renamed" }
          },
          issue: { ...t.wire.issue, url: "https://linear.app/renamed/issue/SYN-1" }
        }
      });
    });
    expect((await run()).status).toBe(503);
    expect(await progress()).toEqual(old);
    expect(await observed()).toEqual(before);
  });
  it("performs no provider read or progress write for a valid empty resource selection", async () => {
    const t = fixture();
    await createLinearAdministrationRepository(harness.database).updateScope(
      f.ownerId,
      account.connection.id,
      {
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        selectedScope: { teams: [{ teamId: f.teamId, projectIds: [], includeUnprojected: false }] }
      }
    );
    // Settings already invalidates the old selection. The scheduler must leave
    // that committed state alone and perform no read for an empty scope.
    const before = await observed();
    expect(await (await run()).json()).toMatchObject({
      configured: true,
      attempted: 0,
      healthy: true
    });
    expect(t.fetch).not.toHaveBeenCalled();
    expect(await progress()).toEqual([]);
    expect(await observed()).toEqual(before);
  });
});
