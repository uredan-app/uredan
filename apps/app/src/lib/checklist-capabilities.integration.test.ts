import { randomUUID } from "node:crypto";

import type { taskAdvancedChecklists } from "@uredan/application";
import {
  createProfileRepository,
  createTaskListRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";

import { POST as postMcp } from "../app/mcp/route";
import { CHECKLIST_ITEM_LIMIT, CHECKLIST_RULE_MESSAGES } from "./checklist-rules";
import type { SyncTask } from "./planner-sync-protocol";
import { createPostgresSyncPersistence } from "./planner-sync-server";
import {
  createCanonicalAdvancedSyncApplication,
  createCanonicalSyncApplication
} from "./planner-sync-server/canonical";

/**
 * `checklists.apply_v3`, `tasks.split_duration_v2`, and `tasks.group_as_checklist_v4`
 * (ADR 0034, 2026-11-08 amendment) against a disposable PostgreSQL. Each case checks what the
 * semantic sync kinds rely on: caller-generated IDs, anchors and counting under the lock, the
 * `expected` comparisons, and all-or-nothing grouping. The MCP cases call each new tool through
 * the `/mcp` route, so the browser's sync adapter and MCP reach the same application capability.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000000d5";
const origin = "https://app.uredan.test";
const secret = "checklist-capabilities-test-only-secret-at-least-32-characters";
const now = new Date("2026-12-07T10:00:00.000Z");
const day = "2026-12-08";

let harness: PostgresTestHarness;

function applications() {
  return {
    canonical: createCanonicalSyncApplication(harness.database, ownerId, now, "UTC"),
    advanced: createCanonicalAdvancedSyncApplication(harness.database, ownerId, now, "UTC")
  };
}

async function pullAll(): Promise<Map<string, SyncTask>> {
  const persistence = createPostgresSyncPersistence(harness.database);
  const tasks = new Map<string, SyncTask>();
  let cursor: string | null = null;
  let continuation: Parameters<typeof persistence.pullChanges>[0]["continuation"] = null;
  for (let page = 0; page < 50; page += 1) {
    const pulled = await persistence.pullChanges({
      ownerId,
      cursor,
      continuation,
      recurrencePreviewToday: day
    });
    for (const change of pulled.changes) {
      if (change.kind === "upsert") tasks.set(change.task.id, change.task);
      else if (change.kind === "delete") tasks.delete(change.taskId);
    }
    cursor = pulled.cursor;
    continuation = pulled.continuation;
    if (!pulled.hasMore && pulled.continuation === null) return tasks;
  }
  throw new Error("The pull did not finish.");
}

function required(tasks: Map<string, SyncTask>, id: string): SyncTask {
  const task = tasks.get(id);
  if (!task) throw new Error(`Task ${id} is not active.`);
  return task;
}

async function createTask(
  title: string,
  input: { listId?: string; plannedDate?: string; plannedMinutes?: number } = {}
): Promise<string> {
  const { canonical } = applications();
  const taskId = randomUUID();
  await canonical.application.create(canonical.principal, {
    mutationId: randomUUID(),
    taskId,
    title,
    notes: null,
    plannedMinutes: input.plannedMinutes ?? null,
    priority: "none",
    organization: input.listId ? { kind: "list", listId: input.listId } : { kind: "braindump" },
    placement: input.plannedDate
      ? { kind: "planned_day", date: input.plannedDate }
      : { kind: "none" },
    due: null
  });
  return taskId;
}

type ChecklistV3Command = taskAdvancedChecklists.ChecklistTaskCommandV3;

async function applyV3(taskId: string, command: ChecklistV3Command) {
  const { advanced } = applications();
  return advanced.application.applyChecklistTasksV3(advanced.principal, {
    idempotencyKey: randomUUID(),
    taskId,
    command
  });
}

async function addChildren(parentId: string, titles: string[]) {
  const items = titles.map((title) => ({ itemId: randomUUID(), taskId: randomUUID(), title }));
  await applyV3(parentId, { kind: "add", items, afterTaskId: null, beforeTaskId: null });
  return items.map(({ taskId }) => taskId);
}

function childOrder(task: SyncTask): (string | null)[] {
  return (task.checklistItems ?? []).map(({ taskId }) => taskId);
}

async function refusal(operation: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await operation;
  } catch (error) {
    return {
      code: (error as { code?: string }).code ?? "unknown",
      message: (error as Error).message
    };
  }
  throw new Error("The operation was expected to be refused.");
}

function mcpToken(): string {
  const config = resolveMcpConfig();
  if (!config.enabled) throw new Error("The MCP adapter must be enabled for this test.");
  return createMockMcpToken(config, {
    ownerId,
    clientId: "checklist-capabilities",
    scopes: ["tasks:read", "tasks:write"],
    sessionId: "checklist-capabilities",
    exp: Math.floor(Date.now() / 1000) + 3600
  });
}

let rpcSequence = 0;

async function callTool(name: string, args: Record<string, unknown>) {
  const response = await postMcp(
    new Request(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${mcpToken()}`,
        [TEST_NOW_HEADER]: now.toISOString()
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++rpcSequence,
        method: "tools/call",
        params: { name, arguments: args }
      })
    })
  );
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.error).toBeUndefined();
  return payload.result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content: { text: string }[];
  };
}

describePostgres("checklist, split, and grouping capabilities (v3, v2, v4)", () => {
  let firstList: string;
  let secondList: string;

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
  }, 30_000);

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

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
    firstList = (await createTaskListRepository(harness.database).create(ownerId, { name: "One" }))
      .id;
    secondList = (await createTaskListRepository(harness.database).create(ownerId, { name: "Two" }))
      .id;
  });

  describe("checklists.apply_v3", () => {
    it("adds caller-identified children at an anchor with the parent's List", async () => {
      const parentId = await createTask("Parent", { listId: firstList, plannedDate: day });
      const [first, second] = await addChildren(parentId, ["First", "Second"]);
      const inserted = { itemId: randomUUID(), taskId: randomUUID(), title: "Between" };

      const result = await applyV3(parentId, {
        kind: "add",
        items: [inserted],
        afterTaskId: first!,
        beforeTaskId: second!
      });

      const tasks = await pullAll();
      expect(childOrder(required(tasks, parentId))).toEqual([first, inserted.taskId, second]);
      expect(result.items.map(({ id }) => id)).toContain(inserted.itemId);
      expect(required(tasks, inserted.taskId)).toMatchObject({
        parentTaskId: parentId,
        listId: firstList,
        plannedDate: null,
        backlogWeekStart: null
      });
    });

    it("counts under the lock and refuses the 101st item", async () => {
      const parentId = await createTask("Full");
      const titles = Array.from({ length: CHECKLIST_ITEM_LIMIT }, (_, index) => `Item ${index}`);
      await addChildren(parentId, titles);

      const refused = await refusal(addChildren(parentId, ["One too many"]));
      expect(refused).toEqual({
        code: "CONFLICT",
        message: CHECKLIST_RULE_MESSAGES["item-limit"]
      });
      expect(required(await pullAll(), parentId).checklistItems).toHaveLength(CHECKLIST_ITEM_LIMIT);
    });

    it("refuses to add items under a checklist child", async () => {
      const parentId = await createTask("Parent");
      const [child] = await addChildren(parentId, ["Child"]);

      expect((await refusal(addChildren(child!, ["Grandchild"]))).message).toBe(
        CHECKLIST_RULE_MESSAGES["nested-parent"]
      );
    });

    it("reorders by child ID, falls back when an anchor is gone, and refuses an unlinked child", async () => {
      const parentId = await createTask("Parent");
      const [a, b, c] = await addChildren(parentId, ["A", "B", "C"]);

      await applyV3(parentId, {
        kind: "reorder",
        childTaskId: c!,
        afterTaskId: a!,
        beforeTaskId: b!
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([a, c, b]);

      // Neither anchor is on the checklist: the child keeps nothing to go between and moves to
      // the end (LF-39).
      await applyV3(parentId, {
        kind: "reorder",
        childTaskId: a!,
        afterTaskId: randomUUID(),
        beforeTaskId: null
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([c, b, a]);

      expect(
        (
          await refusal(
            applyV3(parentId, {
              kind: "reorder",
              childTaskId: randomUUID(),
              afterTaskId: null,
              beforeTaskId: null
            })
          )
        ).code
      ).toBe("NOT_FOUND");
    });

    it("removes a child to Trash and restores it beside its former neighbours", async () => {
      const parentId = await createTask("Parent");
      const [a, b, c] = await addChildren(parentId, ["A", "B", "C"]);

      const removed = await applyV3(parentId, { kind: "remove", childTaskId: b! });
      expect(removed.undo).toMatchObject({ childTaskId: b, afterTaskId: a, beforeTaskId: c });
      let tasks = await pullAll();
      expect(tasks.has(b!)).toBe(false);
      expect(childOrder(required(tasks, parentId))).toEqual([a, c]);

      // Removing it again already happened.
      const again = await applyV3(parentId, { kind: "remove", childTaskId: b! });
      expect(again.undo).toBeNull();

      await applyV3(parentId, { kind: "restore", ...removed.undo! });
      tasks = await pullAll();
      expect(childOrder(required(tasks, parentId))).toEqual([a, b, c]);
      expect(required(tasks, b!).parentTaskId).toBe(parentId);

      // Restoring it again already happened.
      const restoredAgain = await applyV3(parentId, { kind: "restore", ...removed.undo! });
      expect(restoredAgain.items).toHaveLength(3);
    });

    it("refuses to restore a child that gained checklist items of its own", async () => {
      const parentId = await createTask("Parent");
      const [child] = await addChildren(parentId, ["Child"]);
      const removed = await applyV3(parentId, { kind: "remove", childTaskId: child! });
      const { canonical } = applications();
      const trashed = await createTaskRepository(harness.database).getByIdIncludingTrash(
        ownerId,
        child!
      );
      await canonical.application.restore(canonical.principal, {
        mutationId: randomUUID(),
        taskId: child!,
        expectedVersion: trashed!.version
      });
      // Restored from Trash on its own, the task is no longer a child, so it can own items.
      await addChildren(child!, ["Nested"]);

      expect(await refusal(applyV3(parentId, { kind: "restore", ...removed.undo! }))).toEqual({
        code: "CONFLICT",
        message: CHECKLIST_RULE_MESSAGES["nested-parent"]
      });
    });
  });

  describe("tasks.split_duration_v2", () => {
    it("refuses a changed estimate as a plannedMinutes conflict and applies the expected one", async () => {
      const sourceId = await createTask("Source", { plannedDate: day, plannedMinutes: 90 });
      const { advanced } = applications();
      const source = required(await pullAll(), sourceId);

      const changed = advanced.application.splitTaskDurationV2(advanced.principal, {
        idempotencyKey: randomUUID(),
        sourceTaskId: sourceId,
        createdTaskId: randomUUID(),
        expectedVersion: source.version,
        originalPlannedMinutes: 30,
        createdPlannedMinutes: 30,
        expected: { plannedMinutes: 60 }
      });
      await expect(changed).rejects.toMatchObject({
        code: "CONFLICT",
        details: { fields: ["plannedMinutes"] }
      });

      const createdTaskId = randomUUID();
      const split = await advanced.application.splitTaskDurationV2(advanced.principal, {
        idempotencyKey: randomUUID(),
        sourceTaskId: sourceId,
        createdTaskId,
        expectedVersion: source.version,
        originalPlannedMinutes: 60,
        createdPlannedMinutes: 30,
        expected: { plannedMinutes: 90 }
      });
      expect(split).toMatchObject({ sourceTaskId: sourceId, createdTaskId });
      const tasks = await pullAll();
      expect(required(tasks, sourceId).plannedMinutes).toBe(60);
      expect(required(tasks, createdTaskId)).toMatchObject({
        title: "Source",
        plannedMinutes: 30,
        plannedDate: day
      });
    });
  });

  describe("tasks.group_as_checklist_v4", () => {
    it("refuses the whole group when one source changed, and applies nothing", async () => {
      const first = await createTask("First", { listId: firstList, plannedDate: day });
      const second = await createTask("Second", { listId: firstList, plannedDate: day });
      const before = await pullAll();
      const { canonical, advanced } = applications();
      // Another device moves the second source to another List.
      const list = await createTaskListRepository(harness.database).getById(ownerId, secondList);
      await canonical.application.assignOrganization(canonical.principal, {
        mutationId: randomUUID(),
        taskIds: [second],
        organization: { kind: "list", listId: secondList },
        expectedVersions: { [second]: required(before, second).version },
        expectedListVersion: list!.version
      });
      const after = await pullAll();
      const parentTaskId = randomUUID();

      const refused = advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Group",
        sourceTaskIds: [first, second],
        expectedVersions: {
          [first]: required(after, first).version,
          [second]: required(after, second).version
        },
        expected: {
          [first]: { listId: firstList, plannedDate: day, backlogWeekStart: null },
          [second]: { listId: firstList, plannedDate: day, backlogWeekStart: null }
        }
      });
      await expect(refused).rejects.toMatchObject({
        code: "CONFLICT",
        details: { fields: ["listId"] }
      });

      const tasks = await pullAll();
      expect(tasks.has(parentTaskId)).toBe(false);
      expect(required(tasks, first)).toMatchObject({ parentTaskId: null, plannedDate: day });
      expect(required(tasks, second)).toMatchObject({ parentTaskId: null, listId: secondList });
    });

    it("refuses a trashed source as a task conflict", async () => {
      const first = await createTask("First");
      const second = await createTask("Second");
      const before = await pullAll();
      const { canonical, advanced } = applications();
      await canonical.application.trash(canonical.principal, {
        mutationId: randomUUID(),
        taskId: second,
        expectedVersion: required(before, second).version
      });

      await expect(
        advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
          idempotencyKey: randomUUID(),
          parentTaskId: randomUUID(),
          title: "Group",
          sourceTaskIds: [first, second],
          expectedVersions: {
            [first]: required(before, first).version,
            [second]: required(before, second).version
          },
          expected: {
            [first]: { listId: null, plannedDate: null, backlogWeekStart: null },
            [second]: { listId: null, plannedDate: null, backlogWeekStart: null }
          }
        })
      ).rejects.toMatchObject({ code: "CONFLICT", details: { fields: ["task"] } });
    });

    it("uses caller-generated item IDs in source order", async () => {
      const first = await createTask("First", { plannedDate: day });
      const second = await createTask("Second", { plannedDate: day });
      const before = await pullAll();
      const { advanced } = applications();
      const parentTaskId = randomUUID();
      const itemIds = [randomUUID(), randomUUID()];

      await advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Group",
        sourceTaskIds: [second, first],
        expectedVersions: {
          [first]: required(before, first).version,
          [second]: required(before, second).version
        },
        itemIds,
        expected: {
          [first]: { listId: null, plannedDate: day, backlogWeekStart: null },
          [second]: { listId: null, plannedDate: day, backlogWeekStart: null }
        }
      });

      const parent = required(await pullAll(), parentTaskId);
      expect((parent.checklistItems ?? []).map(({ id, taskId }) => ({ id, taskId }))).toEqual([
        { id: itemIds[0], taskId: second },
        { id: itemIds[1], taskId: first }
      ]);
    });
  });

  describe("MCP tools", () => {
    it("adds checklist tasks through tasks_checklist_tasks_apply_v3", async () => {
      const parentId = await createTask("Parent");
      const item = { itemId: randomUUID(), taskId: randomUUID(), title: "From MCP" };

      const result = await callTool("tasks_checklist_tasks_apply_v3", {
        idempotencyKey: randomUUID(),
        taskId: parentId,
        command: { kind: "add", items: [item], afterTaskId: null, beforeTaskId: null }
      });

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ taskId: parentId, undo: null });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([item.taskId]);
    });

    it("splits through tasks_split_duration_v2 and reports a changed estimate", async () => {
      const sourceId = await createTask("Source", { plannedMinutes: 60 });
      const source = required(await pullAll(), sourceId);
      const input = {
        idempotencyKey: randomUUID(),
        sourceTaskId: sourceId,
        createdTaskId: randomUUID(),
        expectedVersion: source.version,
        originalPlannedMinutes: 30,
        createdPlannedMinutes: 30
      };

      const changed = await callTool("tasks_split_duration_v2", {
        ...input,
        expected: { plannedMinutes: 45 }
      });
      expect(changed.isError).toBe(true);
      expect(JSON.parse(changed.content[0]!.text).error.code).toBe("CONFLICT");

      const split = await callTool("tasks_split_duration_v2", {
        ...input,
        idempotencyKey: randomUUID(),
        expected: { plannedMinutes: 60 }
      });
      expect(split.isError).not.toBe(true);
      expect(split.structuredContent).toMatchObject({ createdTaskId: input.createdTaskId });
    });

    it("groups through tasks_group_as_checklist_v4", async () => {
      const first = await createTask("First");
      const second = await createTask("Second");
      const before = await pullAll();
      const parentTaskId = randomUUID();

      const result = await callTool("tasks_group_as_checklist_v4", {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Grouped",
        sourceTaskIds: [first, second],
        expectedVersions: {
          [first]: required(before, first).version,
          [second]: required(before, second).version
        },
        expected: {
          [first]: { listId: null, plannedDate: null, backlogWeekStart: null },
          [second]: { listId: null, plannedDate: null, backlogWeekStart: null }
        }
      });

      expect(result.isError).not.toBe(true);
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([first, second]);
    });
  });
});
