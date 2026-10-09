import { createHash, createHmac, randomUUID } from "node:crypto";

import type { ApplicationScope } from "@uredan/application";
import {
  createLinearConnectionRepository,
  createLinearIssuePublicationRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { linearObservationFixture as f } from "../../test-fixtures/linear-observations";
import { seedLinearPostgresAccount } from "../../test-fixtures/linear-postgres";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "./runtime";

const state = vi.hoisted(() => ({
  calls: 0,
  accessCalls: 0,
  enabled: true,
  partial: false,
  missing: false,
  unknown: false,
  clockOffset: 0,
  beforeResponse: undefined as (() => Promise<void>) | undefined
}));
vi.mock("./linear-available-work-service", async (original) => {
  const service = await original<typeof import("./linear-available-work-service")>();
  const { createIntegrationProviderRegistry, linearProviderManifestV1 } =
    await import("@uredan/application");
  const { linearObservationEnvironment } = await import("../../test-fixtures/linear-observations");
  return {
    ...service,
    createLinearAvailableWorkService: () =>
      service.createLinearAvailableWorkService({
        environment: linearObservationEnvironment(),
        registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
        now: () => new Date(Date.now() + state.clockOffset)
      })
  };
});
vi.mock("./linear-capture-service", async (original) => {
  const service = await original<typeof import("./linear-capture-service")>();
  const { createIntegrationProviderRegistry, linearProviderManifestV1 } =
    await import("@uredan/application");
  const { createLinearAdministrationRepository, createLinearConnectionRepository } =
    await import("@uredan/db");
  const { linearObservationEnvironment, linearObservationWire } =
    await import("../../test-fixtures/linear-observations");
  const { linearWorkQueries } = await import("./linear-work-provider");
  return {
    ...service,
    createLinearCaptureService: (
      dependencies: Parameters<typeof service.createLinearCaptureService>[0]
    ) =>
      service.createLinearCaptureService({
        ...dependencies,
        environment: {
          ...linearObservationEnvironment(),
          UREDAN_LINEAR_ENABLED: String(state.enabled)
        },
        registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
        now: () => new Date(Date.now() + state.clockOffset),
        access: async (owner, account) => {
          state.accessCalls++;
          const scope = await createLinearAdministrationRepository().getScope(owner, account);
          const connection = await createLinearConnectionRepository().getConnection(owner, account);
          if (!scope || !connection) throw new Error("Synthetic account missing.");
          return {
            connectionId: account,
            grantRevision: connection.grantRevision,
            accessToken: "synthetic-read-token",
            identity: {
              viewerId: scope.viewerId,
              viewerName: "Synthetic user",
              workspaceId: scope.workspaceId,
              workspaceName: scope.workspaceName,
              workspaceUrlKey: scope.workspaceUrlKey
            }
          };
        },
        fetch: async (_url, init) => {
          state.calls++;
          const request = JSON.parse(String(init?.body));
          const wire = linearObservationWire();
          if (state.unknown) wire.issue.state.type = "future_status";
          const project = request.query === linearWorkQueries.project;
          expect(request.query).toBe(project ? linearWorkQueries.project : linearWorkQueries.issue);
          expect(request.variables).toEqual(
            project
              ? { id: f.projectId, teamIds: [f.teamId], viewerId: f.viewerId }
              : { id: f.issueId }
          );
          expect(request.query).not.toMatch(/mutation|description|attachments|comments|documents/);
          if (state.beforeResponse) {
            const action = state.beforeResponse;
            state.beforeResponse = undefined;
            await action();
          }
          const issue = { ...wire.issue, priority: 1, dueDate: "2026-10-12" };
          return Response.json({
            data: {
              viewer: wire.viewer,
              [project ? "project" : "issue"]: state.missing ? null : project ? wire.project : issue
            },
            ...(state.partial ? { errors: [{ message: "synthetic private failure" }] } : {})
          });
        }
      })
  };
});
import { GET as available } from "../app/api/work-sources/available/v3/route";
import { POST as capture } from "../app/api/work-sources/items/v2/task/route";
import { GET as sources } from "../app/api/task-system/tasks/[taskId]/external-source/v2/route";
import { POST as mcp } from "../app/mcp/route";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test";
const secret = "linear-capture-conformance-test-only-secret-at-least-32-characters";
let harness: PostgresTestHarness;
let seeded: Awaited<ReturnType<typeof seedLinearPostgresAccount>>;
function browser(path: string, body?: object, owner: string = f.ownerId) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: "synthetic@example.test",
      name: null,
      sessionId: `browser-${owner}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(`${origin}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      origin,
      "content-type": "application/json",
      [TEST_SESSION_HEADER]: payload,
      [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}
async function tool(
  name: string,
  input: object,
  scopes: ApplicationScope[] = ["work-sources:read", "tasks:write"],
  owner: string = f.ownerId
) {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error();
  const bearer = createMockMcpToken(config, {
    ownerId: owner,
    clientId: "linear-conformance",
    scopes,
    sessionId: "linear-conformance-session",
    exp: Math.floor(Date.now() / 1000) + 3600
  });
  const response = await mcp(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${bearer}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: input }
      })
    })
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.error).toBeUndefined();
  return payload.result;
}
async function request(
  kind: "issue" | "project" = "issue",
  destination: object = { kind: "braindump" }
) {
  const response = await available(browser("/api/work-sources/available/v3?provider=linear"));
  expect(response.status).toBe(200);
  const page = await response.json();
  const item = page.items.find((row: { itemKind: string }) => row.itemKind === kind);
  if (!item?.captureHandle) throw new Error("Synthetic capture handle missing.");
  return {
    provider: "linear",
    captureHandle: item.captureHandle as string,
    destination,
    idempotencyKey: randomUUID()
  };
}
async function counts() {
  return (
    await harness.queryRows(
      `select (select count(*)::int from tasks where owner_id=$1) as tasks,
    (select count(*)::int from task_integration_source_links where owner_id=$1) as links,
    (select count(*)::int from linear_task_capture_receipts where owner_id=$1) as receipts,
    (select count(*)::int from task_changes where owner_id=$1) as changes`,
      [f.ownerId]
    )
  )[0];
}
const post = (body: object, owner: string = f.ownerId) =>
  capture(browser("/api/work-sources/items/v2/task", body, owner));

