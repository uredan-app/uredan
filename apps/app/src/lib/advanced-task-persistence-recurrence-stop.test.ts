import type { TaskRecurrenceSeriesView, TaskReminder, TaskRepositoryDatabase } from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const seriesId = "20000000-0000-4000-8000-000000000001";
const occurrenceTaskId = "30000000-0000-4000-8000-000000000001";
const reminderId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");

function activeSeries(): TaskRecurrenceSeriesView {
  return {
    id: seriesId,
    ownerId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind: "planned_date",
    rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
    template: {
      title: "Review roadmap",
      notes: null,
      plannedMinutes: 30,
      priority: "high",
      organization: { kind: "braindump" },
      labelIds: [],
      checklistTitles: [],
      reminder: {
        dayOffsetFromAnchor: 0,
        localTime: "09:30"
      }
    },
    version: 2,
    exceptionDates: [],
    currentOccurrence: {
      taskId: occurrenceTaskId,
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

function scheduledReminder(): TaskReminder {
  return {
    id: reminderId,
    ownerId,
    taskId: occurrenceTaskId,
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
    updatedAt: now
  };
}

function stoppedSeries(): TaskRecurrenceSeriesView {
  return {
    ...activeSeries(),
    status: "stopped",
    version: 3,
    currentOccurrence: null
  };
}

function cancelledStopReminder(overrides: Partial<TaskReminder> = {}): TaskReminder {
  return {
    ...scheduledReminder(),
    version: 2,
    scheduleVersion: 2,
    status: "cancelled",
    cancellationReason: "series_stopped",
    ...overrides
  };
}

function harness(options: { failReminderSave?: boolean } = {}) {
  const series = activeSeries();
  const reminder = scheduledReminder();
  const state = {
    seriesStatus: "active" as "active" | "stopped",
    currentDetached: false,
    reminderStatus: "scheduled" as "scheduled" | "cancelled"
  };
  const calls: string[] = [];

  const getForTask = vi.fn(
    async (_ownerId: string, taskId: string, _options?: { forUpdate?: boolean }) => {
      calls.push(`reminder.get:${taskId}`);
      return state.reminderStatus === "scheduled" ? reminder : null;
    }
  );
  const saveReminder = vi.fn(
    async (
      _ownerId: string,
      input: {
        taskId: string;
        status: "cancelled";
        cancellationReason: "series_stopped";
      },
      _expectedVersion: number
    ) => {
      calls.push(`reminder.save:${input.taskId}:${input.cancellationReason}`);
      if (options.failReminderSave) {
        throw new Error("The occurrence reminder could not be cancelled.");
      }
      state.reminderStatus = "cancelled";
      return {
        ...reminder,
        ...input,
        version: 2,
        scheduleVersion: 2
      };
    }
  );
  const callbackDatabase = {} as TaskRepositoryDatabase;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      input: {
        status: "stopped";
        occurrence: { kind: "detach"; taskId: string };
      },
      applyEffects?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      calls.push("recurrence.persist");
      const snapshot = { ...state };
      state.currentDetached =
        input.occurrence.kind === "detach" && input.occurrence.taskId === occurrenceTaskId;
      try {
        await applyEffects?.(callbackDatabase);
        state.seriesStatus = "stopped";
        return {
          ...series,
          status: "stopped" as const,
          version: series.version + 1,
          currentOccurrence: null
        };
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }
  );
  const repositories = {
    recurrence: {
      getById: vi.fn(async () => series),
      persistTransition
    }
  } as unknown as AdvancedRepositories;
  const scoped = {
    reminders: {
      getForTask,
      save: saveReminder
    }
  } as unknown as AdvancedRepositories;
  const repositoriesFor = vi.fn((database: TaskRepositoryDatabase) => {
    expect(database).toBe(callbackDatabase);
    return scoped;
  });
  const port = createAdvancedTaskPersistencePort({ repositories, repositoriesFor });

  return {
    calls,
    getForTask,
    persistTransition,
    port,
    repositoriesFor,
    saveReminder,
    state
  };
}

const stopCommand = {
  kind: "stop" as const,
  expectedVersion: 2,
  idempotencyKey: "recurrence-stop-0001"
};

const undoStopCommand = {
  kind: "undo_stop" as const,
  expectedVersion: 3,
  idempotencyKey: "recurrence-stop-undo-0001",
  occurrence: {
    id: occurrenceTaskId,
    sequence: 2,
    anchorDate: "2026-08-11"
  }
};

describe("recurrence stop lifecycle persistence", () => {
  it("atomically detaches the current occurrence and cancels its scheduled reminder", async () => {
    const { calls, getForTask, persistTransition, port, repositoriesFor, saveReminder, state } =
      harness();

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: stopCommand })
    ).resolves.toMatchObject({
      id: seriesId,
      status: "stopped",
      version: 3,
      currentOccurrence: null
    });

    expect(persistTransition).toHaveBeenCalledWith(
      ownerId,
      seriesId,
      expect.objectContaining({
        expectedVersion: 2,
        status: "stopped",
        occurrence: { kind: "detach", taskId: occurrenceTaskId }
      }),
      expect.any(Function)
    );
    expect(repositoriesFor).toHaveBeenCalledTimes(1);
    expect(getForTask).toHaveBeenCalledWith(ownerId, occurrenceTaskId, {
      forUpdate: true
    });
    expect(saveReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        taskId: occurrenceTaskId,
        status: "cancelled",
        cancellationReason: "series_stopped"
      }),
      1
    );
    expect(calls).toEqual([
      "recurrence.persist",
      `reminder.get:${occurrenceTaskId}`,
      `reminder.save:${occurrenceTaskId}:series_stopped`
    ]);
    expect(state).toEqual({
      seriesStatus: "stopped",
      currentDetached: true,
      reminderStatus: "cancelled"
    });
  });

  it("rolls the detached occurrence back when reminder cancellation fails", async () => {
    const { port, state } = harness({ failReminderSave: true });

    await expect(port.applyRecurrence(ownerId, { seriesId, command: stopCommand })).rejects.toThrow(
      "The occurrence reminder could not be cancelled."
    );

    expect(state).toEqual({
      seriesStatus: "active",
      currentDetached: false,
      reminderStatus: "scheduled"
    });
  });
});

