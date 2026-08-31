import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createMutationReceiptRepository,
  createProfileRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  MutationReceiptConflictError,
  TaskConflictError,
  TaskNotFoundError
} from "../src";
import { tasks } from "../src/schema";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-000000000001";
const otherOwnerId = "10000000-0000-4000-8000-000000000002";
const legacyTaskId = "11111111-1111-4111-8111-111111111111";
const mutationId = "22222222-2222-4222-8222-222222222222";

let harness: PostgresTestHarness;

describePostgres("personal task system foundation with disposable PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: ownerId,
      now: new Date("2026-08-10T08:00:00.000Z")
    });
  });

  it("normalizes legacy Braindump rows and keeps organization independent from placement", async () => {
    await harness.queryRows(
      `insert into tasks (
         id, owner_id, title, planned_date, sort_key, created_at, updated_at
       ) values ($1, $2, 'Legacy planned task', '2026-08-10', 4096, now(), now())`,
      [legacyTaskId, ownerId]
    );
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);

    const legacy = await taskRepository.getById(ownerId, legacyTaskId);
    if (!legacy) throw new Error("Expected the legacy task to remain readable.");
    expect(legacy).toMatchObject({
      id: legacyTaskId,
      listId: null,
      organizationSortKey: 4096,
      plannedDate: "2026-08-10",
      version: 0
    });

    const planner = await taskRepository.getPlannerRange(ownerId, {
      startDate: "2026-08-10",
      days: 7
    });
    expect(planner.filter(({ id }) => id === legacyTaskId)).toHaveLength(1);

    const list = await listRepository.create(ownerId, { name: "Launch" });
    const [assignedLegacy] = await listRepository.assignTasks(
      ownerId,
      {
        taskIds: [legacyTaskId],
        listId: list.id
      },
      {
        expectedVersions: {
          [legacyTaskId]: legacy.version
        }
      }
    );
    expect(assignedLegacy).toMatchObject({
      id: legacyTaskId,
      listId: list.id,
      plannedDate: "2026-08-10",
      version: legacy.version + 1
    });
    const [materializedOrganization] = await harness.queryRows<{
      list_id: string | null;
      owner_id: string;
      task_id: string;
    }>(
      `select owner_id, task_id, list_id
         from task_organization
        where owner_id = $1 and task_id = $2`,
      [ownerId, legacyTaskId]
    );
    expect(materializedOrganization).toEqual({
      owner_id: ownerId,
      task_id: legacyTaskId,
      list_id: list.id
    });
    expect(
      (
        await taskRepository.getPlannerRange(ownerId, {
          startDate: "2026-08-10",
          days: 7
        })
      ).filter(({ id }) => id === legacyTaskId)
    ).toHaveLength(1);

    const assignedUnscheduled = await taskRepository.create(ownerId, {
      title: "Assigned, not planned",
      plannedDate: null
    });
    const assigned = await listRepository.assignTasks(
      ownerId,
      {
        taskIds: [assignedUnscheduled.id],
        listId: list.id
      },
      {
        expectedVersions: {
          [assignedUnscheduled.id]: assignedUnscheduled.version
        }
      }
    );
    expect(assigned[0]).toMatchObject({
      listId: list.id,
      plannedDate: null
    });

    const afterAssignment = await taskRepository.getPlannerRange(ownerId, {
      startDate: "2026-08-10",
      days: 7
    });
    expect(afterAssignment.map(({ id }) => id)).not.toContain(assignedUnscheduled.id);
    const assignedListTasks = await listRepository.getTasks(ownerId, list.id);
    expect(assignedListTasks.find(({ id }) => id === assignedUnscheduled.id)).toMatchObject({
      id: assignedUnscheduled.id,
      plannedDate: null,
      listId: list.id
    });
  });

  it("sets and clears due data without changing placement or List membership", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Launch" });
    const created = await taskRepository.create(ownerId, {
      title: "Ship",
      plannedDate: "2026-08-10"
    });
    const [assigned] = await listRepository.assignTasks(
      ownerId,
      { taskIds: [created.id], listId: list.id },
      { expectedVersions: { [created.id]: created.version } }
    );

    const due = await taskRepository.setDue(
      ownerId,
      created.id,
      {
        dueDate: "2026-08-12",
        dueTime: "09:30"
      },
      { expectedVersion: assigned?.version }
    );
    expect(due).toMatchObject({
      plannedDate: "2026-08-10",
      listId: list.id,
      dueDate: "2026-08-12",
      dueTime: "09:30"
    });

    const cleared = await taskRepository.clearDue(ownerId, created.id, {
      expectedVersion: due.version
    });
    expect(cleared).toMatchObject({
      plannedDate: "2026-08-10",
      listId: list.id,
      dueDate: null,
      dueTime: null,
      version: due.version + 1
    });
    await expect(
      taskRepository.setCompletion(
        ownerId,
        created.id,
        true,
        new Date("2026-08-10T10:00:00.000Z"),
        { expectedVersion: due.version }
      )
    ).rejects.toMatchObject({
      currentVersion: cleared.version,
      expectedVersion: due.version
    });
  });

  it("keeps unplaced checklist tasks inline and admits them after explicit planning", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const checklistRepository = createTaskChecklistRepository(harness.database);
    const parent = await taskRepository.create(ownerId, {
      title: "Prepare launch",
      plannedDate: null
    });
    const child = await taskRepository.create(ownerId, {
      title: "Draft announcement",
      plannedDate: null
    });
    await checklistRepository.replace(ownerId, parent.id, {
      expectedTaskVersion: parent.version,
      expectedItemVersions: {},
      items: [
        {
          id: child.id,
          linkedTaskId: child.id,
          title: child.title,
          completed: false,
          version: 1
        }
      ]
    });

    expect(
      (
        await taskRepository.getPlannerRange(ownerId, {
          startDate: "2026-08-10",
          days: 7
        })
      ).map(({ id }) => id)
    ).toEqual([parent.id]);
    expect(
      (
        await taskRepository.queryLibraryPage(ownerId, {
          view: "all",
          query: "Draft announcement",
          labelMatch: "any",
          sort: "default",
          today: "2026-08-10",
          limit: 50
        })
      ).tasks.map(({ id }) => id)
    ).toEqual([parent.id]);

    await taskRepository.move(
      ownerId,
      child.id,
      { plannedDate: "2026-08-11", backlogWeekStart: null },
      { expectedVersion: child.version }
    );
    expect(
      (
        await taskRepository.getPlannerRange(ownerId, {
          startDate: "2026-08-10",
          days: 7
        })
      ).map(({ id }) => id)
    ).toEqual(expect.arrayContaining([parent.id, child.id]));
  });

  it("atomically promotes the complete legacy checklist set to inherited child tasks", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const checklistRepository = createTaskChecklistRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Launch" });
    const parent = await taskRepository.create(ownerId, {
      title: "Prepare launch",
      plannedDate: null
    });
    const [assignedParent] = await listRepository.assignTasks(
      ownerId,
      { taskIds: [parent.id], listId: list.id },
      { expectedVersions: { [parent.id]: parent.version } }
    );
    const firstItemId = "30000000-0000-4000-8000-000000000001";
    const secondItemId = "30000000-0000-4000-8000-000000000002";
    const firstChildId = "40000000-0000-4000-8000-000000000001";
    const secondChildId = "40000000-0000-4000-8000-000000000002";
    const legacy = await checklistRepository.replace(ownerId, parent.id, {
      expectedTaskVersion: assignedParent!.version,
      expectedItemVersions: {},
      items: [
        {
          id: firstItemId,
          linkedTaskId: null,
          title: "Draft announcement",
          completed: true,
          version: 1
        },
        {
          id: secondItemId,
          linkedTaskId: null,
          title: "Share announcement",
          completed: false,
          version: 1
        }
      ]
    });

    const promoted = await taskRepository.promoteLegacyChecklistItems(ownerId, parent.id, {
      expectedTaskVersion: legacy.taskVersion,
      expectedLegacyItemCount: 2,
      items: [
        { itemId: firstItemId, expectedVersion: 1, taskId: firstChildId },
        { itemId: secondItemId, expectedVersion: 1, taskId: secondChildId }
      ]
    });

    expect(promoted.items).toEqual([
      expect.objectContaining({
        id: firstItemId,
        linkedTaskId: firstChildId,
        title: "Draft announcement",
        completed: true,
        version: 2
      }),
      expect.objectContaining({
        id: secondItemId,
        linkedTaskId: secondChildId,
        title: "Share announcement",
        completed: false,
        version: 2
      })
    ]);
    await expect(taskRepository.getById(ownerId, firstChildId)).resolves.toMatchObject({
      listId: list.id,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: expect.any(Date)
    });
    await expect(taskRepository.getById(ownerId, secondChildId)).resolves.toMatchObject({
      listId: list.id,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null
    });
    expect(
      (
        await taskRepository.queryLibraryPage(ownerId, {
          view: "all",
          query: "",
          labelMatch: "any",
          sort: "default",
          today: "2026-08-10",
          limit: 50
        })
      ).tasks.map(({ id }) => id)
    ).toEqual([parent.id]);
  });

  it("rolls completion back when its transactional follow-up fails", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const created = await taskRepository.create(ownerId, {
      title: "Complete atomically",
      plannedDate: "2026-08-10"
    });

    await expect(
      taskRepository.setCompletion(
        ownerId,
        created.id,
        true,
        new Date("2026-08-10T10:00:00.000Z"),
        { expectedVersion: created.version },
        async () => {
          throw new Error("reminder cancellation failed");
        }
      )
    ).rejects.toThrow("reminder cancellation failed");

    await expect(taskRepository.getById(ownerId, created.id)).resolves.toMatchObject({
      completedAt: null,
      version: created.version
    });
  });

  it("rolls Trash back when its transactional follow-up fails", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const created = await taskRepository.create(ownerId, {
      title: "Trash atomically",
      plannedDate: "2026-08-10"
    });

    await expect(
      taskRepository.trash(ownerId, created.id, { expectedVersion: created.version }, async () => {
        throw new Error("reminder cancellation failed");
      })
    ).rejects.toThrow("reminder cancellation failed");

    await expect(taskRepository.getById(ownerId, created.id)).resolves.toMatchObject({
      id: created.id,
      version: created.version
    });
    await expect(taskRepository.getTrash(ownerId)).resolves.toEqual([]);
  });

  it("creates Quick Add organization, placement, and due metadata atomically", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Launch" });

    const task = await taskRepository.createWithTaskSystemMetadata(ownerId, {
      title: "Atomic Quick Add",
      notes: "Preserve every axis",
      plannedMinutes: 30,
      priority: "high",
      listId: list.id,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: "09:30"
    });
    expect(task).toMatchObject({
      title: "Atomic Quick Add",
      listId: list.id,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: "09:30",
      version: 1
    });

    const archived = await listRepository.archive(ownerId, list.id, {
      expectedVersion: list.version
    });
    await expect(
      taskRepository.createWithTaskSystemMetadata(ownerId, {
        title: "Must roll back",
        priority: "none",
        listId: archived.id,
        plannedDate: null,
        backlogWeekStart: null,
        dueDate: null,
        dueTime: null
      })
    ).rejects.toThrow("selected List is unavailable");
    const [count] = await harness.queryRows<{ count: number }>(
      "select count(*)::integer as count from tasks where owner_id = $1",
      [ownerId]
    );
    expect(count?.count).toBe(1);
  });

  it("prepends newly created tasks in both Planner and List order", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Capture order" });
    const placement = {
      listId: list.id,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: null,
      dueTime: null
    };

    const first = await taskRepository.createWithTaskSystemMetadata(ownerId, {
      title: "First capture",
      priority: "none",
      ...placement
    });
    const newest = await taskRepository.createWithTaskSystemMetadata(ownerId, {
      title: "Newest capture",
      priority: "none",
      ...placement
    });

    const planner = await taskRepository.getPlannerRange(ownerId, {
      startDate: "2026-08-10",
      days: 1
    });
    expect(planner.map(({ id }) => id)).toEqual([newest.id, first.id]);
    expect((await listRepository.getTasks(ownerId, list.id)).map(({ id }) => id)).toEqual([
      newest.id,
      first.id
    ]);
    expect(newest.sortKey).toBeLessThan(first.sortKey);
    expect(newest.organizationSortKey).toBeLessThan(first.organizationSortKey);
  });

  it("hides Trash from normal operations, restores in place, and permanently deletes only Trash", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const created = await taskRepository.create(ownerId, {
      title: "Recoverable",
      plannedDate: "2026-08-10"
    });
    const trashed = await taskRepository.trash(ownerId, created.id, {
      expectedVersion: created.version
    });

    expect(trashed).toMatchObject({
      id: created.id,
      plannedDate: created.plannedDate,
      organizationSortKey: created.organizationSortKey,
      version: created.version + 1,
      deletedAt: expect.any(Date)
    });
    await expect(taskRepository.getById(ownerId, created.id)).resolves.toBeNull();
    expect((await taskRepository.getTrash(ownerId))[0]).toMatchObject({
      id: created.id
    });
    await expect(
      taskRepository.update(ownerId, created.id, { title: "Hidden edit" })
    ).rejects.toBeInstanceOf(TaskNotFoundError);

    const restored = await taskRepository.restore(ownerId, created.id, {
      expectedVersion: trashed.version
    });
    expect(restored).toMatchObject({
      id: created.id,
      title: created.title,
      plannedDate: created.plannedDate,
      organizationSortKey: created.organizationSortKey,
      version: trashed.version + 1
    });

    const trashedAgain = await taskRepository.trash(ownerId, created.id, {
      expectedVersion: restored.version
    });
    await taskRepository.permanentlyDelete(ownerId, created.id, {
      expectedVersion: trashedAgain.version
    });
    await expect(taskRepository.getTrash(ownerId)).resolves.toEqual([]);
  });

  it("requires confirmation before removing a nonempty List and unassigns trashed tasks", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Temporary" });
    const task = await taskRepository.create(ownerId, {
      title: "Preserve me",
      backlogWeekStart: "2026-08-10"
    });
    const [assigned] = await listRepository.assignTasks(
      ownerId,
      { taskIds: [task.id], listId: list.id },
      { expectedVersions: { [task.id]: task.version } }
    );
    const trashed = await taskRepository.trash(ownerId, task.id, {
      expectedVersion: assigned?.version
    });

    await expect(listRepository.remove(ownerId, list.id)).rejects.toMatchObject({
      taskCount: 1
    });
    await expect(
      listRepository.remove(ownerId, list.id, {
        unassignTasks: true,
        expectedVersion: list.version
      })
    ).resolves.toEqual({ unassignedTaskCount: 1 });

    const trashRows = await taskRepository.getTrash(ownerId);
    expect(trashRows[0]).toMatchObject({
      id: task.id,
      listId: null,
      backlogWeekStart: "2026-08-10",
      version: (trashed?.version ?? 0) + 1
    });
    const restored = await taskRepository.restore(ownerId, task.id, {
      expectedVersion: trashRows[0]?.version
    });
    expect(restored).toMatchObject({
      listId: null,
      backlogWeekStart: "2026-08-10"
    });
  });

  it("recreates an empty removed List with the same identity and order idempotently", async () => {
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, {
      name: "Stable saved-view target",
      icon: "briefcase",
      sortKey: 4096
    });
    expect(list.icon).toBe("briefcase");
    const updated = await listRepository.rename(
      ownerId,
      list.id,
      { name: "Stable target", icon: "book-open" },
      { expectedVersion: list.version }
    );
    expect(updated).toMatchObject({
      name: "Stable target",
      icon: "book-open",
      version: list.version + 1
    });
    await expect(
      listRepository.remove(ownerId, list.id, {
        expectedVersion: updated.version
      })
    ).resolves.toEqual({ unassignedTaskCount: 0 });

    const restored = await listRepository.create(ownerId, {
      id: list.id,
      name: updated.name,
      icon: "book-open",
      sortKey: list.sortKey
    });
    const replayed = await listRepository.create(ownerId, {
      id: list.id,
      name: updated.name,
      icon: "book-open",
      sortKey: list.sortKey
    });

    expect(restored).toMatchObject({
      id: list.id,
      name: updated.name,
      icon: "book-open",
      sortKey: list.sortKey,
      version: 1
    });
    expect(replayed).toEqual(restored);
    await expect(listRepository.list(ownerId)).resolves.toHaveLength(1);
  });

  it("filters and paginates a large task library inside PostgreSQL within the regression budget", async () => {
    await harness.queryRows(
      `insert into tasks (
         owner_id, title, notes, priority, created_at, updated_at
       )
       select
         $1,
         'Synthetic task ' || item,
         case when item % 3 = 0 then 'needle' else 'other' end,
         (case when item % 2 = 0 then 'high' else 'none' end)::task_priority,
         '2026-08-10T08:00:00.000Z'::timestamptz + item * interval '1 second',
         '2026-08-10T08:00:00.000Z'::timestamptz + item * interval '1 second'
       from generate_series(1, 20000) as item`,
      [ownerId]
    );
    await harness.queryRows("analyze tasks");
    const taskRepository = createTaskRepository(harness.database);
    const startedAt = performance.now();
    const first = await taskRepository.queryLibraryPage(ownerId, {
      view: "all",
      query: "needle",
      priority: "high",
      labelMatch: "any",
      sort: "created_desc",
      today: "2026-08-10",
      limit: 25
    });
    const firstPageDurationMs = performance.now() - startedAt;

    expect(first.tasks).toHaveLength(25);
    expect(first.total).toBe(3333);
    expect(first.nextOffset).toBe(25);
    expect(firstPageDurationMs).toBeLessThan(1500);

    const last = first.tasks.at(-1)!;
    const second = await taskRepository.queryLibraryPage(ownerId, {
      view: "all",
      query: "needle",
      priority: "high",
      labelMatch: "any",
      sort: "created_desc",
      today: "2026-08-10",
      limit: 25,
      cursor: {
        offset: first.nextOffset!,
        taskId: last.id,
        version: last.version
      }
    });
    expect(second.tasks).toHaveLength(25);
    expect(second.tasks.map(({ id }) => id)).not.toContain(last.id);
    expect(second.total).toBe(3333);
  }, 20_000);

  it("searches List, label, and checklist metadata without crossing the owner boundary", async () => {
    await harness.seedAuthUsers([otherOwnerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: otherOwnerId,
      now: new Date("2026-08-10T08:00:00.000Z")
    });
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const labelRepository = createTaskLabelRepository(harness.database);
    const checklistRepository = createTaskChecklistRepository(harness.database);

    const listTask = await taskRepository.create(ownerId, {
      title: "Prepare the announcement",
      plannedDate: null
    });
    const list = await listRepository.create(ownerId, { name: "Release signal List" });
    await listRepository.assignTasks(
      ownerId,
      { taskIds: [listTask.id], listId: list.id },
      { expectedVersions: { [listTask.id]: listTask.version } }
    );

    const labelTask = await taskRepository.create(ownerId, {
      title: "Coordinate reviewers",
      plannedDate: null
    });
    const label = await labelRepository.create(ownerId, {
      id: "65000000-0000-4000-8000-000000000047",
      name: "Release signal label",
      expectedCount: 0
    });
    await labelRepository.setTaskLabels(ownerId, labelTask.id, {
      expectedTaskVersion: labelTask.version,
      labelIds: [label.id]
    });

    const checklistTask = await taskRepository.create(ownerId, {
      title: "Complete launch preparation",
      plannedDate: null
    });
    await checklistRepository.replace(ownerId, checklistTask.id, {
      expectedTaskVersion: checklistTask.version,
      expectedItemVersions: {},
      items: [
        {
          id: "66000000-0000-4000-8000-000000000047",
          linkedTaskId: null,
          title: "Release signal checklist",
          completed: false,
          version: 1
        }
      ]
    });

    await taskRepository.create(otherOwnerId, {
      title: "Release signal from another owner",
      plannedDate: null
    });

    const result = await taskRepository.queryLibraryPage(ownerId, {
      view: "all",
      query: "release signal",
      labelMatch: "any",
      sort: "title_asc",
      today: "2026-08-10",
      limit: 50
    });

    expect(result.total).toBe(3);
    expect(new Set(result.tasks.map(({ id }) => id))).toEqual(
      new Set([listTask.id, labelTask.id, checklistTask.id])
    );
    expect(result.tasks.every(({ ownerId: taskOwnerId }) => taskOwnerId === ownerId)).toBe(true);
  });

  it("pages a dense owner-scoped Braindump range inside PostgreSQL with a stable checkpoint", async () => {
    await harness.seedAuthUsers([otherOwnerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: otherOwnerId,
      now: new Date("2026-08-10T08:00:00.000Z")
    });
    await harness.queryRows(
      `insert into tasks (
         owner_id, title, sort_key, completed_at, created_at, updated_at
       )
       select
         $1,
         'Dense Braindump task ' || item,
         item,
         case
           when item % 5 = 0
             then '2026-08-10T09:00:00.000Z'::timestamptz + item * interval '1 second'
           else null
         end,
         '2026-08-10T08:00:00.000Z'::timestamptz + item * interval '1 second',
         '2026-08-10T08:00:00.000Z'::timestamptz + item * interval '1 second'
       from generate_series(1, 600) as item`,
      [ownerId]
    );
    await harness.queryRows(
      `insert into tasks (owner_id, title, sort_key, created_at, updated_at)
       values ($1, 'Other owner Braindump task', 0, now(), now())`,
      [otherOwnerId]
    );
    const taskRepository = createTaskRepository(harness.database);
    const first = await taskRepository.getPlannerRangePage(ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 25
    });

    expect(first.tasks).toHaveLength(25);
    expect(first.tasks[0]?.title).toBe("Dense Braindump task 1");
    expect(first.tasks.some(({ completedAt }) => completedAt !== null)).toBe(true);
    expect(first.tasks.every(({ ownerId: taskOwnerId }) => taskOwnerId === ownerId)).toBe(true);
    expect(first.nextCursor).toMatchObject({ offset: 25 });

    const activeOnly = await taskRepository.getPlannerRangePage(ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 25,
      excludeCompletedBraindump: true
    });
    expect(activeOnly.tasks).toHaveLength(25);
    expect(activeOnly.tasks.every(({ completedAt }) => completedAt === null)).toBe(true);

    const second = await taskRepository.getPlannerRangePage(ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 25,
      cursor: first.nextCursor!
    });
    expect(second.tasks).toHaveLength(25);
    expect(second.tasks[0]?.title).toBe("Dense Braindump task 26");
    const firstIds = new Set(first.tasks.map(({ id }) => id));
    expect(second.tasks.some(({ id }) => firstIds.has(id))).toBe(false);

    await harness.queryRows(
      `update tasks
       set version = coalesce(version, 0) + 1
       where owner_id = $1 and id = $2`,
      [ownerId, first.nextCursor!.taskId]
    );
    await expect(
      taskRepository.getPlannerRangePage(ownerId, {
        startDate: "2026-08-10",
        days: 7,
        limit: 25,
        cursor: first.nextCursor!
      })
    ).rejects.toBeInstanceOf(TaskConflictError);
  });

  it("defers only completed tasks whose sole planner projection is Braindump", async () => {
    await harness.queryRows(
      `insert into tasks (
         owner_id, title, sort_key, planned_date, completed_at, created_at, updated_at
       ) values
         ($1, 'Completed Braindump only', 1, null, now(), now(), now()),
         ($1, 'Completed visible day', 2, '2026-08-12', now(), now(), now()),
         ($1, 'Active Braindump', 3, null, null, now(), now())`,
      [ownerId]
    );
    const page = await createTaskRepository(harness.database).getPlannerRangePage(ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 25,
      excludeCompletedBraindump: true
    });

    expect(page.tasks.map(({ title }) => title)).toEqual([
      "Completed visible day",
      "Active Braindump"
    ]);
  });

  it("executes saved-view List, date, multi-priority, and completion predicates in PostgreSQL", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Launch" });
    const matching = await taskRepository.createWithTaskSystemMetadata(ownerId, {
      title: "Completed launch",
      priority: "high",
      listId: list.id,
      plannedDate: "2026-08-06",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: null
    });
    await taskRepository.setCompletion(
      ownerId,
      matching.id,
      true,
      new Date("2026-08-10T10:00:00.000Z"),
      { expectedVersion: matching.version }
    );
    await taskRepository.createWithTaskSystemMetadata(ownerId, {
      title: "Active launch",
      priority: "medium",
      listId: list.id,
      plannedDate: "2026-08-06",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: null
    });

    const allBase = await taskRepository.queryLibraryPage(ownerId, {
      view: "all",
      query: "",
      listIds: [list.id],
      priorities: ["medium", "high"],
      plannedDateFilter: {
        operator: "between",
        date: "2026-08-05",
        through: "2026-08-09"
      },
      dueDateFilter: { operator: "after", date: "2026-08-10" },
      completion: "completed",
      labelMatch: "any",
      sort: "completed_desc",
      today: "2026-08-10",
      limit: 50
    });
    expect(allBase.tasks.map(({ id }) => id)).toEqual([matching.id]);

    const completedBase = await taskRepository.queryLibraryPage(ownerId, {
      view: "completed",
      query: "",
      listIds: [list.id],
      plannedDateFilter: { operator: "on", date: "2026-08-06" },
      completion: "completed",
      labelMatch: "any",
      sort: "completed_desc",
      today: "2026-08-10",
      limit: 50
    });
    expect(completedBase.tasks.map(({ id }) => id)).toEqual([matching.id]);
  });

  it("returns active and completed tasks for an unrestricted label view", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const labelRepository = createTaskLabelRepository(harness.database);
    const active = await taskRepository.create(ownerId, { title: "Active labelled task" });
    const completed = await taskRepository.create(ownerId, { title: "Completed labelled task" });
    const label = await labelRepository.create(ownerId, {
      id: "65000000-0000-4000-8000-000000000001",
      name: "Lifecycle review",
      expectedCount: 0
    });
    await labelRepository.setTaskLabels(ownerId, active.id, {
      expectedTaskVersion: active.version,
      labelIds: [label.id]
    });
    const completedAssignment = await labelRepository.setTaskLabels(ownerId, completed.id, {
      expectedTaskVersion: completed.version,
      labelIds: [label.id]
    });
    await taskRepository.setCompletion(
      ownerId,
      completed.id,
      true,
      new Date("2026-08-10T10:00:00.000Z"),
      { expectedVersion: completedAssignment.taskVersion }
    );
    const query = (completion?: "active" | "completed") => ({
      view: "all" as const,
      query: "",
      labelIds: [label.id],
      labelMatch: "any" as const,
      sort: "default" as const,
      today: "2026-08-10",
      limit: 50,
      ...(completion ? { completion } : {})
    });

    const unrestricted = await taskRepository.queryLibraryPage(ownerId, query());
    expect(new Set(unrestricted.tasks.map(({ id }) => id))).toEqual(
      new Set([active.id, completed.id])
    );
    await expect(taskRepository.queryLibraryPage(ownerId, query("active"))).resolves.toMatchObject({
      tasks: [expect.objectContaining({ id: active.id })]
    });
    await expect(
      taskRepository.queryLibraryPage(ownerId, query("completed"))
    ).resolves.toMatchObject({
      tasks: [expect.objectContaining({ id: completed.id })]
    });
  });

  it("replays matching mutation receipts and rejects mutation ID reuse", async () => {
    const receipts = createMutationReceiptRepository(harness.database);
    let executions = 0;
    const input = {
      mutationId,
      operation: "tasks.create",
      requestHash: "a".repeat(64)
    };
    const execute = () =>
      receipts.executeOnce(ownerId, input, async (transaction) => {
        executions += 1;
        const [created] = await transaction
          .insert(tasks)
          .values({
            ownerId,
            title: "Idempotent create",
            version: 1
          })
          .returning({ id: tasks.id, version: tasks.version });
        if (!created || created.version === null) {
          throw new Error("The idempotent task was not created.");
        }
        return {
          resources: [{ id: created.id, version: created.version }]
        };
      });

    const first = await execute();
    const replay = await execute();
    expect(first.replayed).toBe(false);
    expect(replay).toEqual({
      replayed: true,
      result: first.result
    });
    expect(executions).toBe(1);
    await expect(
      receipts.executeOnce(ownerId, { ...input, requestHash: "b".repeat(64) }, async () => ({
        resources: []
      }))
    ).rejects.toBeInstanceOf(MutationReceiptConflictError);
  });

  it("persists weekly review completion per account across repository instances", async () => {
    await harness.seedAuthUsers([otherOwnerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: otherOwnerId,
      now: new Date("2026-08-10T08:00:00.000Z")
    });
    const firstDevice = createProfileRepository(harness.database);
    const secondDevice = createProfileRepository(harness.database);

    await expect(firstDevice.getWeeklyReviewCompletion(ownerId)).resolves.toBeNull();
    await expect(firstDevice.completeWeeklyReview(ownerId, "2026-08-10")).resolves.toBe(
      "2026-08-10"
    );
    await expect(secondDevice.getWeeklyReviewCompletion(ownerId)).resolves.toBe("2026-08-10");
    await expect(secondDevice.getWeeklyReviewCompletion(otherOwnerId)).resolves.toBeNull();
    await expect(secondDevice.completeWeeklyReview(ownerId, "2026-08-10")).resolves.toBe(
      "2026-08-10"
    );
  });

  it("persists one atomic Planner quick-links snapshot per owner", async () => {
    await harness.seedAuthUsers([otherOwnerId]);
    await createProfileRepository(harness.database).ensureWithTrial({
      userId: otherOwnerId,
      now: new Date("2026-08-10T08:00:00.000Z")
    });
    const firstDevice = createProfileRepository(harness.database);
    const secondDevice = createProfileRepository(harness.database);
    const firstPreference = {
      version: 1,
      items: [{ id: "smart:today", dividerAbove: false, displayEmptyDays: false }],
      visible: true
    };
    const losingInitializer = {
      version: 1,
      items: [{ id: "priority:high", dividerAbove: true, displayEmptyDays: true }],
      visible: false
    };

    await expect(firstDevice.getPlannerQuickLinks(ownerId)).resolves.toBeNull();
    await expect(
      firstDevice.updatePlannerQuickLinks(ownerId, firstPreference, { initializeOnly: true })
    ).resolves.toEqual(firstPreference);
    await expect(
      secondDevice.updatePlannerQuickLinks(ownerId, losingInitializer, { initializeOnly: true })
    ).resolves.toEqual(firstPreference);
    await expect(secondDevice.getPlannerQuickLinks(ownerId)).resolves.toEqual(firstPreference);
    await expect(secondDevice.getPlannerQuickLinks(otherOwnerId)).resolves.toBeNull();
  });

  it("rollover excludes Trash, bumps active versions, and account deletion cascades", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const profileRepository = createProfileRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Launch" });
    const existingToday = await taskRepository.create(ownerId, {
      title: "Existing today",
      plannedDate: "2026-08-10"
    });
    const active = await taskRepository.create(ownerId, {
      title: "Active overdue",
      plannedDate: "2026-08-08",
      plannedStartMinutes: 600
    });
    const hidden = await taskRepository.create(ownerId, {
      title: "Hidden overdue",
      plannedDate: "2026-08-08"
    });
    await listRepository.assignTasks(ownerId, {
      taskIds: [active.id],
      listId: list.id
    });
    const trashed = await taskRepository.trash(ownerId, hidden.id);

    await expect(
      profileRepository.rolloverIncompleteTasks(
        ownerId,
        "2026-08-10",
        new Date("2026-08-10T08:30:00.000Z")
      )
    ).resolves.toBe(1);
    expect(await taskRepository.getById(ownerId, active.id)).toMatchObject({
      plannedDate: "2026-08-10",
      plannedStartMinutes: null,
      listId: list.id,
      version: active.version + 2
    });
    expect(
      (await taskRepository.getPlannerRange(ownerId, { startDate: "2026-08-10", days: 1 })).map(
        ({ id }) => id
      )
    ).toEqual([active.id, existingToday.id]);
    expect((await taskRepository.getTrash(ownerId))[0]).toMatchObject({
      id: hidden.id,
      plannedDate: "2026-08-08",
      version: trashed.version
    });

    await harness.queryRows(`delete from neon_auth."user" where id = $1`, [ownerId]);
    const [counts] = await harness.queryRows<{
      lists: number;
      organizations: number;
      tasks: number;
      trash: number;
    }>(`select
      (select count(*)::integer from tasks) as tasks,
      (select count(*)::integer from task_lists) as lists,
      (select count(*)::integer from task_organization) as organizations,
      (select count(*)::integer from task_trash) as trash`);
    expect(counts).toEqual({
      lists: 0,
      organizations: 0,
      tasks: 0,
      trash: 0
    });
  });

  it("nests Lists, persists sibling order, and promotes children on delete", async () => {
    const listRepository = createTaskListRepository(harness.database);
    const work = await listRepository.create(ownerId, { name: "Work" });
    const clients = await listRepository.create(ownerId, {
      name: "Clients",
      parentListId: work.id
    });
    const admin = await listRepository.create(ownerId, {
      name: "Admin",
      parentListId: work.id
    });
    const home = await listRepository.create(ownerId, { name: "Home" });

    expect(clients.parentListId).toBe(work.id);
    expect(admin.parentListId).toBe(work.id);
    expect(home.parentListId).toBeNull();
    expect(admin.sortKey).toBeGreaterThan(clients.sortKey);

    const reordered = await listRepository.reorder(
      ownerId,
      {
        listIds: [work.id, admin.id, clients.id, home.id],
        parentByListId: {
          [work.id]: null,
          [admin.id]: work.id,
          [clients.id]: work.id,
          [home.id]: null
        }
      },
      {
        expectedVersions: {
          [work.id]: work.version,
          [admin.id]: admin.version,
          [clients.id]: clients.version,
          [home.id]: home.version
        }
      }
    );
    const byName = Object.fromEntries(reordered.map((list) => [list.name, list]));
    expect(byName.Admin?.sortKey).toBeLessThan(byName.Clients?.sortKey ?? 0);

    await expect(
      listRepository.rename(
        ownerId,
        work.id,
        { name: "Work", parentListId: clients.id },
        { expectedVersion: byName.Work?.version }
      )
    ).rejects.toMatchObject({ name: "TaskListConflictError" });

    await listRepository.remove(ownerId, work.id, {
      expectedVersion: byName.Work?.version,
      unassignTasks: false
    });
    const remaining = await listRepository.list(ownerId);
    expect(remaining.map(({ name, parentListId }) => [name, parentListId])).toEqual([
      ["Admin", null],
      ["Clients", null],
      ["Home", null]
    ]);
  });
});
