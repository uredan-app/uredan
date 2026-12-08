import { randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  tasks as taskTable
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  addChecklistItems,
  checklistAddViolation,
  checklistAnchorAt,
  checklistChildFields,
  checklistChildListChangeViolation,
  checklistChildListId,
  checklistListCascade,
  checklistPosition,
  checklistProgressOf,
  checklistRuleTask,
  CHECKLIST_RULE_MESSAGES,
  groupChecklistItems,
  groupParentPosition,
  groupSourceViolation,
  groupedSourceFields,
  legacySortKeyOf,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  splitCreatedPosition,
  splitCreatedStartMinutes,
  splitSourceViolation,
  topOrganizationSortKey,
  topPositionKey,
  type ChecklistRuleItem
} from "./checklist-rules";
import { comparePositionKeys, positionKeyFromLegacySortKey } from "./planner-position";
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
 * through the sync pull the replica uses, and compares it with what `checklist-rules.ts` predicts
 * from the state before. Where a rule matches, the case asserts equality, edge cases included.
 * Where the new versions intentionally differ (listed in the module header), the case pins the
 * old behavior next to the module's, under "differs in v3".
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

async function complete(taskId: string): Promise<void> {
  const { canonical } = applications();
  const task = required(await pullAll(), taskId);
  await canonical.application.setCompleted(canonical.principal, {
    mutationId: randomUUID(),
    taskId,
    expectedVersion: task.version,
    completed: true
  });
}

