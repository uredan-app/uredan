import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  integrationProviderRegistry,
  linearProviderManifestV1,
  type ApplicationScope
} from "@uredan/application";
import {
  createLinearIssuePublicationRepository,
  createTaskRepository,
  type BeginLinearIssuePublicationInput,
  type LinearIssuePublication
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  linearObservationEnvironment,
  linearObservationFixture as f
} from "../../test-fixtures/linear-observations";
import { seedLinearPostgresAccount } from "../../test-fixtures/linear-postgres";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "./runtime";
vi.mock("server-only", () => ({}));
import { POST as publish } from "../app/api/task-system/tasks/[taskId]/external-issues/route";
import { GET as read } from "../app/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]/route";
import { GET as pendingRead } from "../app/api/task-system/tasks/[taskId]/external-issues/pending/route";
import { POST as recover } from "../app/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]/recover/route";
import { POST as mcp } from "../app/mcp/route";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test",
  secret = "external-issue-synthetic-auth-secret-at-least-32-characters";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
let harness: PostgresTestHarness,
  task: NonNullable<Awaited<ReturnType<ReturnType<typeof createTaskRepository>["getById"]>>>,
  intent: BeginLinearIssuePublicationInput;
const repository = () => createLinearIssuePublicationRepository();
const key = (row: LinearIssuePublication) => ({
  operationId: row.operationId,
  requestDigest: row.requestDigest,
  dispatchToken: row.dispatchToken
});
const context = () => ({
  params: Promise.resolve({ taskId: task.id, operationId: intent.operationId })
});
function browser(method: string, path: string, body?: object, owner: string = f.ownerId) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: "synthetic@example.test",
      name: null,
      sessionId: `browser-${owner}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(`${origin}/api/task-system/tasks/${task.id}/external-issues${path}`, {
    method,
    headers: {
      origin,
      "content-type": "application/json",
      [TEST_SESSION_HEADER]: payload,
      [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}
const readBrowser = (owner: string = f.ownerId) =>
  read(browser("GET", `/operations/${intent.operationId}`, undefined, owner), context());
const pendingBrowser = (owner: string = f.ownerId) =>
  pendingRead(browser("GET", "/pending", undefined, owner), context());
const recoverBrowser = (body: object = {}) =>
  recover(browser("POST", `/operations/${intent.operationId}/recover`, body), context());
async function tool(
  name: string,
  args: object,
  scopes: ApplicationScope[] = ["tasks:read", "tasks:write", "external-issues:write"],
  owner: string = f.ownerId
) {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error();
  const token = createMockMcpToken(config, {
    ownerId: owner,
    clientId: "linear-publication-recovery",
    sessionId: "linear-publication-session",
    exp: Math.floor(Date.now() / 1000) + 3600,
    scopes
  });
  const response = await mcp(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args }
      })
    })
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.error).toBeUndefined();
  return payload.result;
}
const operationInput = () => ({
  provider: "linear",
  taskId: task.id,
  operationId: intent.operationId
});
async function acknowledgement() {
  const decision = await repository().begin(f.ownerId, intent);
  const row = decision.operation;
  return repository().acknowledge(f.ownerId, {
    ...key(row),
    issueId: row.recoveryIssueId!,
    workspaceId: f.workspaceId,
    teamId: f.teamId,
    projectId: null,
    issueIdentifier: "SYN-23",
    issueUrl: "https://linear.app/synthetic/issue/SYN-23/reviewed"
  });
}
const publishInput = () => ({
  provider: "linear",
  taskId: task.id,
  operationId: randomUUID(),
  taskVersion: task.version,
  connectionId: intent.connectionId,
  teamId: f.teamId,
  projectId: null,
  fields: { title: "Explicit title", description: "" },
  reviewHandle: "opaque-review".repeat(8),
  confirmation: {
    reviewDigest: "a".repeat(64),
    contentDigest: "b".repeat(64),
    effect: "creates_visible_issue_may_notify"
  }
});
describePostgres("authenticated browser/MCP retained Linear publication PostgreSQL parity", () => {
  it.each(["dispatching", "creation_uncertain", "provider_acknowledged"] as const)(
    "discovers %s after reload through both authenticated adapters without create authority",
    async (state) => {
      if (state === "provider_acknowledged") await acknowledgement();
      else {
        const decision = await repository().begin(f.ownerId, intent);
        if (state === "creation_uncertain")
          await repository().markUncertain(f.ownerId, key(decision.operation));
      }
      vi.stubEnv("UREDAN_LINEAR_ENABLED", "false");
      vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
      await createTaskRepository().trash(f.ownerId, task.id);
      await harness.queryRows("delete from integration_connections where owner_id=$1 and id=$2", [
        f.ownerId,
        intent.connectionId
      ]);
      const result = await (await pendingBrowser()).json();
      expect(result).toMatchObject({
        provider: "linear",
        taskId: task.id,
        operation: {
          operationId: intent.operationId,
          status: state === "provider_acknowledged" ? "link_pending" : "checking_creation"
        }
      });
      expect(
        (
          await tool("external_issue_pending_read_v1", { provider: "linear", taskId: task.id }, [
            "tasks:read"
          ])
        ).structuredContent
      ).toEqual(result);
      expect(await (await pendingBrowser(f.viewerId)).json()).toEqual({
        provider: "linear",
        taskId: task.id,
        operation: null
      });
      expect(
        (
          await tool(
            "external_issue_pending_read_v1",
            { provider: "linear", taskId: task.id },
            ["tasks:read"],
            f.viewerId
          )
        ).structuredContent
      ).toEqual({ provider: "linear", taskId: task.id, operation: null });
      expect(JSON.stringify(result)).not.toMatch(/dispatchToken|Digest|Private notes/);
    }
  );
  it("reads null without a receipt, preserves expired-entitlement acknowledgement, and excludes linked state", async () => {
    expect(await (await pendingBrowser()).json()).toEqual({
      provider: "linear",
      taskId: task.id,
      operation: null
    });
    const row = await acknowledgement();
    vi.stubEnv("UREDAN_BILLING_MODE", "live");
    await harness.queryRows(
      "update profiles set trial_started_at=$1,trial_ends_at=$2 where user_id=$3",
      [new Date("2026-09-01T00:00:00Z"), new Date("2026-09-04T00:00:00Z"), f.ownerId]
    );
    expect(await (await pendingBrowser()).json()).toMatchObject({
      operation: { status: "link_pending" }
    });
    expect(
      (
        await tool("external_issue_pending_read_v1", { provider: "linear", taskId: task.id }, [
          "tasks:read"
        ])
      ).structuredContent
    ).toMatchObject({ operation: { status: "link_pending" } });
    await repository().linkAcknowledgedIssue(f.ownerId, key(row));
    expect(await (await pendingBrowser()).json()).toEqual({
      provider: "linear",
      taskId: task.id,
      operation: null
    });
    expect(await (await readBrowser()).json()).toMatchObject({ status: "linked" });
  });
  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      ...linearObservationEnvironment(),
      VERCEL_ENV: "",
      UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true",
      NEXT_PUBLIC_APP_URL: origin,
      UREDAN_AUTH_MODE: "test",
      UREDAN_TEST_AUTH_SECRET: secret,
      UREDAN_BILLING_MODE: "disabled",
      UREDAN_MCP_ENABLED: "true",
      UREDAN_MCP_AUTH_MODE: "mock",
      UREDAN_MCP_RESOURCE_URL: `${origin}/mcp`,
      UREDAN_MCP_ROLLOUT_OWNER_IDS: "",
      RATE_LIMIT_SECRET: secret
    }))
      vi.stubEnv(name, value);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30000);
  beforeEach(async () => {
    vi.stubEnv("UREDAN_BILLING_MODE", "disabled");
    vi.stubEnv("UREDAN_LINEAR_ENABLED", "true");
    vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "true");
    await harness.reset();
    await harness.seedAuthUsers([f.ownerId, f.viewerId]);
    await harness.queryRows(
      "insert into profiles(user_id,timezone) values($1,'Europe/Zagreb'),($2,'Europe/Zagreb')",
      [f.ownerId, f.viewerId]
    );
    const seeded = await seedLinearPostgresAccount(harness);
    await harness.queryRows(
      "update integration_connections set granted_scopes=array['read','issues:create'],grant_revision=2 where owner_id=$1 and id=$2",
      [f.ownerId, seeded.connection.id]
    );
    task = await createTaskRepository().create(f.ownerId, {
      title: "Local private task",
      notes: "Private notes remain local",
      plannedDate: null,
      plannedMinutes: 45
    });
    intent = {
      operationId: randomUUID(),
      taskId: task.id,
      taskVersion: task.version,
      connectionId: seeded.connection.id,
      providerSubjectId: seeded.connection.providerSubjectId,
      workspaceId: f.workspaceId,
      viewerId: f.viewerId,
      workspaceUrlKey: "synthetic",
      grantRevision: 2,
      scopeVersion: 1,
      teamId: f.teamId,
      projectId: null,
      policyDigest: hash("policy"),
      catalogDigest: hash("catalog"),
      reviewDigest: hash("review"),
      contentDigest: hash("content"),
      requestDigest: hash("request"),
      conformanceDigest: hash("synthetic receipt, not live conformance"),
      reviewExpiresAt: new Date(Date.now() + 300000),
      recoveryIssueId: randomUUID()
    };
  });
  afterAll(async () => {
    try {
      if (harness) {
        try {
          await harness.reset();
        } finally {
          await harness.close();
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("discovers versioned publish/read/recover and preparation schemas through the real MCP SDK", async () => {
    const config = resolveMcpConfig();
    if (!config.enabled) throw new Error();
    const token = createMockMcpToken(config, {
      ownerId: f.ownerId,
      clientId: "publication-discovery",
      sessionId: "discovery",
      exp: Math.floor(Date.now() / 1000) + 3600,
      scopes: ["tasks:read"]
    });
    const response = await mcp(
      new Request(`${origin}/mcp`, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      })
    );
    const payload = await response.json();
    expect(payload.error).toBeUndefined();
    for (const name of [
      "external_issue_pending_read_v1",
      "external_issue_publish_v1",
      "external_issue_operation_read_v1",
      "external_issue_recover_v1",
      "external_issue_review_prepare_v1"
    ])
      expect(
        payload.result.tools.find((tool: { name: string }) => tool.name === name)
      ).toMatchObject({
        name,
        inputSchema: { type: "object", additionalProperties: false },
        outputSchema: { type: "object", additionalProperties: false }
      });
  });

  it("keeps new publication unavailable after manifest registration even with every flag set", async () => {
    expect(integrationProviderRegistry.getExact("linear", 1)).toStrictEqual(
      linearProviderManifestV1
    );
    const value = publishInput();
    const response = await publish(browser("POST", "", value), {
      params: Promise.resolve({ taskId: task.id })
    });
    expect(response.status).toBe(503);
    const result = await tool("external_issue_publish_v1", value, [
      "tasks:read",
      "tasks:write",
      "external-issues:write",
      "external-issue-reviews:read"
    ]);
    expect(result.isError).toBe(true);
    expect(
      (
        await harness.queryRows<{ count: number }>(
          "select count(*)::int as count from linear_issue_publications"
        )
      )[0]!.count
    ).toBe(0);
  });
  it("retains Checking creation after lease expiry, disconnect and rollback; recovery sends no new issue", async () => {
    const { operation: row } = await repository().begin(f.ownerId, intent);
    await harness.queryRows(
      "update linear_issue_publications set created_at=created_at-interval '3 minutes',dispatch_expires_at=dispatch_expires_at-interval '3 minutes' where owner_id=$1 and operation_id=$2",
      [f.ownerId, row.operationId]
    );
    await harness.queryRows(
      "update integration_connections set state='disconnected',granted_scopes=array['read'] where owner_id=$1 and id=$2",
      [f.ownerId, intent.connectionId]
    );
    vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "false");
    expect(await (await readBrowser()).json()).toMatchObject({
      status: "checking_creation",
      issue: null
    });
    expect(await (await recoverBrowser()).json()).toMatchObject({ status: "checking_creation" });
    expect(
      (await tool("external_issue_recover_v1", operationInput())).structuredContent
    ).toMatchObject({ status: "checking_creation" });
    expect(
      (await repository().getForTask(f.ownerId, { taskId: task.id, operationId: row.operationId }))!
        .dispatchToken
    ).toBe(row.dispatchToken);
    vi.stubEnv("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", "true");
  });
  it.each(["browser", "mcp"])(
    "%s finishes an acknowledged source on its original edited/trashed task after disconnect",
    async (transport) => {
      await acknowledgement();
      await createTaskRepository().update(f.ownerId, task.id, { title: "Local edited title" });
      await createTaskRepository().trash(f.ownerId, task.id);
      await harness.queryRows("delete from integration_connections where owner_id=$1 and id=$2", [
        f.ownerId,
        intent.connectionId
      ]);
      const result =
        transport === "browser"
          ? await (await recoverBrowser()).json()
          : (await tool("external_issue_recover_v1", operationInput())).structuredContent;
      expect(result).toMatchObject({
        status: "linked",
        issue: { issueId: intent.recoveryIssueId, issueIdentifier: "SYN-23" }
      });
      const [local] = await harness.queryRows<{ title: string; notes: string; trashed: boolean }>(
        "select title,notes,exists(select 1 from task_trash where owner_id=$1 and task_id=$2) as trashed from tasks where owner_id=$1 and id=$2",
        [f.ownerId, task.id]
      );
      expect(local).toEqual({
        title: "Local edited title",
        notes: "Private notes remain local",
        trashed: true
      });
      expect(
        (
          await harness.queryRows<{ count: number }>(
            "select count(*)::int as count from task_integration_source_links where owner_id=$1 and task_id=$2",
            [f.ownerId, task.id]
          )
        )[0]!.count
      ).toBe(1);
      expect(JSON.stringify(result)).not.toMatch(
        /dispatchToken|Digest|Private notes|Local edited title/
      );
    }
  );
  it("returns retained state under expired entitlement while both adapters reject local recovery", async () => {
    await acknowledgement();
    vi.stubEnv("UREDAN_BILLING_MODE", "live");
    await harness.queryRows(
      "update profiles set trial_started_at=$1,trial_ends_at=$2 where user_id=$3",
      [new Date("2026-09-01T00:00:00Z"), new Date("2026-09-04T00:00:00Z"), f.ownerId]
    );
    expect(await (await readBrowser()).json()).toMatchObject({ status: "link_pending" });
    expect(
      (await tool("external_issue_operation_read_v1", operationInput(), ["tasks:read"]))
        .structuredContent
    ).toMatchObject({ status: "link_pending" });
    expect((await recoverBrowser()).status).toBe(403);
    expect((await tool("external_issue_recover_v1", operationInput())).isError).toBe(true);
    expect(
      (await repository().getForTask(f.ownerId, {
        taskId: task.id,
        operationId: intent.operationId
      }))!.state
    ).toBe("provider_acknowledged");
  });
  it("never restores a source detached after publication completion", async () => {
    await acknowledgement();
    const result = await (await recoverBrowser()).json();
    await createTaskRepository().detachIntegrationSourceV2(f.ownerId, {
      taskId: task.id,
      linkId: result.linkedSourceId,
      expectedLinkVersion: 1,
      idempotencyKey: randomUUID()
    });
    expect(await (await recoverBrowser()).json()).toMatchObject({
      status: "linked",
      linkedSourceId: result.linkedSourceId
    });
    expect(
      (await tool("external_issue_recover_v1", operationInput())).structuredContent
    ).toMatchObject({ status: "linked" });
    expect(
      (
        await harness.queryRows<{ state: string }>(
          "select state from task_integration_source_links where owner_id=$1 and id=$2",
          [f.ownerId, result.linkedSourceId]
        )
      )[0]!.state
    ).toBe("detached");
  });
  it("isolates owned operations through both verified authentication adapters", async () => {
    await acknowledgement();
    expect((await readBrowser(f.viewerId)).status).toBe(404);
    expect(
      (await tool("external_issue_operation_read_v1", operationInput(), ["tasks:read"], f.viewerId))
        .isError
    ).toBe(true);
    const foreign = { provider: "linear", taskId: randomUUID(), operationId: intent.operationId };
    expect((await tool("external_issue_operation_read_v1", foreign, ["tasks:read"])).isError).toBe(
      true
    );
  });
  it("requires explicit publish permission for recovery and rejects client-supplied recovery evidence", async () => {
    await acknowledgement();
    expect(
      (await tool("external_issue_recover_v1", operationInput(), ["tasks:read", "tasks:write"]))
        .isError
    ).toBe(true);
    expect((await recoverBrowser({ issueId: intent.recoveryIssueId })).status).toBe(400);
    expect(
      (
        await tool("external_issue_recover_v1", {
          ...operationInput(),
          issueId: intent.recoveryIssueId
        })
      ).isError
    ).toBe(true);
  });
});
