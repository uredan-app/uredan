import { createHmac, randomUUID } from "node:crypto";

import {
  createIntegrationSourceIdentityDigestV1,
  mcpCapabilityRegistrations,
  workSourceCapabilityRegistry,
  type ApplicationScope
} from "@uredan/application";
import {
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskSavedViewRepository,
  type SavedTaskViewDefinition
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { GET as listBrowserTasks, POST as createBrowserTask } from "../app/api/tasks/route";
import {
  DELETE as deleteBrowserTask,
  GET as getBrowserTask,
  PATCH as updateBrowserTask
} from "../app/api/tasks/[taskId]/route";
import { PUT as reorderBrowserTasks } from "../app/api/tasks/reorder/route";
import { POST as createBrowserRecurrence } from "../app/api/task-system/recurrence/route";
import { PATCH as applyBrowserRecurrence } from "../app/api/task-system/recurrence/[seriesId]/route";
import {
  DELETE as cancelBrowserReminder,
  PATCH as actOnBrowserReminder,
  PUT as setBrowserReminder
} from "../app/api/task-system/tasks/[taskId]/reminder/route";
import {
  GET as listBrowserSourcesV2,
  DELETE as detachBrowserSourceV2
} from "../app/api/task-system/tasks/[taskId]/external-source/v2/route";
import { PUT as reorderBrowserListTasks } from "../app/api/task-system/lists/[listId]/reorder-tasks/route";
import { DELETE, GET, OPTIONS, POST } from "../app/mcp/route";

const describePostgres =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe.sequential : describe.skip;
const origin = "https://app.uredan.test";
const ownerA = "10000000-0000-4000-8000-000000000001";
const ownerB = "20000000-0000-4000-8000-000000000002";
const missingId = "30000000-0000-4000-8000-000000000003";
const secret = "mcp-postgres-conformance-test-only-secret-at-least-32-characters";
const now = new Date("2026-10-04T23:30:00.000Z");
const today = "2026-10-05";
const taskScopes = ["tasks:read", "tasks:write", "tasks:delete"] as const;
let harness: PostgresTestHarness;
let sequence = 0;

type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

type TaskResult = {
  id: string;
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  priority: string;
  placement: { kind: string; plannedDate?: string };
  completed: boolean;
};

function token(
  ownerId = ownerA,
  scopes: readonly ApplicationScope[] = taskScopes,
  clientId = "conformance-client"
): string {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error("The conformance adapter must be explicitly enabled.");
  return createMockMcpToken(config, {
    ownerId,
    clientId,
    scopes: [...scopes],
    sessionId: `${clientId}-${scopes.join("-")}`,
    exp: Math.floor(Date.now() / 1000) + 3600
  });
}

function mcpRequest(method: string, params: unknown, bearer = token()): Request {
  return new Request(`${origin}/mcp`, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      authorization: `Bearer ${bearer}`,
      [TEST_NOW_HEADER]: now.toISOString()
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params })
  });
}

async function rpc(method: string, params: unknown, bearer = token()) {
  const response = await POST(mcpRequest(method, params, bearer));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toMatch(/^application\/json/);
  expect(response.headers.get("mcp-session-id")).toBeNull();
  const payload = await response.json();
  expect(payload.jsonrpc).toBe("2.0");
  expect(payload.error).toBeUndefined();
  return payload.result;
}

async function call(
  name: string,
  args: Record<string, unknown>,
  bearer = token()
): Promise<ToolResult> {
  const result: ToolResult = await rpc("tools/call", { name, arguments: args }, bearer);
  if (!result.isError) {
    const registration = mcpCapabilityRegistrations.find((entry) => entry.name === name);
    if (!registration) throw new Error("Expected an original registered capability.");
    expect(registration.outputSchema.safeParse(result.structuredContent).success).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  }
  return result;
}

async function taskCall(name: string, args: Record<string, unknown>): Promise<TaskResult> {
  const result = await call(name, args);
  expect(result.isError).not.toBe(true);
  return result.structuredContent!.task as TaskResult;
}

