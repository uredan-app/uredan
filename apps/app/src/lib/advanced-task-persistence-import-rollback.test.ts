import type {
  TaskImportBatchView,
  TaskRecurrenceSeriesView,
  TaskReminder,
  TaskRepositoryDatabase,
  TaskView
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const batchId = "20000000-0000-4000-8000-000000000001";
const importedTaskId = "30000000-0000-4000-8000-000000000001";
const generatedTaskId = "30000000-0000-4000-8000-000000000002";
const seriesId = "40000000-0000-4000-8000-000000000001";
const importedReminderId = "50000000-0000-4000-8000-000000000001";
const generatedReminderId = "50000000-0000-4000-8000-000000000002";
const createdLabelId = "60000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");

function importedTask(version = 2): TaskView {
  return {
    id: importedTaskId,
    ownerId,
    title: "Imported weekly report",
    notes: null,
    originKind: null,
    originUrl: null,
    originEventId: null,
    plannedMinutes: null,
    plannedStartMinutes: null,
    priority: "none",
    plannedDate: "2026-08-07",
    backlogWeekStart: null,
    sortKey: 1024,
    positionKey: null,
    revision: null,
    completedAt: now,
    rolloverCount: 0,
    version,
    listId: null,
    organizationSortKey: 1024,
    dueDate: null,
    dueTime: null,
    createdAt: now,
    updatedAt: now
  };
}

function reminder(taskId: string, id: string): TaskReminder {
  return {
    id,
    ownerId,
    taskId,
    version: 1,
    scheduleVersion: 1,
    localDate: "2026-08-11",
    localTime: "09:30",
    timezone: "Europe/Zagreb",
    scheduleKind: "exact",
    dueOffsetMinutes: null,
    plannedStartOffsetMinutes: null,
    resolvedAt: new Date("2026-08-11T07:30:00.000Z"),
    resolution: "exact",
    status: "scheduled",
    deliveryKey: `${id}:v1`,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: now,
    updatedAt: now
  };
}

function recurrenceSeries(): TaskRecurrenceSeriesView {
  return {
    id: seriesId,
    ownerId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind: "planned_date",
    rule: {
      kind: "weekly",
      interval: 1,
      weekdays: [1],
      endsOn: null,
      occurrenceCount: null
    },
    template: {
      title: "Imported weekly report",
      notes: null,
      plannedMinutes: null,
      priority: "none",
      organization: { kind: "braindump" },
      labelIds: [],
      checklistTitles: [],
      reminder: null
    },
    version: 2,
    exceptionDates: [],
    currentOccurrence: {
      taskId: generatedTaskId,
      ownerId,
      seriesId,
      sequence: 2,
      anchorDate: "2026-08-11",
      status: "active",
      version: 1,
      closedAt: null,
      createdAt: now,
      updatedAt: now
    },
    createdAt: now,
    updatedAt: now
  };
}

