import { createECDH } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  AdvancedMutationReplayConflictError,
  createAdvancedMutationReceiptRepository,
  createProfileRepository,
  createPushSubscriptionRepository,
  createReminderPushDeliveryRepository,
  createTaskChecklistRepository,
  createTaskImportRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRecurrenceRepository,
  createTaskReminderRepository,
  createTaskRepository,
  createTaskSavedViewRepository,
  createTaskStatusRepository,
  createTaskWorkSessionRepository,
  PushSubscriptionOwnershipConflictError,
  TaskListConflictError,
  TaskVersionConflictError,
  type PushSubscription,
  type ReconcileReadOnlyReminder
} from "../src";
import {
  advancedMutationReceipts,
  taskLabelAssignments,
  taskOrganization,
  taskReminders,
  tasks
} from "../src/schema";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-000000000001";
const otherOwnerId = "10000000-0000-4000-8000-000000000002";
const seriesId = "20000000-0000-4000-8000-000000000001";
const nextTaskId = "30000000-0000-4000-8000-000000000001";

let harness: PostgresTestHarness;

const reconcileReadOnlyReminder: ReconcileReadOnlyReminder = (reminder, now) => {
  const version = reminder.version + 1;
  const expired = reminder.resolvedAt <= now;
  return {
    id: reminder.id,
    taskId: reminder.taskId,
    version,
    scheduleVersion: version,
    localDate: reminder.localDate,
    localTime: reminder.localTime,
    timezone: reminder.timezone,
    resolvedAt: reminder.resolvedAt,
    resolution: reminder.resolution,
    status: expired ? "cancelled" : "scheduled",
    deliveryKey: `${reminder.id}:v${version}`,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: expired ? "expired" : null
  };
};

const recurrenceTemplate = {
  title: "Review roadmap",
  notes: null,
  plannedMinutes: 30,
  priority: "high" as const,
  organization: { kind: "braindump" as const },
  labelIds: [],
  checklistTitles: ["Read notes"],
  reminder: {
    dayOffsetFromAnchor: 0,
    localTime: "09:30"
  }
};

async function createSkippedSeriesFixture() {
  const taskRepository = createTaskRepository(harness.database);
  const recurrenceRepository = createTaskRecurrenceRepository(harness.database);
  const previousTask = await taskRepository.create(ownerId, {
    title: recurrenceTemplate.title,
    plannedDate: "2026-08-10"
  });
  await recurrenceRepository.create(ownerId, {
    id: seriesId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind: "planned_date",
    rule: { kind: "daily", interval: 1, endsOn: null },
    template: recurrenceTemplate,
    occurrence: {
      taskId: previousTask.id,
      sequence: 1,
      anchorDate: "2026-08-10"
    }
  });
  const recurrenceTask = await taskRepository.getById(ownerId, previousTask.id);
  if (!recurrenceTask) throw new Error("Expected recurrence task.");
  await recurrenceRepository.persistTransition(
    ownerId,
    seriesId,
    {
      expectedVersion: 1,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        kind: "close",
        taskId: previousTask.id,
        status: "skipped",
        next: {
          taskId: nextTaskId,
          sequence: 2,
          anchorDate: "2026-08-11"
        }
      }
    },
    async (transaction) => {
      const scopedTasks = createTaskRepository(transaction);
      await scopedTasks.trash(ownerId, previousTask.id, {
        expectedVersion: recurrenceTask.version
      });
      await transaction.insert(tasks).values({
        id: nextTaskId,
        ownerId,
        title: recurrenceTemplate.title,
        notes: recurrenceTemplate.notes,
        plannedMinutes: recurrenceTemplate.plannedMinutes,
        priority: recurrenceTemplate.priority,
        plannedDate: "2026-08-11",
        version: 1
      });
    }
  );
  return { previousTask, recurrenceRepository, taskRepository };
}