async function reservePublication() {
  // Synthetic fixture supplies a targeted grant without changing the signed
  // observation revision. This never enables a publisher or calls Linear.
  await harness.queryRows(
    "update integration_connections set granted_scopes=array['read','issues:create'] where owner_id=$1 and id=$2",
    [f.ownerId, seeded.connection.id]
  );
  const task = await createTaskRepository().create(f.ownerId, {
    title: "Original synthetic publishing task",
    plannedDate: null,
    plannedMinutes: null
  });
  const [time] = await harness.queryRows<{ expires: Date }>(
    "select clock_timestamp()+interval '5 minutes' as expires"
  );
  const digest = createHash("sha256").update("synthetic fixture, not conformance").digest("hex");
  const result = await createLinearIssuePublicationRepository().begin(f.ownerId, {
    operationId: randomUUID(),
    taskId: task.id,
    taskVersion: task.version ?? 0,
    connectionId: seeded.connection.id,
    providerSubjectId: seeded.connection.providerSubjectId,
    workspaceId: f.workspaceId,
    viewerId: f.viewerId,
    workspaceUrlKey: "synthetic",
    grantRevision: 1,
    scopeVersion: 1,
    teamId: f.teamId,
    projectId: null,
    policyDigest: digest,
    catalogDigest: digest,
    reviewDigest: digest,
    contentDigest: digest,
    requestDigest: digest,
    conformanceDigest: digest,
    reviewExpiresAt: time!.expires,
    recoveryIssueId: f.issueId
  });
  if (result.kind !== "dispatch") throw new Error("Synthetic publication was not reserved.");
  return result.operation;
}

