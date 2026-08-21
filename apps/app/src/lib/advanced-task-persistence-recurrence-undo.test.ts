import { ApplicationError } from "@uredan/application";
import {
  TaskConflictError,
  type TaskRecurrenceSeriesView,
  type TaskReminder,
  type TaskRepositoryDatabase,
  type TaskView
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const seriesId = "20000000-0000-4000-8000-000000000001";
const previousTaskId = "30000000-0000-4000-8000-000000000001";
const generatedTaskId = "30000000-0000-4000-8000-000000000002";
const now = new Date("2026-08-10T08:00:00.000Z");

const template = {
  title: "Review roadmap",
  notes: null,
  plannedMinutes: 30,
  priority: "high" as const,
  organization: { kind: "braindump" as const },
  labelIds: [],
  checklistTitles: [],
  reminder: null
};

function generatedTask(version = 1): TaskView {
  return {
    id: generatedTaskId,
    ownerId,
    title: template.title,
    notes: template.notes,
    originKind: null,
    originUrl: null,
    originEventId: null,
    plannedMinutes: template.plannedMinutes,
    plannedStartMinutes: null,
    priority: template.priority,
    plannedDate: "2026-08-11",
    backlogWeekStart: null,
    sortKey: 1024,
    positionKey: null,
    revision: null,
    completedAt: null,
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

function recurrenceSeries(
  reminder: TaskRecurrenceSeriesView["template"]["reminder"] = null
): TaskRecurrenceSeriesView {
  return {
    id: seriesId,
    ownerId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind: "planned_date",
    rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
    template: { ...template, reminder },
    version: 2,
    createdAt: now,
    updatedAt: now,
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
    }
  };
}

function skippedTask(): TaskView & { deletedAt: Date } {
  return {
    ...generatedTask(2),
    id: previousTaskId,
    plannedDate: "2026-08-10",
    deletedAt: now
  };
}

function reminderForGeneratedTask(overrides: Partial<TaskReminder> = {}): TaskReminder {
  return {
    id: "40000000-0000-4000-8000-000000000001",
    ownerId,
    taskId: generatedTaskId,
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
    deliveryKey: "recurrence-reminder-v1",
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function harness(
  options: {
    version?: number;
    reminder?: TaskReminder | null;
    templateReminder?: TaskRecurrenceSeriesView["template"]["reminder"];
    deleteConflict?: boolean;
  } = {}
) {
  const current = recurrenceSeries(options.templateReminder);
  const restored: TaskRecurrenceSeriesView = {
    ...current,
    version: 3,
    currentOccurrence: {
      ...current.currentOccurrence!,
      taskId: previousTaskId,
      sequence: 1,
      anchorDate: "2026-08-10",
      version: 3
    }
  };
  const state = {
    generatedPresent: true,
    previousTrashed: true,
    seriesVersion: 2
  };
  const getForTask = vi.fn(async (_ownerId: string, taskId: string) =>
    taskId === generatedTaskId ? (options.reminder ?? null) : null
  );
  const deleteActiveGeneratedTask = vi.fn(async () => {
    if (options.deleteConflict) throw new TaskConflictError();
    state.generatedPresent = false;
  });
  const scoped = {
    reminders: { getForTask },
    tasks: {
      getByIdIncludingTrash: vi.fn(async () =>
        state.previousTrashed ? skippedTask() : generatedTask(3)
      ),
      restore: vi.fn(async () => {
        state.previousTrashed = false;
        return generatedTask(3);
      }),
      getById: vi.fn(async () =>
        state.generatedPresent ? generatedTask(options.version ?? 1) : null
      ),
      deleteActiveGeneratedTask
    }
  } as unknown as AdvancedRepositories;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      _input: unknown,
      applyEffects?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      const snapshot = { ...state };
      try {
        await applyEffects?.({} as TaskRepositoryDatabase);
        state.seriesVersion = 3;
        return restored;
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }
  );
  const repositories = {
    recurrence: {
      getById: vi.fn(async () => current),
      persistTransition
    }
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({
    repositories,
    repositoriesFor: () => scoped
  });

  return { deleteActiveGeneratedTask, getForTask, port, state };
}

const undoCommand = {
  kind: "undo_skip" as const,
  expectedVersion: 2,
  idempotencyKey: "50000000-0000-4000-8000-000000000001",
  previousOccurrence: {
    id: previousTaskId,
    sequence: 1,
    anchorDate: "2026-08-10"
  },
  generatedOccurrenceId: generatedTaskId
};

const reopenCommand = {
  kind: "reopen_completed" as const,
  expectedVersion: 2,
  idempotencyKey: "50000000-0000-4000-8000-000000000002",
  previousOccurrence: {
    id: previousTaskId,
    sequence: 1,
    anchorDate: "2026-08-10"
  },
  generatedOccurrenceId: generatedTaskId,
  expectedOccurrenceVersion: 2
};

function completedPreviousTask(): TaskView {
  return {
    ...generatedTask(2),
    id: previousTaskId,
    plannedDate: "2026-08-10",
    completedAt: now
  };
}

function reopenHarness(options: { generatedCompleted?: boolean } = {}) {
  const current = recurrenceSeries();
  const restored: TaskRecurrenceSeriesView = {
    ...current,
    version: 3,
    currentOccurrence: {
      ...current.currentOccurrence!,
      taskId: previousTaskId,
      sequence: 1,
      anchorDate: "2026-08-10",
      version: 3
    }
  };
  const state = {
    generatedTrashed: false,
    previousCompleted: true,
    seriesVersion: 2
  };
  const follower = {
    ...generatedTask(5),
    title: "Edited incomplete follower",
    completedAt: options.generatedCompleted ? now : null
  };
  const trash = vi.fn(
    async (
      _ownerId: string,
      taskId: string,
      _options: unknown,
      afterChange?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      expect(taskId).toBe(generatedTaskId);
      await afterChange?.({} as TaskRepositoryDatabase);
      state.generatedTrashed = true;
      return { ...follower, deletedAt: now, version: follower.version + 1 };
    }
  );
  const setCompletion = vi.fn(async (_ownerId: string, taskId: string, completed: boolean) => {
    expect(taskId).toBe(previousTaskId);
    expect(completed).toBe(false);
    state.previousCompleted = false;
    return { ...completedPreviousTask(), completedAt: null, version: 3 };
  });
  const scoped = {
    reminders: { getForTask: vi.fn().mockResolvedValue(null) },
    tasks: {
      getById: vi.fn(async (_ownerId: string, taskId: string) =>
        taskId === previousTaskId
          ? state.previousCompleted
            ? completedPreviousTask()
            : { ...completedPreviousTask(), completedAt: null, version: 3 }
          : state.generatedTrashed
            ? null
            : follower
      ),
      trash,
      setCompletion
    }
  } as unknown as AdvancedRepositories;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      input: { occurrence: { kind: string; generatedTaskId: string } },
      applyEffects?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      expect(input.occurrence).toMatchObject({
        kind: "reopen_completed",
        generatedTaskId,
        previous: {
          taskId: previousTaskId,
          sequence: 1,
          anchorDate: "2026-08-10"
        }
      });
      const snapshot = { ...state };
      try {
        await applyEffects?.({} as TaskRepositoryDatabase);
        state.seriesVersion = 3;
        return restored;
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }
  );
  const repositories = {
    recurrence: {
      getById: vi.fn(async () => current),
      persistTransition
    }
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({
    repositories,
    repositoriesFor: () => scoped
  });

  return { port, setCompletion, state, trash };
}

describe("recurrence skip Undo persistence", () => {
  it("atomically removes only the untouched generated rollback artifact", async () => {
    const { deleteActiveGeneratedTask, getForTask, port, state } = harness();

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoCommand })
    ).resolves.toMatchObject({
      id: seriesId,
      version: 3,
      currentOccurrence: { id: previousTaskId }
    });

    expect(deleteActiveGeneratedTask).toHaveBeenCalledWith(ownerId, generatedTaskId, {
      expectedVersion: 1
    });
    expect(getForTask).toHaveBeenCalledWith(ownerId, generatedTaskId, {
      forUpdate: true
    });
    expect(state).toEqual({
      generatedPresent: false,
      previousTrashed: false,
      seriesVersion: 3
    });
  });

  it("returns a structured conflict and rolls back when the generated task was edited", async () => {
    const { deleteActiveGeneratedTask, port, state } = harness({ version: 2 });

    const error = await port
      .applyRecurrence(ownerId, { seriesId, command: undoCommand })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ApplicationError);
    expect(error).toMatchObject({
      code: "CONFLICT",
      details: {
        conflictKind: "recurrence_undo_generated_occurrence_changed",
        seriesId,
        occurrenceId: generatedTaskId
      }
    });
    expect(deleteActiveGeneratedTask).not.toHaveBeenCalled();
    expect(state).toEqual({
      generatedPresent: true,
      previousTrashed: true,
      seriesVersion: 2
    });
  });

  it("preserves a generated occurrence when reminder state was added after materialization", async () => {
    const { deleteActiveGeneratedTask, port, state } = harness({
      reminder: reminderForGeneratedTask()
    });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoCommand })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: {
        conflictKind: "recurrence_undo_generated_occurrence_changed",
        occurrenceId: generatedTaskId
      }
    });
    expect(deleteActiveGeneratedTask).not.toHaveBeenCalled();
    expect(state.generatedPresent).toBe(true);
    expect(state.previousTrashed).toBe(true);
  });

  it("removes an untouched generated occurrence with its exact template reminder", async () => {
    const { deleteActiveGeneratedTask, port, state } = harness({
      templateReminder: {
        dayOffsetFromAnchor: 0,
        localTime: "09:30"
      },
      reminder: reminderForGeneratedTask()
    });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoCommand })
    ).resolves.toMatchObject({
      version: 3,
      currentOccurrence: { id: previousTaskId }
    });
    expect(deleteActiveGeneratedTask).toHaveBeenCalledWith(ownerId, generatedTaskId, {
      expectedVersion: 1
    });
    expect(state.generatedPresent).toBe(false);
  });

  it.each([
    ["version", { version: 2, scheduleVersion: 2 }],
    [
      "delivery status",
      {
        status: "delivered" as const,
        deliveredAt: new Date("2026-08-11T07:30:00.000Z")
      }
    ],
    ["scheduled time", { localTime: "10:00" }],
    [
      "delivery claim",
      {
        deliveryClaimedAt: new Date("2026-08-11T07:25:00.000Z"),
        deliveryClaimToken: "60000000-0000-4000-8000-000000000001"
      }
    ],
    ["delivery attempt", { deliveryAttempts: 1 }],
    ["scheduled retry", { nextDeliveryAttemptAt: new Date("2026-08-11T07:35:00.000Z") }]
  ])("preserves a template-reminded occurrence after its %s changes", async (_name, change) => {
    const { deleteActiveGeneratedTask, port, state } = harness({
      templateReminder: {
        dayOffsetFromAnchor: 0,
        localTime: "09:30"
      },
      reminder: reminderForGeneratedTask(change)
    });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoCommand })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: {
        conflictKind: "recurrence_undo_generated_occurrence_changed",
        occurrenceId: generatedTaskId
      }
    });
    expect(deleteActiveGeneratedTask).not.toHaveBeenCalled();
    expect(state.generatedPresent).toBe(true);
    expect(state.previousTrashed).toBe(true);
  });

  it("maps a version-one delete race to the same atomic conflict", async () => {
    const { port, state } = harness({ deleteConflict: true });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoCommand })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      details: {
        conflictKind: "recurrence_undo_generated_occurrence_changed",
        occurrenceId: generatedTaskId
      }
    });
    expect(state).toEqual({
      generatedPresent: true,
      previousTrashed: true,
      seriesVersion: 2
    });
  });
});