describePostgres("advanced task persistence with disposable PostgreSQL", () => {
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
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({
        userId,
        now: new Date("2026-08-10T08:00:00.000Z")
      });
    }
  });

  it("reports the task version each reminder and recurrence write commits (ADR 0057 A.3)", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const reminders = createTaskReminderRepository(harness.database);
    const task = await tasksRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    const versionOf = async () => (await tasksRepository.getById(ownerId, task.id))?.version;
    const reported: Record<string, number>[] = [];
    const observe = (taskVersions: Record<string, number>) => reported.push({ ...taskVersions });
    const series = {
      status: "active" as const,
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date" as const,
      rule: { kind: "daily" as const, interval: 1, endsOn: null },
      template: recurrenceTemplate
    };

    await recurrence.create(
      ownerId,
      {
        ...series,
        id: seriesId,
        occurrence: { taskId: task.id, sequence: 1, anchorDate: "2026-08-10" }
      },
      undefined,
      observe
    );
    const created = await versionOf();
    expect(created).toBeGreaterThan(task.version);
    expect(reported).toEqual([{ [task.id]: created }]);

    // Pausing changes the occurrence's metadata, so its task is bumped and reported.
    reported.length = 0;
    await recurrence.persistTransition(
      ownerId,
      seriesId,
      { ...series, expectedVersion: 1, status: "paused", occurrence: { kind: "preserve" } },
      undefined,
      observe
    );
    const paused = await versionOf();
    expect(paused).toBeGreaterThan(created!);
    expect(reported).toEqual([{ [task.id]: paused }]);

    let reminderTaskVersion: number | undefined;
    await reminders.save(
      ownerId,
      {
        id: "40000000-0000-4000-8000-000000000002",
        taskId: task.id,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-08-10",
        localTime: "09:30",
        timezone: "Europe/Zagreb",
        resolvedAt: new Date("2026-08-10T07:30:00.000Z"),
        resolution: "exact",
        status: "scheduled",
        deliveryKey: "reminder-4000-v1-versions",
        deliveredAt: null,
        suspensionReason: null,
        cancellationReason: null
      },
      null,
      { onTaskVersion: (taskVersion) => (reminderTaskVersion = taskVersion) }
    );
    const reminded = await versionOf();
    expect(reminded).toBeGreaterThan(paused!);
    expect(reminderTaskVersion).toBe(reminded);
  });

  it("reports every task a recurrence transition involves at its committed version", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const firstTask = await tasksRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    const series = {
      status: "active" as const,
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date" as const,
      rule: { kind: "daily" as const, interval: 1, endsOn: null },
      template: recurrenceTemplate
    };
    await recurrence.create(ownerId, {
      ...series,
      id: seriesId,
      occurrence: { taskId: firstTask.id, sequence: 1, anchorDate: "2026-08-10" }
    });
    const reported: Record<string, number>[] = [];

    // Completing closes the first occurrence and opens the next: two tasks change.
    await recurrence.persistTransition(
      ownerId,
      seriesId,
      {
        ...series,
        expectedVersion: 1,
        occurrence: {
          kind: "close",
          taskId: firstTask.id,
          anchorDate: "2026-08-10",
          status: "completed",
          next: { taskId: nextTaskId, sequence: 2, anchorDate: "2026-08-11" }
        }
      },
      async (transaction) => {
        await transaction.insert(tasks).values({
          id: nextTaskId,
          ownerId,
          title: recurrenceTemplate.title,
          plannedDate: "2026-08-11",
          version: 1
        });
      },
      (taskVersions) => reported.push({ ...taskVersions })
    );

    const stored = async (taskId: string) =>
      (await tasksRepository.getById(ownerId, taskId))!.version;
    expect(reported).toEqual([
      { [firstTask.id]: await stored(firstTask.id), [nextTaskId]: await stored(nextTaskId) }
    ]);
    expect(await stored(firstTask.id)).toBeGreaterThan(firstTask.version);
  });

  it("persists one active recurrence occurrence and idempotent reminder delivery", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const reminders = createTaskReminderRepository(harness.database);
    const pushDeliveries = createReminderPushDeliveryRepository(harness.database);
    const firstTask = await tasksRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    const created = await recurrence.create(ownerId, {
      id: seriesId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: firstTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    expect(created).toMatchObject({
      id: seriesId,
      version: 1,
      currentOccurrence: { taskId: firstTask.id, sequence: 1 }
    });
    await expect(recurrence.getById(otherOwnerId, seriesId)).resolves.toBeNull();
    await expect(recurrence.getOccurrenceByTask(ownerId, firstTask.id)).resolves.toMatchObject({
      taskId: firstTask.id,
      seriesId,
      status: "active"
    });
    await expect(recurrence.getOccurrenceByTask(otherOwnerId, firstTask.id)).resolves.toBeNull();
    await expect(recurrence.getStatusesByTasks(ownerId, [firstTask.id])).resolves.toEqual([
      { taskId: firstTask.id, status: "active" }
    ]);
    await expect(recurrence.getStatusesByTasks(otherOwnerId, [firstTask.id])).resolves.toEqual([]);
    await expect(recurrence.getPreviewSourcesByTasks(ownerId, [firstTask.id])).resolves.toEqual([
      {
        taskId: firstTask.id,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: {
          kind: "daily",
          interval: 1,
          endsOn: null,
          occurrenceCount: null
        },
        template: recurrenceTemplate,
        exceptionDates: [],
        currentOccurrence: {
          id: firstTask.id,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      }
    ]);
    await expect(
      recurrence.getPreviewSourcesByTasks(otherOwnerId, [firstTask.id])
    ).resolves.toEqual([]);

    const transitioned = await recurrence.persistTransition(
      ownerId,
      seriesId,
      async (_transaction, lockedCurrent) => {
        expect(lockedCurrent).toMatchObject({
          version: 1,
          currentOccurrence: { taskId: firstTask.id, anchorDate: "2026-08-10" }
        });
        return {
          expectedVersion: 1,
          status: "active" as const,
          timezone: "Europe/Zagreb",
          anchorKind: "planned_date" as const,
          rule: { kind: "daily" as const, interval: 1, endsOn: null },
          template: recurrenceTemplate,
          occurrence: {
            kind: "close" as const,
            taskId: firstTask.id,
            anchorDate: "2026-08-09",
            status: "completed" as const,
            next: {
              taskId: nextTaskId,
              sequence: 2,
              anchorDate: "2026-08-11"
            }
          }
        };
      },
      async (transaction) => {
        await transaction.insert(tasks).values({
          id: nextTaskId,
          ownerId,
          title: recurrenceTemplate.title,
          plannedDate: "2026-08-11",
          version: 1
        });
      }
    );
    expect(transitioned).toMatchObject({
      version: 2,
      currentOccurrence: {
        taskId: nextTaskId,
        sequence: 2,
        anchorDate: "2026-08-11"
      }
    });
    await expect(recurrence.getOccurrenceByTask(ownerId, firstTask.id)).resolves.toMatchObject({
      taskId: firstTask.id,
      seriesId,
      anchorDate: "2026-08-09",
      status: "completed"
    });
    await expect(
      recurrence.getStatusesByTasks(ownerId, [firstTask.id, nextTaskId, firstTask.id])
    ).resolves.toEqual(
      expect.arrayContaining([
        { taskId: firstTask.id, status: "active" },
        { taskId: nextTaskId, status: "active" }
      ])
    );
    await expect(
      recurrence.getPreviewSourcesByTasks(ownerId, [firstTask.id, nextTaskId])
    ).resolves.toEqual([
      expect.objectContaining({
        taskId: nextTaskId,
        currentOccurrence: expect.objectContaining({ id: nextTaskId, sequence: 2 })
      })
    ]);

    const reminder = await reminders.save(
      ownerId,
      {
        id: "40000000-0000-4000-8000-000000000001",
        taskId: nextTaskId,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-08-11",
        localTime: "09:30",
        timezone: "Europe/Zagreb",
        resolvedAt: new Date("2026-08-11T07:30:00.000Z"),
        resolution: "exact",
        status: "scheduled",
        deliveryKey: "reminder-4000-v1",
        deliveredAt: null,
        suspensionReason: null,
        cancellationReason: null
      },
      null
    );
    expect(await reminders.listDue(ownerId, new Date("2026-08-11T07:30:00.000Z"))).toEqual([
      reminder
    ]);
    const pushKeys = createECDH("prime256v1");
    pushKeys.generateKeys();
    const pushPublicKey = pushKeys.getPublicKey().toString("base64url");
    const pushSubscription = await createPushSubscriptionRepository(
      harness.database
    ).upsertForOwner(ownerId, {
      endpoint: "https://updates.push.services.mozilla.com/wpush/accepted-at",
      keys: {
        p256dh: pushPublicKey,
        auth: Buffer.alloc(16, 7).toString("base64url")
      },
      vapidPublicKey: pushPublicKey,
      expirationTime: null
    });
    for (const attemptedAt of [
      new Date("2026-08-11T07:30:03.000Z"),
      new Date("2026-08-11T07:30:02.000Z")
    ]) {
      await pushDeliveries.recordAttempt(ownerId, {
        reminderId: reminder.id,
        deliveryKey: reminder.deliveryKey,
        subscriptionId: pushSubscription.id,
        attemptedAt,
        accepted: true,
        terminal: false
      });
    }
    await expect(
      pushDeliveries.listSubscriptionStates(ownerId, reminder.id, reminder.deliveryKey)
    ).resolves.toEqual([
      {
        subscriptionId: pushSubscription.id,
        accepted: true,
        terminal: false,
        acceptedAt: new Date("2026-08-11T07:30:02.000Z"),
        terminalAt: null
      }
    ]);
    const [claimedReminder] = await reminders.claimDue(new Date("2026-08-11T07:30:00.000Z"), {
      claimedAt: new Date("2026-08-11T07:30:00.000Z"),
      limit: 1
    });
    if (!claimedReminder?.deliveryClaimToken) throw new Error("Expected a delivery claim.");
    const delivered = await reminders.recordDelivery(ownerId, reminder.id, {
      scheduleVersion: 1,
      claimToken: claimedReminder.deliveryClaimToken,
      deliveryKey: reminder.deliveryKey,
      deliveredAt: new Date("2026-08-11T07:30:01.000Z")
    });
    expect(delivered).toMatchObject({
      replayed: false,
      reminder: { status: "delivered", version: 1 }
    });
    await expect(
      reminders.recordDelivery(ownerId, reminder.id, {
        scheduleVersion: 1,
        claimToken: claimedReminder.deliveryClaimToken,
        deliveryKey: reminder.deliveryKey,
        deliveredAt: new Date("2026-08-11T07:30:02.000Z")
      })
    ).resolves.toMatchObject({ replayed: true });

    await recurrence.persistTransition(ownerId, seriesId, {
      expectedVersion: 2,
      status: "paused",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: { kind: "preserve" }
    });
    await expect(recurrence.getStatusesByTasks(ownerId, [nextTaskId])).resolves.toEqual([
      { taskId: nextTaskId, status: "paused" }
    ]);
  });

  it("persists and restores one owner-scoped planned-repeat exception", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const firstTask = await tasksRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    await recurrence.create(ownerId, {
      id: seriesId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: firstTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });

    await expect(
      recurrence.setPreviewVisibility(ownerId, {
        seriesId,
        taskId: firstTask.id,
        date: "2026-08-11",
        visible: false,
        expectedVersion: 1
      })
    ).resolves.toMatchObject({ version: 2, exceptionDates: ["2026-08-11"] });
    await expect(recurrence.listExceptionDates(ownerId, seriesId)).resolves.toEqual(["2026-08-11"]);
    await expect(recurrence.getPreviewSourcesByTasks(ownerId, [firstTask.id])).resolves.toEqual([
      expect.objectContaining({ taskId: firstTask.id, exceptionDates: ["2026-08-11"] })
    ]);
    await expect(
      recurrence.setPreviewVisibility(otherOwnerId, {
        seriesId,
        taskId: firstTask.id,
        date: "2026-08-11",
        visible: true,
        expectedVersion: 2
      })
    ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);

    await expect(
      recurrence.setPreviewVisibility(ownerId, {
        seriesId,
        taskId: firstTask.id,
        date: "2026-08-11",
        visible: true,
        expectedVersion: 2
      })
    ).resolves.toMatchObject({ version: 3, exceptionDates: [] });
    await expect(recurrence.listExceptionDates(ownerId, seriesId)).resolves.toEqual([]);
    await expect(tasksRepository.getById(ownerId, firstTask.id)).resolves.toMatchObject({
      version: firstTask.version + 3
    });
  });

  it("provides global defaults, List overrides, and restores the last open status on reopen", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const statusRepository = createTaskStatusRepository(harness.database);
    const global = await statusRepository.listCatalog(ownerId);
    expect(global).toEqual(expect.objectContaining({ enabled: false, assignByDefault: false }));
    expect(global.statuses.map(({ name, colorToken }) => ({ name, colorToken }))).toEqual([
      { name: "New", colorToken: "blue" },
      { name: "To Do", colorToken: "stone" },
      { name: "Doing", colorToken: "amber" },
      { name: "Done", colorToken: "green" }
    ]);
    const foreignGlobal = await statusRepository.listCatalog(otherOwnerId);
    expect(foreignGlobal.id).not.toBe(global.id);
    await expect(
      statusRepository.replaceCatalog(
        ownerId,
        null,
        global.version,
        global.statuses.map((status, index) => ({
          id: index === 0 ? foreignGlobal.statuses[0]!.id : status.id,
          name: status.name,
          colorToken: status.colorToken,
          category: status.category,
          isDefault: status.isDefault
        }))
      )
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);
    await expect(
      statusRepository
        .listCatalog(otherOwnerId)
        .then(({ statuses }) => statuses.map(({ name }) => name))
    ).resolves.toEqual(["New", "To Do", "Doing", "Done"]);

    const globalTask = await taskRepository.create(ownerId, { title: "Plan without a List" });
    await expect(statusRepository.getForTasks(ownerId, [globalTask.id])).resolves.toEqual([]);
    const enabledGlobal = await statusRepository.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: false },
      global.version
    );
    expect(enabledGlobal).toEqual(
      expect.objectContaining({ listId: null, enabled: true, assignByDefault: false })
    );
    await expect(statusRepository.getForTasks(ownerId, [globalTask.id])).resolves.toEqual([
      expect.objectContaining({ taskId: globalTask.id, status: null })
    ]);
    const globalNew = enabledGlobal.statuses.find(({ name }) => name === "New")!;
    await statusRepository.assign(ownerId, globalTask.id, globalNew.id, globalTask.version);
    await expect(statusRepository.getForTasks(ownerId, [globalTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "New" }) })
    ]);
    const disabledGlobal = await statusRepository.setListSettings(
      ownerId,
      null,
      { enabled: false, assignByDefault: false },
      enabledGlobal.version
    );
    await expect(statusRepository.getForTasks(ownerId, [globalTask.id])).resolves.toEqual([]);
    const automaticGlobal = await statusRepository.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: true },
      disabledGlobal.version
    );
    expect(automaticGlobal.assignByDefault).toBe(true);
    await expect(statusRepository.getForTasks(ownerId, [globalTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "New" }) })
    ]);
    const automaticGlobalTask = await taskRepository.create(ownerId, {
      title: "Start with the global default"
    });
    await expect(statusRepository.getForTasks(ownerId, [automaticGlobalTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "New" }) })
    ]);
    await expect(statusRepository.listCatalog(otherOwnerId)).resolves.toEqual(
      expect.objectContaining({ enabled: false, assignByDefault: false })
    );

    const list = await listRepository.create(ownerId, { name: "Client work" });
    const initialListCatalog = await statusRepository.listCatalog(ownerId, list.id);
    expect(initialListCatalog).toEqual(
      expect.objectContaining({ inherited: true, enabled: false, assignByDefault: false })
    );
    const enabled = await statusRepository.setListSettings(
      ownerId,
      list.id,
      { enabled: true, assignByDefault: false },
      initialListCatalog.version
    );
    const custom = await statusRepository.setListMode(ownerId, list.id, false, enabled.version);
    const edited = await statusRepository.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses.map((status) => ({
        id: status.id,
        name: status.name === "Doing" ? "In progress" : status.name,
        colorToken: status.colorToken,
        category: status.category,
        isDefault: status.isDefault
      }))
    );
    expect(edited.statuses.map(({ name }) => name)).toContain("In progress");

    const createdTask = await taskRepository.create(ownerId, { title: "Review proposal" });
    const [listedTask] = await listRepository.assignTasks(
      ownerId,
      { taskIds: [createdTask.id], listId: list.id },
      { expectedVersions: { [createdTask.id]: createdTask.version } }
    );
    await expect(statusRepository.getForTasks(ownerId, [createdTask.id])).resolves.toEqual([
      expect.objectContaining({ status: null })
    ]);
    const doing = edited.statuses.find(({ name }) => name === "In progress")!;
    const assignedDoing = await statusRepository.assign(
      ownerId,
      createdTask.id,
      doing.id,
      listedTask!.version
    );
    await expect(statusRepository.getForTasks(ownerId, [createdTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "In progress" }) })
    ]);

    const completed = await taskRepository.setCompletion(
      ownerId,
      createdTask.id,
      true,
      new Date("2026-08-10T09:00:00.000Z"),
      { expectedVersion: assignedDoing.taskVersion }
    );
    const done = edited.statuses.find(
      ({ category, isDefault }) => category === "complete" && isDefault
    )!;
    const assignedDone = await statusRepository.assign(
      ownerId,
      createdTask.id,
      done.id,
      completed.version
    );
    await expect(statusRepository.getForTasks(ownerId, [createdTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "Done" }) })
    ]);

    const reopened = await taskRepository.setCompletion(
      ownerId,
      createdTask.id,
      false,
      new Date("2026-08-10T10:00:00.000Z"),
      { expectedVersion: assignedDone.taskVersion }
    );
    expect(reopened.completedAt).toBeNull();
    await expect(statusRepository.getForTasks(ownerId, [createdTask.id])).resolves.toEqual([
      expect.objectContaining({ status: expect.objectContaining({ name: "In progress" }) })
    ]);

    const inherited = await statusRepository.setListMode(ownerId, list.id, true, edited.version);
    expect(inherited.inherited).toBe(true);
    expect(inherited.statuses.map(({ name }) => name)).toEqual(["New", "To Do", "Doing", "Done"]);
  });

  it("sorts List tasks by effective Status workflow order with unset tasks last", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const statusRepository = createTaskStatusRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Status order" });
    const initialCatalog = await statusRepository.listCatalog(ownerId, list.id);
    const catalog = await statusRepository.setListSettings(
      ownerId,
      list.id,
      { enabled: true, assignByDefault: false },
      initialCatalog.version
    );
    const unset = await taskRepository.create(ownerId, { title: "Unset" });
    const doing = await taskRepository.create(ownerId, { title: "Doing" });
    const started = await taskRepository.create(ownerId, { title: "New" });
    const done = await taskRepository.create(ownerId, { title: "Done" });
    const assigned = await listRepository.assignTasks(
      ownerId,
      { taskIds: [unset.id, doing.id, started.id, done.id], listId: list.id },
      {
        expectedVersions: Object.fromEntries(
          [unset, doing, started, done].map((task) => [task.id, task.version])
        )
      }
    );
    const assignedById = new Map(assigned.map((task) => [task.id, task]));
    const doingStatus = catalog.statuses.find(({ category }) => category === "in_progress")!;
    const newStatus = catalog.statuses.find(
      ({ category, isDefault }) => category === "not_started" && isDefault
    )!;
    const doneStatus = catalog.statuses.find(
      ({ category, isDefault }) => category === "complete" && isDefault
    )!;
    await statusRepository.assign(
      ownerId,
      doing.id,
      doingStatus.id,
      assignedById.get(doing.id)!.version
    );
    await statusRepository.assign(
      ownerId,
      started.id,
      newStatus.id,
      assignedById.get(started.id)!.version
    );
    const completed = await taskRepository.setCompletion(
      ownerId,
      done.id,
      true,
      new Date("2026-08-10T09:00:00.000Z"),
      { expectedVersion: assignedById.get(done.id)!.version }
    );
    await statusRepository.assign(ownerId, done.id, doneStatus.id, completed.version);

    const result = await taskRepository.queryLibraryPage(ownerId, {
      view: "list",
      listId: list.id,
      query: "",
      labelMatch: "any",
      sort: "status_asc",
      today: "2026-08-10",
      limit: 50
    });

    expect(result.tasks.map(({ title }) => title)).toEqual(["New", "Doing", "Done", "Unset"]);
  });

  it("tracks multiple owner-scoped work sessions and restricts MCP updates to their client", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const workSessions = createTaskWorkSessionRepository(harness.database);
    const task = await taskRepository.create(ownerId, { title: "Review integration feedback" });
    const codexSessionId = "70000000-0000-4000-8000-000000000001";
    const reviewSessionId = "70000000-0000-4000-8000-000000000002";
    const codexActor = { source: "mcp" as const, clientId: "codex-client" };
    const reviewActor = { source: "mcp" as const, clientId: "review-client" };

    const codex = await workSessions.start(ownerId, {
      sessionId: codexSessionId,
      taskId: task.id,
      provider: "codex",
      clientName: "Codex",
      role: "worker",
      referenceId: "thread-123",
      referenceUrl: "codex://task/thread-123",
      ...codexActor
    });
    const review = await workSessions.start(ownerId, {
      sessionId: reviewSessionId,
      taskId: task.id,
      provider: "external-review",
      clientName: "Review bot",
      role: "reviewer",
      referenceId: null,
      referenceUrl: null,
      ...reviewActor
    });

    expect(codex.taskVersion).toBe(task.version + 1);
    expect(review.taskVersion).toBe(task.version + 2);
    await expect(workSessions.listForTask(ownerId, task.id)).resolves.toEqual([
      expect.objectContaining({ id: reviewSessionId, status: "working" }),
      expect.objectContaining({ id: codexSessionId, status: "working" })
    ]);
    expect(Object.hasOwn(codex.session, "oauthClientId")).toBe(false);
    await expect(workSessions.listForTask(otherOwnerId, task.id)).rejects.toBeInstanceOf(
      AdvancedEntityNotFoundError
    );
    await expect(
      workSessions.update(ownerId, {
        sessionId: codexSessionId,
        taskId: task.id,
        expectedVersion: 1,
        status: "completed",
        ...reviewActor
      })
    ).rejects.toBeInstanceOf(AdvancedEntityNotFoundError);

    await expect(
      workSessions.update(ownerId, {
        sessionId: codexSessionId,
        taskId: task.id,
        expectedVersion: 1,
        status: "completed",
        ...codexActor
      })
    ).resolves.toMatchObject({
      session: { status: "completed", version: 2, finishedAt: expect.any(Date) },
      taskVersion: task.version + 3
    });
    await expect(
      workSessions.update(ownerId, {
        sessionId: reviewSessionId,
        taskId: task.id,
        expectedVersion: 1,
        status: "cancelled",
        source: "browser",
        clientId: null
      })
    ).resolves.toMatchObject({ session: { status: "cancelled" } });
  });

  it("claims a top-of-hour backlog owner-fairly before filling spare capacity", async () => {
    const owners = Array.from(
      { length: 12 },
      (_, index) => `11000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`
    );
    await harness.seedAuthUsers(owners);
    for (const userId of owners) {
      await createProfileRepository(harness.database).ensure({
        userId,
        now: new Date("2026-08-10T08:00:00.000Z")
      });
    }

    const taskRows = [];
    const reminderRows = [];
    for (const [ownerIndex, userId] of owners.entries()) {
      for (let taskIndex = 0; taskIndex < 6; taskIndex += 1) {
        const suffix = String(ownerIndex * 100 + taskIndex + 1).padStart(12, "0");
        const taskId = `31000000-0000-4000-8000-${suffix}`;
        const reminderId = `41000000-0000-4000-8000-${suffix}`;
        taskRows.push({
          id: taskId,
          ownerId: userId,
          title: `Synthetic reminder ${ownerIndex}-${taskIndex}`,
          version: 1
        });
        reminderRows.push({
          id: reminderId,
          taskId,
          ownerId: userId,
          version: 1,
          scheduleVersion: 1,
          localDate: "2026-08-10",
          localTime: "09:00",
          timezone: "UTC",
          scheduleKind: "exact" as const,
          dueOffsetMinutes: null,
          resolvedAt: new Date("2026-08-10T09:00:00.000Z"),
          resolution: "exact" as const,
          status: "scheduled" as const,
          deliveryKey: `${reminderId}:v1`,
          deliveredAt: null,
          suspensionReason: null,
          cancellationReason: null
        });
      }
    }
    await harness.database.insert(tasks).values(taskRows);
    await harness.database.insert(taskReminders).values(reminderRows);

    const claimed = await createTaskReminderRepository(harness.database).claimDue(
      new Date("2026-08-10T09:00:00.000Z"),
      {
        claimedAt: new Date("2026-08-10T09:00:00.000Z"),
        limit: 10
      }
    );
    const claimedOwners = new Map<string, number>();
    for (const reminder of claimed) {
      claimedOwners.set(reminder.ownerId, (claimedOwners.get(reminder.ownerId) ?? 0) + 1);
    }

    expect(claimed).toHaveLength(10);
    expect(claimedOwners.size).toBe(10);
    expect([...claimedOwners.values()]).toEqual(Array.from({ length: 10 }, () => 1));

    const nextClaimed = await createTaskReminderRepository(harness.database).claimDue(
      new Date("2026-08-10T09:00:00.000Z"),
      {
        claimedAt: new Date("2026-08-10T09:00:01.000Z"),
        limit: 20
      }
    );
    const nextClaimedOwners = new Map<string, number>();
    for (const reminder of nextClaimed) {
      nextClaimedOwners.set(reminder.ownerId, (nextClaimedOwners.get(reminder.ownerId) ?? 0) + 1);
    }

    expect(nextClaimed).toHaveLength(20);
    expect(nextClaimedOwners.size).toBe(12);
    expect([...nextClaimedOwners.values()].every((count) => count >= 1)).toBe(true);
    expect([...nextClaimedOwners.values()].some((count) => count > 1)).toBe(true);
  });

  it("rejects unavailable recurrence template Lists and labels before materialization or transition", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const foreignLists = createTaskListRepository(harness.database);
    const foreignLabels = createTaskLabelRepository(harness.database);
    const task = await tasksRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    const foreignList = await foreignLists.create(otherOwnerId, {
      name: "Another owner's List"
    });
    const foreignLabel = await foreignLabels.create(otherOwnerId, {
      id: "61000000-0000-4000-8000-000000000099",
      name: "Another owner's label",
      expectedCount: 0
    });
    const archivedList = await foreignLists.create(ownerId, {
      name: "Archived recurrence List"
    });
    await foreignLists.archive(ownerId, archivedList.id, {
      expectedVersion: archivedList.version
    });
    const archivedLabel = await foreignLabels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000098",
      name: "Archived recurrence label",
      expectedCount: 0
    });
    await foreignLabels.setArchived(ownerId, archivedLabel.id, true, archivedLabel.version);

    await expect(
      recurrence.create(ownerId, {
        id: "20000000-0000-4000-8000-000000000091",
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template: {
          ...recurrenceTemplate,
          organization: { kind: "list", listId: foreignList.id }
        },
        occurrence: {
          taskId: task.id,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      })
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);

    let materialized = false;
    await expect(
      recurrence.create(
        ownerId,
        {
          id: "20000000-0000-4000-8000-000000000093",
          status: "active",
          timezone: "Europe/Zagreb",
          anchorKind: "planned_date",
          rule: { kind: "daily", interval: 1, endsOn: null },
          template: {
            ...recurrenceTemplate,
            organization: { kind: "list", listId: archivedList.id }
          },
          occurrence: {
            taskId: task.id,
            sequence: 1,
            anchorDate: "2026-08-10"
          }
        },
        async () => {
          materialized = true;
        }
      )
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);
    expect(materialized).toBe(false);

    const created = await recurrence.create(ownerId, {
      id: "20000000-0000-4000-8000-000000000092",
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: task.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    await expect(
      recurrence.persistTransition(ownerId, created.id, {
        expectedVersion: created.version,
        status: created.status,
        timezone: created.timezone,
        anchorKind: created.anchorKind,
        rule: created.rule,
        template: {
          ...created.template,
          labelIds: [foreignLabel.id]
        },
        occurrence: { kind: "preserve" }
      })
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);
    await expect(
      recurrence.persistTransition(ownerId, created.id, {
        expectedVersion: created.version,
        status: created.status,
        timezone: created.timezone,
        anchorKind: created.anchorKind,
        rule: created.rule,
        template: {
          ...created.template,
          organization: { kind: "list", listId: archivedList.id }
        },
        occurrence: { kind: "preserve" }
      })
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);
    await expect(
      recurrence.persistTransition(ownerId, created.id, {
        expectedVersion: created.version,
        status: created.status,
        timezone: created.timezone,
        anchorKind: created.anchorKind,
        rule: created.rule,
        template: {
          ...created.template,
          labelIds: [archivedLabel.id]
        },
        occurrence: { kind: "preserve" }
      })
    ).rejects.toBeInstanceOf(AdvancedEntityConflictError);
    await expect(recurrence.getById(ownerId, created.id)).resolves.toMatchObject({
      version: created.version,
      template: recurrenceTemplate
    });
  });

  it.each(["completed", "skipped"] as const)(
    "retains archived recurrence List and label defaults through a %s transition",
    async (occurrenceStatus) => {
      const taskRepository = createTaskRepository(harness.database);
      const listRepository = createTaskListRepository(harness.database);
      const labelRepository = createTaskLabelRepository(harness.database);
      const recurrenceRepository = createTaskRecurrenceRepository(harness.database);
      const suffix = occurrenceStatus === "completed" ? "94" : "95";
      const recurrenceId = `20000000-0000-4000-8000-0000000000${suffix}`;
      const nextOccurrenceId = `30000000-0000-4000-8000-0000000000${suffix}`;
      const labelId = `61000000-0000-4000-8000-0000000000${suffix}`;
      const list = await listRepository.create(ownerId, {
        name: `Archived ${occurrenceStatus} List`
      });
      const label = await labelRepository.create(ownerId, {
        id: labelId,
        name: `Archived ${occurrenceStatus} label`,
        expectedCount: 0
      });
      const currentTask = await taskRepository.create(ownerId, {
        title: recurrenceTemplate.title,
        plannedDate: "2026-08-10"
      });
      const [organizedTask] = await listRepository.assignTasks(
        ownerId,
        { taskIds: [currentTask.id], listId: list.id },
        { expectedVersions: { [currentTask.id]: currentTask.version } }
      );
      if (!organizedTask) throw new Error("Expected the recurring task to be organized.");
      await labelRepository.setTaskLabels(ownerId, currentTask.id, {
        expectedTaskVersion: organizedTask.version,
        labelIds: [label.id]
      });
      const template = {
        ...recurrenceTemplate,
        organization: { kind: "list" as const, listId: list.id },
        labelIds: [label.id]
      };
      const created = await recurrenceRepository.create(ownerId, {
        id: recurrenceId,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template,
        occurrence: {
          taskId: currentTask.id,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      });

      await listRepository.archive(ownerId, list.id, { expectedVersion: list.version });
      await labelRepository.setArchived(ownerId, label.id, true, label.version);

      const transitioned = await recurrenceRepository.persistTransition(
        ownerId,
        recurrenceId,
        {
          expectedVersion: created.version,
          status: "active",
          timezone: created.timezone,
          anchorKind: created.anchorKind,
          rule: created.rule,
          template,
          occurrence: {
            kind: "close",
            taskId: currentTask.id,
            status: occurrenceStatus,
            next: {
              taskId: nextOccurrenceId,
              sequence: 2,
              anchorDate: "2026-08-11"
            }
          }
        },
        async (transaction) => {
          const scopedTasks = createTaskRepository(transaction);
          const current = await scopedTasks.getById(ownerId, currentTask.id);
          if (!current) throw new Error("Expected the current recurring task.");
          if (occurrenceStatus === "completed") {
            await scopedTasks.setCompletion(
              ownerId,
              current.id,
              true,
              new Date("2026-08-10T10:00:00.000Z"),
              { expectedVersion: current.version }
            );
          } else {
            await scopedTasks.trash(ownerId, current.id, {
              expectedVersion: current.version
            });
          }
          await transaction.insert(tasks).values({
            id: nextOccurrenceId,
            ownerId,
            title: template.title,
            plannedDate: "2026-08-11",
            version: 1
          });
          await transaction.insert(taskOrganization).values({
            taskId: nextOccurrenceId,
            ownerId,
            listId: list.id
          });
          await transaction.insert(taskLabelAssignments).values({
            ownerId,
            taskId: nextOccurrenceId,
            labelId: label.id
          });
        }
      );

      expect(transitioned).toMatchObject({
        version: created.version + 1,
        template: {
          organization: { kind: "list", listId: list.id },
          labelIds: [label.id]
        },
        currentOccurrence: {
          taskId: nextOccurrenceId,
          sequence: 2,
          anchorDate: "2026-08-11"
        }
      });
      await expect(taskRepository.getById(ownerId, nextOccurrenceId)).resolves.toMatchObject({
        listId: list.id
      });
      await expect(labelRepository.getForTask(ownerId, nextOccurrenceId)).resolves.toMatchObject([
        {
          id: label.id,
          archivedAt: expect.any(Date)
        }
      ]);
    }
  );

  it.each(["completed", "skipped"] as const)(
    "strips a permanently deleted label before a %s recurrence transition",
    async (occurrenceStatus) => {
      const taskRepository = createTaskRepository(harness.database);
      const labelRepository = createTaskLabelRepository(harness.database);
      const recurrenceRepository = createTaskRecurrenceRepository(harness.database);
      const suffix = occurrenceStatus === "completed" ? "96" : "97";
      const recurrenceId = `20000000-0000-4000-8000-0000000000${suffix}`;
      const nextOccurrenceId = `30000000-0000-4000-8000-0000000000${suffix}`;
      const removedLabel = await labelRepository.create(ownerId, {
        id: `61000000-0000-4000-8000-0000000000${suffix}`,
        name: `Removed ${occurrenceStatus} label`,
        expectedCount: 0
      });
      const retainedLabel = await labelRepository.create(ownerId, {
        id: `62000000-0000-4000-8000-0000000000${suffix}`,
        name: `Retained ${occurrenceStatus} label`,
        expectedCount: 1
      });
      const currentTask = await taskRepository.create(ownerId, {
        title: recurrenceTemplate.title,
        plannedDate: "2026-08-10"
      });
      await labelRepository.setTaskLabels(ownerId, currentTask.id, {
        expectedTaskVersion: currentTask.version,
        labelIds: [removedLabel.id, retainedLabel.id]
      });
      const template = {
        ...recurrenceTemplate,
        labelIds: [removedLabel.id, retainedLabel.id]
      };
      const created = await recurrenceRepository.create(ownerId, {
        id: recurrenceId,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template,
        occurrence: {
          taskId: currentTask.id,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      });
      const archived = await labelRepository.setArchived(
        ownerId,
        removedLabel.id,
        true,
        removedLabel.version
      );
      await labelRepository.remove(ownerId, removedLabel.id, {
        expectedVersion: archived.version
      });

      const migrated = await recurrenceRepository.getById(ownerId, recurrenceId);
      expect(migrated).toMatchObject({
        version: created.version + 1,
        template: {
          labelIds: [retainedLabel.id]
        }
      });
      await expect(labelRepository.getForTask(ownerId, currentTask.id)).resolves.toMatchObject([
        { id: retainedLabel.id }
      ]);

      const transitioned = await recurrenceRepository.persistTransition(
        ownerId,
        recurrenceId,
        {
          expectedVersion: migrated!.version,
          status: "active",
          timezone: migrated!.timezone,
          anchorKind: migrated!.anchorKind,
          rule: migrated!.rule,
          template: migrated!.template,
          occurrence: {
            kind: "close",
            taskId: currentTask.id,
            status: occurrenceStatus,
            next: {
              taskId: nextOccurrenceId,
              sequence: 2,
              anchorDate: "2026-08-11"
            }
          }
        },
        async (transaction) => {
          const scopedTasks = createTaskRepository(transaction);
          const current = await scopedTasks.getById(ownerId, currentTask.id);
          if (!current) throw new Error("Expected the current recurring task.");
          if (occurrenceStatus === "completed") {
            await scopedTasks.setCompletion(
              ownerId,
              current.id,
              true,
              new Date("2026-08-10T10:00:00.000Z"),
              { expectedVersion: current.version }
            );
          } else {
            await scopedTasks.trash(ownerId, current.id, {
              expectedVersion: current.version
            });
          }
          await transaction.insert(tasks).values({
            id: nextOccurrenceId,
            ownerId,
            title: migrated!.template.title,
            plannedDate: "2026-08-11",
            version: 1
          });
          if (migrated!.template.labelIds.length > 0) {
            await transaction.insert(taskLabelAssignments).values(
              migrated!.template.labelIds.map((labelId) => ({
                ownerId,
                taskId: nextOccurrenceId,
                labelId
              }))
            );
          }
        }
      );

      expect(transitioned).toMatchObject({
        version: migrated!.version + 1,
        template: {
          labelIds: [retainedLabel.id]
        },
        currentOccurrence: {
          taskId: nextOccurrenceId,
          sequence: 2,
          anchorDate: "2026-08-11"
        }
      });
      await expect(labelRepository.getForTask(ownerId, nextOccurrenceId)).resolves.toMatchObject([
        { id: retainedLabel.id }
      ]);
      await expect(labelRepository.getById(ownerId, removedLabel.id)).resolves.toBeNull();
    }
  );

  it("atomically restores a skipped occurrence only while its generated task is untouched", async () => {
    const { previousTask, recurrenceRepository, taskRepository } =
      await createSkippedSeriesFixture();

    await recurrenceRepository.persistTransition(
      ownerId,
      seriesId,
      {
        expectedVersion: 2,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template: recurrenceTemplate,
        occurrence: {
          kind: "undo_close",
          previous: {
            taskId: previousTask.id,
            sequence: 1,
            anchorDate: "2026-08-10"
          },
          generatedTaskId: nextTaskId
        }
      },
      async (transaction) => {
        const scopedTasks = createTaskRepository(transaction);
        const skipped = await scopedTasks.getByIdIncludingTrash(ownerId, previousTask.id);
        if (!skipped || !("deletedAt" in skipped)) throw new Error("Expected skipped task.");
        await scopedTasks.restore(ownerId, previousTask.id, {
          expectedVersion: skipped.version
        });
        await scopedTasks.deleteActiveGeneratedTask(ownerId, nextTaskId, {
          expectedVersion: 1
        });
      }
    );

    await expect(recurrenceRepository.getById(ownerId, seriesId)).resolves.toMatchObject({
      version: 3,
      currentOccurrence: {
        taskId: previousTask.id,
        status: "active"
      }
    });
    await expect(taskRepository.getById(ownerId, previousTask.id)).resolves.toMatchObject({
      id: previousTask.id
    });
    await expect(taskRepository.getById(ownerId, nextTaskId)).resolves.toBeNull();
  });

  it("atomically reopens a completed occurrence and moves its incomplete follower to Trash", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const recurrenceRepository = createTaskRecurrenceRepository(harness.database);
    const previousTask = await taskRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    await recurrenceRepository.create(ownerId, {
      id: seriesId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: previousTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    const recurrenceTask = await taskRepository.getById(ownerId, previousTask.id);
    if (!recurrenceTask) throw new Error("Expected recurrence task.");
    await recurrenceRepository.persistTransition(
      ownerId,
      seriesId,
      {
        expectedVersion: 1,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template: recurrenceTemplate,
        occurrence: {
          kind: "close",
          taskId: previousTask.id,
          status: "completed",
          next: {
            taskId: nextTaskId,
            sequence: 2,
            anchorDate: "2026-08-11"
          }
        }
      },
      async (transaction) => {
        const scopedTasks = createTaskRepository(transaction);
        await scopedTasks.setCompletion(
          ownerId,
          previousTask.id,
          true,
          new Date("2026-08-10T10:00:00.000Z"),
          { expectedVersion: recurrenceTask.version }
        );
        await transaction.insert(tasks).values({
          id: nextTaskId,
          ownerId,
          title: recurrenceTemplate.title,
          plannedDate: "2026-08-11",
          version: 1
        });
      }
    );
    const editedFollower = await taskRepository.update(
      ownerId,
      nextTaskId,
      { title: "Edited incomplete follower" },
      { expectedVersion: 1 }
    );
    const completedPrevious = await taskRepository.getById(ownerId, previousTask.id);
    if (!completedPrevious) throw new Error("Expected completed recurrence task.");

    await recurrenceRepository.persistTransition(
      ownerId,
      seriesId,
      {
        expectedVersion: 2,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { kind: "daily", interval: 1, endsOn: null },
        template: recurrenceTemplate,
        occurrence: {
          kind: "reopen_completed",
          previous: {
            taskId: previousTask.id,
            sequence: 1,
            anchorDate: "2026-08-10"
          },
          generatedTaskId: nextTaskId
        }
      },
      async (transaction) => {
        const scopedTasks = createTaskRepository(transaction);
        await scopedTasks.trash(ownerId, nextTaskId, {
          expectedVersion: editedFollower.version
        });
        await scopedTasks.setCompletion(ownerId, previousTask.id, false, new Date(), {
          expectedVersion: completedPrevious.version
        });
      }
    );

    await expect(recurrenceRepository.getById(ownerId, seriesId)).resolves.toMatchObject({
      version: 3,
      currentOccurrence: {
        taskId: previousTask.id,
        sequence: 1,
        status: "active"
      }
    });
    await expect(taskRepository.getById(ownerId, previousTask.id)).resolves.toMatchObject({
      completedAt: null
    });
    await expect(taskRepository.getById(ownerId, nextTaskId)).resolves.toBeNull();
    await expect(recurrenceRepository.getOccurrenceByTask(ownerId, nextTaskId)).resolves.toBeNull();
    const trashedFollower = (await taskRepository.getTrash(ownerId)).find(
      (candidate) => candidate.id === nextTaskId
    );
    expect(trashedFollower).toMatchObject({ title: "Edited incomplete follower" });

    await taskRepository.restore(ownerId, nextTaskId, {
      expectedVersion: trashedFollower!.version
    });
    await expect(taskRepository.getById(ownerId, nextTaskId)).resolves.toMatchObject({
      title: "Edited incomplete follower"
    });
    await expect(recurrenceRepository.getOccurrenceByTask(ownerId, nextTaskId)).resolves.toBeNull();
  });

  it("rolls back recurrence Undo when the generated task version changed", async () => {
    const { previousTask, recurrenceRepository, taskRepository } =
      await createSkippedSeriesFixture();
    await taskRepository.update(
      ownerId,
      nextTaskId,
      { title: "Edited generated occurrence" },
      { expectedVersion: 1 }
    );

    await expect(
      recurrenceRepository.persistTransition(
        ownerId,
        seriesId,
        {
          expectedVersion: 2,
          status: "active",
          timezone: "Europe/Zagreb",
          anchorKind: "planned_date",
          rule: { kind: "daily", interval: 1, endsOn: null },
          template: recurrenceTemplate,
          occurrence: {
            kind: "undo_close",
            previous: {
              taskId: previousTask.id,
              sequence: 1,
              anchorDate: "2026-08-10"
            },
            generatedTaskId: nextTaskId
          }
        },
        async (transaction) => {
          const scopedTasks = createTaskRepository(transaction);
          const skipped = await scopedTasks.getByIdIncludingTrash(ownerId, previousTask.id);
          if (!skipped || !("deletedAt" in skipped)) throw new Error("Expected skipped task.");
          await scopedTasks.restore(ownerId, previousTask.id, {
            expectedVersion: skipped.version
          });
          await scopedTasks.deleteActiveGeneratedTask(ownerId, nextTaskId, {
            expectedVersion: 1
          });
        }
      )
    ).rejects.toBeInstanceOf(TaskVersionConflictError);

    await expect(recurrenceRepository.getById(ownerId, seriesId)).resolves.toMatchObject({
      version: 2,
      currentOccurrence: {
        taskId: nextTaskId,
        status: "active"
      }
    });
    await expect(taskRepository.getById(ownerId, nextTaskId)).resolves.toMatchObject({
      title: "Edited generated occurrence",
      version: 2
    });
    await expect(taskRepository.getById(ownerId, previousTask.id)).resolves.toBeNull();
    await expect(
      taskRepository.getByIdIncludingTrash(ownerId, previousTask.id)
    ).resolves.toMatchObject({
      id: previousTask.id,
      deletedAt: expect.any(Date)
    });
  });

  it("moves recurring List defaults to Braindump before removing the List", async () => {
    const taskRepository = createTaskRepository(harness.database);
    const listRepository = createTaskListRepository(harness.database);
    const recurrenceRepository = createTaskRecurrenceRepository(harness.database);
    const list = await listRepository.create(ownerId, { name: "Temporary series List" });
    const firstTask = await taskRepository.create(ownerId, {
      title: recurrenceTemplate.title,
      plannedDate: "2026-08-10"
    });
    const stoppedTask = await taskRepository.create(ownerId, {
      title: "Review stopped roadmap",
      plannedDate: "2026-08-10"
    });
    const pausedTask = await taskRepository.create(ownerId, {
      title: "Review paused roadmap",
      plannedDate: "2026-08-10"
    });
    await listRepository.assignTasks(
      ownerId,
      { taskIds: [firstTask.id, stoppedTask.id, pausedTask.id], listId: list.id },
      {
        expectedVersions: {
          [firstTask.id]: firstTask.version,
          [stoppedTask.id]: stoppedTask.version,
          [pausedTask.id]: pausedTask.version
        }
      }
    );
    const listTemplate = {
      ...recurrenceTemplate,
      organization: { kind: "list" as const, listId: list.id }
    };
    const created = await recurrenceRepository.create(ownerId, {
      id: seriesId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: listTemplate,
      occurrence: {
        taskId: firstTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    const stoppedSeriesId = "20000000-0000-4000-8000-000000000099";
    const stoppedCreated = await recurrenceRepository.create(ownerId, {
      id: stoppedSeriesId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: listTemplate,
      occurrence: {
        taskId: stoppedTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    const stopped = await recurrenceRepository.persistTransition(ownerId, stoppedSeriesId, {
      expectedVersion: stoppedCreated.version,
      status: "stopped",
      timezone: stoppedCreated.timezone,
      anchorKind: stoppedCreated.anchorKind,
      rule: stoppedCreated.rule,
      template: stoppedCreated.template,
      occurrence: { kind: "detach", taskId: stoppedTask.id }
    });
    const pausedSeriesId = "20000000-0000-4000-8000-000000000098";
    const paused = await recurrenceRepository.create(ownerId, {
      id: pausedSeriesId,
      status: "paused",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: listTemplate,
      occurrence: {
        taskId: pausedTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    const [firstBeforeRemoval, stoppedBeforeRemoval, pausedBeforeRemoval] = await Promise.all([
      taskRepository.getById(ownerId, firstTask.id),
      taskRepository.getById(ownerId, stoppedTask.id),
      taskRepository.getById(ownerId, pausedTask.id)
    ]);
    if (!firstBeforeRemoval || !stoppedBeforeRemoval || !pausedBeforeRemoval) {
      throw new Error("Expected every recurring List task before removal.");
    }

    await expect(
      listRepository.remove(ownerId, list.id, {
        expectedVersion: list.version,
        unassignTasks: true
      })
    ).resolves.toEqual({ unassignedTaskCount: 3 });

    const migrated = await recurrenceRepository.getById(ownerId, seriesId);
    expect(migrated).toMatchObject({
      version: created.version + 1,
      template: {
        organization: { kind: "braindump" }
      }
    });
    await expect(taskRepository.getById(ownerId, firstTask.id)).resolves.toMatchObject({
      listId: null,
      version: firstBeforeRemoval.version + 1
    });
    const migratedStopped = await recurrenceRepository.getById(ownerId, stoppedSeriesId);
    expect(migratedStopped).toMatchObject({
      status: "stopped",
      version: stopped.version + 1,
      template: {
        organization: { kind: "braindump" }
      },
      currentOccurrence: null
    });
    await expect(taskRepository.getById(ownerId, stoppedTask.id)).resolves.toMatchObject({
      listId: null,
      version: stoppedBeforeRemoval.version + 1
    });
    const migratedPaused = await recurrenceRepository.getById(ownerId, pausedSeriesId);
    expect(migratedPaused).toMatchObject({
      status: "paused",
      version: paused.version + 1,
      template: {
        organization: { kind: "braindump" }
      },
      currentOccurrence: {
        taskId: pausedTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });
    await expect(taskRepository.getById(ownerId, pausedTask.id)).resolves.toMatchObject({
      listId: null,
      version: pausedBeforeRemoval.version + 1
    });

    const reactivated = await recurrenceRepository.persistTransition(ownerId, stoppedSeriesId, {
      expectedVersion: migratedStopped!.version,
      status: "active",
      timezone: migratedStopped!.timezone,
      anchorKind: migratedStopped!.anchorKind,
      rule: migratedStopped!.rule,
      template: migratedStopped!.template,
      occurrence: {
        kind: "reattach",
        occurrence: {
          taskId: stoppedTask.id,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      }
    });
    expect(reactivated).toMatchObject({
      status: "active",
      template: {
        organization: { kind: "braindump" }
      },
      currentOccurrence: {
        taskId: stoppedTask.id,
        sequence: 1,
        anchorDate: "2026-08-10"
      }
    });

    const nextOccurrenceId = "30000000-0000-4000-8000-000000000099";
    const transitioned = await recurrenceRepository.persistTransition(
      ownerId,
      seriesId,
      {
        expectedVersion: migrated!.version,
        status: "active",
        timezone: migrated!.timezone,
        anchorKind: migrated!.anchorKind,
        rule: migrated!.rule,
        template: migrated!.template,
        occurrence: {
          kind: "close",
          taskId: firstTask.id,
          status: "completed",
          next: {
            taskId: nextOccurrenceId,
            sequence: 2,
            anchorDate: "2026-08-11"
          }
        }
      },
      async (transaction) => {
        await transaction.insert(tasks).values({
          id: nextOccurrenceId,
          ownerId,
          title: recurrenceTemplate.title,
          plannedDate: "2026-08-11",
          version: 1
        });
      }
    );

    expect(transitioned).toMatchObject({
      version: migrated!.version + 1,
      template: {
        organization: { kind: "braindump" }
      },
      currentOccurrence: {
        taskId: nextOccurrenceId,
        sequence: 2,
        anchorDate: "2026-08-11"
      }
    });
    await expect(taskRepository.getById(ownerId, nextOccurrenceId)).resolves.toMatchObject({
      listId: null
    });
  });

  it("keeps a List while an active or archived saved view still references it", async () => {
    const lists = createTaskListRepository(harness.database);
    const savedViews = createTaskSavedViewRepository(harness.database);
    const list = await lists.create(ownerId, { name: "Saved-view dependency" });
    const savedView = await savedViews.create(ownerId, {
      id: "70000000-0000-4000-8000-000000000099",
      name: "Dependent view",
      definition: {
        base: "all",
        filters: [
          {
            field: "list",
            operator: "is_any_of",
            ids: [list.id]
          }
        ],
        sort: "default"
      },
      expectedCount: 0
    });

    await expect(
      lists.remove(ownerId, list.id, {
        expectedVersion: list.version,
        unassignTasks: true
      })
    ).rejects.toBeInstanceOf(TaskListConflictError);

    await savedViews.setArchived(ownerId, savedView.id, true, savedView.version);
    await expect(
      lists.remove(ownerId, list.id, {
        expectedVersion: list.version,
        unassignTasks: true
      })
    ).rejects.toBeInstanceOf(TaskListConflictError);
    await expect(lists.getById(ownerId, list.id)).resolves.toMatchObject({
      id: list.id
    });
  });

  it("atomically recomputes timezone-dependent schedules, no-ops repeats, and rolls back failures", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const recurrence = createTaskRecurrenceRepository(harness.database);
    const reminders = createTaskReminderRepository(harness.database);
    const profiles = createProfileRepository(harness.database);
    const springTask = await tasksRepository.create(ownerId, {
      title: "Spring reminder",
      plannedDate: "2026-03-29"
    });
    const fallTask = await tasksRepository.create(ownerId, {
      title: "Fall reminder",
      plannedDate: "2026-10-25"
    });
    const activeSeriesId = "21000000-0000-4000-8000-000000000001";
    const pausedSeriesId = "21000000-0000-4000-8000-000000000002";

    await recurrence.create(ownerId, {
      id: activeSeriesId,
      status: "active",
      timezone: "UTC",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: springTask.id,
        sequence: 1,
        anchorDate: "2026-03-29"
      }
    });
    await recurrence.create(ownerId, {
      id: pausedSeriesId,
      status: "paused",
      timezone: "UTC",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template: recurrenceTemplate,
      occurrence: {
        taskId: fallTask.id,
        sequence: 1,
        anchorDate: "2026-10-25"
      }
    });

    const springReminderId = "41000000-0000-4000-8000-000000000001";
    const fallReminderId = "41000000-0000-4000-8000-000000000002";
    await reminders.save(
      ownerId,
      {
        id: springReminderId,
        taskId: springTask.id,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-03-29",
        localTime: "02:30",
        timezone: "UTC",
        resolvedAt: new Date("2026-03-29T02:30:00.000Z"),
        resolution: "exact",
        status: "scheduled",
        deliveryKey: `${springReminderId}:v1`,
        deliveredAt: null,
        suspensionReason: null,
        cancellationReason: null
      },
      null
    );
    await reminders.save(
      ownerId,
      {
        id: fallReminderId,
        taskId: fallTask.id,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-10-25",
        localTime: "02:30",
        timezone: "UTC",
        resolvedAt: new Date("2026-10-25T02:30:00.000Z"),
        resolution: "exact",
        status: "suspended",
        deliveryKey: `${fallReminderId}:v1`,
        deliveredAt: null,
        suspensionReason: "read_only",
        cancellationReason: null
      },
      null
    );
    const claimed = await reminders.claimDue(new Date("2026-12-01T00:00:00.000Z"), {
      claimedAt: new Date("2026-12-01T00:00:00.000Z"),
      limit: 10
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({
      id: springReminderId,
      deliveryClaimToken: expect.any(String)
    });

    const changed = await profiles.updateTimezoneAndSchedules(
      ownerId,
      "Europe/Zagreb",
      ({ localDate }) =>
        localDate === "2026-03-29"
          ? {
              instant: new Date("2026-03-29T01:00:00.000Z"),
              resolution: "first_valid_after_gap"
            }
          : {
              instant: new Date("2026-10-25T00:30:00.000Z"),
              resolution: "earlier_ambiguous"
            }
    );

    expect(changed).toMatchObject({
      profile: { timezone: "Europe/Zagreb" },
      updatedReminders: 2,
      updatedRecurrenceSeries: 2
    });
    const springAfterChange = await reminders.getById(ownerId, springReminderId);
    const fallAfterChange = await reminders.getById(ownerId, fallReminderId);
    expect(springAfterChange).toMatchObject({
      version: 2,
      scheduleVersion: 2,
      timezone: "Europe/Zagreb",
      resolvedAt: new Date("2026-03-29T01:00:00.000Z"),
      resolution: "first_valid_after_gap",
      deliveryClaimedAt: null,
      deliveryClaimToken: null,
      deliveryAttempts: 0,
      nextDeliveryAttemptAt: null
    });
    expect(fallAfterChange).toMatchObject({
      version: 2,
      scheduleVersion: 2,
      timezone: "Europe/Zagreb",
      resolvedAt: new Date("2026-10-25T00:30:00.000Z"),
      resolution: "earlier_ambiguous"
    });
    await expect(recurrence.getById(ownerId, activeSeriesId)).resolves.toMatchObject({
      status: "active",
      timezone: "Europe/Zagreb",
      version: 2
    });
    await expect(recurrence.getById(ownerId, pausedSeriesId)).resolves.toMatchObject({
      status: "paused",
      timezone: "Europe/Zagreb",
      version: 2
    });

    const noOp = await profiles.updateTimezoneAndSchedules(ownerId, "Europe/Zagreb", () => {
      throw new Error("The resolver must not run for an unchanged timezone.");
    });
    expect(noOp).toMatchObject({
      profile: { timezone: "Europe/Zagreb" },
      updatedReminders: 0,
      updatedRecurrenceSeries: 0
    });

    let resolutions = 0;
    await expect(
      profiles.updateTimezoneAndSchedules(ownerId, "America/New_York", () => {
        resolutions += 1;
        if (resolutions === 2) throw new Error("resolution failed");
        return {
          instant: new Date("2026-03-29T06:30:00.000Z"),
          resolution: "exact"
        };
      })
    ).rejects.toThrow("resolution failed");
    await expect(profiles.get(ownerId)).resolves.toMatchObject({
      timezone: "Europe/Zagreb"
    });
    await expect(reminders.getById(ownerId, springReminderId)).resolves.toEqual(springAfterChange);
    await expect(reminders.getById(ownerId, fallReminderId)).resolves.toEqual(fallAfterChange);
    await expect(recurrence.getById(ownerId, activeSeriesId)).resolves.toMatchObject({
      timezone: "Europe/Zagreb",
      version: 2
    });
    await expect(recurrence.getById(ownerId, pausedSeriesId)).resolves.toMatchObject({
      timezone: "Europe/Zagreb",
      version: 2
    });
  });

  it("idempotently resumes future read-only reminders and expires past reminders without replay", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const reminders = createTaskReminderRepository(harness.database);
    const pastTask = await tasksRepository.create(ownerId, {
      title: "Past suspended reminder"
    });
    const futureTask = await tasksRepository.create(ownerId, {
      title: "Future suspended reminder"
    });
    const pastReminderId = "42000000-0000-4000-8000-000000000001";
    const futureReminderId = "42000000-0000-4000-8000-000000000002";

    for (const reminder of [
      {
        id: pastReminderId,
        taskId: pastTask.id,
        localDate: "2026-08-09",
        resolvedAt: new Date("2026-08-09T09:00:00.000Z")
      },
      {
        id: futureReminderId,
        taskId: futureTask.id,
        localDate: "2026-08-11",
        resolvedAt: new Date("2026-08-11T09:00:00.000Z")
      }
    ]) {
      await reminders.save(
        ownerId,
        {
          ...reminder,
          version: 1,
          scheduleVersion: 1,
          localTime: "09:00",
          timezone: "UTC",
          resolution: "exact",
          status: "suspended",
          deliveryKey: `${reminder.id}:v1`,
          deliveredAt: null,
          suspensionReason: "read_only",
          cancellationReason: null
        },
        null
      );
    }

    await expect(
      reminders.reconcileReadOnly(
        ownerId,
        new Date("2026-08-10T09:00:00.000Z"),
        reconcileReadOnlyReminder,
        { limit: 1 }
      )
    ).resolves.toEqual({ resumed: 0, expired: 1, remaining: true });
    await expect(reminders.getById(ownerId, pastReminderId)).resolves.toMatchObject({
      version: 2,
      scheduleVersion: 2,
      status: "cancelled",
      suspensionReason: null,
      cancellationReason: "expired",
      deliveryKey: `${pastReminderId}:v2`
    });
    await expect(reminders.getById(ownerId, futureReminderId)).resolves.toMatchObject({
      version: 1,
      status: "suspended",
      suspensionReason: "read_only"
    });
    await expect(
      reminders.reconcileReadOnly(
        ownerId,
        new Date("2026-08-10T09:00:00.000Z"),
        reconcileReadOnlyReminder,
        { limit: 1 }
      )
    ).resolves.toEqual({ resumed: 1, expired: 0, remaining: false });
    await expect(reminders.getById(ownerId, futureReminderId)).resolves.toMatchObject({
      version: 2,
      scheduleVersion: 2,
      status: "scheduled",
      suspensionReason: null,
      cancellationReason: null,
      deliveryKey: `${futureReminderId}:v2`
    });
    await expect(
      reminders.reconcileReadOnly(
        ownerId,
        new Date("2026-08-10T09:00:00.000Z"),
        reconcileReadOnlyReminder,
        { limit: 1 }
      )
    ).resolves.toEqual({ resumed: 0, expired: 0, remaining: false });
  });

  it("canonicalizes endpoint ownership and preserves a concurrently refreshed subscription", async () => {
    const subscriptions = createPushSubscriptionRepository(harness.database);
    const firstKeys = createECDH("prime256v1");
    firstKeys.generateKeys();
    const firstPublicKey = firstKeys.getPublicKey().toString("base64url");
    const first = await subscriptions.upsertForOwner(ownerId, {
      endpoint: "https://UPDATES.PUSH.SERVICES.MOZILLA.COM:443/intermediate/../wpush/shared-token",
      keys: {
        p256dh: firstPublicKey,
        auth: Buffer.alloc(16, 1).toString("base64url")
      },
      vapidPublicKey: firstPublicKey,
      expirationTime: null
    });
    expect(first.endpoint).toBe("https://updates.push.services.mozilla.com/wpush/shared-token");
    await expect(
      subscriptions.upsertForOwner(otherOwnerId, {
        endpoint: "https://updates.push.services.mozilla.com/wpush/shared-token",
        keys: {
          p256dh: firstPublicKey,
          auth: Buffer.alloc(16, 1).toString("base64url")
        },
        vapidPublicKey: firstPublicKey,
        expirationTime: null
      })
    ).rejects.toBeInstanceOf(PushSubscriptionOwnershipConflictError);

    const refreshedAt = new Date(first.updatedAt.getTime() + 1_000);
    await harness.queryRows(
      `update push_subscriptions
          set expiration_time = $1,
              updated_at = $2
        where id = $3::uuid
        returning id`,
      [new Date("2026-12-01T00:00:00.000Z"), refreshedAt, first.id]
    );
    await expect(
      subscriptions.deleteIfUnchanged(ownerId, {
        id: first.id,
        p256dh: first.p256dh,
        auth: first.auth,
        vapidPublicKey: first.vapidPublicKey,
        updatedAt: first.updatedAt
      })
    ).resolves.toBe(false);
    await expect(subscriptions.listForOwner(ownerId)).resolves.toMatchObject([
      { id: first.id, updatedAt: refreshedAt }
    ]);

    const rotatedKeys = createECDH("prime256v1");
    rotatedKeys.generateKeys();
    const rotated = await subscriptions.upsertForOwner(ownerId, {
      endpoint: first.endpoint,
      keys: {
        p256dh: rotatedKeys.getPublicKey().toString("base64url"),
        auth: Buffer.alloc(16, 2).toString("base64url")
      },
      vapidPublicKey: firstPublicKey,
      expirationTime: null
    });
    expect(rotated.id).not.toBe(first.id);
  });

  it("serializes competing ownership claims for the same new push endpoint", async () => {
    const subscriptions = createPushSubscriptionRepository(harness.database);
    const keys = createECDH("prime256v1");
    keys.generateKeys();
    const publicKey = keys.getPublicKey().toString("base64url");
    const input = {
      endpoint: "https://updates.push.services.mozilla.com/wpush/concurrent-token",
      keys: {
        p256dh: publicKey,
        auth: Buffer.alloc(16, 3).toString("base64url")
      },
      vapidPublicKey: publicKey,
      expirationTime: null
    };

    const results = await Promise.allSettled([
      subscriptions.upsertForOwner(ownerId, input),
      subscriptions.upsertForOwner(otherOwnerId, input)
    ]);
    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<PushSubscription> => result.status === "fulfilled"
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(PushSubscriptionOwnershipConflictError);
  });

  it("counts label usage only on the owner's non-Trash tasks", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const first = await tasksRepository.create(ownerId, { title: "First labelled task" });
    const completed = await tasksRepository.create(ownerId, { title: "Completed labelled task" });
    const label = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000001",
      name: "Imported label",
      expectedCount: 0
    });
    const firstAssignment = await labels.setTaskLabels(ownerId, first.id, {
      expectedTaskVersion: first.version,
      labelIds: [label.id]
    });
    const completedAssignment = await labels.setTaskLabels(ownerId, completed.id, {
      expectedTaskVersion: completed.version,
      labelIds: [label.id]
    });
    const completedTask = await tasksRepository.setCompletion(
      ownerId,
      completed.id,
      true,
      new Date("2026-08-10T08:00:00.000Z"),
      { expectedVersion: completedAssignment.taskVersion }
    );

    await expect(labels.countActiveTaskAssignments(ownerId, label.id)).resolves.toBe(2);
    await expect(labels.countActiveTaskAssignments(otherOwnerId, label.id)).resolves.toBe(0);

    await tasksRepository.trash(ownerId, first.id, {
      expectedVersion: firstAssignment.taskVersion
    });
    await expect(labels.countActiveTaskAssignments(ownerId, label.id)).resolves.toBe(1);

    await tasksRepository.trash(ownerId, completed.id, {
      expectedVersion: completedTask.version
    });
    await expect(labels.countActiveTaskAssignments(ownerId, label.id)).resolves.toBe(0);
  });

  it("stores one owner-scoped custom label icon and falls back when it is removed", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";
    const icon = {
      contentType: "image/png" as const,
      contentBase64: pngBase64,
      byteSize: Buffer.from(pngBase64, "base64").byteLength
    };
    const label = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000091",
      name: "Custom icon label",
      expectedCount: 0
    });

    await expect(labels.getCustomIcon(ownerId, label.id)).resolves.toBeNull();
    await expect(labels.listCustomIconLabelIds(ownerId)).resolves.toEqual([]);

    const stored = await labels.setCustomIcon(ownerId, label.id, icon, label.version);
    expect(stored.labelVersion).toBe(label.version + 1);
    expect(stored.icon).toMatchObject(icon);
    await expect(labels.listCustomIconLabelIds(ownerId)).resolves.toEqual([label.id]);
    // Another owner never sees the bytes even with the exact label ID.
    await expect(labels.listCustomIconLabelIds(otherOwnerId)).resolves.toEqual([]);
    await expect(labels.getCustomIcon(otherOwnerId, label.id)).rejects.toBeInstanceOf(
      AdvancedEntityNotFoundError
    );

    await expect(
      labels.setCustomIcon(ownerId, label.id, icon, label.version)
    ).rejects.toBeInstanceOf(AdvancedEntityVersionConflictError);
    await expect(
      labels.setCustomIcon(
        ownerId,
        label.id,
        { ...icon, byteSize: icon.byteSize + 1 },
        stored.labelVersion
      )
    ).rejects.toThrow();

    const removed = await labels.setCustomIcon(ownerId, label.id, null, stored.labelVersion);
    expect(removed.icon).toBeNull();
    await expect(labels.getCustomIcon(ownerId, label.id)).resolves.toBeNull();
    await expect(labels.listCustomIconLabelIds(ownerId)).resolves.toEqual([]);
  });

  it("persists one exact active global-label order and rejects stale versions", async () => {
    const labels = createTaskLabelRepository(harness.database);
    const first = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000081",
      name: "Alpha",
      expectedCount: 0
    });
    const second = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000082",
      name: "Beta",
      expectedCount: 1
    });
    const third = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000083",
      name: "Gamma",
      expectedCount: 2
    });

    const reordered = await labels.reorder(ownerId, {
      labelIds: [third.id, first.id, second.id],
      expectedVersions: {
        [first.id]: first.version,
        [second.id]: second.version,
        [third.id]: third.version
      }
    });

    expect(reordered.map(({ id, sortKey, version }) => ({ id, sortKey, version }))).toEqual([
      { id: third.id, sortKey: 1024, version: 2 },
      { id: first.id, sortKey: 2048, version: 2 },
      { id: second.id, sortKey: 3072, version: 2 }
    ]);
    await expect(labels.list(ownerId)).resolves.toMatchObject([
      { id: third.id },
      { id: first.id },
      { id: second.id }
    ]);
    await expect(
      labels.reorder(ownerId, {
        labelIds: [first.id, second.id, third.id],
        expectedVersions: {
          [first.id]: first.version,
          [second.id]: second.version,
          [third.id]: third.version
        }
      })
    ).rejects.toBeInstanceOf(AdvancedEntityVersionConflictError);
  });

  it("keeps List labels applicable only in their owning List and restores dormant assignments", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const firstList = await lists.create(ownerId, { name: "Client launch" });
    const secondList = await lists.create(ownerId, { name: "Operations" });
    const task = await tasksRepository.create(ownerId, { title: "Confirm approval" });
    const [organized] = await lists.assignTasks(
      ownerId,
      { taskIds: [task.id], listId: firstList.id },
      { expectedVersions: { [task.id]: task.version } }
    );
    if (!organized) throw new Error("Expected the task to be organized.");

    const globalLabel = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000011",
      name: "Waiting",
      expectedCount: 0
    });
    await expect(
      labels.create(ownerId, {
        id: "61000000-0000-4000-8000-000000000013",
        listId: firstList.id,
        name: " waiting ",
        expectedCount: 0
      })
    ).rejects.toThrow("already exists");
    const scopedLabel = await labels.create(ownerId, {
      id: "61000000-0000-4000-8000-000000000012",
      listId: firstList.id,
      name: "Client follow-up",
      colorToken: "teal",
      expectedCount: 0
    });
    const globalAssignment = await labels.setTaskLabels(ownerId, task.id, {
      expectedTaskVersion: organized.version,
      labelIds: [globalLabel.id]
    });
    const scopedAssignment = await labels.setTaskLabels(
      ownerId,
      task.id,
      {
        expectedTaskVersion: globalAssignment.taskVersion,
        labelIds: [scopedLabel.id]
      },
      { listId: firstList.id }
    );
    await expect(labels.listForTasks(ownerId, [task.id])).resolves.toMatchObject([
      { taskId: task.id, label: { id: scopedLabel.id, listId: firstList.id } },
      { taskId: task.id, label: { id: globalLabel.id, listId: null } }
    ]);

    const [movedAway] = await lists.assignTasks(
      ownerId,
      { taskIds: [task.id], listId: secondList.id },
      { expectedVersions: { [task.id]: scopedAssignment.taskVersion } }
    );
    if (!movedAway) throw new Error("Expected the task to move.");
    await expect(labels.listForTasks(ownerId, [task.id])).resolves.toMatchObject([
      { taskId: task.id, label: { id: globalLabel.id } }
    ]);
    await expect(
      labels.getForTask(ownerId, task.id, { listId: firstList.id })
    ).resolves.toMatchObject([{ id: scopedLabel.id }]);
    await expect(
      labels.setTaskLabels(
        ownerId,
        task.id,
        { expectedTaskVersion: movedAway.version, labelIds: [] },
        { listId: firstList.id }
      )
    ).rejects.toThrow("belongs to that List");

    await lists.assignTasks(
      ownerId,
      { taskIds: [task.id], listId: firstList.id },
      { expectedVersions: { [task.id]: movedAway.version } }
    );
    await expect(labels.listForTasks(ownerId, [task.id])).resolves.toHaveLength(2);
    await lists.remove(ownerId, firstList.id, {
      expectedVersion: firstList.version,
      unassignTasks: true
    });
    await expect(labels.getById(ownerId, scopedLabel.id)).resolves.toBeNull();
    await expect(labels.listForTasks(ownerId, [task.id])).resolves.toMatchObject([
      { taskId: task.id, label: { id: globalLabel.id } }
    ]);
  });

  it("versions checklist snapshots, case-insensitive labels, and validated saved views", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const checklist = createTaskChecklistRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const lists = createTaskListRepository(harness.database);
    const savedViews = createTaskSavedViewRepository(harness.database);
    const task = await tasksRepository.create(ownerId, { title: "Launch" });
    const checklistResult = await checklist.replace(ownerId, task.id, {
      expectedTaskVersion: task.version,
      expectedItemVersions: {},
      items: [
        {
          id: "50000000-0000-4000-8000-000000000001",
          title: "Review",
          completed: false,
          version: 1
        },
        {
          id: "50000000-0000-4000-8000-000000000002",
          title: "Ship",
          completed: false,
          version: 1
        }
      ]
    });
    expect(checklistResult).toMatchObject({
      taskVersion: task.version + 1,
      items: [{ title: "Review" }, { title: "Ship" }]
    });
    await expect(checklist.findTaskIdsByTitle(ownerId, "view")).resolves.toEqual([task.id]);
    await expect(checklist.findTaskIdsByTitle(otherOwnerId, "view")).resolves.toEqual([]);
    await expect(checklist.listProgressForTasks(ownerId, [task.id])).resolves.toEqual([
      { taskId: task.id, completed: 0, total: 2, plannedMinutes: 0 }
    ]);
    await expect(checklist.listProgressForTasks(otherOwnerId, [task.id])).resolves.toEqual([]);

    // Progress also reports the planned time of the checklist's linked tasks. Items without a
    // linked task contribute nothing, and the total stays every item.
    const linkedParent = await tasksRepository.create(ownerId, { title: "Release" });
    const draftTask = await tasksRepository.create(ownerId, {
      title: "Draft notes",
      plannedMinutes: 45
    });
    const shipTask = await tasksRepository.create(ownerId, {
      title: "Ship notes",
      plannedMinutes: 20
    });
    await checklist.replace(ownerId, linkedParent.id, {
      expectedTaskVersion: linkedParent.version,
      expectedItemVersions: {},
      items: [
        {
          id: "50000000-0000-4000-8000-000000000011",
          linkedTaskId: draftTask.id,
          title: "Draft notes",
          completed: false,
          version: 1
        },
        {
          id: "50000000-0000-4000-8000-000000000012",
          linkedTaskId: shipTask.id,
          title: "Ship notes",
          completed: false,
          version: 1
        },
        {
          id: "50000000-0000-4000-8000-000000000013",
          title: "Announce",
          completed: false,
          version: 1
        }
      ]
    });
    await expect(checklist.listProgressForTasks(ownerId, [linkedParent.id])).resolves.toEqual([
      { taskId: linkedParent.id, completed: 0, total: 3, plannedMinutes: 65 }
    ]);
    await expect(
      checklist.replace(ownerId, task.id, {
        expectedTaskVersion: checklistResult.taskVersion,
        expectedItemVersions: Object.fromEntries(
          checklistResult.items.map(({ id, version }) => [id, version])
        ),
        items: checklistResult.items.map((item, index) => ({
          id: item.id,
          title: index === 0 ? "Changed without a version" : item.title,
          completed: item.completed,
          version: item.version
        }))
      })
    ).rejects.toThrow("must advance its version");

    const urgent = await labels.create(ownerId, {
      id: "60000000-0000-4000-8000-000000000001",
      name: "Urgent",
      expectedCount: 0
    });
    expect(urgent.normalizedName).toBe("urgent");
    await expect(
      labels.create(ownerId, {
        id: "60000000-0000-4000-8000-000000000002",
        name: "URGENT",
        expectedCount: 1
      })
    ).rejects.toThrow();
    const assignment = await labels.setTaskLabels(ownerId, task.id, {
      expectedTaskVersion: checklistResult.taskVersion,
      labelIds: [urgent.id]
    });
    expect(assignment).toMatchObject({
      taskVersion: checklistResult.taskVersion + 1,
      labels: [{ id: urgent.id }]
    });
    await expect(
      labels.findMatchingTaskIds(ownerId, {
        labelIds: [urgent.id],
        match: "all"
      })
    ).resolves.toEqual([task.id]);
    await expect(labels.listForTasks(ownerId, [task.id])).resolves.toMatchObject([
      { taskId: task.id, label: { id: urgent.id, name: "Urgent" } }
    ]);
    await expect(labels.findTaskIdsByName(ownerId, "gent")).resolves.toEqual([task.id]);
    await expect(labels.findTaskIdsByName(otherOwnerId, "gent")).resolves.toEqual([]);
    await expect(
      labels.findMatchingTaskIds(otherOwnerId, {
        labelIds: [urgent.id],
        match: "any"
      })
    ).resolves.toEqual([]);
    const archived = await labels.setArchived(ownerId, urgent.id, true, urgent.version);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    await expect(labels.getForTask(ownerId, task.id)).resolves.toMatchObject([{ id: urgent.id }]);

    const list = await lists.create(ownerId, { name: "Launch" });
    const definition = {
      base: "all" as const,
      filters: [
        {
          field: "list" as const,
          operator: "is_any_of" as const,
          ids: [list.id]
        },
        {
          field: "label" as const,
          operator: "has_any" as const,
          ids: [urgent.id]
        },
        {
          field: "placement" as const,
          value: "planned" as const
        },
        {
          field: "due_state" as const,
          value: "upcoming" as const
        }
      ],
      sort: "priority_desc" as const
    };
    const firstView = await savedViews.create(ownerId, {
      id: "70000000-0000-4000-8000-000000000001",
      name: "Launch focus",
      definition,
      expectedCount: 0
    });
    const secondView = await savedViews.create(ownerId, {
      id: "70000000-0000-4000-8000-000000000002",
      name: "Launch backup",
      definition,
      expectedCount: 1
    });
    const reordered = await savedViews.move(ownerId, secondView.id, 0, secondView.version);
    expect(reordered.map(({ id }) => id)).toEqual([secondView.id, firstView.id]);
    expect(reordered[0]?.version).toBe(secondView.version + 1);
  });

  it("recolors and permanently removes archived labels without deleting tasks or broadening views", async () => {
    const tasksRepository = createTaskRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const savedViews = createTaskSavedViewRepository(harness.database);
    const task = await tasksRepository.create(ownerId, { title: "Keep after label deletion" });
    const label = await labels.create(ownerId, {
      id: "60000000-0000-4000-8000-000000000010",
      name: "Context",
      colorToken: "blue",
      expectedCount: 0
    });
    expect(label.colorToken).toBe("blue");
    const assignment = await labels.setTaskLabels(ownerId, task.id, {
      expectedTaskVersion: task.version,
      labelIds: [label.id]
    });

    const recolored = await labels.setColor(ownerId, label.id, "violet", label.version);
    expect(recolored).toMatchObject({ colorToken: "violet", version: label.version + 1 });
    const afterRecolor = await tasksRepository.getById(ownerId, task.id);
    expect(afterRecolor?.version).toBe(assignment.taskVersion + 1);
    await expect(labels.setColor(ownerId, label.id, "rose", label.version)).rejects.toBeInstanceOf(
      AdvancedEntityVersionConflictError
    );

    const view = await savedViews.create(ownerId, {
      id: "70000000-0000-4000-8000-000000000010",
      name: "Context view",
      expectedCount: 0,
      definition: {
        base: "all",
        filters: [{ field: "label", operator: "has_any", ids: [label.id] }],
        sort: "default"
      }
    });
    await expect(
      labels.remove(ownerId, label.id, { expectedVersion: recolored.version })
    ).rejects.toThrow("Archive the label");
    await expect(
      labels.remove(otherOwnerId, label.id, { expectedVersion: recolored.version })
    ).rejects.toThrow("not found");

    const archived = await labels.setArchived(ownerId, label.id, true, recolored.version);
    await expect(
      labels.remove(ownerId, label.id, { expectedVersion: recolored.version })
    ).rejects.toBeInstanceOf(AdvancedEntityVersionConflictError);
    const removed = await labels.remove(ownerId, label.id, {
      expectedVersion: archived.version
    });
    expect(removed).toEqual({
      labelId: label.id,
      version: archived.version,
      unassignedTaskCount: 1,
      invalidatedSavedViewIds: [view.id]
    });

    await expect(labels.getById(ownerId, label.id)).resolves.toBeNull();
    await expect(labels.getForTask(ownerId, task.id)).resolves.toEqual([]);
    const afterRemoval = await tasksRepository.getById(ownerId, task.id);
    expect(afterRemoval).toMatchObject({
      id: task.id,
      title: "Keep after label deletion",
      version: (afterRecolor?.version ?? assignment.taskVersion + 1) + 1
    });
    expect(afterRemoval?.revision).not.toBeNull();
    expect(afterRecolor?.revision).not.toBeNull();
    expect(afterRemoval!.revision!).toBeGreaterThan(afterRecolor!.revision!);
    await expect(savedViews.getById(ownerId, view.id)).resolves.toMatchObject({
      id: view.id,
      definition: {
        filters: [{ field: "label", ids: [label.id] }]
      },
      version: view.version
    });
  });

  it("serializes concurrent idempotency receipts without re-running the mutation", async () => {
    const receipts = createAdvancedMutationReceiptRepository(harness.database);
    const key = {
      idempotencyKey: "client-command-0001",
      operation: "tasks.recurrence.transition",
      fingerprint: "recurrence_digest_0001"
    };
    let executions = 0;
    const execute = () =>
      receipts.executeOnce(ownerId, key, async () => {
        executions += 1;
        return {
          resources: [{ kind: "recurrence_series", id: seriesId, version: 2 }]
        };
      });

    const concurrent = await Promise.all([execute(), execute()]);
    expect(concurrent.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
    expect(executions).toBe(1);
    await expect(
      receipts.executeOnce(ownerId, { ...key, operation: "tasks.recurrence.stop" }, async () => ({
        resources: []
      }))
    ).rejects.toBeInstanceOf(AdvancedMutationReplayConflictError);

    const maximumFingerprint = "A".repeat(256);
    await expect(
      harness.database
        .insert(advancedMutationReceipts)
        .values({
          ownerId,
          idempotencyKey: "client-command-max-fingerprint",
          operation: "tasks.recurrence.transition",
          fingerprint: maximumFingerprint,
          result: { resources: [] }
        })
        .returning({ fingerprint: advancedMutationReceipts.fingerprint })
    ).resolves.toEqual([{ fingerprint: maximumFingerprint }]);

    for (const [idempotencyKey, fingerprint] of [
      ["client-command-short-fingerprint", "A".repeat(15)],
      ["client-command-long-fingerprint", "A".repeat(257)],
      ["client-command-invalid-fingerprint", "valid_length_but_invalid!"]
    ]) {
      await expect(
        harness.database.insert(advancedMutationReceipts).values({
          ownerId,
          idempotencyKey,
          operation: "tasks.recurrence.transition",
          fingerprint,
          result: { resources: [] }
        })
      ).rejects.toMatchObject({
        cause: {
          code: "23514",
          constraint: "advanced_mutation_receipts_fingerprint_valid"
        }
      });
    }
  });

  it("purges staged import content while preserving commit and rollback provenance", async () => {
    const imports = createTaskImportRepository(harness.database);
    const batchId = "80000000-0000-4000-8000-000000000001";
    const importedTaskId = "90000000-0000-4000-8000-000000000001";
    const now = new Date("2026-08-10T08:00:00.000Z");
    const previewInput = {
      id: batchId,
      source: "uredan_csv" as const,
      sourceFingerprint: "source_fingerprint_0001",
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      previewVersion: 1,
      previewFingerprint: "preview_fingerprint_01",
      taskCount: 1,
      blockingErrorCount: 0,
      expiresAt: new Date("2026-08-10T09:00:00.000Z"),
      rows: [
        {
          sourceRow: 1,
          sourceId: "uredan-task-1",
          status: "valid" as const,
          payload: {
            status: "valid",
            sourceRow: 1,
            row: { title: "Imported task" }
          }
        }
      ]
    };
    const staged = await imports.stagePreview(ownerId, previewInput, now);
    expect(staged).toMatchObject({
      replayed: false,
      batch: { batch: { status: "preview_ready", version: 1 }, rows: [{ sourceRow: 1 }] }
    });
    const committing = await imports.beginCommit(
      ownerId,
      batchId,
      {
        expectedVersion: 1,
        idempotencyKey: "import-commit-0001",
        fingerprint: "import_commit_digest_01"
      },
      now
    );
    expect(committing.batch.batch.version).toBe(2);
    const committed = await imports.completeCommit(
      ownerId,
      batchId,
      {
        expectedVersion: 2,
        idempotencyKey: "import-commit-0001"
      },
      async (transaction) => {
        await transaction.insert(tasks).values({
          id: importedTaskId,
          ownerId,
          title: "Imported task",
          version: 1
        });
        return {
          tasks: [
            {
              taskId: importedTaskId,
              sourceRow: 1,
              initialVersion: 1
            }
          ],
          createdEntities: []
        };
      },
      now
    );
    expect(committed).toMatchObject({
      replayed: false,
      batch: {
        batch: { status: "committed", version: 3 },
        rows: [],
        importedTasks: [{ taskId: importedTaskId, initialVersion: 1 }]
      }
    });
    await expect(
      imports.completeCommit(ownerId, batchId, {
        expectedVersion: 2,
        idempotencyKey: "import-commit-0001"
      })
    ).resolves.toMatchObject({ replayed: true });
    await expect(imports.stagePreview(ownerId, previewInput, now)).rejects.toBeInstanceOf(
      AdvancedEntityConflictError
    );

    const importedTasks = createTaskRepository(harness.database);
    const activeImportedTask = await importedTasks.getById(ownerId, importedTaskId);
    if (!activeImportedTask) throw new Error("Expected committed import task.");
    const trashedImportedTask = await importedTasks.trash(ownerId, importedTaskId, {
      expectedVersion: activeImportedTask.version
    });
    await importedTasks.permanentlyDelete(ownerId, importedTaskId, {
      expectedVersion: trashedImportedTask.version
    });
    await expect(imports.getById(ownerId, batchId)).resolves.toMatchObject({
      importedTasks: [{ taskId: importedTaskId, initialVersion: 1 }]
    });

    const rollingBack = await imports.beginRollback(
      ownerId,
      batchId,
      {
        expectedVersion: 3,
        idempotencyKey: "import-rollback-01",
        fingerprint: "import_rollback_digest1"
      },
      now
    );
    expect(rollingBack.batch.batch.version).toBe(4);
    const rolledBack = await imports.completeRollback(
      ownerId,
      batchId,
      {
        expectedVersion: 4,
        idempotencyKey: "import-rollback-01"
      },
      async () => ({
        taskDispositions: [
          {
            taskId: importedTaskId,
            disposition: "missing",
            taskVersion: null
          }
        ],
        entityDispositions: []
      }),
      now
    );
    expect(rolledBack).toMatchObject({
      replayed: false,
      batch: {
        batch: { status: "rolled_back", version: 5 },
        importedTasks: [
          {
            taskId: importedTaskId,
            rollbackDisposition: "missing",
            rollbackTaskVersion: null
          }
        ]
      }
    });
  });

  it("purges expired previews oldest-first without crossing owners or commit state", async () => {
    const imports = createTaskImportRepository(harness.database);
    const stagedAt = new Date("2026-08-10T07:00:00.000Z");
    const purgeAt = new Date("2026-08-10T08:30:00.000Z");
    const oldestExpiredId = "81000000-0000-4000-8000-000000000001";
    const laterExpiredId = "82000000-0000-4000-8000-000000000001";
    const unexpiredId = "83000000-0000-4000-8000-000000000001";
    const otherOwnerExpiredId = "84000000-0000-4000-8000-000000000001";
    const committingId = "85000000-0000-4000-8000-000000000001";
    const racingId = "86000000-0000-4000-8000-000000000001";

    const stage = async (stagingOwnerId: string, batchId: string, expiresAt: Date) =>
      imports.stagePreview(
        stagingOwnerId,
        {
          id: batchId,
          source: "uredan_csv",
          sourceFingerprint: `source_${batchId.replaceAll("-", "")}`,
          mappingVersion: "v1",
          timezone: "Europe/Zagreb",
          previewVersion: 1,
          previewFingerprint: `preview_${batchId.replaceAll("-", "")}`,
          taskCount: 1,
          blockingErrorCount: 0,
          expiresAt,
          rows: [
            {
              sourceRow: 1,
              sourceId: `source-row-${batchId}`,
              status: "valid",
              payload: { status: "valid", sourceRow: 1 }
            }
          ]
        },
        stagedAt
      );

    await stage(ownerId, oldestExpiredId, new Date("2026-08-10T08:00:00.000Z"));
    await stage(otherOwnerId, otherOwnerExpiredId, new Date("2026-08-10T08:05:00.000Z"));
    await stage(ownerId, committingId, new Date("2026-08-10T08:10:00.000Z"));
    await stage(ownerId, laterExpiredId, new Date("2026-08-10T08:15:00.000Z"));
    await stage(ownerId, unexpiredId, new Date("2026-08-10T09:00:00.000Z"));
    await stage(ownerId, racingId, new Date("2026-08-10T08:20:00.000Z"));

    await imports.beginCommit(
      ownerId,
      committingId,
      {
        expectedVersion: 1,
        idempotencyKey: "import-commit-race-0001",
        fingerprint: "import_commit_race_digest_0001"
      },
      new Date("2026-08-10T07:30:00.000Z")
    );
    await expect(
      imports.purgeExpiredPreview(ownerId, committingId, 1, purgeAt)
    ).rejects.toBeInstanceOf(AdvancedEntityVersionConflictError);

    const race = await Promise.allSettled([
      imports.beginCommit(
        ownerId,
        racingId,
        {
          expectedVersion: 1,
          idempotencyKey: "import-commit-race-0002",
          fingerprint: "import_commit_race_digest_0002"
        },
        new Date("2026-08-10T08:19:59.000Z")
      ),
      imports.purgeExpiredPreviewsForOwner(ownerId, {
        batchId: racingId,
        limit: 1,
        now: purgeAt
      })
    ]);
    expect(race.some(({ status }) => status === "fulfilled")).toBe(true);
    const racedView = await imports.getById(ownerId, racingId);
    expect(racedView?.batch.version).toBe(2);
    expect(["committing", "cancelled"]).toContain(racedView?.batch.status);
    expect(racedView?.rows).toHaveLength(racedView?.batch.status === "committing" ? 1 : 0);

    await expect(
      imports.purgeExpiredPreviewsForOwner(ownerId, { limit: 1, now: purgeAt })
    ).resolves.toEqual({ purged: 1, hasMore: true });
    await expect(imports.getById(ownerId, oldestExpiredId)).resolves.toMatchObject({
      batch: { status: "cancelled", version: 2, stagingPurgedAt: purgeAt },
      rows: []
    });
    await expect(imports.getById(ownerId, laterExpiredId)).resolves.toMatchObject({
      batch: { status: "preview_ready", version: 1 },
      rows: [{ sourceRow: 1 }]
    });

    await expect(
      imports.purgeExpiredPreviewsForOwner(ownerId, {
        batchId: otherOwnerExpiredId,
        limit: 1,
        now: purgeAt
      })
    ).resolves.toEqual({ purged: 0, hasMore: false });
    await expect(imports.getById(otherOwnerId, otherOwnerExpiredId)).resolves.toMatchObject({
      batch: { status: "preview_ready" },
      rows: [{ sourceRow: 1 }]
    });

    await expect(
      imports.purgeExpiredPreviewsForOwner(ownerId, {
        batchId: laterExpiredId,
        limit: 1,
        now: purgeAt
      })
    ).resolves.toEqual({ purged: 1, hasMore: false });
    await expect(imports.getById(ownerId, unexpiredId)).resolves.toMatchObject({
      batch: { status: "preview_ready", version: 1 },
      rows: [{ sourceRow: 1 }]
    });

    await expect(imports.purgeExpiredPreviews({ limit: 10, now: purgeAt })).resolves.toEqual({
      purged: 1,
      hasMore: false
    });
    await expect(imports.getById(otherOwnerId, otherOwnerExpiredId)).resolves.toMatchObject({
      batch: { status: "cancelled", version: 2 },
      rows: []
    });
    await expect(imports.getById(ownerId, committingId)).resolves.toMatchObject({
      batch: { status: "committing", version: 2 },
      rows: [{ sourceRow: 1 }]
    });

    await expect(imports.purgeExpiredPreviews({ limit: 10, now: purgeAt })).resolves.toEqual({
      purged: 0,
      hasMore: false
    });
  });
});
