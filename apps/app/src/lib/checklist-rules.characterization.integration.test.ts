import { randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  addChecklistItems,
  checklistAddViolation,
  checklistAnchorAt,
  checklistChildFields,
  checklistListCascade,
  checklistProgressOf,
  checklistRuleTask,
  CHECKLIST_RULE_MESSAGES,
  groupSourceViolation,
  groupedSourceFields,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  splitCreatedStartMinutes,
  splitSourceViolation,
  type ChecklistRuleItem
} from "./checklist-rules";
import { comparePositionKeys } from "./planner-position";
import type { SyncTask } from "./planner-sync-protocol";
import { createPostgresSyncPersistence } from "./planner-sync-server";
import {
  createCanonicalAdvancedSyncApplication,
  createCanonicalSyncApplication
} from "./planner-sync-server/canonical";

/**
 * Characterization of the checklist, split, and grouping rules (ADR 0034, 2026-11-08 amendment,
 * Track D). Each case runs a capability that existed before the client-safe rules module
 * (`checklists.apply_v2`, `tasks.split_duration`, `tasks.group_as_checklist_v3`, and the List
 * cascade of `tasks.assign_organization`) against a disposable PostgreSQL, reads the result
 * through the sync pull the replica uses, and asserts that `checklist-rules.ts` predicts it from
 * the state before. Deliberate differences of the new versions are named where they apply.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000000d4";
const now = new Date("2026-12-07T10:00:00.000Z");
const day = "2026-12-08";
const otherDay = "2026-12-09";
const week = "2026-12-07";

let harness: PostgresTestHarness;

function applications() {
  return {
    canonical: createCanonicalSyncApplication(harness.database, ownerId, now, "UTC"),
    advanced: createCanonicalAdvancedSyncApplication(harness.database, ownerId, now, "UTC")
  };
}

/** Every active task as the sync pull serializes it. */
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

async function createTask(input: {
  title: string;
  listId?: string;
  plannedDate?: string;
  weekStart?: string;
  plannedMinutes?: number | null;
  notes?: string;
  priority?: "none" | "low" | "medium" | "high";
  due?: { date: string; time: string | null };
}): Promise<string> {
  const { canonical } = applications();
  const taskId = randomUUID();
  await canonical.application.create(canonical.principal, {
    mutationId: randomUUID(),
    taskId,
    title: input.title,
    notes: input.notes ?? null,
    plannedMinutes: input.plannedMinutes ?? null,
    priority: input.priority ?? "none",
    organization: input.listId ? { kind: "list", listId: input.listId } : { kind: "braindump" },
    placement: input.plannedDate
      ? { kind: "planned_day", date: input.plannedDate }
      : input.weekStart
        ? { kind: "weekly_backlog", weekStart: input.weekStart }
        : { kind: "none" },
    due: input.due ?? null
  });
  return taskId;
}

async function setStart(taskId: string, plannedStartMinutes: number): Promise<void> {
  const { canonical } = applications();
  const task = required(await pullAll(), taskId);
  await canonical.application.setTimeline(canonical.principal, {
    mutationId: randomUUID(),
    taskId,
    expectedVersion: task.version,
    plannedStartMinutes
  });
}

async function applyChecklist(parentId: string, command: Record<string, unknown>) {
  const { advanced } = applications();
  const parent = required(await pullAll(), parentId);
  return advanced.application.applyChecklistTasks(advanced.principal, {
    taskId: parentId,
    expectedTaskVersion: parent.version,
    command: { idempotencyKey: randomUUID(), ...command }
  });
}

async function addChildren(parentId: string, titles: string[], atIndex?: number) {
  const items = titles.map((title) => ({ id: randomUUID(), title }));
  const current = required(await pullAll(), parentId).checklistItems ?? [];
  await applyChecklist(parentId, {
    kind: "add_many",
    expectedItemCount: current.length,
    items,
    ...(atIndex === undefined ? {} : { atIndex })
  });
  return items.map(({ id }) => id);
}