function importView(
  status: "committed" | "rolling_back" | "rolled_back",
  includeCreatedLabel = false
): TaskImportBatchView {
  const rollbackStarted = status !== "committed";
  return {
    batch: {
      id: batchId,
      ownerId,
      source: "todoist_csv",
      sourceFingerprint: "sourceFingerprint0000000000000000000000000000000000000000",
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      previewVersion: 1,
      previewFingerprint: "previewFingerprint000000000000000000000000000000000000000",
      taskCount: 1,
      blockingErrorCount: 0,
      status,
      version: status === "committed" ? 3 : status === "rolling_back" ? 4 : 5,
      commitIdempotencyKey: "import-commit-key-0001",
      commitFingerprint: "commitFingerprint0000000000000000000000000000000000000000",
      rollbackIdempotencyKey: rollbackStarted ? "import-rollback-key-0001" : null,
      rollbackFingerprint: rollbackStarted
        ? "rollbackFingerprint00000000000000000000000000000000000000"
        : null,
      committedAt: now,
      cancelledAt: null,
      rolledBackAt: status === "rolled_back" ? now : null,
      stagingPurgedAt: now,
      expiresAt: new Date("2026-08-11T08:00:00.000Z"),
      createdAt: now,
      updatedAt: now
    },
    rows: [],
    importedTasks: [
      {
        ownerId,
        batchId,
        taskId: importedTaskId,
        sourceRow: 1,
        initialVersion: 1,
        rollbackDisposition: status === "rolled_back" ? "trashed" : "pending",
        rollbackTaskVersion: status === "rolled_back" ? 3 : null,
        rolledBackAt: status === "rolled_back" ? now : null,
        createdAt: now
      }
    ],
    createdEntities: includeCreatedLabel
      ? [
          {
            ownerId,
            batchId,
            entityKind: "label",
            entityId: createdLabelId,
            rollbackDisposition: status === "rolled_back" ? "archived" : "pending",
            rolledBackAt: status === "rolled_back" ? now : null,
            createdAt: now
          }
        ]
      : []
  };
}

function harness(
  options: {
    failTrash?: boolean;
    labelUsageCount?: number;
    failLabelArchive?: boolean;
  } = {}
) {
  const includeCreatedLabel = options.labelUsageCount !== undefined;
  const state = {
    seriesStatus: "active" as "active" | "stopped",
    currentDetached: false,
    generatedReminderStatus: "scheduled" as "scheduled" | "cancelled",
    importedReminderStatus: "scheduled" as "scheduled" | "cancelled",
    importedTrashed: false,
    labelArchived: false
  };
  const calls: string[] = [];
  const series = recurrenceSeries();
  const getForTask = vi.fn(async (_ownerId: string, taskId: string) => {
    calls.push(`reminder.get:${taskId}`);
    if (taskId === generatedTaskId && state.generatedReminderStatus === "scheduled") {
      return reminder(generatedTaskId, generatedReminderId);
    }
    if (taskId === importedTaskId && state.importedReminderStatus === "scheduled") {
      return reminder(importedTaskId, importedReminderId);
    }
    return null;
  });
  const saveReminder = vi.fn(
    async (
      _ownerId: string,
      input: {
        taskId: string;
        status: "cancelled";
        cancellationReason: "series_stopped" | "task_trashed";
      }
    ) => {
      calls.push(`reminder.save:${input.taskId}:${input.cancellationReason}`);
      if (input.taskId === generatedTaskId) state.generatedReminderStatus = "cancelled";
      if (input.taskId === importedTaskId) state.importedReminderStatus = "cancelled";
      return {
        ...reminder(
          input.taskId,
          input.taskId === generatedTaskId ? generatedReminderId : importedReminderId
        ),
        ...input
      };
    }
  );
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      input: {
        status: "stopped";
        occurrence: { kind: "detach"; taskId: string } | { kind: "preserve" };
      }
    ) => {
      calls.push("recurrence.persist");
      state.seriesStatus = input.status;
      state.currentDetached =
        input.occurrence.kind === "detach" && input.occurrence.taskId === generatedTaskId;
      return {
        ...series,
        status: "stopped" as const,
        version: series.version + 1,
        currentOccurrence: null
      };
    }
  );
  const trash = vi.fn(async () => {
    calls.push("task.trash");
    if (options.failTrash) throw new Error("The imported task could not be trashed.");
    state.importedTrashed = true;
    return importedTask(3);
  });
  const countActiveTaskAssignments = vi.fn(async () => {
    calls.push("label.count-active-assignments");
    return options.labelUsageCount ?? 0;
  });
  const setArchived = vi.fn(async () => {
    calls.push("label.archive");
    if (options.failLabelArchive) {
      throw new Error("The imported label changed during rollback.");
    }
    state.labelArchived = true;
    return {
      id: createdLabelId,
      ownerId,
      name: "Imported",
      normalizedName: "imported",
      archivedAt: now,
      version: 2,
      createdAt: now,
      updatedAt: now
    };
  });
  const scoped = {
    recurrence: {
      getByTask: vi.fn(async () => {
        calls.push("recurrence.get");
        return state.seriesStatus === "active" ? series : { ...series, status: "stopped" };
      }),
      persistTransition
    },
    reminders: {
      getForTask,
      save: saveReminder
    },
    tasks: {
      getByIdIncludingTrash: vi.fn(async () => {
        calls.push("task.get");
        return state.importedTrashed
          ? ({ ...importedTask(3), deletedAt: now } as TaskView & { deletedAt: Date })
          : importedTask();
      }),
      trash
    },
    labels: {
      getById: vi.fn(async () =>
        includeCreatedLabel
          ? {
              id: createdLabelId,
              ownerId,
              name: "Imported",
              normalizedName: "imported",
              archivedAt: state.labelArchived ? now : null,
              version: state.labelArchived ? 2 : 1,
              createdAt: now,
              updatedAt: now
            }
          : null
      ),
      countActiveTaskAssignments,
      setArchived
    }
  } as unknown as AdvancedRepositories;

  const callbackDatabase = {} as TaskRepositoryDatabase;
  const completeRollback = vi.fn(
    async (
      _ownerId: string,
      _batchId: string,
      _input: unknown,
      rollback?: (database: TaskRepositoryDatabase) => Promise<unknown>
    ) => {
      const snapshot = { ...state };
      try {
        await rollback?.(callbackDatabase);
        return {
          batch: importView("rolled_back", includeCreatedLabel),
          replayed: false
        };
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }
  );
  const root = {
    imports: {
      getById: vi.fn(async () => importView("committed", includeCreatedLabel)),
      beginRollback: vi.fn(async () => ({
        batch: importView("rolling_back", includeCreatedLabel),
        replayed: false
      })),
      completeRollback
    },
    tasks: {
      getByIdIncludingTrash: vi.fn(async () => importedTask())
    }
  } as unknown as AdvancedRepositories;
  const repositoriesFor = vi.fn((database: TaskRepositoryDatabase) => {
    expect(database).toBe(callbackDatabase);
    return scoped;
  });
  const port = createAdvancedTaskPersistencePort({ repositories: root, repositoriesFor });

  return {
    calls,
    completeRollback,
    countActiveTaskAssignments,
    getForTask,
    persistTransition,
    port,
    repositoriesFor,
    saveReminder,
    setArchived,
    state,
    trash
  };
}