describe("completed recurrence reopen persistence", () => {
  it("moves an edited incomplete follower to recoverable Trash", async () => {
    const { port, setCompletion, state, trash } = reopenHarness();

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: reopenCommand })
    ).resolves.toMatchObject({
      id: seriesId,
      version: 3,
      currentOccurrence: { id: previousTaskId }
    });

    expect(trash).toHaveBeenCalledWith(
      ownerId,
      generatedTaskId,
      { expectedVersion: 5 },
      expect.any(Function)
    );
    expect(setCompletion).toHaveBeenCalledWith(ownerId, previousTaskId, false, expect.any(Date), {
      expectedVersion: 2
    });
    expect(state).toEqual({
      generatedTrashed: true,
      previousCompleted: false,
      seriesVersion: 3
    });
  });

  it("preserves both occurrences when the generated follower is already complete", async () => {
    const { port, setCompletion, state, trash } = reopenHarness({ generatedCompleted: true });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: reopenCommand })
    ).rejects.toMatchObject({
      name: "ApplicationError",
      code: "CONFLICT"
    });

    expect(trash).not.toHaveBeenCalled();
    expect(setCompletion).not.toHaveBeenCalled();
    expect(state).toEqual({
      generatedTrashed: false,
      previousCompleted: true,
      seriesVersion: 2
    });
  });
});
