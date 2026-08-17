import type { TaskRecurrenceSeriesView, TaskReminder, TaskRepositoryDatabase } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const taskId = "20000000-0000-4000-8000-000000000001";
const seriesId = "30000000-0000-4000-8000-000000000001";
const reminderId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T06:00:00.000Z");

function series(reminder: { dayOffsetFromAnchor: number; localTime: string } | null) {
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
      plannedStartMinutes: 600,
      priority: "high",
      organization: { kind: "braindump" },
      labelIds: [],
      checklistTitles: [],
      reminder
    },
    version: 2,
    exceptionDates: [],
    currentOccurrence: {
      taskId,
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
  } satisfies TaskRecurrenceSeriesView;
}

function scheduledReminder(): TaskReminder {
  return {
    id: reminderId,
    ownerId,
    taskId,
    version: 1,
    scheduleVersion: 1,
    localDate: "2026-08-11",
    localTime: "09:30",
    timezone: "Europe/Zagreb",
    scheduleKind: "exact",
    dueOffsetMinutes: null,
    plannedStartOffsetMinutes: 30,
    resolvedAt: new Date("2026-08-11T07:30:00.000Z"),
    resolution: "exact",
    status: "scheduled",
    deliveryKey: `${reminderId}:v1`,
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

function harness(current: TaskReminder | null, currentSeries: TaskRecurrenceSeriesView) {
  const save = vi.fn(async (_ownerId: string, input: Record<string, unknown>) => ({
    ...input,
    ownerId,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: now,
    updatedAt: now
  })) as unknown as AdvancedRepositories["reminders"]["save"];
  const scoped = {
    reminders: {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    },
    tasks: {
      getById: vi.fn().mockResolvedValue({
        id: taskId,
        plannedDate: "2026-08-11",
        plannedStartMinutes: 600,
        dueDate: null,
        dueTime: null
      })
    }
  } as unknown as AdvancedRepositories;
  const transitionInputs: Array<Record<string, unknown>> = [];
  const recurrence = {
    getByTask: vi.fn().mockResolvedValue(currentSeries),
    persistTransition: vi.fn(
      async (
        _ownerId: string,
        _seriesId: string,
        resolver: (
          database: TaskRepositoryDatabase,
          series: TaskRecurrenceSeriesView
        ) => Promise<Record<string, unknown>>,
        applyEffects: (database: TaskRepositoryDatabase) => Promise<void>
      ) => {
        const database = {} as TaskRepositoryDatabase;
        const transition = await resolver(database, currentSeries);
        transitionInputs.push(transition);
        await applyEffects(database);
        return currentSeries;
      }
    )
  };
  const repositories = { recurrence } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({
      repositories,
      repositoriesFor: () => scoped
    }),
    save,
    transitionInputs
  };
}

describe("recurring reminder defaults", () => {
  it("updates the future occurrence reminder when setting the current reminder", async () => {
    const { port, save, transitionInputs } = harness(null, series(null));

    await port.setReminder(ownerId, {
      taskId,
      reminderId,
      expectedVersion: null,
      idempotencyKey: "recurring-reminder-set-0001",
      timezone: "Europe/Zagreb",
      now: now.toISOString(),
      schedule: { kind: "relative_to_planned_start", minutesBeforeStart: 30 }
    });

    expect(transitionInputs[0]).toMatchObject({
      expectedVersion: 2,
      template: { reminder: { dayOffsetFromAnchor: 0, localTime: "09:30" } },
      occurrence: { kind: "preserve" }
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ plannedStartOffsetMinutes: 30 }),
      null
    );
  });

  it("clears the future occurrence reminder when removing the current reminder", async () => {
    const current = scheduledReminder();
    const { port, save, transitionInputs } = harness(
      current,
      series({ dayOffsetFromAnchor: 0, localTime: "09:30" })
    );

    await port.cancelReminder(ownerId, {
      taskId,
      reminderId,
      expectedVersion: 1,
      idempotencyKey: "recurring-reminder-remove-0001",
      reason: "reminder_removed"
    });

    expect(transitionInputs[0]).toMatchObject({
      template: { reminder: null },
      occurrence: { kind: "preserve" }
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ status: "cancelled", cancellationReason: "reminder_removed" }),
      1
    );
  });
});