describePostgres("Linear capture browser/MCP PostgreSQL parity", () => {
  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      NEXT_PUBLIC_APP_URL: origin,
      UREDAN_AUTH_MODE: "test",
      UREDAN_TEST_AUTH_SECRET: secret,
      UREDAN_BILLING_MODE: "disabled",
      UREDAN_MCP_ENABLED: "true",
      UREDAN_MCP_AUTH_MODE: "mock",
      UREDAN_MCP_RESOURCE_URL: `${origin}/mcp`,
      UREDAN_MCP_ROLLOUT_OWNER_IDS: "",
      UREDAN_WORK_SOURCES_ENABLED: "true",
      RATE_LIMIT_SECRET: secret
    }))
      vi.stubEnv(key, value);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);
  beforeEach(async () => {
    vi.stubEnv("UREDAN_BILLING_MODE", "disabled");
    Object.assign(state, {
      calls: 0,
      accessCalls: 0,
      enabled: true,
      partial: false,
      missing: false,
      unknown: false,
      clockOffset: 0,
      beforeResponse: undefined
    });
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId, f.viewerId]);
    await harness.queryRows(
      "insert into profiles(user_id,timezone) values($1,'Europe/Zagreb'),($2,'Europe/Zagreb')",
      [f.ownerId, f.viewerId]
    );
    seeded = await seedLinearPostgresAccount(harness);
  });
  afterAll(async () => {
    try {
      if (harness)
        try {
          await harness.reset();
        } finally {
          await harness.close();
        }
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each(["issue", "project"] as const)(
    "captures one %s through browser and replays exactly through MCP",
    async (kind) => {
      const input = await request(kind);
      const response = await post(input);
      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const result = await response.json();
      expect(result).toMatchObject({
        provider: "linear",
        result: "created",
        requestedDestination: { kind: "braindump" }
      });
      const replay = await tool("work_item_create_task_v2", input);
      expect(replay.isError).not.toBe(true);
      expect(replay.structuredContent).toEqual(result);
      expect(state.calls).toBe(1);
      expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
      const task = await createTaskRepository().getById(f.ownerId, result.taskId);
      expect(task).toMatchObject({
        title: kind === "issue" ? "Synthetic issue" : "Synthetic project",
        notes: null,
        plannedDate: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        dueDate: null,
        listId: null
      });
      expect(
        await harness.queryRows("select count(*)::int as count from task_lists where owner_id=$1", [
          f.ownerId
        ])
      ).toEqual([{ count: 0 }]);
      const sourceResponse = await sources(
        browser(`/api/task-system/tasks/${result.taskId}/external-source/v2`),
        { params: Promise.resolve({ taskId: result.taskId }) }
      );
      expect(sourceResponse.status).toBe(200);
      const sourceResult = await sourceResponse.json();
      const sourceMcp = await tool("task_integration_sources_list_v2", { taskId: result.taskId }, [
        "tasks:read"
      ]);
      expect(sourceMcp.structuredContent).toEqual(sourceResult);
      expect(JSON.stringify(sourceResult)).toContain('"kind":"linear"');
    }
  );
  it("returns the existing task from a new request without moving it or restoring Trash", async () => {
    const input = await request("issue", { kind: "planner_date", plannedDate: "2026-10-12" });
    const first = await (await post(input)).json();
    const tasks = createTaskRepository();
    const task = await tasks.getById(f.ownerId, first.taskId);
    await tasks.trash(f.ownerId, first.taskId, { expectedVersion: task!.version });
    const before = await counts();
    const secondInput = {
      ...input,
      idempotencyKey: randomUUID(),
      destination: { kind: "braindump" }
    };
    const result = await tool("work_item_create_task_v2", secondInput);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({
      ...first,
      result: "already_linked",
      requestedDestination: { kind: "braindump" }
    });
    expect(await tasks.getById(f.ownerId, first.taskId)).toBeNull();
    expect(await tasks.getByIdIncludingTrash(f.ownerId, first.taskId)).toMatchObject({
      plannedDate: "2026-10-12"
    });
    expect(await counts()).toEqual({ ...before, receipts: 2 });
  });
  it("replays committed local evidence after disconnect, key expiry and disabled rollout", async () => {
    const input = await request();
    const first = await (await post(input)).json();
    await createLinearConnectionRepository().purgeConnection(f.ownerId, seeded.connection.id);
    state.enabled = false;
    state.clockOffset = 660_000;
    const replay = await tool("work_item_create_task_v2", input);
    expect(replay.isError).not.toBe(true);
    expect(replay.structuredContent).toEqual(first);
    expect(state.calls).toBe(1);
    expect((await post({ ...input, destination: { kind: "all_tasks" } })).status).toBe(409);
    expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
  });
  it("uses explicit Quick Add fields and rejects a foreign placement anchor atomically", async () => {
    const input = await request("issue", { kind: "quick_add" });
    const result = await tool("work_item_create_task_v2", {
      ...input,
      taskDraft: {
        title: "Reviewed local title",
        notes: "Explicit local note",
        plannedMinutes: 25,
        plannedDate: "2026-10-12",
        priority: "high"
      }
    });
    expect(result.isError).not.toBe(true);
    expect(
      await createTaskRepository().getById(f.ownerId, result.structuredContent.taskId)
    ).toMatchObject({
      title: "Reviewed local title",
      notes: "Explicit local note",
      plannedMinutes: 25,
      plannedDate: "2026-10-12",
      priority: "high"
    });
    const invalid = await request("project", { kind: "braindump", beforeTaskId: randomUUID() });
    expect((await post(invalid)).status).toBe(409);
    expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
  });
  it("rejects raw authority, foreign owner and missing task/source scopes before provider I/O", async () => {
    const input = await request();
    expect((await post({ ...input, itemId: seeded.resourceIds[0] })).status).toBe(400);
    expect((await post({ ...input, captureHandle: f.issueId })).status).toBe(409);
    expect((await post(input, f.viewerId)).status).toBe(503);
    for (const scope of ["tasks:write", "work-sources:read"] as const)
      expect((await tool("work_item_create_task_v2", input, [scope])).isError).toBe(true);
    expect(state.calls).toBe(0);
    expect(state.accessCalls).toBe(0);
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
  });
  it.each([
    ["grant", "update integration_connections set grant_revision=2 where owner_id=$1"],
    ["scope", "update linear_connection_scopes set version=2 where owner_id=$1"],
    ["pause", "update linear_connection_scopes set paused=true where owner_id=$1"],
    ["stale", "update linear_work_observations set stale=true where owner_id=$1"]
  ])("rejects changed %s before provider I/O through both adapters", async (_kind, statement) => {
    const input = await request();
    await harness.queryRows(statement, [f.ownerId]);
    expect((await post(input)).status).toBe(409);
    expect((await tool("work_item_create_task_v2", input)).isError).toBe(true);
    expect(state.calls).toBe(0);
    expect(state.accessCalls).toBe(0);
  });
  it("rechecks account authority after exact refetch and releases only its own claim", async () => {
    const input = await request();
    state.beforeResponse = async () => {
      await harness.queryRows("update linear_connection_scopes set paused=true where owner_id=$1", [
        f.ownerId
      ]);
    };
    expect((await post(input)).status).toBe(409);
    expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
    expect(
      await harness.queryRows(
        "select connection_id from integration_connection_discovery_claims where owner_id=$1",
        [f.ownerId]
      )
    ).toEqual([]);
  });

  it.each(["dispatching", "creation_uncertain", "provider_acknowledged"] as const)(
    "excludes a %s publication and rejects old browser/MCP handles before provider I/O",
    async (publicationState) => {
      const input = await request();
      const row = await reservePublication();
      const key = {
        operationId: row.operationId,
        requestDigest: row.requestDigest,
        dispatchToken: row.dispatchToken
      };
      if (publicationState === "creation_uncertain")
        await createLinearIssuePublicationRepository().markUncertain(f.ownerId, key);
      if (publicationState === "provider_acknowledged")
        await createLinearIssuePublicationRepository().acknowledge(f.ownerId, {
          ...key,
          workspaceId: f.workspaceId,
          teamId: f.teamId,
          projectId: null,
          issueId: f.issueId,
          issueIdentifier: "SYN-1",
          issueUrl: "https://linear.app/synthetic/issue/SYN-1"
        });
      const page = await (
        await available(browser("/api/work-sources/available/v3?provider=linear"))
      ).json();
      expect(page.items.map((item: { itemKind: string }) => item.itemKind)).toEqual(["project"]);
      const listed = await tool("work_items_available_v3", { provider: "linear" }, [
        "work-sources:read"
      ]);
      expect(listed.isError).not.toBe(true);
      expect(
        listed.structuredContent.items.map((item: { itemKind: string }) => item.itemKind)
      ).toEqual(["project"]);
      expect((await post(input)).status).toBe(409);
      expect((await tool("work_item_create_task_v2", input)).isError).toBe(true);
      expect(state.calls).toBe(0);
      expect(await counts()).toEqual({ tasks: 1, links: 0, receipts: 0, changes: 1 });
    }
  );

  it.each(["browser", "mcp"] as const)(
    "rejects a publication reserved during %s refetch without creating a duplicate",
    async (adapter) => {
      const input = await request();
      state.beforeResponse = async () => {
        await reservePublication();
      };
      if (adapter === "browser") expect((await post(input)).status).toBe(409);
      else expect((await tool("work_item_create_task_v2", input)).isError).toBe(true);
      expect(state.calls).toBe(1);
      expect(await counts()).toEqual({ tasks: 1, links: 0, receipts: 0, changes: 1 });
      expect(
        await harness.queryRows(
          "select connection_id from integration_connection_discovery_claims where owner_id=$1",
          [f.ownerId]
        )
      ).toEqual([]);
    }
  );
  it.each(["browser", "mcp"] as const)(
    "%s returns the original published task for a delayed capture handle, including Trash",
    async (adapter) => {
      const input = await request("issue", { kind: "planner_date", plannedDate: "2026-10-13" });
      const row = await reservePublication();
      const key = {
        operationId: row.operationId,
        requestDigest: row.requestDigest,
        dispatchToken: row.dispatchToken
      };
      await createLinearIssuePublicationRepository().acknowledge(f.ownerId, {
        ...key,
        workspaceId: f.workspaceId,
        teamId: f.teamId,
        projectId: null,
        issueId: f.issueId,
        issueIdentifier: "SYN-1",
        issueUrl: "https://linear.app/synthetic/issue/SYN-1"
      });
      const linked = await createLinearIssuePublicationRepository().linkAcknowledgedIssue(
        f.ownerId,
        key
      );
      await createTaskRepository().trash(f.ownerId, row.taskId);
      const before = await harness.queryRows(
        "select t.title,t.notes,t.planned_date,t.version,tr.deleted_at from tasks t join task_trash tr on tr.owner_id=$1 and tr.task_id=t.id where t.owner_id=$1 and t.id=$2",
        [f.ownerId, row.taskId]
      );
      let result;
      if (adapter === "browser") {
        const response = await post(input);
        expect(response.status).toBe(200);
        result = await response.json();
      } else {
        const response = await tool("work_item_create_task_v2", input);
        expect(response.isError).not.toBe(true);
        result = response.structuredContent;
      }
      expect(result).toMatchObject({
        taskId: row.taskId,
        linkId: linked.linkedSourceId,
        result: "already_linked",
        requestedDestination: input.destination
      });
      expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 3 });
      expect(
        await harness.queryRows(
          "select t.title,t.notes,t.planned_date,t.version,tr.deleted_at from tasks t join task_trash tr on tr.owner_id=$1 and tr.task_id=t.id where t.owner_id=$1 and t.id=$2",
          [f.ownerId, row.taskId]
        )
      ).toEqual(before);
      expect(state.calls).toBe(1);
    }
  );
  it.each(["partial", "missing", "unknown"] as const)(
    "rejects a %s provider response without an unlinked fallback",
    async (kind) => {
      const input = await request();
      state[kind] = true;
      expect((await post(input)).status).toBe(kind === "partial" ? 503 : 409);
      expect(await counts()).toEqual({ tasks: 0, links: 0, receipts: 0, changes: 0 });
      expect(
        await harness.queryRows(
          "select connection_id from integration_connection_discovery_claims where owner_id=$1",
          [f.ownerId]
        )
      ).toEqual([]);
    }
  );
  it("coalesces an existing account discovery claim without touching provider credentials", async () => {
    const input = await request();
    await createLinearConnectionRepository().claimConnectionDiscovery(
      f.ownerId,
      seeded.connection.id,
      { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
    );
    const response = await post(input);
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(state.calls).toBe(0);
    expect(state.accessCalls).toBe(0);
  });
  it.each([1_000, -1_000])(
    "captures with %i ms server clock skew using the database-minted deadline",
    async (offset) => {
      state.clockOffset = offset;
      const input = await request();
      expect((await post(input)).status).toBe(201);
      expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
    }
  );
  it("keeps provenance readable but rejects new capture and committed replay after entitlement expires", async () => {
    const input = await request();
    const created = await (await post(input)).json();
    const next = await request("project");
    vi.stubEnv("UREDAN_BILLING_MODE", "live");
    await harness.queryRows(
      "update profiles set trial_started_at=$1,trial_ends_at=$2 where user_id=$3",
      [new Date("2026-09-01T00:00:00Z"), new Date("2026-09-04T00:00:00Z"), f.ownerId]
    );
    for (const body of [input, next]) {
      expect((await post(body)).status).toBe(403);
      expect((await tool("work_item_create_task_v2", body)).isError).toBe(true);
    }
    expect(state.calls).toBe(1);
    expect(await counts()).toEqual({ tasks: 1, links: 1, receipts: 1, changes: 1 });
    expect(
      (
        await sources(browser(`/api/task-system/tasks/${created.taskId}/external-source/v2`), {
          params: Promise.resolve({ taskId: created.taskId })
        })
      ).status
    ).toBe(200);
  });
});