function browserRequest(path: string, method = "GET", body?: unknown, ownerId = ownerA): Request {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "conformance@example.test",
      name: null,
      sessionId: `browser-${ownerId}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Request(new URL(path, origin), {
    method,
    headers: {
      "content-type": "application/json",
      origin,
      [TEST_NOW_HEADER]: now.toISOString(),
      [TEST_SESSION_HEADER]: payload,
      [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", secret).update(payload).digest("hex")
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function context(taskId: string) {
  return { params: Promise.resolve({ taskId }) };
}

function errorCode(result: ToolResult): string {
  expect(result.isError).toBe(true);
  return JSON.parse(result.content[0]!.text).error.code;
}

describePostgres("MCP and browser conformance with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);
    vi.stubEnv("UREDAN_MCP_ENABLED", "true");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "mock");
    vi.stubEnv("UREDAN_MCP_RESOURCE_URL", `${origin}/mcp`);
    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", "");
    vi.stubEnv("RATE_LIMIT_SECRET", secret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  });

  beforeEach(async () => {
    vi.stubEnv("UREDAN_MCP_ENABLED", "true");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "mock");
    await harness.reset();
    await harness.seedAuthUsers([ownerA, ownerB]);
    await harness.queryRows(
      "insert into profiles (user_id, timezone) values ($1, 'Pacific/Auckland'), ($2, 'Pacific/Auckland')",
      [ownerA, ownerB]
    );
  });

  afterAll(async () => {
    try {
      if (harness) {
        await harness.reset();
        await harness.close();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["issue", "project"] as const)(
    "gives authenticated browser and MCP identical retained Linear %s provenance and detach receipts",
    async (kind) => {
      const workspaceId = "b4000000-0000-4000-8000-000000000001";
      const resourceId = "b6000000-0000-4000-8000-000000000001";
      const immutableResourceId = "b7000000-0000-4000-8000-000000000001";
      const linkId = "b8000000-0000-4000-8000-000000000001";
      const task = await createTaskRepository().create(ownerA, {
        title: "Local planning task",
        plannedDate: null
      });
      const digest = createIntegrationSourceIdentityDigestV1({
        ownerId: ownerA,
        identity: {
          provider: "linear",
          providerInstanceId: workspaceId,
          resourceType: kind,
          immutableResourceId
        }
      });
      await harness.queryRows(
        `insert into integration_source_resources (id,owner_id,provider,provider_instance,resource_type,immutable_resource_id,source_identity_digest) values ($1,$2,'linear',$3,$4,$5,$6)`,
        [resourceId, ownerA, workspaceId, kind, immutableResourceId, digest]
      );
      await harness.queryRows(
        `insert into linear_source_metadata (owner_id,resource_id,workspace_id,resource_kind,title,identifier,external_url,last_confirmed_at) values ($1,$2,$3,$4,'Synthetic source',$5,$6,now())`,
        [
          ownerA,
          resourceId,
          workspaceId,
          kind,
          kind === "issue" ? "SYN-1" : null,
          kind === "issue"
            ? "https://linear.app/synthetic/issue/SYN-1"
            : "https://linear.app/synthetic/project/synthetic-project/overview"
        ]
      );
      await harness.queryRows(
        `insert into task_integration_source_links (id,owner_id,task_id,resource_id,provider,direction_policy_version) values ($1,$2,$3,$4,'linear','linear.read-only.v1')`,
        [linkId, ownerA, task.id, resourceId]
      );
      const path = `/api/task-system/tasks/${task.id}/external-source/v2`;
      const response = await listBrowserSourcesV2(browserRequest(path), context(task.id));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const browser = await response.json();
      const mcp: ToolResult = await rpc(
        "tools/call",
        { name: "task_integration_sources_list_v2", arguments: { taskId: task.id } },
        token(ownerA, ["tasks:read"])
      );
      expect(mcp.isError).not.toBe(true);
      expect(mcp.structuredContent).toEqual(browser);
      expect(
        workSourceCapabilityRegistry["tasks.integration_sources.list_v2"].schemas.output.safeParse(
          browser
        ).success
      ).toBe(true);
      expect(browser.sources[0]).toMatchObject({
        kind: "linear",
        resourceKind: kind,
        sourceState: "unavailable",
        externalHref: null
      });
      expect(
        (
          await listBrowserSourcesV2(
            browserRequest(path, "GET", undefined, ownerB),
            context(task.id)
          )
        ).status
      ).toBe(404);
      expect(
        errorCode(
          await rpc(
            "tools/call",
            { name: "task_integration_sources_list_v2", arguments: { taskId: task.id } },
            token(ownerB, ["tasks:read"])
          )
        )
      ).toBe("NOT_FOUND");
      const input = {
        linkId,
        expectedLinkVersion: 1,
        idempotencyKey: "b9000000-0000-4000-8000-000000000001"
      };
      const detached = await detachBrowserSourceV2(
        browserRequest(path, "DELETE", input),
        context(task.id)
      );
      expect(detached.status).toBe(200);
      const replay: ToolResult = await rpc(
        "tools/call",
        { name: "task_integration_source_detach_v2", arguments: { taskId: task.id, ...input } },
        token(ownerA, ["tasks:write"])
      );
      expect(replay.isError).not.toBe(true);
      expect(replay.structuredContent).toEqual(await detached.json());
      const after = await listBrowserSourcesV2(browserRequest(path), context(task.id));
      expect(await after.json()).toEqual({ taskId: task.id, sources: [] });
      expect((await createTaskRepository().getById(ownerA, task.id))?.title).toBe(
        "Local planning task"
      );
    }
  );

  it("gives browser and MCP reminder results the task version they committed at", async () => {
    // ADR 0057 A.3: the client records this version so the next pull's echo is not remote.
    const tasks = createTaskRepository();
    // Far in the future, so neither transport's clock puts the reminder in the past.
    const schedule = { kind: "exact", localDate: "2030-01-07", localTime: "09:30" };
    const browserTask = await tasks.create(ownerA, {
      title: "Water the plants",
      plannedDate: today
    });
    const browser = await setBrowserReminder(
      browserRequest(`/api/task-system/tasks/${browserTask.id}/reminder`, "PUT", {
        idempotencyKey: "c1000000-0000-4000-8000-000000000001",
        reminderId: "c2000000-0000-4000-8000-000000000001",
        expectedVersion: null,
        schedule
      }),
      context(browserTask.id)
    );
    expect(browser.status).toBe(200);
    const browserVersion = (await tasks.getById(ownerA, browserTask.id))!.version;
    expect(browserVersion).toBeGreaterThan(browserTask.version);
    expect(await browser.json()).toMatchObject({ taskVersion: browserVersion });

    const mcpTask = await tasks.create(ownerA, { title: "Call the plumber", plannedDate: today });
    const mcp: ToolResult = await rpc("tools/call", {
      name: "tasks_reminder_set_v3",
      arguments: {
        taskId: mcpTask.id,
        idempotencyKey: "c1000000-0000-4000-8000-000000000002",
        reminderId: "c2000000-0000-4000-8000-000000000002",
        expectedVersion: null,
        schedule
      }
    });
    expect(mcp.isError).not.toBe(true);
    const mcpVersion = (await tasks.getById(ownerA, mcpTask.id))!.version;
    expect(mcpVersion).toBeGreaterThan(mcpTask.version);
    expect(mcp.structuredContent).toMatchObject({ taskVersion: mcpVersion });

    // The original tool keeps its strict result, so an existing client never sees the field.
    const originalTask = await tasks.create(ownerA, { title: "Book a table", plannedDate: today });
    const original: ToolResult = await rpc("tools/call", {
      name: "tasks_reminder_set_v2",
      arguments: {
        taskId: originalTask.id,
        idempotencyKey: "c1000000-0000-4000-8000-000000000003",
        reminderId: "c2000000-0000-4000-8000-000000000003",
        expectedVersion: null,
        schedule
      }
    });
    expect(original.isError).not.toBe(true);
    expect(original.structuredContent).not.toHaveProperty("taskVersion");
  });

  it("shares reminder cancel, snooze, and dismiss with MCP, and replays a retry from either", async () => {
    const tasks = createTaskRepository();
    const schedule = { kind: "exact", localDate: "2030-01-07", localTime: "09:30" };
    let sequence = 0;
    const nextId = (prefix: string) =>
      `${prefix}-0000-4000-8000-${String((sequence += 1)).padStart(12, "0")}`;
    const tool = async (name: string, args: Record<string, unknown>) => {
      const result: ToolResult = await rpc("tools/call", { name, arguments: args });
      expect(result.isError, result.content[0]?.text).not.toBe(true);
      return result.structuredContent as Record<string, unknown> & { reminder: unknown };
    };
    /** A task with a reminder at version 1, delivered when snoozing or dismissing needs it. */
    async function remindedTask(title: string, delivered: boolean) {
      const task = await tasks.create(ownerA, { title, plannedDate: today });
      const reminderId = nextId("d2000000");
      await tool("tasks_reminder_set_v3", {
        taskId: task.id,
        idempotencyKey: nextId("d1000000"),
        reminderId,
        expectedVersion: null,
        schedule
      });
      if (delivered) {
        await harness.queryRows(
          `update task_reminders set status = 'delivered', delivered_at = now() where owner_id = $1 and id = $2`,
          [ownerA, reminderId]
        );
      }
      return { taskId: task.id, reminderId };
    }
    const comparable = (result: Record<string, unknown> & { reminder: unknown }) => {
      const {
        id: _id,
        taskId: _taskId,
        deliveryKey: _key,
        ...reminder
      } = result.reminder as {
        id: string;
        taskId: string;
        deliveryKey: string;
      };
      return { reminder, reportsTaskVersion: "taskVersion" in result };
    };

    for (const { action, name, extra } of [
      { action: "cancel", name: "tasks_reminder_cancel_v2", extra: {} },
      {
        action: "snooze",
        name: "tasks_reminder_snooze_v2",
        extra: { localDate: "2030-01-08", localTime: "10:00" }
      },
      { action: "dismiss", name: "tasks_reminder_dismiss_v2", extra: {} }
    ] as const) {
      const delivered = action !== "cancel";
      const target = await remindedTask(`Browser ${action}`, delivered);
      const input = {
        idempotencyKey: nextId("d3000000"),
        reminderId: target.reminderId,
        expectedVersion: 1,
        ...extra
      };
      const path = `/api/task-system/tasks/${target.taskId}/reminder`;
      const send = () =>
        action === "cancel"
          ? cancelBrowserReminder(browserRequest(path, "DELETE", input), context(target.taskId))
          : actOnBrowserReminder(
              browserRequest(path, "PATCH", { action, ...input }),
              context(target.taskId)
            );
      const first = await send();
      expect(first.status, action).toBe(200);
      const browser = await first.json();
      const browserVersion = (await tasks.getById(ownerA, target.taskId))!.version;
      expect(browser.taskVersion, action).toBe(browserVersion);

      const mcpTarget = await remindedTask(`MCP ${action}`, delivered);
      const mcpInput = {
        taskId: mcpTarget.taskId,
        idempotencyKey: nextId("d3000000"),
        reminderId: mcpTarget.reminderId,
        expectedVersion: 1,
        ...extra
      };
      const mcp = await tool(name, mcpInput);
      expect(mcp.taskVersion, action).toBe(
        (await tasks.getById(ownerA, mcpTarget.taskId))!.version
      );
      // The same capability behind both: the same reminder state and a reported version.
      expect(comparable(mcp), action).toEqual(comparable(browser));

      // A retry after a lost response, from either transport, replays the stored reminder. A
      // replay leaves out the task version, which may have moved on since.
      const replayed = { reminder: browser.reminder };
      const browserRetry = await send();
      expect(browserRetry.status, action).toBe(200);
      expect(await browserRetry.json(), action).toEqual(replayed);
      expect(await tool(name, { taskId: target.taskId, ...input }), action).toEqual(replayed);
      expect(await tool(name, mcpInput), action).toEqual({ reminder: mcp.reminder });
      expect((await tasks.getById(ownerA, target.taskId))!.version, action).toBe(browserVersion);
    }
  });

  it("shares recurrence create and complete versions with MCP, and replays a retry", async () => {
    const tasks = createTaskRepository();
    const template = {
      title: "Water the plants",
      notes: null,
      plannedMinutes: null,
      priority: "none",
      organization: { kind: "braindump" },
      labelIds: [],
      checklistTitles: [],
      reminder: null
    };
    const create = (taskId: string, seriesId: string, idempotencyKey: string) => ({
      idempotencyKey,
      seriesId,
      taskId,
      anchorDate: today,
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template
    });
    const complete = (taskId: string, nextOccurrenceId: string, idempotencyKey: string) => ({
      kind: "complete",
      expectedVersion: 1,
      idempotencyKey,
      occurrenceId: taskId,
      nextOccurrenceId
    });
    const versionsOf = async (...taskIds: string[]) =>
      Object.fromEntries(
        await Promise.all(
          taskIds.map(async (taskId) => [taskId, (await tasks.getById(ownerA, taskId))!.version])
        )
      );

    // Browser.
    const browserTask = await tasks.create(ownerA, { title: template.title, plannedDate: today });
    const browserSeriesId = "e1000000-0000-4000-8000-000000000001";
    const browserCreate = create(
      browserTask.id,
      browserSeriesId,
      "e2000000-0000-4000-8000-000000000001"
    );
    const created = await createBrowserRecurrence(
      browserRequest("/api/task-system/recurrence", "POST", browserCreate)
    );
    expect(created.status).toBe(201);
    const browserCreated = await created.json();
    expect(browserCreated.taskVersions).toEqual(await versionsOf(browserTask.id));

    const browserNext = "e3000000-0000-4000-8000-000000000001";
    const browserComplete = {
      command: complete(browserTask.id, browserNext, "e4000000-0000-4000-8000-000000000001")
    };
    const applyPath = `/api/task-system/recurrence/${browserSeriesId}`;
    const sendComplete = () =>
      applyBrowserRecurrence(browserRequest(applyPath, "PATCH", browserComplete), {
        params: Promise.resolve({ seriesId: browserSeriesId })
      });
    const completed = await sendComplete();
    expect(completed.status).toBe(200);
    const browserCompleted = await completed.json();
    // Completing closes one occurrence and creates the next: both tasks, at their stored versions.
    expect(browserCompleted.taskVersions).toEqual(await versionsOf(browserTask.id, browserNext));

    // MCP.
    const mcpTask = await tasks.create(ownerA, { title: template.title, plannedDate: today });
    const mcpSeriesId = "e1000000-0000-4000-8000-000000000002";
    const mcpCreate: ToolResult = await rpc("tools/call", {
      name: "tasks_recurrence_create_v2",
      arguments: create(mcpTask.id, mcpSeriesId, "e2000000-0000-4000-8000-000000000002")
    });
    expect(mcpCreate.isError, mcpCreate.content[0]?.text).not.toBe(true);
    expect(mcpCreate.structuredContent!.taskVersions).toEqual(await versionsOf(mcpTask.id));
    const mcpNext = "e3000000-0000-4000-8000-000000000002";
    const mcpComplete = {
      seriesId: mcpSeriesId,
      command: complete(mcpTask.id, mcpNext, "e4000000-0000-4000-8000-000000000002")
    };
    const mcpCompleted: ToolResult = await rpc("tools/call", {
      name: "tasks_recurrence_apply_v2",
      arguments: mcpComplete
    });
    expect(mcpCompleted.isError, mcpCompleted.content[0]?.text).not.toBe(true);
    expect(mcpCompleted.structuredContent!.taskVersions).toEqual(
      await versionsOf(mcpTask.id, mcpNext)
    );
    expect(Object.keys(mcpCompleted.structuredContent!).sort()).toEqual(
      Object.keys(browserCompleted).sort()
    );

    // Retries replay the stored series without versions, from either transport, and write
    // nothing. (MCP's first request rolled the browser's overdue tasks to its real date.)
    const beforeRetries = await versionsOf(browserTask.id, browserNext, mcpTask.id, mcpNext);
    const { taskVersions: _browserVersions, ...browserReplay } = browserCompleted;
    const browserRetry = await sendComplete();
    expect(browserRetry.status).toBe(200);
    expect(await browserRetry.json()).toEqual(browserReplay);
    const crossRetry: ToolResult = await rpc("tools/call", {
      name: "tasks_recurrence_apply_v2",
      arguments: { seriesId: browserSeriesId, ...browserComplete }
    });
    expect(crossRetry.isError, crossRetry.content[0]?.text).not.toBe(true);
    // Browser requests here carry a fixed test date and MCP the real one, so only the preview
    // dates differ.
    expect(crossRetry.structuredContent).toEqual({
      ...browserReplay,
      futureDates: expect.any(Array)
    });
    const mcpRetry: ToolResult = await rpc("tools/call", {
      name: "tasks_recurrence_apply_v2",
      arguments: mcpComplete
    });
    expect(mcpRetry.isError, mcpRetry.content[0]?.text).not.toBe(true);
    const { taskVersions: _mcpVersions, ...mcpReplay } = mcpCompleted.structuredContent!;
    expect(mcpRetry.structuredContent).toEqual(mcpReplay);
    const createRetry: ToolResult = await rpc("tools/call", {
      name: "tasks_recurrence_create_v2",
      arguments: browserCreate
    });
    expect(createRetry.isError, createRetry.content[0]?.text).not.toBe(true);
    expect(createRetry.structuredContent).not.toHaveProperty("taskVersions");
    expect(await versionsOf(browserTask.id, browserNext, mcpTask.id, mcpNext)).toEqual(
      beforeRetries
    );
  });

  it("negotiates stateless JSON and discovers the registry's exact original tools", async () => {
    const initialized = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "generic-conformance-client", version: "1.0.0" }
    });
    expect(initialized.protocolVersion).toBe("2025-11-25");
    expect(initialized.serverInfo.name).toBe("uredan");
    expect(initialized.capabilities.resources).toBeUndefined();
    expect(initialized.capabilities.prompts).toBeUndefined();
    const { tools } = await rpc("tools/list", {});
    for (const entry of mcpCapabilityRegistrations) {
      expect(tools.find((tool: { name: string }) => tool.name === entry.name)).toMatchObject({
        name: entry.name,
        annotations: entry.annotations,
        inputSchema: { type: "object" },
        outputSchema: { type: "object" }
      });
    }
    expect(
      tools.find((tool: { name: string }) => tool.name === "tasks_create").description
    ).toContain("created first in its destination");
    for (const method of [GET, DELETE, OPTIONS]) expect(method().status).toBe(405);
  });

  it("shares all eight task operations and authoritative ordering with browser routes", async () => {
    const first = await taskCall("tasks_create", { title: "MCP first" });
    const second = await taskCall("tasks_create", { title: "MCP second" });
    const captured = await call("tasks_list", { filter: { kind: "braindump" } });
    expect((captured.structuredContent!.tasks as TaskResult[]).map(({ id }) => id)).toEqual([
      second.id,
      first.id
    ]);
    const created = await createBrowserTask(
      browserRequest("/api/tasks", "POST", { title: "Browser third" })
    );
    expect(created.status).toBe(201);
    const third = (await created.json()).task;
    const afterBrowserCapture = await call("tasks_list", { filter: { kind: "braindump" } });
    expect(
      (afterBrowserCapture.structuredContent!.tasks as TaskResult[]).map(({ id }) => id)
    ).toEqual([third.id, second.id, first.id]);
    const read = await taskCall("tasks_get", { taskId: third.id });
    expect(read.title).toBe(third.title);
    await taskCall("tasks_update", {
      taskId: first.id,
      title: "Reviewed title",
      notes: "Synthetic notes",
      plannedMinutes: 30,
      priority: "high"
    });
    const browserRead = await getBrowserTask(
      browserRequest(`/api/tasks/${first.id}`),
      context(first.id)
    );
    expect(browserRead.status).toBe(200);
    expect((await browserRead.json()).task).toMatchObject({
      title: "Reviewed title",
      notes: "Synthetic notes",
      plannedMinutes: 30,
      priority: "high"
    });
    const complete = await taskCall("tasks_set_completed", { taskId: first.id, completed: true });
    expect(complete.completed).toBe(true);
    expect(await taskCall("tasks_set_completed", { taskId: first.id, completed: true })).toEqual(
      complete
    );
    const reopened = await updateBrowserTask(
      browserRequest(`/api/tasks/${first.id}`, "PATCH", { action: "complete", completed: false }),
      context(first.id)
    );
    expect(reopened.status).toBe(200);
    expect((await taskCall("tasks_get", { taskId: first.id })).completed).toBe(false);
    await taskCall("tasks_move", {
      taskId: first.id,
      placement: { kind: "date", plannedDate: today }
    });
    await taskCall("tasks_move", {
      taskId: second.id,
      placement: { kind: "date", plannedDate: today },
      beforeId: first.id
    });
    await taskCall("tasks_reorder", { taskId: first.id, beforeId: second.id });
    const browserList = await listBrowserTasks(
      browserRequest(`/api/tasks?startDate=${today}&days=1`)
    );
    expect(browserList.status).toBe(200);
    expect(
      (await browserList.json()).tasks
        .filter((task: { plannedDate: string }) => task.plannedDate === today)
        .map((task: { id: string }) => task.id)
    ).toEqual([first.id, second.id]);
    const reordered = await reorderBrowserTasks(
      browserRequest("/api/tasks/reorder", "PUT", {
        lists: [{ plannedDate: today, taskIds: [second.id, first.id] }]
      })
    );
    expect(reordered.status).toBe(200);
    const listed = await call("tasks_list", {
      filter: { kind: "range", startDate: today, endDate: today, includeBraindump: false }
    });
    expect((listed.structuredContent!.tasks as TaskResult[]).map((task) => task.id)).toEqual([
      second.id,
      first.id
    ]);
    expect(listed.structuredContent!.context).toMatchObject({
      today,
      timezone: "Pacific/Auckland"
    });
    const deleted = await call("tasks_delete", { taskId: second.id });
    expect(deleted.structuredContent).toEqual({ deleted: true, taskId: second.id });
    expect(
      (await getBrowserTask(browserRequest(`/api/tasks/${second.id}`), context(second.id))).status
    ).toBe(404);
    expect(
      (
        await deleteBrowserTask(
          browserRequest(`/api/tasks/${first.id}`, "DELETE"),
          context(first.id)
        )
      ).status
    ).toBe(204);
    expect(errorCode(await call("tasks_get", { taskId: first.id }))).toBe("NOT_FOUND");
    expect((await createTaskRepository().getById(ownerA, third.id))?.title).toBe("Browser third");
  });

  it("paginates opaquely, rolls saved-local overdue tasks once, and isolates owners", async () => {
    const repository = createTaskRepository();
    const overdue = await repository.create(ownerA, {
      title: "Overdue synthetic task",
      plannedDate: "2026-10-04"
    });
    await repository.create(ownerA, { title: "Braindump synthetic task", plannedDate: null });
    const foreign = await repository.create(ownerB, {
      title: "Foreign synthetic task",
      plannedDate: today
    });
    const first = await call("tasks_list", { limit: 1 });
    const cursor = first.structuredContent!.nextCursor;
    expect(typeof cursor).toBe("string");
    expect(cursor).not.toContain(ownerA);
    const second = await call("tasks_list", { limit: 1, cursor });
    const ids = [first, second].flatMap((page) =>
      (page.structuredContent!.tasks as TaskResult[]).map((task) => task.id)
    );
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(foreign.id);
    expect(await repository.getById(ownerA, overdue.id)).toMatchObject({
      plannedDate: today,
      rolloverCount: 1
    });
    await call("tasks_list", {});
    expect((await repository.getById(ownerA, overdue.id))?.rolloverCount).toBe(1);
    const foreignResult = await call("tasks_get", { taskId: foreign.id });
    const missingResult = await call("tasks_get", { taskId: missingId });
    expect(foreignResult).toEqual(missingResult);
    expect(errorCode(foreignResult)).toBe("NOT_FOUND");
  });

  it("enforces separate deletion consent and immediate durable grant revocation", async () => {
    const task = await taskCall("tasks_create", { title: "Keep without delete permission" });
    const readWrite = token(ownerA, ["tasks:read", "tasks:write"], "limited-client");
    expect(errorCode(await call("tasks_delete", { taskId: task.id }, readWrite))).toBe(
      "PERMISSION_DENIED"
    );
    expect(await createTaskRepository().getById(ownerA, task.id)).not.toBeNull();
    await harness.queryRows(
      "update mcp_oauth_grants set revoked_at = now() where owner_id = $1 and client_id = $2",
      [ownerA, "limited-client"]
    );
    const denied = await POST(
      mcpRequest("tools/call", { name: "tasks_get", arguments: { taskId: task.id } }, readWrite)
    );
    expect(denied.status).toBe(401);
    expect(denied.headers.get("www-authenticate")).toContain("invalid_token");
    expect(denied.headers.get("cache-control")).toBe("no-store");
    expect((await call("tasks_get", { taskId: task.id })).isError).not.toBe(true);
  });

  it("rejects transport authority and invalid anchors without partially moving a task", async () => {
    const first = await taskCall("tasks_create", { title: "First canonical task" });
    const second = await taskCall("tasks_create", { title: "Second canonical task" });
    const before = await call("tasks_list", { filter: { kind: "braindump" } });
    const foreign = await createTaskRepository().create(ownerB, {
      title: "Foreign anchor",
      plannedDate: today
    });
    for (const forbidden of [{ ownerId: ownerB }, { timezone: "UTC" }, { sortKey: 1024 }]) {
      expect(
        errorCode(await call("tasks_create", { title: "Rejected authority", ...forbidden }))
      ).toBe("INVALID_INPUT");
    }
    const invalidMove = (beforeId: string) =>
      call("tasks_move", {
        taskId: first.id,
        placement: { kind: "date", plannedDate: today },
        beforeId
      });
    const foreignResult = await invalidMove(foreign.id);
    expect(foreignResult).toEqual(await invalidMove(missingId));
    expect(errorCode(foreignResult)).toBe("CONFLICT");
    const listed = await call("tasks_list", { filter: { kind: "braindump" } });
    expect(listed.structuredContent).toEqual(before.structuredContent);
    expect(new Set((listed.structuredContent!.tasks as TaskResult[]).map(({ id }) => id))).toEqual(
      new Set([first.id, second.id])
    );
    expect((await createTaskRepository().getById(ownerA, first.id))?.plannedDate).toBeNull();
    const [failed] = await harness.queryRows<{ count: number }>(
      "select count(*)::integer as count from mcp_audit_events where outcome = 'failed' and reason = 'invalid_input'"
    );
    expect(failed?.count).toBe(3);
  });

  it("refuses a List v5 create that reuses a removed List's ID, as sync does (ADR 0055)", async () => {
    const listId = "b7000000-0000-4000-8000-000000000001";
    const created: ToolResult = await rpc("tools/call", {
      name: "lists_create_v5",
      arguments: { mutationId: randomUUID(), listId, name: "Errands" }
    });
    expect(created.isError).not.toBe(true);
    expect(created.structuredContent).toMatchObject({ list: { id: listId, name: "Errands" } });
    await createTaskListRepository().remove(ownerA, listId, {});

    const recreated = await call("lists_create_v5", {
      mutationId: randomUUID(),
      listId,
      name: "Errands again"
    });
    expect(errorCode(recreated)).toBe("CONFLICT");
    expect(JSON.parse(recreated.content[0]!.text).error.conflict).toEqual({
      reason: "already-exists"
    });
    expect(await createTaskListRepository().getById(ownerA, listId)).toBeNull();
  });

  it("refuses a label v2 create that reuses a removed label's ID, and isolates owners, as sync does (ADR 0055)", async () => {
    const labelId = "b7000000-0000-4000-8000-000000000011";
    const created: ToolResult = await rpc("tools/call", {
      name: "labels_apply_v2",
      arguments: {
        command: { kind: "create", idempotencyKey: randomUUID(), id: labelId, name: "Calls" }
      }
    });
    expect(created.isError).not.toBe(true);
    expect(created.structuredContent).toMatchObject({ label: { id: labelId, name: "Calls" } });
    const labels = createTaskLabelRepository();
    await labels.setArchived(ownerA, labelId, true, 1);
    await labels.remove(ownerA, labelId, { expectedVersion: 2 });

    const recreated = await call("labels_apply_v2", {
      command: { kind: "create", idempotencyKey: randomUUID(), id: labelId, name: "Calls again" }
    });
    expect(errorCode(recreated)).toBe("CONFLICT");
    expect(JSON.parse(recreated.content[0]!.text).error.conflict).toEqual({
      reason: "already-exists"
    });
    expect(await labels.getById(ownerA, labelId)).toBeNull();

    // Another owner's List is missing as a scope, and their label is missing as a target.
    const theirListId = "b7000000-0000-4000-8000-000000000012";
    const theirLabelId = "b7000000-0000-4000-8000-000000000013";
    await createTaskListRepository().createWithId(ownerB, { id: theirListId, name: "Theirs" });
    await labels.createWithId(ownerB, { id: theirLabelId, listId: null, name: "Theirs" });
    const inTheirList = await call("list_labels_apply_v2", {
      listId: theirListId,
      command: { kind: "create", idempotencyKey: randomUUID(), id: randomUUID(), name: "Mine" }
    });
    expect(errorCode(inTheirList)).toBe("CONFLICT");
    expect(JSON.parse(inTheirList.content[0]!.text).error.conflict).toEqual({
      reason: "reference-missing",
      fields: ["listId"]
    });
    const renameTheirs = await call("labels_apply_v2", {
      command: {
        kind: "update",
        idempotencyKey: randomUUID(),
        labelId: theirLabelId,
        values: { name: "Mine now" }
      }
    });
    expect(errorCode(renameTheirs)).toBe("NOT_FOUND");
    expect(await labels.getById(ownerB, theirLabelId)).toMatchObject({
      name: "Theirs",
      version: 1
    });
  });

  it("creates, updates, and moves a saved view through saved_views_apply_v2 with sync's outcomes (ADR 0055)", async () => {
    const definition: SavedTaskViewDefinition = { base: "all", filters: [], sort: "due_asc" };
    const [firstId, secondId] = [
      "b7000000-0000-4000-8000-000000000021",
      "b7000000-0000-4000-8000-000000000022"
    ];
    for (const [id, name] of [
      [firstId, "Due soon"],
      [secondId, "Focus"]
    ] as const) {
      const created: ToolResult = await rpc("tools/call", {
        name: "saved_views_apply_v2",
        arguments: {
          command: { kind: "create", idempotencyKey: randomUUID(), id, name, definition }
        }
      });
      expect(created.isError).not.toBe(true);
      expect(created.structuredContent).toMatchObject({ view: { id, name, version: 1 } });
    }

    const moved: ToolResult = await rpc("tools/call", {
      name: "saved_views_apply_v2",
      arguments: {
        command: {
          kind: "move",
          idempotencyKey: randomUUID(),
          viewId: secondId,
          afterId: null,
          beforeId: firstId
        }
      }
    });
    expect(moved.isError).not.toBe(true);
    const views = createTaskSavedViewRepository();
    expect((await views.list(ownerA)).map(({ id }) => id)).toEqual([secondId, firstId]);

    // A stale expected name and a taken name are typed conflicts; a missing List is a
    // reference conflict on the definition.
    const stale = await call("saved_views_apply_v2", {
      command: {
        kind: "update",
        idempotencyKey: randomUUID(),
        viewId: firstId,
        values: { name: "Later" },
        expected: { name: "Due eventually" }
      }
    });
    expect(errorCode(stale)).toBe("CONFLICT");
    expect(JSON.parse(stale.content[0]!.text).error.conflict).toEqual({
      reason: "changed-field",
      fields: ["name"]
    });
    const taken = await call("saved_views_apply_v2", {
      command: {
        kind: "update",
        idempotencyKey: randomUUID(),
        viewId: firstId,
        values: { name: "FOCUS" }
      }
    });
    expect(JSON.parse(taken.content[0]!.text).error.conflict).toEqual({
      reason: "already-exists"
    });
    const missing = await call("saved_views_apply_v2", {
      command: {
        kind: "create",
        idempotencyKey: randomUUID(),
        id: randomUUID(),
        name: "Gone",
        definition: {
          ...definition,
          filters: [{ field: "list", operator: "is_any_of", ids: [randomUUID()] }]
        }
      }
    });
    expect(JSON.parse(missing.content[0]!.text).error.conflict).toEqual({
      reason: "reference-missing",
      fields: ["definition"]
    });

    // Another owner's view is missing as a target.
    const theirsId = "b7000000-0000-4000-8000-000000000023";
    await views.createWithId(ownerB, { id: theirsId, name: "Theirs", definition });
    const renameTheirs = await call("saved_views_apply_v2", {
      command: {
        kind: "update",
        idempotencyKey: randomUUID(),
        viewId: theirsId,
        values: { name: "Mine now" }
      }
    });
    expect(errorCode(renameTheirs)).toBe("NOT_FOUND");
    expect(await views.getById(ownerB, theirsId)).toMatchObject({ name: "Theirs", version: 1 });
  });

  it("moves one task inside its List through tasks_move_in_list with sync's outcomes (ADR 0055, Track B step B5)", async () => {
    const lists = createTaskListRepository();
    const tasks = createTaskRepository();
    const list = await lists.create(ownerA, { name: "Errands" });
    // A day after any real clock, so the MCP request's overdue rollover leaves these tasks alone.
    const plannedDate = "2099-06-01";
    const ids: string[] = [];
    for (const [title, sortKey] of [
      ["A", 100],
      ["B", 200],
      ["C", 300]
    ] as const) {
      const task = await tasks.create(ownerA, {
        title,
        plannedDate,
        backlogWeekStart: null,
        sortKey
      });
      await lists.assignTasks(ownerA, { taskIds: [task.id], listId: list.id });
      ids.push(task.id);
    }
    const [a, b, c] = ids as [string, string, string];
    const before = await tasks.getById(ownerA, c);

    // C moves to the start; the day's List tasks trade their slots in the new order.
    const move = {
      idempotencyKey: randomUUID(),
      taskId: c,
      listId: list.id,
      beforeId: a,
      afterId: null,
      expectedVersion: before!.version
    };
    const moved: ToolResult = await rpc("tools/call", {
      name: "tasks_move_in_list",
      arguments: move
    });
    expect(moved.isError).not.toBe(true);
    const order = (await lists.getTasks(ownerA, list.id)).map(({ id }) => id);
    expect(order).toEqual([c, a, b]);
    const planner = await Promise.all([c, a, b].map((id) => tasks.getById(ownerA, id)));
    expect(planner.map((task) => task!.sortKey)).toEqual([100, 200, 300]);
    expect((moved.structuredContent!.tasks as { id: string }[])[0]!.id).toBe(c);

    // A retry with the same key moves nothing again. The request names only the moved task, so
    // the replay answers with its stored keys, as the first answer gave them.
    const first = moved.structuredContent!.tasks as Record<string, unknown>[];
    expect(first.map(({ id }) => id).sort()).toEqual([c, a, b].sort());
    const replayed: ToolResult = await rpc("tools/call", {
      name: "tasks_move_in_list",
      arguments: move
    });
    expect(replayed.structuredContent).toEqual({ tasks: [first[0]] });
    expect((await tasks.getById(ownerA, c))!.version).toBe(planner[0]!.version);

    // A stale version and a task no longer in the List are conflicts that move nothing.
    const stale = await call("tasks_move_in_list", {
      ...move,
      idempotencyKey: randomUUID(),
      beforeId: null,
      afterId: b
    });
    expect(errorCode(stale)).toBe("CONFLICT");
    await lists.assignTasks(ownerA, { taskIds: [b], listId: null });
    const left = await call("tasks_move_in_list", {
      idempotencyKey: randomUUID(),
      taskId: b,
      listId: list.id,
      beforeId: c,
      afterId: null,
      expectedVersion: (await tasks.getById(ownerA, b))!.version
    });
    expect(errorCode(left)).toBe("CONFLICT");
    expect((await lists.getTasks(ownerA, list.id)).map(({ id }) => id)).toEqual([c, a]);

    // Another owner's List is missing as a target.
    const theirs = await lists.create(ownerB, { name: "Theirs" });
    const foreign = await call("tasks_move_in_list", {
      ...move,
      idempotencyKey: randomUUID(),
      listId: theirs.id,
      expectedVersion: (await tasks.getById(ownerA, c))!.version
    });
    expect(errorCode(foreign)).toBe("NOT_FOUND");
  });

  it("answers NOT_FOUND and CONFLICT, not INTERNAL, for the advanced tools' expected repository errors", async () => {
    const lists = createTaskListRepository();
    const tasks = createTaskRepository();
    const list = await lists.create(ownerA, { name: "Errands" });
    // A day after any real clock, so the MCP request's overdue rollover leaves these tasks alone.
    const plannedDate = "2099-06-01";
    const ids: string[] = [];
    for (const [title, sortKey] of [
      ["A", 100],
      ["B", 200]
    ] as const) {
      const task = await tasks.create(ownerA, {
        title,
        plannedDate,
        backlogWeekStart: null,
        sortKey
      });
      await lists.assignTasks(ownerA, { taskIds: [task.id], listId: list.id });
      ids.push(task.id);
    }
    const [a, b] = ids as [string, string];
    const versions = async () =>
      Object.fromEntries(
        await Promise.all(
          [a, b].map(async (id) => [id, (await tasks.getById(ownerA, id))!.version] as const)
        )
      );
    const current = await versions();
    const reorder = (listId: string, expectedVersions: Record<string, number>) => ({
      idempotencyKey: randomUUID(),
      listId,
      taskIds: [b, a],
      expectedVersions
    });
    const safe = (result: ToolResult) => JSON.parse(result.content[0]!.text).error.message;

    // A stale version is a conflict that reorders nothing.
    const stale = await call(
      "tasks_reorder_in_list",
      reorder(list.id, { ...current, [a]: current[a]! + 5 })
    );
    expect(errorCode(stale)).toBe("CONFLICT");
    expect(safe(stale)).toBe("The requested item changed while the request was being applied.");
    expect((await lists.getTasks(ownerA, list.id)).map(({ id }) => id)).toEqual([a, b]);

    // A List the owner does not have, missing or another owner's, is not found.
    const missing = await call("tasks_reorder_in_list", reorder(missingId, current));
    expect(errorCode(missing)).toBe("NOT_FOUND");
    expect(safe(missing)).toBe("The requested item was not found.");
    expect(missing.content[0]!.text).not.toContain(missingId);
    const theirs = await lists.create(ownerB, { name: "Theirs" });
    expect(errorCode(await call("tasks_reorder_in_list", reorder(theirs.id, current)))).toBe(
      "NOT_FOUND"
    );

    // The same holds for other advanced ports: a missing task or work session is not found.
    const status = await call("statuses_assign", {
      idempotencyKey: randomUUID(),
      taskId: missingId,
      expectedTaskVersion: 1,
      statusId: missingId
    });
    expect(errorCode(status)).toBe("NOT_FOUND");
    const session = await call("work_sessions_update", {
      idempotencyKey: randomUUID(),
      sessionId: missingId,
      taskId: a,
      expectedVersion: 1,
      status: "completed"
    });
    expect(errorCode(session)).toBe("NOT_FOUND");

    // The audit records the domain outcome, not an internal failure.
    const audits = await harness.queryRows<{ tool: string; reason: string }>(
      "select tool, reason from mcp_audit_events where outcome = 'failed'"
    );
    expect(audits.map(({ tool, reason }) => `${tool} ${reason}`).sort()).toEqual([
      "statuses_assign not_found",
      "tasks_reorder_in_list conflict",
      "tasks_reorder_in_list not_found",
      "tasks_reorder_in_list not_found",
      "work_sessions_update not_found"
    ]);

    // A valid reorder still succeeds.
    const reordered: ToolResult = await rpc("tools/call", {
      name: "tasks_reorder_in_list",
      arguments: reorder(list.id, await versions())
    });
    expect(reordered.isError).not.toBe(true);
    expect((await lists.getTasks(ownerA, list.id)).map(({ id }) => id)).toEqual([b, a]);
  });

  it("keeps the browser's List reorder answers exactly as before", async () => {
    const lists = createTaskListRepository();
    const tasks = createTaskRepository();
    const list = await lists.create(ownerA, { name: "Errands" });
    const task = await tasks.create(ownerA, {
      title: "A",
      plannedDate: "2099-06-01",
      backlogWeekStart: null,
      sortKey: 100
    });
    await lists.assignTasks(ownerA, { taskIds: [task.id], listId: list.id });
    const version = (await tasks.getById(ownerA, task.id))!.version;
    const put = (listId: string, expectedVersion: number) =>
      reorderBrowserListTasks(
        browserRequest(`/api/task-system/lists/${listId}/reorder-tasks`, "PUT", {
          idempotencyKey: randomUUID(),
          taskIds: [task.id],
          expectedVersions: { [task.id]: expectedVersion }
        }),
        { params: Promise.resolve({ listId }) }
      );

    const stale = await put(list.id, version + 5);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      code: "version_conflict",
      expectedVersion: version + 5
    });
    const missing = await put(missingId, version);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: "The List was not found.",
      code: "list_not_found"
    });
  });

  it("keeps an unexpected repository failure INTERNAL over MCP, with none of its text", async () => {
    const lists = createTaskListRepository();
    const tasks = createTaskRepository();
    const list = await lists.create(ownerA, { name: "Errands" });
    const ids: string[] = [];
    for (const sortKey of [100, 200]) {
      const task = await tasks.create(ownerA, {
        title: `Task ${sortKey}`,
        plannedDate: "2099-06-01",
        backlogWeekStart: null,
        sortKey
      });
      await lists.assignTasks(ownerA, { taskIds: [task.id], listId: list.id });
      ids.push(task.id);
    }
    const [a, b] = ids as [string, string];
    const expectedVersions = Object.fromEntries(
      await Promise.all(
        ids.map(async (id) => [id, (await tasks.getById(ownerA, id))!.version] as const)
      )
    );
    await harness.queryRows(
      "create function mcp_test_reject_reorder() returns trigger language plpgsql as $$ begin raise exception 'private reorder outage in tasks.organization_sort_key'; end $$"
    );
    try {
      await harness.queryRows(
        "create trigger mcp_test_reorder_outage before update on tasks for each row execute function mcp_test_reject_reorder()"
      );
      const failed = await call("tasks_reorder_in_list", {
        idempotencyKey: randomUUID(),
        listId: list.id,
        taskIds: [b, a],
        expectedVersions
      });
      expect(errorCode(failed)).toBe("INTERNAL");
      expect(JSON.parse(failed.content[0]!.text)).toEqual({
        error: { code: "INTERNAL", message: "The operation could not be completed." }
      });
      expect(failed.content[0]!.text).not.toMatch(/private|outage|organization_sort_key|trigger/);
      const [audit] = await harness.queryRows<{ outcome: string; reason: string }>(
        "select outcome, reason from mcp_audit_events where tool = 'tasks_reorder_in_list'"
      );
      expect(audit).toEqual({ outcome: "failed", reason: "internal" });
    } finally {
      await harness.queryRows("drop trigger if exists mcp_test_reorder_outage on tasks");
      await harness.queryRows("drop function mcp_test_reject_reorder()");
    }
  });

  it("rejects unknown tools and experimental task execution before any mutation", async () => {
    for (const [params, code] of [
      [{ name: "unknown_tool", arguments: {} }, -32602],
      [
        {
          name: "tasks_create",
          arguments: { title: "Unsupported task request" },
          task: { ttl: 1000 }
        },
        -32603
      ]
    ]) {
      const response = await POST(mcpRequest("tools/call", params));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ jsonrpc: "2.0", error: { code } });
    }
    const [count] = await harness.queryRows<{ count: number }>(
      "select count(*)::integer as count from tasks"
    );
    expect(count?.count).toBe(0);
  });

  it("keeps browser and MCP writable after a retained trial end", async () => {
    await taskCall("tasks_create", { title: "Alpha seed" });
    await harness.queryRows(
      "update profiles set trial_started_at = $1, trial_ends_at = $2 where user_id = $3",
      [new Date("2026-09-01T00:00:00Z"), new Date("2026-09-04T00:00:00Z"), ownerA]
    );
    const listed = await call("tasks_list", {});
    expect(listed.structuredContent!.context).toMatchObject({ readOnly: false });
    expect((await taskCall("tasks_create", { title: "MCP alpha write" })).title).toBe(
      "MCP alpha write"
    );
    const browser = await createBrowserTask(
      browserRequest("/api/tasks", "POST", { title: "Browser alpha write" })
    );
    expect(browser.status).toBe(201);
  });

  it("shares persisted limits across requests while isolating owner, client, and category", async () => {
    await call("tasks_create", { title: "Budget seed" });
    await harness.queryRows("update rate_limits set request_count = 60 where scope = 'mcp-write'");
    expect(errorCode(await call("tasks_create", { title: "Rejected over budget" }))).toBe(
      "RATE_LIMITED"
    );
    expect((await call("tasks_list", {})).isError).not.toBe(true);
    expect(
      (
        await call(
          "tasks_create",
          { title: "Independent client" },
          token(ownerA, taskScopes, "second-client")
        )
      ).isError
    ).not.toBe(true);
    expect(
      (await call("tasks_create", { title: "Independent owner" }, token(ownerB))).isError
    ).not.toBe(true);
    const [audit] = await harness.queryRows<{ outcome: string; reason: string }>(
      "select outcome, reason from mcp_audit_events where reason = 'rate_limited'"
    );
    expect(audit).toEqual({ outcome: "denied", reason: "rate_limited" });
  });

  it("records only bounded audit metadata and fails closed before an unaudited mutation", async () => {
    const title = "Synthetic private title marker";
    const bearer = token();
    await call("tasks_create", { title, notes: "Synthetic private notes marker" }, bearer);
    const records = await harness.queryRows("select * from mcp_audit_events");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      tool: "tasks_create",
      category: "write",
      outcome: "succeeded"
    });
    const serialized = JSON.stringify(records);
    for (const value of [
      title,
      "Synthetic private notes marker",
      bearer,
      "conformance-client",
      secret
    ])
      expect(serialized).not.toContain(value);
    await harness.queryRows(
      "create function mcp_test_reject_audit() returns trigger language plpgsql as $$ begin raise exception 'private audit outage'; end $$"
    );
    try {
      await harness.queryRows(
        "create trigger mcp_test_audit_outage before insert on mcp_audit_events for each row execute function mcp_test_reject_audit()"
      );
      const failed = await call("tasks_create", { title: "Must not be created" });
      expect(errorCode(failed)).toBe("INTERNAL");
      expect(JSON.stringify(failed)).not.toContain("private audit outage");
      const [count] = await harness.queryRows<{ count: number }>(
        "select count(*)::integer as count from tasks where owner_id = $1",
        [ownerA]
      );
      expect(count?.count).toBe(1);
    } finally {
      await harness.queryRows("drop trigger if exists mcp_test_audit_outage on mcp_audit_events");
      await harness.queryRows("drop function mcp_test_reject_audit()");
    }
  });

  it("fails closed when the distributed rate-limit store rejects writes", async () => {
    await harness.queryRows(
      "create function mcp_test_reject_limit() returns trigger language plpgsql as $$ begin raise exception 'private limiter outage'; end $$"
    );
    try {
      await harness.queryRows(
        "create trigger mcp_test_limit_outage before insert on rate_limits for each row execute function mcp_test_reject_limit()"
      );
      const response = await POST(
        mcpRequest("tools/call", {
          name: "tasks_create",
          arguments: { title: "Must not bypass limits" }
        })
      );
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("private limiter outage");
      const [count] = await harness.queryRows<{ count: number }>(
        "select count(*)::integer as count from tasks"
      );
      expect(count?.count).toBe(0);
    } finally {
      await harness.queryRows("drop trigger if exists mcp_test_limit_outage on rate_limits");
      await harness.queryRows("drop function mcp_test_reject_limit()");
    }
  });

  it("disables every endpoint method without touching grants, limits, or audit storage", async () => {
    const bearer = token();
    vi.stubEnv("UREDAN_MCP_ENABLED", "false");
    expect((await POST(mcpRequest("tools/list", {}, bearer))).status).toBe(404);
    for (const method of [GET, DELETE, OPTIONS]) expect(method().status).toBe(404);
    for (const table of ["mcp_oauth_grants", "mcp_audit_events", "rate_limits"]) {
      const [count] = await harness.queryRows<{ count: number }>(
        `select count(*)::integer as count from ${table}`
      );
      expect(count?.count).toBe(0);
    }
  });
});