async function makeRecurring(taskId: string, plannedMinutes: number | null = null) {
  const { advanced } = applications();
  const seriesId = randomUUID();
  const created = await advanced.application.createRecurrence(advanced.principal, {
    idempotencyKey: randomUUID(),
    seriesId,
    taskId,
    anchorKind: "planned_date",
    anchorDate: day,
    rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
    template: {
      title: "Repeats",
      notes: null,
      plannedMinutes,
      plannedStartMinutes: null,
      priority: "none",
      organization: { kind: "braindump" },
      labelIds: [],
      checklistTitles: [],
      reminder: null
    }
  });
  return { seriesId, version: (created as { series: { version: number } }).series.version };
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

/** Adds legacy title-only rows at `index`, as older clients stored them. */
async function insertLegacyRows(parentId: string, titles: string[], index: number) {
  const parent = required(await pullAll(), parentId);
  const current = rows(parent);
  const legacy = titles.map((title) => ({
    id: randomUUID(),
    linkedTaskId: null,
    title,
    completed: false,
    version: 1
  }));
  const kept = current.map(({ id, taskId, title, completed, version }) => ({
    id,
    linkedTaskId: taskId,
    title,
    completed,
    version
  }));
  await createTaskChecklistRepository(harness.database).replace(ownerId, parentId, {
    expectedTaskVersion: parent.version,
    expectedItemVersions: Object.fromEntries(current.map(({ id, version }) => [id, version])),
    items: [...kept.slice(0, index), ...legacy, ...kept.slice(index)]
  });
  return legacy.map(({ id }) => id);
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

function byPlannerOrder(left: SyncTask, right: SyncTask): number {
  return (
    comparePositionKeys(left.positionKey, right.positionKey) ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
}

/** The tasks of one planned day, in Planner order. */
function group(tasks: Map<string, SyncTask>, plannedDate: string): string[] {
  return [...tasks.values()]
    .filter((task) => task.plannedDate === plannedDate)
    .sort(byPlannerOrder)
    .map(({ id }) => id);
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

const unplaced = { plannedDate: null, backlogWeekStart: null };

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
    it("moves a shared placement and List to the parent at the first source's position", async () => {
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
      expect({
        positionKey: parent.positionKey,
        organizationSortKey: parent.organizationSortKey
      }).toEqual(
        groupParentPosition(
          checklistPosition(required(before, second)),
          plan,
          placementOrder(before, unplaced),
          listOrder(before, null)
        )
      );
      // The parent replaces the first visible source in its day; the others leave it.
      expect(group(after, day)).toEqual(
        group(before, day).flatMap((id) =>
          id === visible[0] ? [parentId] : visible.includes(id) ? [] : [id]
        )
      );
      expect(group(after, day)).toContain(neighbour);
      expect(rows(parent)).toEqual(
        groupChecklistItems(
          sources,
          rows(parent).map(({ id }) => id)
        )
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

    it("copies each source's completion into its item", async () => {
      const done = await createTask({ title: "Done", plannedDate: day });
      const open = await createTask({ title: "Open", plannedDate: day });
      await complete(done);
      const before = await pullAll();
      const parentId = randomUUID();
      const { advanced } = applications();
      await advanced.application.groupTasksAsChecklistTasksV3(advanced.principal, {
        idempotencyKey: randomUUID(),
        parentTaskId: parentId,
        title: "Grouped",
        sourceTaskIds: [done, open],
        expectedVersions: {
          [done]: required(before, done).version,
          [open]: required(before, open).version
        }
      });
      const parent = required(await pullAll(), parentId);
      const predicted = groupChecklistItems(
        [done, open].map((id) => checklistRuleTask(required(before, id))),
        rows(parent).map(({ id }) => id)
      );
      expect(rows(parent)).toEqual(predicted);
      expect(predicted.map(({ completed }) => completed)).toEqual([true, false]);
      expect(parent.checklistProgress).toEqual({ completed: 1, total: 2 });
      expect(parent.checklistProgress).toEqual(checklistProgressOf(predicted));
    });

    it("leaves the parent unplaced at the top of no List when the sources differ", async () => {
      await createTask({ title: "Loose" });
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
      const unplacedBefore = placementOrder(before, unplaced);
      const predicted = groupParentPosition(
        checklistPosition(required(before, first)),
        plan,
        unplacedBefore,
        listOrder(before, null)
      );
      expect(parent.organizationSortKey).toBe(predicted.organizationSortKey);
      expect(parent.organizationSortKey).toBe(topOrganizationSortKey(listOrder(before, null)));
      // Both put the parent at the top of the unplaced tasks. v3 derives its key from the legacy
      // sort key; v4 uses `topPositionKey`, as the replica's create does.
      expect(comparePositionKeys(parent.positionKey, unplacedBefore[0]!.positionKey)).toBe(-1);
      expect(comparePositionKeys(predicted.positionKey, unplacedBefore[0]!.positionKey)).toBe(-1);
      expect(predicted.positionKey).toBe(topPositionKey(unplacedBefore));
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

    it("refuses a child, a checklist parent, and a recurring source with the same messages", async () => {
      const parent = await createTask({ title: "Parent" });
      const [child] = await addChildren(parent, ["Child"]);
      const other = await createTask({ title: "Other" });
      const repeats = await createTask({ title: "Repeats", plannedDate: day });
      await makeRecurring(repeats);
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

      for (const [id, expected] of [
        [child!, "nested-source"],
        [parent, "source-has-checklist"],
        [repeats, "recurring-source"]
      ] as const) {
        const violation = groupSourceViolation(checklistRuleTask(required(before, id)));
        expect(violation).toBe(expected);
        expect(await rejection(groupOf([id, other]))).toBe(CHECKLIST_RULE_MESSAGES[violation!]);
      }
    });

    it("refuses fewer than two sources, as the module does", async () => {
      const only = await createTask({ title: "Only" });
      const before = await pullAll();
      expect(() => planChecklistGroup([checklistRuleTask(required(before, only))])).toThrow(
        RangeError
      );
      const { advanced } = applications();
      await expect(
        advanced.application.groupTasksAsChecklistTasksV3(advanced.principal, {
          idempotencyKey: randomUUID(),
          parentTaskId: randomUUID(),
          title: "One",
          sourceTaskIds: [only],
          expectedVersions: { [only]: required(before, only).version }
        })
      ).rejects.toThrow();
      expect(required(await pullAll(), only).parentTaskId ?? null).toBeNull();
    });
  });

  describe("split duration (v1)", () => {
    it("copies the source's content and labels and starts it after the remaining time", async () => {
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
      const before = required(await pullAll(), source);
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

    it("refuses a missing duration, a completed task, a calendar event, and a child with the same messages", async () => {
      const noDuration = await createTask({ title: "No duration" });
      const done = await createTask({ title: "Done", plannedMinutes: 30 });
      await complete(done);
      const event = await createTask({ title: "Event", plannedDate: day, plannedMinutes: 30 });
      await harness.database
        .update(taskTable)
        .set({ originKind: "google_calendar", originUrl: "https://calendar.google.com/event" })
        .where(and(eq(taskTable.ownerId, ownerId), eq(taskTable.id, event)));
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
      expect(required(before, event).origin?.kind).toBe("google_calendar");
      const { advanced } = applications();
      for (const [id, expected] of [
        [noDuration, "split-without-duration"],
        [done, "split-completed"],
        [event, "split-calendar-event"],
        [child!, "split-checklist-task"]
      ] as const) {
        const violation = splitSourceViolation(checklistRuleTask(required(before, id)));
        expect(violation).toBe(expected);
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

    it("refuses an active series with the same message", async () => {
      const taskId = await createTask({ title: "Repeats", plannedDate: day, plannedMinutes: 60 });
      await makeRecurring(taskId, 60);
      const task = required(await pullAll(), taskId);
      const violation = splitSourceViolation(checklistRuleTask(task));
      expect(violation).toBe("split-recurring");
      const { advanced } = applications();
      expect(
        await rejection(
          advanced.application.splitTaskDuration(advanced.principal, {
            idempotencyKey: randomUUID(),
            sourceTaskId: taskId,
            createdTaskId: randomUUID(),
            expectedVersion: task.version,
            originalPlannedMinutes: 30,
            createdPlannedMinutes: 30
          })
        )
      ).toBe(CHECKLIST_RULE_MESSAGES[violation!]);
    });

    it("refuses a former occurrence of a stopped series, which the pull does not report", async () => {
      const taskId = await createTask({
        title: "Was recurring",
        plannedDate: day,
        plannedMinutes: 60
      });
      const series = await makeRecurring(taskId, 60);
      const { advanced } = applications();
      await advanced.application.applyRecurrence(advanced.principal, {
        seriesId: series.seriesId,
        command: { kind: "stop", expectedVersion: series.version, idempotencyKey: randomUUID() }
      });
      const task = required(await pullAll(), taskId);
      // The documented narrowing: the replica accepts, the server refuses, and Review shows it.
      expect(task.recurrenceStatus ?? null).toBeNull();
      expect(splitSourceViolation(checklistRuleTask(task))).toBeNull();
      expect(
        await rejection(
          advanced.application.splitTaskDuration(advanced.principal, {
            idempotencyKey: randomUUID(),
            sourceTaskId: taskId,
            createdTaskId: randomUUID(),
            expectedVersion: task.version,
            originalPlannedMinutes: 30,
            createdPlannedMinutes: 30
          })
        )
      ).toBe(CHECKLIST_RULE_MESSAGES["split-recurring"]);
    });

    describe("differs in v3", () => {
      it("v1 adds 0.5 to the source's sort keys; v2 places the copy directly after the source", async () => {
        const source = await createTask({
          title: "Long",
          listId: firstList,
          plannedDate: day,
          plannedMinutes: 90
        });
        const before = await pullAll();
        const sourceBefore = required(before, source);
        const createdId = randomUUID();
        const { advanced } = applications();
        await advanced.application.splitTaskDuration(advanced.principal, {
          idempotencyKey: randomUUID(),
          sourceTaskId: source,
          createdTaskId: createdId,
          expectedVersion: sourceBefore.version,
          originalPlannedMinutes: 60,
          createdPlannedMinutes: 30
        });
        const created = required(await pullAll(), createdId);
        const sourcePosition = checklistPosition(sourceBefore);
        expect(created.positionKey).toBe(
          positionKeyFromLegacySortKey(legacySortKeyOf(sourcePosition.positionKey) + 0.5)
        );
        expect(created.organizationSortKey).toBe(sourcePosition.organizationSortKey + 0.5);
        const predicted = splitCreatedPosition(
          sourcePosition,
          placementOrder(before, sourceBefore),
          listOrder(before, firstList)
        );
        expect(comparePositionKeys(sourcePosition.positionKey, predicted.positionKey)).toBe(-1);
        expect(predicted.organizationSortKey).toBeGreaterThan(sourcePosition.organizationSortKey);
      });

      it("a second v1 split of one source lands after the first copy; v2 stays adjacent", async () => {
        const source = await createTask({ title: "Long", plannedDate: day, plannedMinutes: 90 });
        await createTask({ title: "Next", plannedDate: day });
        const { advanced } = applications();
        const firstCopy = randomUUID();
        let sourceNow = required(await pullAll(), source);
        await advanced.application.splitTaskDuration(advanced.principal, {
          idempotencyKey: randomUUID(),
          sourceTaskId: source,
          createdTaskId: firstCopy,
          expectedVersion: sourceNow.version,
          originalPlannedMinutes: 60,
          createdPlannedMinutes: 30
        });
        const between = await pullAll();
        sourceNow = required(between, source);
        const secondCopy = randomUUID();
        await advanced.application.splitTaskDuration(advanced.principal, {
          idempotencyKey: randomUUID(),
          sourceTaskId: source,
          createdTaskId: secondCopy,
          expectedVersion: sourceNow.version,
          originalPlannedMinutes: 30,
          createdPlannedMinutes: 30
        });
        const order = group(await pullAll(), day);
        expect(order.indexOf(firstCopy)).toBe(order.indexOf(source) + 1);
        expect(order.indexOf(secondCopy)).toBe(order.indexOf(source) + 2);

        const predicted = splitCreatedPosition(
          checklistPosition(sourceNow),
          placementOrder(between, sourceNow),
          listOrder(between, null)
        );
        expect(comparePositionKeys(sourceNow.positionKey, predicted.positionKey)).toBe(-1);
        expect(
          comparePositionKeys(predicted.positionKey, required(between, firstCopy).positionKey)
        ).toBe(-1);
      });
    });
  });

  describe("checklist commands (v2)", () => {
    it("adds empty children in the parent's List at an anchor", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList, plannedDate: day });
      await addChildren(parentId, ["One", "Two"]);
      const before = required(await pullAll(), parentId);
      const current = rows(before);
      // v2 uses one ID for the item and its child; v3 takes both from the caller.
      const addedId = randomUUID();
      const addition = { itemId: addedId, taskId: addedId, title: "  Between  " };
      expect(checklistAddViolation(checklistRuleTask(before), current, [addition])).toBeNull();

      await applyChecklist(parentId, {
        kind: "add_many",
        expectedItemCount: current.length,
        items: [{ id: addedId, title: addition.title }],
        atIndex: 1
      });
      const after = await pullAll();
      const parent = required(after, parentId);
      const predicted = addChecklistItems(current, [addition], checklistAnchorAt(current, 1));
      expect(rows(parent)).toEqual(predicted);
      expect(predicted[1]!.title).toBe("Between");
      expect(parent.checklistProgress).toEqual(checklistProgressOf(predicted));
      const child = required(after, addedId);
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

    it("anchors next to legacy rows exactly as v2 indexes them", async () => {
      const parentId = await createTask({ title: "Parent" });
      const [a] = await addChildren(parentId, ["a"]);
      await insertLegacyRows(parentId, ["L1"], 0);

      // Add at the top of [L1, a] and past the end, which v2 clamps to an append.
      let current = rows(required(await pullAll(), parentId));
      const top = randomUUID();
      await applyChecklist(parentId, {
        kind: "add_many",
        expectedItemCount: current.length,
        items: [{ id: top, title: "top" }],
        atIndex: 0
      });
      let predicted = addChecklistItems(
        current,
        [{ itemId: top, taskId: top, title: "top" }],
        checklistAnchorAt(current, 0)
      );
      current = rows(required(await pullAll(), parentId));
      expect(current).toEqual(predicted);
      const end = randomUUID();
      await applyChecklist(parentId, {
        kind: "add_many",
        expectedItemCount: current.length,
        items: [{ id: end, title: "end" }],
        atIndex: 99
      });
      predicted = addChecklistItems(
        current,
        [{ itemId: end, taskId: end, title: "end" }],
        checklistAnchorAt(current, current.length)
      );
      current = rows(required(await pullAll(), parentId));
      expect(current).toEqual(predicted);
      expect(current.map(({ title }) => title)).toEqual(["top", "L1", "a", "end"]);

      // Reorder a in front of the legacy row.
      const moving = current.find(({ taskId }) => taskId === a)!;
      await applyChecklist(parentId, {
        kind: "reorder",
        itemId: moving.id,
        expectedVersion: moving.version,
        targetIndex: 1
      });
      const rest = current.filter(({ id }) => id !== moving.id);
      predicted = reorderChecklistItem(current, a!, checklistAnchorAt(rest, 1))!;
      current = rows(required(await pullAll(), parentId));
      expect(current).toEqual(predicted);
      expect(current.map(({ title }) => title)).toEqual(["top", "a", "L1", "end"]);

      // Remove a, now between a linked child and a legacy row, and restore it there.
      const removedItem = current.find(({ taskId }) => taskId === a)!;
      const removed = await applyChecklist(parentId, {
        kind: "delete",
        itemId: removedItem.id,
        expectedVersion: removedItem.version
      });
      const removal = removeChecklistItem(current, a!)!;
      expect(removal.anchor).toEqual(checklistAnchorAt(removal.items, 1));
      expect(rows(required(await pullAll(), parentId))).toEqual(removal.items);
      await applyChecklist(parentId, {
        kind: "restore",
        expectedItemCount: removal.items.length,
        undo: removed.undo
      });
      expect(rows(required(await pullAll(), parentId))).toEqual(
        restoreChecklistItem(removal.items, removal.removed, removal.anchor)
      );
    });

    it("advances a child's version when reordered to where it already is", async () => {
      const parentId = await createTask({ title: "Parent" });
      const [, second] = await addChildren(parentId, ["One", "Two", "Three"]);
      const current = rows(required(await pullAll(), parentId));
      const moving = current.find(({ taskId }) => taskId === second)!;
      await applyChecklist(parentId, {
        kind: "reorder",
        itemId: moving.id,
        expectedVersion: moving.version,
        targetIndex: 1
      });
      const rest = current.filter(({ id }) => id !== moving.id);
      const predicted = reorderChecklistItem(current, second!, checklistAnchorAt(rest, 1))!;
      expect(rows(required(await pullAll(), parentId))).toEqual(predicted);
      expect(predicted[1]).toEqual({ ...moving, version: moving.version + 1 });
    });

    it("refuses to nest a checklist with the same message", async () => {
      const parentId = await createTask({ title: "Parent" });
      const [child] = await addChildren(parentId, ["Child"]);
      const extra = randomUUID();
      const violation = checklistAddViolation(
        checklistRuleTask(required(await pullAll(), child!)),
        [],
        [{ itemId: extra, taskId: extra, title: "Grandchild" }]
      );
      expect(violation).toBe("nested-parent");
      expect(await rejection(addChildren(child!, ["Grandchild"]))).toBe(
        CHECKLIST_RULE_MESSAGES[violation!]
      );
    });

    it("refuses the 101st item with the same message", async () => {
      const parentId = await createTask({ title: "Parent" });
      await addChildren(
        parentId,
        Array.from({ length: 100 }, (_, index) => `Item ${index + 1}`)
      );
      const parent = required(await pullAll(), parentId);
      expect(rows(parent)).toHaveLength(100);
      const extra = randomUUID();
      const violation = checklistAddViolation(checklistRuleTask(parent), rows(parent), [
        { itemId: extra, taskId: extra, title: "One too many" }
      ]);
      expect(violation).toBe("item-limit");
      expect(await rejection(addChildren(parentId, ["One too many"]))).toBe(
        CHECKLIST_RULE_MESSAGES[violation!]
      );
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
      const restored = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
      expect(rows(required(afterRestore, parentId))).toEqual(restored);
      expect(restored[1]!.version).toBe(removedItem.version + 1);
      expect(required(afterRestore, second!).parentTaskId).toBe(parentId);
      // With the parent's List unchanged, v2 and v3 agree on the child's List.
      expect(required(afterRestore, second!).listId).toBe(
        checklistChildListId(checklistRuleTask(required(afterRestore, parentId)))
      );
    });

    describe("differs in v3", () => {
      it("v2 refuses a repeated item ID; v3 treats the same child under it as a replay", async () => {
        const parentId = await createTask({ title: "Parent" });
        const [child] = await addChildren(parentId, ["Child"]);
        const parent = required(await pullAll(), parentId);
        const replay = { itemId: child!, taskId: child!, title: "Child" };
        expect(checklistAddViolation(checklistRuleTask(parent), rows(parent), [replay])).toBeNull();
        expect(
          addChecklistItems(rows(parent), [replay], checklistAnchorAt(rows(parent), 0))
        ).toEqual(rows(parent));
        expect(
          checklistAddViolation(checklistRuleTask(parent), rows(parent), [
            { itemId: child!, taskId: randomUUID(), title: "Other" }
          ])
        ).toBe("item-id-in-use");
        expect(
          await rejection(
            applyChecklist(parentId, {
              kind: "add_many",
              expectedItemCount: 1,
              items: [{ id: child!, title: "Child" }]
            })
          )
        ).toBe(CHECKLIST_RULE_MESSAGES["item-id-in-use"]);
      });

      it("v2 adds children to a recurring parent; v3 refuses it as the amendment specifies", async () => {
        const parentId = await createTask({ title: "Repeats", plannedDate: day });
        await makeRecurring(parentId);
        const parent = required(await pullAll(), parentId);
        const extra = randomUUID();
        expect(
          checklistAddViolation(
            checklistRuleTask(parent),
            [],
            [{ itemId: extra, taskId: extra, title: "Child" }]
          )
        ).toBe("recurring-parent");
        await addChildren(parentId, ["Child"]);
        const after = required(await pullAll(), parentId);
        expect(rows(after).filter(({ taskId }) => taskId !== null)).toHaveLength(1);
      });

      it("v2 restores a child into the List it had; v3 moves it to its parent's current List", async () => {
        const parentId = await createTask({ title: "Parent", listId: firstList });
        const [, child] = await addChildren(parentId, ["One", "Two"]);
        const current = rows(required(await pullAll(), parentId));
        const row = current.find(({ taskId }) => taskId === child)!;
        const removed = await applyChecklist(parentId, {
          kind: "delete",
          itemId: row.id,
          expectedVersion: row.version
        });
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
        const parentNow = required(await pullAll(), parentId);
        await applyChecklist(parentId, {
          kind: "restore",
          expectedItemCount: rows(parentNow).length,
          undo: removed.undo
        });
        const after = await pullAll();
        const restoredChild = required(after, child!);
        expect(restoredChild.parentTaskId).toBe(parentId);
        expect(restoredChild.listId).toBe(firstList);
        expect(checklistChildListId(checklistRuleTask(required(after, parentId)))).toBe(secondList);
      });
    });
  });

  describe("List cascade", () => {
    async function assignParent(parentId: string, listId: string) {
      const before = await pullAll();
      const list = await createTaskListRepository(harness.database).getById(ownerId, listId);
      const { canonical } = applications();
      await canonical.application.assignOrganization(canonical.principal, {
        mutationId: randomUUID(),
        taskIds: [parentId],
        organization: { kind: "list", listId },
        expectedVersions: { [parentId]: required(before, parentId).version },
        expectedListVersion: list!.version
      });
      return before;
    }

    it("moves every child with its parent's List, in checklist order", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList });
      const children = await addChildren(parentId, ["One", "Two", "Three"]);
      const before = await assignParent(parentId, secondList);
      const cascaded = checklistListCascade(
        secondList,
        rows(required(before, parentId)).map(({ taskId }) =>
          checklistRuleTask(required(before, taskId!))
        )
      );
      const after = await pullAll();
      expect(required(after, parentId).listId).toBe(secondList);
      expect(cascaded.map(({ id, listId }) => ({ id, listId }))).toEqual(
        children.map((id) => ({ id, listId: required(after, id).listId }))
      );
      const keys = children.map((id) => checklistPosition(required(after, id)).organizationSortKey);
      expect(keys).toEqual([...keys].sort((left, right) => left - right));
    });

    it("reassigns children already in the List, which advances their versions", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList });
      const children = await addChildren(parentId, ["One", "Two"]);
      const before = await assignParent(parentId, firstList);
      const after = await pullAll();
      const cascaded = checklistListCascade(
        firstList,
        children.map((id) => checklistRuleTask(required(before, id)))
      );
      expect(cascaded.map(({ id }) => id)).toEqual(children);
      for (const id of children) {
        expect(required(after, id).listId).toBe(firstList);
        expect(required(after, id).version).toBeGreaterThan(required(before, id).version);
      }
    });

    it("refuses to move a child by itself with the same message", async () => {
      const parentId = await createTask({ title: "Parent", listId: firstList });
      const [child] = await addChildren(parentId, ["Child"]);
      const before = await pullAll();
      const violation = checklistChildListChangeViolation(
        checklistRuleTask(required(before, child!))
      );
      expect(violation).toBe("child-list-change");
      const list = await createTaskListRepository(harness.database).getById(ownerId, secondList);
      const { canonical } = applications();
      expect(
        await rejection(
          canonical.application.assignOrganization(canonical.principal, {
            mutationId: randomUUID(),
            taskIds: [child!],
            organization: { kind: "list", listId: secondList },
            expectedVersions: { [child!]: required(before, child!).version },
            expectedListVersion: list!.version
          })
        )
      ).toBe(CHECKLIST_RULE_MESSAGES[violation!]);
    });
  });
});