async function rejection(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The operation was expected to be refused.");
}

function rows(task: SyncTask): ChecklistRuleItem[] {
  return (task.checklistItems ?? []).map((item) => ({ ...item }));
}

/** Tasks of one placement group, in display order. */
function group(tasks: Map<string, SyncTask>, plannedDate: string): string[] {
  return [...tasks.values()]
    .filter((task) => task.plannedDate === plannedDate)
    .sort(
      (left, right) =>
        comparePositionKeys(left.positionKey, right.positionKey) ||
        left.createdAt.localeCompare(right.createdAt) ||
        left.id.localeCompare(right.id)
    )
    .map(({ id }) => id);
}

describePostgres("checklist rules characterization", () => {
  let firstList: string;
  let secondList: string;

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

  describe("group as checklist (v3)", () => {
    it("moves a shared placement and List to the parent and unplaces the sources", async () => {
      const first = await createTask({ title: "First", listId: firstList, plannedDate: day });
      const second = await createTask({ title: "Second", listId: firstList, plannedDate: day });
      const neighbour = await createTask({ title: "Neighbour", plannedDate: day });
      await setStart(second, 600);
      const before = await pullAll();
      const visible = [second, first];
      const sources = visible.map((id) => checklistRuleTask(required(before, id)));
      expect(sources.map(groupSourceViolation)).toEqual([null, null]);
      const plan = planChecklistGroup(sources);

      const parentId = randomUUID();
      const { advanced } = applications();
      await advanced.application.groupTasksAsChecklistTasksV3(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId: parentId,
        title: "Grouped",
        sourceTaskIds: visible,
        expectedVersions: Object.fromEntries(
          visible.map((id) => [id, required(before, id).version])
        )
      });

      const after = await pullAll();
      const parent = required(after, parentId);
      expect(plan).toEqual({
        placement: { plannedDate: day, backlogWeekStart: null },
        listId: firstList,
        sharesList: true
      });
      expect({
        plannedDate: parent.plannedDate,
        backlogWeekStart: parent.backlogWeekStart,
        listId: parent.listId
      }).toEqual({ ...plan.placement, listId: plan.listId });
      // The parent takes the first visible source's position.
      expect(parent.positionKey).toBe(required(before, second).positionKey);
      // The parent replaces the first visible source in its day; the others leave it.
      expect(group(after, day)).toEqual(
        group(before, day).flatMap((id) =>
          id === visible[0] ? [parentId] : visible.includes(id) ? [] : [id]
        )
      );
      expect(group(after, day)).toContain(neighbour);
      expect(
        rows(parent).map(({ taskId, title, completed, version }) => ({
          taskId,
          title,
          completed,
          version
        }))
      ).toEqual(
        visible.map((id) => ({
          taskId: id,
          title: required(before, id).title,
          completed: false,
          version: 1
        }))
      );
      expect(parent.checklistProgress).toEqual(checklistProgressOf(rows(parent)));
      for (const id of visible) {
        const source = required(after, id);
        expect({
          parentTaskId: source.parentTaskId,
          listId: source.listId,
          plannedDate: source.plannedDate,
          backlogWeekStart: source.backlogWeekStart,
          plannedStartMinutes: source.plannedStartMinutes ?? null
        }).toEqual(groupedSourceFields(parentId, plan));
      }
    });

    it("leaves the parent unplaced in no List when the sources differ", async () => {
      const first = await createTask({ title: "First", listId: firstList, plannedDate: day });
      const second = await createTask({ title: "Second", listId: secondList, weekStart: week });
      const before = await pullAll();
      const plan = planChecklistGroup(
        [first, second].map((id) => checklistRuleTask(required(before, id)))
      );
      expect(plan).toEqual({ placement: null, listId: null, sharesList: false });

      const parentId = randomUUID();
      const { advanced } = applications();
      await advanced.application.groupTasksAsChecklistTasksV3(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId: parentId,
        title: "Mixed",
        sourceTaskIds: [first, second],
        expectedVersions: {
          [first]: required(before, first).version,
          [second]: required(before, second).version
        }
      });

      const after = await pullAll();
      const parent = required(after, parentId);
      expect([parent.plannedDate, parent.backlogWeekStart, parent.listId]).toEqual([
        null,
        null,
        null
      ]);
      for (const id of [first, second]) {
        const source = required(after, id);
        expect({
          parentTaskId: source.parentTaskId,
          listId: source.listId,
          plannedDate: source.plannedDate,
          backlogWeekStart: source.backlogWeekStart,
          plannedStartMinutes: source.plannedStartMinutes ?? null
        }).toEqual(groupedSourceFields(parentId, plan));
      }
    });

    it("refuses a child source and a source with a checklist with the same messages", async () => {
      const parent = await createTask({ title: "Parent" });
      const [child] = await addChildren(parent, ["Child"]);
      const other = await createTask({ title: "Other" });
      const before = await pullAll();
      const { advanced } = applications();
      const groupOf = (sourceTaskIds: string[]) =>
        advanced.application.groupTasksAsChecklistTasksV3(advanced.principal, {
          idempotencyKey: randomUUID(),
          parentTaskId: randomUUID(),
          title: "Refused",
          sourceTaskIds,
          expectedVersions: Object.fromEntries(
            sourceTaskIds.map((id) => [id, required(before, id).version])
          )
        });

      const childViolation = groupSourceViolation(checklistRuleTask(required(before, child!)));
      expect(childViolation).toBe("nested-source");
      expect(await rejection(groupOf([child!, other]))).toBe(
        CHECKLIST_RULE_MESSAGES[childViolation!]
      );
      const parentViolation = groupSourceViolation(checklistRuleTask(required(before, parent)));
      expect(parentViolation).toBe("source-has-checklist");
      expect(await rejection(groupOf([parent, other]))).toBe(
        CHECKLIST_RULE_MESSAGES[parentViolation!]
      );
    });
  });

  describe("split duration (v1)", () => {
    it("copies the source next to it and starts it after the remaining time", async () => {
      const globalLabel = randomUUID();
      const listLabel = randomUUID();
      const labels = createTaskLabelRepository(harness.database);
      await labels.create(ownerId, { id: globalLabel, name: "Global", expectedCount: 0 });
      await labels.create(ownerId, {
        id: listLabel,
        listId: firstList,
        name: "Scoped",
        expectedCount: 0
      });
      const source = await createTask({
        title: "Long task",
        notes: "Context",
        priority: "high",
        listId: firstList,
        plannedDate: day,
        plannedMinutes: 90,
        due: { date: otherDay, time: "12:00" }
      });
      const other = await createTask({ title: "Other", plannedDate: day });
      await setStart(source, 600);
      let current = required(await pullAll(), source);
      await labels.setTaskLabels(ownerId, source, {
        expectedTaskVersion: current.version,
        labelIds: [globalLabel]
      });
      current = required(await pullAll(), source);
      await labels.setTaskLabels(
        ownerId,
        source,
        { expectedTaskVersion: current.version, labelIds: [listLabel] },
        { listId: firstList }
      );
      const pullAllBefore = pullAll();
      const before = required(await pullAllBefore, source);
      expect(splitSourceViolation(checklistRuleTask(before))).toBeNull();

      const createdId = randomUUID();
      const { advanced } = applications();
      await advanced.application.splitTaskDuration(advanced.principal, {
        idempotencyKey: randomUUID(),
        sourceTaskId: source,
        createdTaskId: createdId,
        expectedVersion: before.version,
        originalPlannedMinutes: 60,
        createdPlannedMinutes: 30
      });

      const after = await pullAll();
      const created = required(after, createdId);
      expect(required(after, source).plannedMinutes).toBe(60);
      expect({
        title: created.title,
        notes: created.notes,
        priority: created.priority,
        plannedDate: created.plannedDate,
        backlogWeekStart: created.backlogWeekStart,
        listId: created.listId,
        dueDate: created.dueDate,
        dueTime: created.dueTime,
        plannedMinutes: created.plannedMinutes,
        plannedStartMinutes: created.plannedStartMinutes ?? null,
        labels: created.labels.map(({ id }) => id).sort()
      }).toEqual({
        title: before.title,
        notes: before.notes,
        priority: before.priority,
        plannedDate: before.plannedDate,
        backlogWeekStart: before.backlogWeekStart,
        listId: before.listId,
        dueDate: before.dueDate,
        dueTime: before.dueTime,
        plannedMinutes: 30,
        plannedStartMinutes: splitCreatedStartMinutes(before.plannedStartMinutes ?? null, 60),
        labels: before.labels.map(({ id }) => id).sort()
      });
      // Adjacent: right after the source, before whatever followed it.
      const beforeOrder = group(await pullAllBefore, day);
      expect(beforeOrder).toContain(other);
      expect(group(after, day)).toEqual(
        beforeOrder.flatMap((id) => (id === source ? [source, createdId] : [id]))
      );
    });

    it("drops the fixed start that would leave the day", async () => {
      const source = await createTask({ title: "Late", plannedDate: day, plannedMinutes: 60 });
      await setStart(source, 1400);
      const before = required(await pullAll(), source);
      const createdId = randomUUID();
      const { advanced } = applications();
      await advanced.application.splitTaskDuration(advanced.principal, {
        idempotencyKey: randomUUID(),
        sourceTaskId: source,
        createdTaskId: createdId,
        expectedVersion: before.version,
        originalPlannedMinutes: 40,
        createdPlannedMinutes: 20
      });
      expect(required(await pullAll(), createdId).plannedStartMinutes ?? null).toBe(
        splitCreatedStartMinutes(1400, 40)
      );
    });

    it("refuses with the same messages", async () => {
      const noDuration = await createTask({ title: "No duration" });
      const parent = await createTask({ title: "Parent" });
      const [child] = await addChildren(parent, ["Child"]);
      const childTask = required(await pullAll(), child!);
      await applications().canonical.application.update(applications().canonical.principal, {
        mutationId: randomUUID(),
        taskId: child!,
        expectedVersion: childTask.version,
        changes: { plannedMinutes: 30 }
      });
      const before = await pullAll();
      const { advanced } = applications();
      for (const id of [noDuration, child!]) {
        const violation = splitSourceViolation(checklistRuleTask(required(before, id)));
        expect(violation).not.toBeNull();
        expect(
          await rejection(
            advanced.application.splitTaskDuration(advanced.principal, {
              idempotencyKey: randomUUID(),
              sourceTaskId: id,
              createdTaskId: randomUUID(),
              expectedVersion: required(before, id).version,
              originalPlannedMinutes: 20,
              createdPlannedMinutes: 10
            })
          )
        ).toBe(CHECKLIST_RULE_MESSAGES[violation!]);
      }
    });
  });

  describe("checklist commands (v2)", () => {
    it("adds empty children in the parent's List at an anchor", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList, plannedDate: day });
      await addChildren(parentId, ["One", "Two"]);
      const before = required(await pullAll(), parentId);
      const current = rows(before);
      expect(checklistAddViolation(checklistRuleTask(before), current.length, 1)).toBeNull();

      const [added] = await addChildren(parentId, ["Between"], 1);
      const after = await pullAll();
      const parent = required(after, parentId);
      // v2 uses one ID for the item and its child; v3 takes both from the caller.
      const predicted = addChecklistItems(
        current,
        [{ itemId: added!, taskId: added!, title: "Between" }],
        checklistAnchorAt(current, 1)
      );
      expect(rows(parent)).toEqual(predicted);
      expect(parent.checklistProgress).toEqual(checklistProgressOf(predicted));
      const child = required(after, added!);
      expect({
        parentTaskId: child.parentTaskId,
        listId: child.listId,
        notes: child.notes,
        plannedMinutes: child.plannedMinutes,
        plannedStartMinutes: child.plannedStartMinutes ?? null,
        priority: child.priority,
        plannedDate: child.plannedDate,
        backlogWeekStart: child.backlogWeekStart,
        dueDate: child.dueDate,
        dueTime: child.dueTime
      }).toEqual({ parentTaskId: parentId, ...checklistChildFields(checklistRuleTask(before)) });
    });

    it("refuses to nest a checklist with the same message", async () => {
      const parentId = await createTask({ title: "Parent" });
      const [child] = await addChildren(parentId, ["Child"]);
      const violation = checklistAddViolation(
        checklistRuleTask(required(await pullAll(), child!)),
        0,
        1
      );
      expect(violation).toBe("nested-parent");
      expect(await rejection(addChildren(child!, ["Grandchild"]))).toBe(
        CHECKLIST_RULE_MESSAGES[violation!]
      );
    });

    it("reorders to the item's new neighbours and advances its version", async () => {
      const parentId = await createTask({ title: "Parent" });
      const [first, , third] = await addChildren(parentId, ["One", "Two", "Three"]);
      const current = rows(required(await pullAll(), parentId));
      const moving = current.find(({ taskId }) => taskId === third)!;
      await applyChecklist(parentId, {
        kind: "reorder",
        itemId: moving.id,
        expectedVersion: moving.version,
        targetIndex: 0
      });
      const rest = current.filter(({ id }) => id !== moving.id);
      const predicted = reorderChecklistItem(current, third!, checklistAnchorAt(rest, 0));
      expect(rows(required(await pullAll(), parentId))).toEqual(predicted);
      expect(predicted!.map(({ taskId }) => taskId).slice(0, 2)).toEqual([third, first]);
    });

    it("removes a child to Trash and Undo relinks it between its neighbours", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList });
      const [, second] = await addChildren(parentId, ["One", "Two", "Three"]);
      const current = rows(required(await pullAll(), parentId));
      const removedItem = current.find(({ taskId }) => taskId === second)!;
      const removed = await applyChecklist(parentId, {
        kind: "delete",
        itemId: removedItem.id,
        expectedVersion: removedItem.version
      });
      const removal = removeChecklistItem(current, second!)!;
      const afterRemove = await pullAll();
      expect(rows(required(afterRemove, parentId))).toEqual(removal.items);
      expect(afterRemove.has(second!)).toBe(false);
      expect(removed.undo).toEqual({ item: { ...removedItem, taskId: undefined }, index: 1 });

      await applyChecklist(parentId, {
        kind: "restore",
        expectedItemCount: removal.items.length,
        undo: removed.undo
      });
      const afterRestore = await pullAll();
      expect(rows(required(afterRestore, parentId))).toEqual(
        restoreChecklistItem(
          removal.items,
          { ...removal.removed, version: removal.removed.version + 1 },
          removal.anchor
        )
      );
      expect(required(afterRestore, second!).parentTaskId).toBe(parentId);
    });
  });

  describe("List cascade", () => {
    it("moves every child with its parent's List", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList });
      const children = await addChildren(parentId, ["One", "Two"]);
      const before = await pullAll();
      const cascaded = checklistListCascade(
        secondList,
        children.map((id) => checklistRuleTask(required(before, id)))
      );
      expect(cascaded.map(({ id }) => id)).toEqual(children);

      const list = await createTaskListRepository(harness.database).getById(ownerId, secondList);
      const { canonical } = applications();
      await canonical.application.assignOrganization(canonical.principal, {
        mutationId: randomUUID(),
        taskIds: [parentId],
        organization: { kind: "list", listId: secondList },
        expectedVersions: { [parentId]: required(before, parentId).version },
        expectedListVersion: list!.version
      });
      const after = await pullAll();
      expect(required(after, parentId).listId).toBe(secondList);
      for (const id of children) expect(required(after, id).listId).toBe(secondList);
    });
  });
});
