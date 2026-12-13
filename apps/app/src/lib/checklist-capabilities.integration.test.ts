import { randomUUID } from "node:crypto";

import type { taskAdvancedChecklists } from "@uredan/application";
import {
  createProfileRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { createMockMcpToken, resolveMcpConfig } from "@uredan/mcp/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";

import { POST as postMcp } from "../app/mcp/route";
import {
  CHECKLIST_ITEM_LIMIT,
  CHECKLIST_RULE_MESSAGES,
  checklistPosition,
  checklistRuleTask,
  groupChecklistItems,
  groupParentPosition,
  planChecklistGroup,
  splitCreatedPosition
} from "./checklist-rules";
import { comparePositionKeys } from "./planner-position";
import { syncMutationSchema, type SyncTask } from "./planner-sync-protocol";
import {
  groupAsChecklistMutation,
  groupRetryDestination
} from "./planner-sync-protocol/checklists";
import { createPostgresSyncPersistence } from "./planner-sync-server";
import {
  createCanonicalAdvancedSyncApplication,
  createCanonicalSyncApplication
} from "./planner-sync-server/canonical";

/**
 * `checklists.apply_v3`, `tasks.split_duration_v2`, and `tasks.group_as_checklist_v4`
 * (ADR 0034, 2026-11-08 amendment) against a disposable PostgreSQL. Each case checks what the
 * semantic sync kinds rely on: caller-generated IDs, item anchors and counting under the lock,
 * idempotent replays, the `expected` comparisons, and all-or-nothing grouping. Where a result
 * depends on a rule, the case compares it with `checklist-rules.ts`, which these capabilities
 * call, so the replica predicts it. The MCP cases call each new tool through the `/mcp` route, so
 * the browser's sync adapter and MCP reach the same application capability.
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
  await applyV3(parentId, { kind: "add", items, afterItemId: null, beforeItemId: null });
  return items.map(({ taskId }) => taskId);
}

function childOrder(task: SyncTask): (string | null)[] {
  return (task.checklistItems ?? []).map(({ taskId }) => taskId);
}

/** The item ID of a linked child. */
function itemOf(task: SyncTask, childTaskId: string): string {
  const item = (task.checklistItems ?? []).find(({ taskId }) => taskId === childTaskId);
  if (!item) throw new Error(`Child ${childTaskId} is not linked.`);
  return item.id;
}

function byPlannerOrder(left: SyncTask, right: SyncTask): number {
  return (
    comparePositionKeys(left.positionKey, right.positionKey) ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
}

/** The tasks of one placement, in Planner order, as position facts. */
function placementOrder(
  tasks: Map<string, SyncTask>,
  of: Pick<SyncTask, "plannedDate" | "backlogWeekStart">
) {
  return [...tasks.values()]
    .filter(
      (task) => task.plannedDate === of.plannedDate && task.backlogWeekStart === of.backlogWeekStart
    )
    .sort(byPlannerOrder)
    .map(checklistPosition);
}

/** The tasks of one List (null: no List), in List order, as position facts. */
function listOrder(tasks: Map<string, SyncTask>, listId: string | null) {
  return [...tasks.values()]
    .filter((task) => task.listId === listId)
    .map((task) => ({ task, position: checklistPosition(task) }))
    .sort(
      (left, right) =>
        left.position.organizationSortKey - right.position.organizationSortKey ||
        left.task.createdAt.localeCompare(right.task.createdAt) ||
        left.task.id.localeCompare(right.task.id)
    )
    .map(({ position }) => position);
}

/** Where `taskId` sits now, in Planner and List order. */
function positionNow(tasks: Map<string, SyncTask>, taskId: string) {
  const { positionKey, organizationSortKey } = checklistPosition(required(tasks, taskId));
  return { positionKey, organizationSortKey };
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
      const inserted = { itemId: randomUUID(), taskId: randomUUID(), title: "  Between  " };
      const parent = required(await pullAll(), parentId);

      const result = await applyV3(parentId, {
        kind: "add",
        items: [inserted],
        afterItemId: itemOf(parent, first!),
        beforeItemId: itemOf(parent, second!)
      });

      const tasks = await pullAll();
      expect(childOrder(required(tasks, parentId))).toEqual([first, inserted.taskId, second]);
      expect(result.items.find(({ id }) => id === inserted.itemId)?.title).toBe("Between");
      expect(required(tasks, inserted.taskId)).toMatchObject({
        title: "Between",
        parentTaskId: parentId,
        listId: firstList,
        plannedDate: null,
        backlogWeekStart: null
      });
    });

    it("anchors next to a legacy title-only row by its item ID", async () => {
      const parentId = await createTask("Parent");
      const [a] = await addChildren(parentId, ["A"]);
      const parent = required(await pullAll(), parentId);
      const legacyId = randomUUID();
      await createTaskChecklistRepository(harness.database).replace(ownerId, parentId, {
        expectedTaskVersion: parent.version,
        expectedItemVersions: Object.fromEntries(
          (parent.checklistItems ?? []).map(({ id, version }) => [id, version])
        ),
        items: [
          { id: legacyId, linkedTaskId: null, title: "Legacy", completed: false, version: 1 },
          ...(parent.checklistItems ?? []).map(({ id, taskId, title, completed, version }) => ({
            id,
            linkedTaskId: taskId,
            title,
            completed,
            version
          }))
        ]
      });
      const inserted = { itemId: randomUUID(), taskId: randomUUID(), title: "Top" };
      await applyV3(parentId, {
        kind: "add",
        items: [inserted],
        afterItemId: null,
        beforeItemId: legacyId
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([inserted.taskId, null, a]);

      await applyV3(parentId, {
        kind: "reorder",
        childTaskId: a!,
        afterItemId: inserted.itemId,
        beforeItemId: legacyId
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([inserted.taskId, a, null]);
    });

    it("treats a replayed add as already applied and refuses an item ID of another child", async () => {
      const parentId = await createTask("Parent");
      const items = [{ itemId: randomUUID(), taskId: randomUUID(), title: "Once" }];
      await applyV3(parentId, { kind: "add", items, afterItemId: null, beforeItemId: null });
      const before = required(await pullAll(), parentId);

      const replay = await applyV3(parentId, {
        kind: "add",
        items,
        afterItemId: null,
        beforeItemId: null
      });
      expect(replay.taskVersion).toBe(before.version);
      expect(childOrder(required(await pullAll(), parentId))).toEqual([items[0]!.taskId]);

      const refused = applyV3(parentId, {
        kind: "add",
        items: [{ itemId: items[0]!.itemId, taskId: randomUUID(), title: "Other" }],
        afterItemId: null,
        beforeItemId: null
      });
      await expect(refused).rejects.toMatchObject({
        code: "CONFLICT",
        message: CHECKLIST_RULE_MESSAGES["item-id-in-use"],
        details: { rule: "item-id-in-use" }
      });
    });

    it("refuses a recurring parent, which v2 accepts", async () => {
      const parentId = await createTask("Repeats", { plannedDate: day });
      const { advanced } = applications();
      await advanced.application.createRecurrence(advanced.principal, {
        idempotencyKey: randomUUID(),
        seriesId: randomUUID(),
        taskId: parentId,
        anchorKind: "planned_date",
        anchorDate: day,
        rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
        template: {
          title: "Repeats",
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          organization: { kind: "braindump" },
          labelIds: [],
          checklistTitles: [],
          reminder: null
        }
      });
      await expect(addChildren(parentId, ["Child"])).rejects.toMatchObject({
        code: "CONFLICT",
        message: CHECKLIST_RULE_MESSAGES["recurring-parent"],
        details: { rule: "recurring-parent" }
      });
      expect(required(await pullAll(), parentId).checklistItems ?? []).toEqual([]);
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
      const parent = required(await pullAll(), parentId);

      await applyV3(parentId, {
        kind: "reorder",
        childTaskId: c!,
        afterItemId: itemOf(parent, a!),
        beforeItemId: itemOf(parent, b!)
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([a, c, b]);

      // Neither anchor is on the checklist: the child keeps nothing to go between and moves to
      // the end (LF-39).
      await applyV3(parentId, {
        kind: "reorder",
        childTaskId: a!,
        afterItemId: randomUUID(),
        beforeItemId: null
      });
      expect(childOrder(required(await pullAll(), parentId))).toEqual([c, b, a]);

      expect(
        (
          await refusal(
            applyV3(parentId, {
              kind: "reorder",
              childTaskId: randomUUID(),
              afterItemId: null,
              beforeItemId: null
            })
          )
        ).code
      ).toBe("NOT_FOUND");
    });

    it("removes a child to Trash and restores it beside its former neighbours", async () => {
      const parentId = await createTask("Parent");
      const [a, b, c] = await addChildren(parentId, ["A", "B", "C"]);
      const parent = required(await pullAll(), parentId);
      const removedItem = (parent.checklistItems ?? []).find(({ taskId }) => taskId === b)!;

      const removed = await applyV3(parentId, { kind: "remove", childTaskId: b! });
      expect(removed.undo).toEqual({
        childTaskId: b,
        itemId: removedItem.id,
        itemVersion: removedItem.version,
        afterItemId: itemOf(parent, a!),
        beforeItemId: itemOf(parent, c!)
      });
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
      // The restore advances the item's version, as v2 and the module do.
      expect((required(tasks, parentId).checklistItems ?? [])[1]).toMatchObject({
        id: removedItem.id,
        version: removedItem.version + 1
      });

      // Restoring it again already happened.
      const restoredAgain = await applyV3(parentId, { kind: "restore", ...removed.undo! });
      expect(restoredAgain.items).toHaveLength(3);
      expect(restoredAgain.taskVersion).toBe(required(tasks, parentId).version);
    });

    it("restores a child into its parent's current List", async () => {
      const parentId = await createTask("Parent", { listId: firstList });
      const [, child] = await addChildren(parentId, ["One", "Two"]);
      const removed = await applyV3(parentId, { kind: "remove", childTaskId: child! });
      const before = await pullAll();
      const list = await createTaskListRepository(harness.database).getById(ownerId, secondList);
      const { canonical } = applications();
      await canonical.application.assignOrganization(canonical.principal, {
        mutationId: randomUUID(),
        taskIds: [parentId],
        organization: { kind: "list", listId: secondList },
        expectedVersions: { [parentId]: required(before, parentId).version },
        expectedListVersion: list!.version
      });

      await applyV3(parentId, { kind: "restore", ...removed.undo! });
      const after = await pullAll();
      expect(required(after, child!)).toMatchObject({ parentTaskId: parentId, listId: secondList });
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

    it("places each copy directly after the source, also when it is split again", async () => {
      // A new task goes to the top, so the task after the source is created first.
      const nextId = await createTask("Next", { listId: firstList, plannedDate: day });
      const sourceId = await createTask("Source", {
        listId: firstList,
        plannedDate: day,
        plannedMinutes: 90
      });
      const { advanced } = applications();
      const copies: string[] = [];
      for (const [original, created] of [
        [60, 30],
        [30, 30]
      ] as const) {
        const before = await pullAll();
        const source = required(before, sourceId);
        const predicted = splitCreatedPosition(
          checklistPosition(source),
          placementOrder(before, source),
          listOrder(before, firstList)
        );
        const createdTaskId = randomUUID();
        await advanced.application.splitTaskDurationV2(advanced.principal, {
          idempotencyKey: randomUUID(),
          sourceTaskId: sourceId,
          createdTaskId,
          expectedVersion: source.version,
          originalPlannedMinutes: original,
          createdPlannedMinutes: created,
          expected: { plannedMinutes: source.plannedMinutes! }
        });
        expect(positionNow(await pullAll(), createdTaskId)).toEqual(predicted);
        copies.unshift(createdTaskId);
      }

      const after = await pullAll();
      const plannerOrder = placementOrder(after, required(after, sourceId)).map(({ id }) => id);
      const sourceIndex = plannerOrder.indexOf(sourceId);
      expect(plannerOrder.slice(sourceIndex, sourceIndex + 4)).toEqual([
        sourceId,
        ...copies,
        nextId
      ]);
      const inList = listOrder(after, firstList).map(({ id }) => id);
      const sourceInList = inList.indexOf(sourceId);
      expect(inList.slice(sourceInList, sourceInList + 4)).toEqual([sourceId, ...copies, nextId]);
    });
  });

  describe("tasks.group_as_checklist_v4", () => {
    it("copies completion and puts the parent at the first source's exact position", async () => {
      const done = await createTask("Done", { listId: firstList, plannedDate: day });
      const open = await createTask("Open", { listId: firstList, plannedDate: day });
      const { canonical, advanced } = applications();
      await canonical.application.setCompleted(canonical.principal, {
        mutationId: randomUUID(),
        taskId: done,
        expectedVersion: required(await pullAll(), done).version,
        completed: true
      });
      const before = await pullAll();
      const sources = [done, open].map((id) => checklistRuleTask(required(before, id)));
      const plan = planChecklistGroup(sources);
      const parentTaskId = randomUUID();
      const itemIds = [randomUUID(), randomUUID()];

      await advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Group",
        sourceTaskIds: [done, open],
        expectedVersions: {
          [done]: required(before, done).version,
          [open]: required(before, open).version
        },
        itemIds
      });

      const after = await pullAll();
      const parent = required(after, parentTaskId);
      expect(parent.checklistItems).toEqual(groupChecklistItems(sources, itemIds));
      expect(parent.checklistProgress).toEqual({ completed: 1, total: 2 });
      expect(positionNow(after, parentTaskId)).toEqual(
        groupParentPosition(
          checklistPosition(required(before, done)),
          plan,
          placementOrder(before, { plannedDate: null, backlogWeekStart: null }),
          listOrder(before, null)
        )
      );
      expect(parent.positionKey).toBe(required(before, done).positionKey);
    });

    it("puts an unplaced parent at the top of the unplaced tasks and of no List", async () => {
      await createTask("Loose");
      const first = await createTask("First", { listId: firstList, plannedDate: day });
      const second = await createTask("Second", { listId: secondList });
      const before = await pullAll();
      const plan = planChecklistGroup(
        [first, second].map((id) => checklistRuleTask(required(before, id)))
      );
      const parentTaskId = randomUUID();
      const { advanced } = applications();
      await advanced.application.groupTasksAsChecklistTasksV4(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Mixed",
        sourceTaskIds: [first, second],
        expectedVersions: {
          [first]: required(before, first).version,
          [second]: required(before, second).version
        }
      });
      const after = await pullAll();
      const unplacedBefore = placementOrder(before, { plannedDate: null, backlogWeekStart: null });
      expect(positionNow(after, parentTaskId)).toEqual(
        groupParentPosition(
          checklistPosition(required(before, first)),
          plan,
          unplacedBefore,
          listOrder(before, null)
        )
      );
      expect(
        comparePositionKeys(
          required(after, parentTaskId).positionKey,
          unplacedBefore[0]!.positionKey
        )
      ).toBe(-1);
    });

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
        command: { kind: "add", items: [item], afterItemId: null, beforeItemId: null }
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

  /**
   * A retry with the same idempotency key and payload (#799 review): the receipt replays the
   * result from current state, which must pass each tool's strict output schema.
   */
  describe("MCP same-key retries", () => {
    async function retried(name: string, args: Record<string, unknown>) {
      const first = await callTool(name, args);
      const second = await callTool(name, args);
      expect(first.isError).not.toBe(true);
      expect(second.isError).not.toBe(true);
      return { first: first.structuredContent, second: second.structuredContent };
    }

    it("replays tasks_checklist_tasks_apply_v3 add and remove", async () => {
      const parentId = await createTask("Parent");
      const item = { itemId: randomUUID(), taskId: randomUUID(), title: "Child" };
      const add = await retried("tasks_checklist_tasks_apply_v3", {
        idempotencyKey: randomUUID(),
        taskId: parentId,
        command: { kind: "add", items: [item], afterItemId: null, beforeItemId: null }
      });
      expect(add.second).toEqual(add.first);
      expect(childOrder(required(await pullAll(), parentId))).toEqual([item.taskId]);

      const remove = await retried("tasks_checklist_tasks_apply_v3", {
        idempotencyKey: randomUUID(),
        taskId: parentId,
        command: { kind: "remove", childTaskId: item.taskId }
      });
      // The replay returns the checklist as it is now; like v2, it carries no Undo token.
      expect(remove.first).toMatchObject({ items: [], undo: { childTaskId: item.taskId } });
      expect(remove.second).toEqual({ ...remove.first, undo: null });
    });

    it("replays tasks_split_duration_v2", async () => {
      const sourceId = await createTask("Source", { plannedMinutes: 60 });
      const source = required(await pullAll(), sourceId);
      const createdTaskId = randomUUID();
      const split = await retried("tasks_split_duration_v2", {
        idempotencyKey: randomUUID(),
        sourceTaskId: sourceId,
        createdTaskId,
        expectedVersion: source.version,
        originalPlannedMinutes: 30,
        createdPlannedMinutes: 30,
        expected: { plannedMinutes: 60 }
      });
      expect(split.second).toEqual(split.first);
      const tasks = await pullAll();
      expect([...tasks.values()].filter(({ title }) => title === "Source")).toHaveLength(2);
      expect(required(tasks, createdTaskId).plannedMinutes).toBe(30);
    });

    it("replays tasks_group_as_checklist_v4", async () => {
      const first = await createTask("First");
      const second = await createTask("Second");
      const before = await pullAll();
      const parentTaskId = randomUUID();
      const group = await retried("tasks_group_as_checklist_v4", {
        idempotencyKey: randomUUID(),
        parentTaskId,
        title: "Grouped",
        sourceTaskIds: [first, second],
        expectedVersions: {
          [first]: required(before, first).version,
          [second]: required(before, second).version
        }
      });
      expect(group.second).toEqual(group.first);
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([first, second]);
    });
  });

  /**
   * A resent sync mutation (#799 review): when the first response is lost, the client sends the
   * same mutation again and the receipt replays the outcome. A replayed conflict must carry the
   * same metadata-complete `serverTask` as the first response, or the client would roll the task
   * back without its labels, checklist, and the rest.
   */
  describe("sync resend", () => {
    it("replays a split-duration conflict with the task's full metadata", async () => {
      const labelId = randomUUID();
      const labels = createTaskLabelRepository(harness.database);
      await labels.create(ownerId, { id: labelId, name: "Tagged", expectedCount: 0 });
      const sourceId = await createTask("Source", { plannedMinutes: 60, plannedDate: day });
      await labels.setTaskLabels(ownerId, sourceId, {
        expectedTaskVersion: required(await pullAll(), sourceId).version,
        labelIds: [labelId]
      });
      await addChildren(sourceId, ["Child"]);
      const source = required(await pullAll(), sourceId);
      expect(source.labels).toHaveLength(1);
      expect(source.checklistItems).toHaveLength(1);

      const createdTaskId = randomUUID();
      const raw = {
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId: randomUUID(),
        clientSequence: "1",
        taskId: sourceId,
        baseRevision: source.revision,
        kind: "split-duration",
        createdTaskId,
        originalPlannedMinutes: 20,
        createdPlannedMinutes: 25,
        // The client saw 45 minutes; the server has 60, so the split is a conflict.
        expectedPlannedMinutes: 45,
        created: {
          title: "Source",
          notes: null,
          priority: "none",
          plannedDate: day,
          backlogWeekStart: null,
          plannedStartMinutes: null,
          positionKey: source.positionKey,
          organizationSortKey: 0,
          listId: null,
          dueDate: null,
          dueTime: null,
          labels: []
        },
        affectedTaskIds: [createdTaskId]
      };
      const persistence = createPostgresSyncPersistence(harness.database);
      const send = () =>
        persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });

      const first = await send();
      const resent = await send();

      expect(first).toMatchObject({ status: "conflict", fields: ["plannedMinutes"] });
      // A conflict carries the task as a pull does, less the pull-only recurrence preview.
      const { recurrenceFutureDates, ...current } = source;
      expect(recurrenceFutureDates).toEqual([]);
      expect(first.status === "conflict" && first.serverTask).toEqual(current);
      expect(resent).toEqual(first);
      expect((await pullAll()).has(createdTaskId)).toBe(false);
    });

    describe("split-duration", () => {
      /** A 60-minute task, and the sync split of it into 45 and 15 minutes. */
      async function splitOf60() {
        const sourceId = await createTask("Source", { plannedMinutes: 60, plannedDate: day });
        const source = required(await pullAll(), sourceId);
        const createdTaskId = randomUUID();
        const raw = {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId: randomUUID(),
          clientSequence: "1",
          taskId: sourceId,
          baseRevision: source.revision,
          kind: "split-duration",
          createdTaskId,
          originalPlannedMinutes: 45,
          createdPlannedMinutes: 15,
          expectedPlannedMinutes: 60,
          created: {
            title: "Source",
            notes: null,
            priority: "none",
            plannedDate: day,
            backlogWeekStart: null,
            plannedStartMinutes: null,
            positionKey: source.positionKey,
            organizationSortKey: 0,
            listId: null,
            dueDate: null,
            dueTime: null,
            labels: []
          },
          affectedTaskIds: [createdTaskId]
        };
        const persistence = createPostgresSyncPersistence(harness.database);
        const send = () =>
          persistence.applyMutation({
            ownerId,
            mutation: syncMutationSchema.parse(raw),
            rawMutation: raw,
            canWrite: true,
            now
          });
        return { sourceId, createdTaskId, version: source.version, send };
      }

      it("replays an applied split without making a second copy", async () => {
        const { sourceId, createdTaskId, send } = await splitOf60();

        const first = await send();
        const split = await pullAll();
        expect(first).toMatchObject({
          status: "applied",
          revision: required(split, sourceId).revision
        });
        expect(required(split, sourceId).plannedMinutes).toBe(45);
        expect(required(split, createdTaskId).plannedMinutes).toBe(15);

        expect(await send()).toEqual({ ...first, status: "duplicate" });
        const current = await pullAll();
        expect(current.size).toBe(split.size);
        expect(required(current, sourceId)).toEqual(required(split, sourceId));
      });

      // Review offers only Discard for these, with a summary from the server's task.
      it("answers a source completed on another device with a completion conflict", async () => {
        const { sourceId, createdTaskId, version, send } = await splitOf60();
        const { canonical } = applications();
        await canonical.application.setCompleted(canonical.principal, {
          mutationId: randomUUID(),
          taskId: sourceId,
          expectedVersion: version,
          completed: true
        });

        const result = await send();

        expect(result).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["completion"],
          serverTask: { id: sourceId, plannedMinutes: 60 }
        });
        expect(result.status === "conflict" && result.serverTask?.completedAt).toEqual(
          expect.any(String)
        );
        const current = await pullAll();
        expect(current.has(createdTaskId)).toBe(false);
        expect(required(current, sourceId).plannedMinutes).toBe(60);
      });

      it("answers a source deleted forever with a conflict and makes no copy", async () => {
        const { sourceId, createdTaskId, version, send } = await splitOf60();
        const { canonical } = applications();
        await canonical.application.trash(canonical.principal, {
          mutationId: randomUUID(),
          taskId: sourceId,
          expectedVersion: version
        });
        const tasks = createTaskRepository(harness.database);
        const trashed = await tasks.getByIdIncludingTrash(ownerId, sourceId);
        await tasks.permanentlyDelete(ownerId, sourceId, { expectedVersion: trashed!.version });

        const result = await send();

        expect(result).toMatchObject({ status: "conflict", serverTask: null });
        const current = await pullAll();
        expect(current.has(sourceId)).toBe(false);
        expect(current.has(createdTaskId)).toBe(false);
      });
    });

    describe("group-as-checklist", () => {
      const groupParentId = randomUUID();
      const groupItemIds = [randomUUID(), randomUUID()];

      /**
       * The sync group of `sourceIds` as "Trip", built as the replica builds it (Group again
       * too), from the tasks as they are now. The server places the parent itself, so the
       * client's parent position does not matter here.
       */
      async function groupOf(sourceIds: string[]) {
        const tasks = await pullAll();
        const sources = sourceIds.map((id) => required(tasks, id));
        const raw = {
          ...groupAsChecklistMutation({
            parentId: groupParentId,
            title: "Trip",
            sources,
            itemIds: groupItemIds,
            plan: planChecklistGroup(sources),
            unplacedOrder: [],
            braindumpOrder: []
          }),
          mutationId: randomUUID(),
          clientId: randomUUID(),
          clientSequence: "1"
        };
        const persistence = createPostgresSyncPersistence(harness.database);
        return () =>
          persistence.applyMutation({
            ownerId,
            mutation: syncMutationSchema.parse(raw),
            rawMutation: raw,
            canWrite: true,
            now
          });
      }

      it("replays an applied group without grouping twice", async () => {
        const first = await createTask("First", { listId: firstList, plannedDate: day });
        const second = await createTask("Second", { listId: firstList, plannedDate: day });
        const send = await groupOf([first, second]);

        const applied = await send();
        const grouped = await pullAll();
        expect(applied).toMatchObject({
          status: "applied",
          revision: required(grouped, groupParentId).revision
        });
        expect(childOrder(required(grouped, groupParentId))).toEqual([first, second]);

        expect(await send()).toEqual({ ...applied, status: "duplicate" });
        const current = await pullAll();
        expect(current.size).toBe(grouped.size);
        expect(childOrder(required(current, groupParentId))).toEqual([first, second]);
      });

      /** Another device moves `taskIds` to the second List first. */
      async function moveToSecondList(taskIds: string[]) {
        const { canonical } = applications();
        const list = await createTaskListRepository(harness.database).getById(ownerId, secondList);
        const tasks = await pullAll();
        await canonical.application.assignOrganization(canonical.principal, {
          mutationId: randomUUID(),
          taskIds,
          organization: { kind: "list", listId: secondList },
          expectedVersions: Object.fromEntries(
            taskIds.map((id) => [id, required(tasks, id).version])
          ),
          expectedListVersion: list!.version
        });
      }

      // Review offers Group again for this conflict, which carries no server task, and names
      // where it puts the checklist: the List and day the sources share now.
      it("answers sources moved together to another List with a listId conflict, then Group again puts the checklist there", async () => {
        const first = await createTask("First", { listId: firstList, plannedDate: day });
        const second = await createTask("Second", { listId: firstList, plannedDate: day });
        const grouped = await pullAll();
        const send = await groupOf([first, second]);
        await moveToSecondList([first, second]);

        expect(await send()).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["listId"],
          serverTask: null
        });
        const refused = await pullAll();
        expect(refused.has(groupParentId)).toBe(false);
        expect(
          groupRetryDestination(
            [first, second].map((id) => required(grouped, id)),
            [first, second].map((id) => required(refused, id))
          )
        ).toEqual({
          kind: "moved",
          plan: {
            listId: secondList,
            sharesList: true,
            placement: { plannedDate: day, backlogWeekStart: null }
          },
          leaves: []
        });

        // Group again: a new mutation ID, the same parent and item IDs, the sources as they are.
        const again = await (await groupOf([first, second]))();
        const regrouped = await pullAll();
        expect(again).toMatchObject({
          status: "applied",
          revision: required(regrouped, groupParentId).revision
        });
        const parent = required(regrouped, groupParentId);
        expect(childOrder(parent)).toEqual([first, second]);
        expect(parent.checklistItems?.map(({ id }) => id)).toEqual(groupItemIds);
        expect(parent).toMatchObject({ listId: secondList, plannedDate: day });
        for (const id of [first, second]) {
          expect(required(regrouped, id)).toMatchObject({
            parentTaskId: groupParentId,
            listId: secondList
          });
        }
      });

      // Grouping them now would pull the moved source out of the List another device put it in.
      it("answers one source moved to another List with a listId conflict that Group again refuses", async () => {
        const first = await createTask("First", { listId: firstList, plannedDate: day });
        const second = await createTask("Second", { listId: firstList, plannedDate: day });
        const grouped = await pullAll();
        const send = await groupOf([first, second]);
        await moveToSecondList([second]);

        expect(await send()).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["listId"],
          serverTask: null
        });
        const refused = await pullAll();
        expect(refused.has(groupParentId)).toBe(false);
        expect(required(refused, second)).toMatchObject({ parentTaskId: null, listId: secondList });
        expect(
          groupRetryDestination(
            [first, second].map((id) => required(grouped, id)),
            [first, second].map((id) => required(refused, id))
          )
        ).toEqual({ kind: "apart", placement: false, list: true });
      });

      // Grouping tasks from different Lists takes each out of its List. One another device moved to
      // a new List since is taken out of that one too, which Review names.
      it("answers a source moved to a new List while the Lists differ, then Group again takes it out", async () => {
        const first = await createTask("First", { listId: firstList, plannedDate: day });
        const second = await createTask("Second", { plannedDate: day });
        const grouped = await pullAll();
        const send = await groupOf([first, second]);
        await moveToSecondList([second]);

        expect(await send()).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["listId"],
          serverTask: null
        });
        const refused = await pullAll();
        expect(
          groupRetryDestination(
            [first, second].map((id) => required(grouped, id)),
            [first, second].map((id) => required(refused, id))
          )
        ).toMatchObject({
          kind: "moved",
          plan: { listId: null, sharesList: false },
          leaves: [{ index: 1, listId: secondList, placement: null }]
        });

        expect(await (await groupOf([first, second]))()).toMatchObject({ status: "applied" });
        const regrouped = await pullAll();
        expect(required(regrouped, groupParentId).listId).toBeNull();
        for (const id of [first, second]) {
          expect(required(regrouped, id)).toMatchObject({
            parentTaskId: groupParentId,
            listId: null
          });
        }
      });

      it("answers a source deleted forever with a task conflict and applies nothing", async () => {
        const first = await createTask("First", { plannedDate: day });
        const second = await createTask("Second", { plannedDate: day });
        const send = await groupOf([first, second]);
        const { canonical } = applications();
        await canonical.application.trash(canonical.principal, {
          mutationId: randomUUID(),
          taskId: second,
          expectedVersion: required(await pullAll(), second).version
        });
        const tasks = createTaskRepository(harness.database);
        const trashed = await tasks.getByIdIncludingTrash(ownerId, second);
        await tasks.permanentlyDelete(ownerId, second, { expectedVersion: trashed!.version });

        expect(await send()).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["task"],
          serverTask: null
        });
        const current = await pullAll();
        expect(current.has(groupParentId)).toBe(false);
        expect(required(current, first).parentTaskId ?? null).toBeNull();
      });
    });

    it("replays an applied checklist-add without adding its items twice", async () => {
      const parentTaskId = await createTask("Trip", { plannedDate: day });
      const parent = required(await pullAll(), parentTaskId);
      const items = ["Passport", "Tickets"].map((title) => ({
        itemId: randomUUID(),
        taskId: randomUUID(),
        title
      }));
      const raw = {
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId: randomUUID(),
        clientSequence: "1",
        taskId: parentTaskId,
        baseRevision: parent.revision,
        kind: "checklist-add",
        items,
        afterId: null,
        beforeId: null,
        childListId: null,
        affectedTaskIds: items.map(({ taskId }) => taskId)
      };
      const persistence = createPostgresSyncPersistence(harness.database);
      const send = () =>
        persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });

      const first = await send();
      const added = required(await pullAll(), parentTaskId);
      const resent = await send();

      expect(first).toMatchObject({ status: "applied", revision: added.revision });
      // The receipt settles the resend at the revision the add first applied, writing nothing.
      expect(resent).toEqual({ ...first, status: "duplicate" });
      const current = required(await pullAll(), parentTaskId);
      expect(current.revision).toBe(added.revision);
      expect(childOrder(current)).toEqual(items.map(({ taskId }) => taskId));
    });

    // Retry sends the whole add again under a new mutation ID, so no receipt settles it: the
    // server itself skips the items the parent already holds and adds only the rest.
    it("adds only the missing items of an add re-sent under a new mutation ID", async () => {
      const parentTaskId = await createTask("Trip", { plannedDate: day });
      const [passport, tickets] = ["Passport", "Tickets"].map((title) => ({
        itemId: randomUUID(),
        taskId: randomUUID(),
        title
      }));
      const persistence = createPostgresSyncPersistence(harness.database);
      const send = async (items: { itemId: string; taskId: string; title: string }[]) => {
        const raw = {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId: randomUUID(),
          clientSequence: "1",
          taskId: parentTaskId,
          baseRevision: required(await pullAll(), parentTaskId).revision,
          kind: "checklist-add",
          items,
          afterId: null,
          beforeId: null,
          childListId: null,
          affectedTaskIds: items.map(({ taskId }) => taskId)
        };
        return persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });
      };

      expect(await send([passport!])).toMatchObject({ status: "applied" });
      // Every item is held already: it applies and changes nothing.
      const held = required(await pullAll(), parentTaskId);
      expect(await send([passport!])).toMatchObject({ status: "applied" });
      expect(required(await pullAll(), parentTaskId).revision).toBe(held.revision);
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([passport!.taskId]);

      // One item is held: only the other is added, once.
      expect(await send([passport!, tickets!])).toMatchObject({ status: "applied" });
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([
        passport!.taskId,
        tickets!.taskId
      ]);
    });

    it("replays an applied checklist-remove and adds nothing back", async () => {
      const parentTaskId = await createTask("Trip", { plannedDate: day });
      const [a, b, c] = await addChildren(parentTaskId, ["A", "B", "C"]);
      const persistence = createPostgresSyncPersistence(harness.database);
      const removal = async () => ({
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId: randomUUID(),
        clientSequence: "1",
        taskId: parentTaskId,
        baseRevision: required(await pullAll(), parentTaskId).revision,
        kind: "checklist-remove",
        childTaskId: b!,
        affectedTaskIds: [b!]
      });
      const send = (raw: Awaited<ReturnType<typeof removal>>) =>
        persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });

      const raw = await removal();
      const first = await send(raw);
      const removed = await pullAll();
      const revision = required(removed, parentTaskId).revision;
      expect(first).toMatchObject({ status: "applied", revision });
      expect(removed.has(b!)).toBe(false);
      expect(childOrder(required(removed, parentTaskId))).toEqual([a, c]);

      // The same mutation settles from its receipt.
      expect(await send(raw)).toEqual({ ...first, status: "duplicate" });
      // Retry's resend under a new ID finds nothing to remove and writes nothing.
      expect(await send(await removal())).toMatchObject({ status: "applied", revision });
      const current = await pullAll();
      expect(current.has(b!)).toBe(false);
      expect(required(current, parentTaskId).revision).toBe(revision);
      expect(childOrder(required(current, parentTaskId))).toEqual([a, c]);
    });

    describe("checklist-restore", () => {
      /** A parent with children A, B, and C, B removed, and the sync restore of B's Undo. */
      async function removedB() {
        const parentTaskId = await createTask("Trip", { plannedDate: day });
        const [a, b, c] = await addChildren(parentTaskId, ["A", "B", "C"]);
        const removed = await applyV3(parentTaskId, { kind: "remove", childTaskId: b! });
        const undo = removed.undo!;
        const raw = {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId: randomUUID(),
          clientSequence: "1",
          taskId: parentTaskId,
          baseRevision: required(await pullAll(), parentTaskId).revision,
          kind: "checklist-restore",
          childTaskId: b!,
          itemId: undo.itemId,
          itemVersion: undo.itemVersion,
          title: "B",
          completed: false,
          afterId: undo.afterItemId,
          beforeId: undo.beforeItemId,
          affectedTaskIds: [b!]
        };
        const persistence = createPostgresSyncPersistence(harness.database);
        const send = () =>
          persistence.applyMutation({
            ownerId,
            mutation: syncMutationSchema.parse(raw),
            rawMutation: raw,
            canWrite: true,
            now
          });
        return { parentTaskId, a: a!, b: b!, c: c!, send };
      }

      it("replays an applied restore without restoring the item twice", async () => {
        const { parentTaskId, a, b, c, send } = await removedB();

        const first = await send();
        const restored = await pullAll();
        expect(first).toMatchObject({
          status: "applied",
          revision: required(restored, parentTaskId).revision
        });
        expect(childOrder(required(restored, parentTaskId))).toEqual([a, b, c]);
        expect(required(restored, b).parentTaskId).toBe(parentTaskId);

        expect(await send()).toEqual({ ...first, status: "duplicate" });
        const current = await pullAll();
        expect(required(current, parentTaskId).revision).toBe(
          required(restored, parentTaskId).revision
        );
        expect(childOrder(required(current, parentTaskId))).toEqual([a, b, c]);
      });

      // Review offers only Discard for these, with a summary for each reason.
      it("answers a child deleted forever with a deleted conflict carrying the parent", async () => {
        const { parentTaskId, a, b, c, send } = await removedB();
        const tasks = createTaskRepository(harness.database);
        const trashed = await tasks.getByIdIncludingTrash(ownerId, b);
        await tasks.permanentlyDelete(ownerId, b, { expectedVersion: trashed!.version });

        const result = await send();

        expect(result).toMatchObject({
          status: "conflict",
          reason: "deleted",
          fields: ["checklist"],
          serverTask: { id: parentTaskId }
        });
        const current = await pullAll();
        expect(childOrder(required(current, parentTaskId))).toEqual([a, c]);
        expect(current.has(b)).toBe(false);
      });

      it("answers a child that gained items of its own with a changed-field conflict", async () => {
        const { parentTaskId, a, b, c, send } = await removedB();
        const { canonical } = applications();
        const trashed = await createTaskRepository(harness.database).getByIdIncludingTrash(
          ownerId,
          b
        );
        await canonical.application.restore(canonical.principal, {
          mutationId: randomUUID(),
          taskId: b,
          expectedVersion: trashed!.version
        });
        await addChildren(b, ["Nested"]);

        const result = await send();

        expect(result).toMatchObject({
          status: "conflict",
          reason: "changed-field",
          fields: ["checklist"],
          serverTask: { id: parentTaskId }
        });
        expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([a, c]);
      });
    });

    it("replays an applied checklist-reorder without moving the item again", async () => {
      const parentTaskId = await createTask("Trip", { plannedDate: day });
      const [a, b, c] = await addChildren(parentTaskId, ["A", "B", "C"]);
      const parent = required(await pullAll(), parentTaskId);
      const raw = {
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId: randomUUID(),
        clientSequence: "1",
        taskId: parentTaskId,
        baseRevision: parent.revision,
        kind: "checklist-reorder",
        childTaskId: c!,
        afterId: itemOf(parent, a!),
        beforeId: itemOf(parent, b!),
        previousAfterId: itemOf(parent, b!),
        previousBeforeId: null,
        affectedTaskIds: []
      };
      const persistence = createPostgresSyncPersistence(harness.database);
      const send = () =>
        persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });

      const first = await send();
      const moved = required(await pullAll(), parentTaskId);
      const resent = await send();

      expect(first).toMatchObject({ status: "applied", revision: moved.revision });
      expect(resent).toEqual({ ...first, status: "duplicate" });
      const current = required(await pullAll(), parentTaskId);
      expect(current.revision).toBe(moved.revision);
      expect(childOrder(current)).toEqual([a, c, b]);
    });

    // Retry sends the move again under a new mutation ID, so no receipt settles it: the anchors
    // put the item where it already is, and a child that left the checklist has nothing to move.
    it("keeps the order of a reorder re-sent under a new mutation ID", async () => {
      const parentTaskId = await createTask("Trip", { plannedDate: day });
      const [a, b, c] = await addChildren(parentTaskId, ["A", "B", "C"]);
      const parent = required(await pullAll(), parentTaskId);
      const persistence = createPostgresSyncPersistence(harness.database);
      const send = async (childTaskId: string) => {
        const raw = {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId: randomUUID(),
          clientSequence: "1",
          taskId: parentTaskId,
          baseRevision: required(await pullAll(), parentTaskId).revision,
          kind: "checklist-reorder",
          childTaskId,
          afterId: itemOf(parent, a!),
          beforeId: itemOf(parent, b!),
          previousAfterId: itemOf(parent, b!),
          previousBeforeId: null,
          affectedTaskIds: []
        };
        return persistence.applyMutation({
          ownerId,
          mutation: syncMutationSchema.parse(raw),
          rawMutation: raw,
          canWrite: true,
          now
        });
      };

      expect(await send(c!)).toMatchObject({ status: "applied" });
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([a, c, b]);
      expect(await send(c!)).toMatchObject({ status: "applied" });
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([a, c, b]);

      // A child that is not on the checklist applies with nothing to move.
      const before = required(await pullAll(), parentTaskId);
      expect(await send(randomUUID())).toMatchObject({
        status: "applied",
        revision: before.revision
      });
      expect(childOrder(required(await pullAll(), parentTaskId))).toEqual([a, c, b]);
    });
  });
});