function undoStopHarness(
  options: {
    reminder?: TaskReminder | null;
    failReminderSave?: boolean;
  } = {}
) {
  const series = stoppedSeries();
  const currentReminder =
    options.reminder === undefined ? cancelledStopReminder() : options.reminder;
  const state = {
    seriesStatus: "stopped" as "active" | "stopped",
    currentAttached: false,
    reminderStatus: currentReminder?.status ?? null,
    reminderCancellationReason: currentReminder?.cancellationReason ?? null
  };
  const getForTask = vi.fn(async () => currentReminder);
  const saveReminder = vi.fn(
    async (
      _ownerId: string,
      input: {
        status: "scheduled";
        cancellationReason: null;
      }
    ) => {
      if (options.failReminderSave) {
        throw new Error("The stopped reminder could not be restored.");
      }
      state.reminderStatus = input.status;
      state.reminderCancellationReason = input.cancellationReason;
      return {
        ...currentReminder!,
        ...input,
        version: currentReminder!.version + 1,
        scheduleVersion: currentReminder!.scheduleVersion + 1
      };
    }
  );
  const callbackDatabase = {} as TaskRepositoryDatabase;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      _input: unknown,
      applyEffects?: (database: TaskRepositoryDatabase) => Promise<void>
    ) => {
      const snapshot = { ...state };
      try {
        await applyEffects?.(callbackDatabase);
        state.seriesStatus = "active";
        state.currentAttached = true;
        return {
          ...activeSeries(),
          version: 4
        };
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }
  );
  const repositories = {
    recurrence: {
      getById: vi.fn(async () => series),
      persistTransition
    }
  } as unknown as AdvancedRepositories;
  const scoped = {
    reminders: {
      getForTask,
      save: saveReminder
    }
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({
    repositories,
    repositoriesFor: () => scoped
  });

  return { getForTask, persistTransition, port, saveReminder, state };
}

describe("recurrence stop Undo reminder persistence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("atomically reattaches the occurrence and restores its future stop-cancelled reminder", async () => {
    const { getForTask, port, saveReminder, state } = undoStopHarness();

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoStopCommand })
    ).resolves.toMatchObject({
      status: "active",
      version: 4,
      currentOccurrence: { id: occurrenceTaskId }
    });

    expect(getForTask).toHaveBeenCalledWith(ownerId, occurrenceTaskId, {
      forUpdate: true
    });
    expect(saveReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        taskId: occurrenceTaskId,
        status: "scheduled",
        cancellationReason: null
      }),
      2
    );
    expect(state).toEqual({
      seriesStatus: "active",
      currentAttached: true,
      reminderStatus: "scheduled",
      reminderCancellationReason: null
    });
  });

  it.each([
    [
      "delivered",
      cancelledStopReminder({
        status: "delivered",
        cancellationReason: null,
        deliveredAt: new Date("2026-08-11T07:30:00.000Z")
      })
    ],
    ["expired", cancelledStopReminder({ cancellationReason: "expired" })],
    ["another lifecycle reason", cancelledStopReminder({ cancellationReason: "series_skipped" })],
    [
      "past stop cancellation",
      cancelledStopReminder({
        localDate: "2026-07-01",
        resolvedAt: new Date("2026-07-01T07:30:00.000Z")
      })
    ]
  ])("preserves a %s reminder while reattaching the occurrence", async (_name, reminder) => {
    const { port, saveReminder, state } = undoStopHarness({ reminder });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoStopCommand })
    ).resolves.toMatchObject({
      status: "active",
      currentOccurrence: { id: occurrenceTaskId }
    });

    expect(saveReminder).not.toHaveBeenCalled();
    expect(state.reminderStatus).toBe(reminder.status);
    expect(state.reminderCancellationReason).toBe(reminder.cancellationReason);
  });

  it("rolls reminder restoration and occurrence reattachment back together", async () => {
    const { port, state } = undoStopHarness({ failReminderSave: true });

    await expect(
      port.applyRecurrence(ownerId, { seriesId, command: undoStopCommand })
    ).rejects.toThrow("The stopped reminder could not be restored.");

    expect(state).toEqual({
      seriesStatus: "stopped",
      currentAttached: false,
      reminderStatus: "cancelled",
      reminderCancellationReason: "series_stopped"
    });
  });
});