describe("import rollback lifecycle persistence", () => {
  it("stops an advanced series, detaches its current task, cancels reminders, and trashes only provenance", async () => {
    const {
      calls,
      getForTask,
      persistTransition,
      port,
      repositoriesFor,
      saveReminder,
      state,
      trash
    } = harness();

    await expect(
      port.rollbackImport(ownerId, {
        batchId,
        idempotencyKey: "import-rollback-key-0001",
        confirmEditedTasks: true
      })
    ).resolves.toMatchObject({
      kind: "rolled_back",
      batch: { id: batchId, status: "rolled_back" },
      replayed: false
    });

    expect(repositoriesFor).toHaveBeenCalledTimes(1);
    expect(persistTransition).toHaveBeenCalledWith(
      ownerId,
      seriesId,
      expect.objectContaining({
        expectedVersion: 2,
        status: "stopped",
        occurrence: { kind: "detach", taskId: generatedTaskId }
      })
    );
    expect(getForTask).toHaveBeenCalledWith(ownerId, generatedTaskId, { forUpdate: true });
    expect(getForTask).toHaveBeenCalledWith(ownerId, importedTaskId, { forUpdate: true });
    expect(
      saveReminder.mock.calls.map(([, input]) => ({
        taskId: input.taskId,
        status: input.status,
        cancellationReason: input.cancellationReason
      }))
    ).toEqual([
      {
        taskId: generatedTaskId,
        status: "cancelled",
        cancellationReason: "series_stopped"
      },
      {
        taskId: importedTaskId,
        status: "cancelled",
        cancellationReason: "task_trashed"
      }
    ]);
    expect(trash).toHaveBeenCalledWith(ownerId, importedTaskId, { expectedVersion: 2 });
    expect(trash).not.toHaveBeenCalledWith(ownerId, generatedTaskId, expect.anything());
    expect(calls).toEqual([
      "recurrence.get",
      "recurrence.persist",
      `reminder.get:${generatedTaskId}`,
      `reminder.save:${generatedTaskId}:series_stopped`,
      `reminder.get:${importedTaskId}`,
      `reminder.save:${importedTaskId}:task_trashed`,
      "task.get",
      "task.trash"
    ]);
    expect(state).toEqual({
      seriesStatus: "stopped",
      currentDetached: true,
      generatedReminderStatus: "cancelled",
      importedReminderStatus: "cancelled",
      importedTrashed: true,
      labelArchived: false
    });
  });

  it("rolls recurrence and reminder effects back when the task cannot move to Trash", async () => {
    const { port, state } = harness({ failTrash: true });

    await expect(
      port.rollbackImport(ownerId, {
        batchId,
        idempotencyKey: "import-rollback-key-0001",
        confirmEditedTasks: true
      })
    ).rejects.toThrow("The imported task could not be trashed.");

    expect(state).toEqual({
      seriesStatus: "active",
      currentDetached: false,
      generatedReminderStatus: "scheduled",
      importedReminderStatus: "scheduled",
      importedTrashed: false,
      labelArchived: false
    });
  });

  it("archives a batch-created label after its only assigned task moves to Trash", async () => {
    const { calls, countActiveTaskAssignments, port, setArchived, state } = harness({
      labelUsageCount: 0
    });

    await expect(
      port.rollbackImport(ownerId, {
        batchId,
        idempotencyKey: "import-rollback-key-0001",
        confirmEditedTasks: true
      })
    ).resolves.toMatchObject({ kind: "rolled_back" });

    expect(countActiveTaskAssignments).toHaveBeenCalledWith(ownerId, createdLabelId);
    expect(setArchived).toHaveBeenCalledWith(ownerId, createdLabelId, true, 1);
    expect(calls.indexOf("task.trash")).toBeLessThan(
      calls.indexOf("label.count-active-assignments")
    );
    expect(state.importedTrashed).toBe(true);
    expect(state.labelArchived).toBe(true);
  });

  it("retains a batch-created label assigned to another active owner task", async () => {
    const { countActiveTaskAssignments, port, setArchived, state } = harness({
      labelUsageCount: 1
    });

    await expect(
      port.rollbackImport(ownerId, {
        batchId,
        idempotencyKey: "import-rollback-key-0001",
        confirmEditedTasks: true
      })
    ).resolves.toMatchObject({ kind: "rolled_back" });

    expect(countActiveTaskAssignments).toHaveBeenCalledWith(ownerId, createdLabelId);
    expect(setArchived).not.toHaveBeenCalled();
    expect(state.importedTrashed).toBe(true);
    expect(state.labelArchived).toBe(false);
  });

  it("rolls task and lifecycle effects back when the label archive CAS fails", async () => {
    const { port, state } = harness({
      labelUsageCount: 0,
      failLabelArchive: true
    });

    await expect(
      port.rollbackImport(ownerId, {
        batchId,
        idempotencyKey: "import-rollback-key-0001",
        confirmEditedTasks: true
      })
    ).rejects.toThrow("The imported label changed during rollback.");

    expect(state).toEqual({
      seriesStatus: "active",
      currentDetached: false,
      generatedReminderStatus: "scheduled",
      importedReminderStatus: "scheduled",
      importedTrashed: false,
      labelArchived: false
    });
  });
});
