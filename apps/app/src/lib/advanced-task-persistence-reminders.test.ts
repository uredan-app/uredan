import { taskAdvancedReminders } from "@uredan/application";
import type { TaskReminder } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  cancelDueRelativeReminder,
  cancelTaskLifecycleReminder,
  canonicalReminder,
  createAdvancedTaskPersistencePort,
  expirePastScheduledReminder,
  rescheduleDueRelativeReminder,
  reschedulePlannedStartRelativeReminder,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const taskId = "20000000-0000-4000-8000-000000000001";
const reminderId = "30000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T06:00:00.000Z");

function reminder(
  status: TaskReminder["status"],
  overrides: Partial<TaskReminder> = {}
): TaskReminder {
  return {
    id: reminderId,
    ownerId,
    taskId,
    version: 2,
    scheduleVersion: 2,
    localDate: "2026-08-10",
    localTime: "09:00",
    timezone: "Europe/Zagreb",
    scheduleKind: "exact",
    dueOffsetMinutes: null,
    plannedStartOffsetMinutes: null,
    resolvedAt: new Date("2026-08-10T07:00:00.000Z"),
    resolution: "exact",
    status,
    deliveryKey: `${reminderId}:v2`,
    deliveredAt: status === "delivered" ? new Date("2026-08-10T07:00:00.000Z") : null,
    suspensionReason: status === "suspended" ? "read_only" : null,
    cancellationReason: status === "cancelled" ? "reminder_removed" : null,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function harness(current: TaskReminder | null, taskOverrides: Record<string, unknown> = {}) {
  const save = vi.fn(async (_ownerId: string, input: Record<string, unknown>) => {
    return {
      ...input,
      ownerId,
      deliveryClaimedAt: null,
      deliveryClaimToken: null,
      deliveryAttempts: 0,
      nextDeliveryAttemptAt: null,
      createdAt: now,
      updatedAt: now
    } as TaskReminder;
  });
  const repositories = {
    reminders: {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    },
    tasks: {
      getById: vi.fn().mockResolvedValue({
        id: taskId,
        dueDate: "2026-08-11",
        dueTime: "10:00",
        plannedDate: null,
        plannedStartMinutes: null,
        ...taskOverrides
      })
    }
  } as unknown as AdvancedRepositories;

  return {
    port: createAdvancedTaskPersistencePort({ repositories }),
    save
  };
}

describe("advanced task reminder persistence", () => {
  it("expires a generated recurrence reminder whose resolved instant has already passed", () => {
    expect(
      expirePastScheduledReminder(
        canonicalReminder(reminder("scheduled")),
        new Date("2026-08-10T08:00:00.000Z")
      )
    ).toMatchObject({
      version: 2,
      status: "cancelled",
      cancellationReason: "expired"
    });
  });

  it("keeps a scoped reminder edit to one repository version advance when it is already past", () => {
    const scheduled = taskAdvancedReminders.setReminder(
      canonicalReminder(reminder("scheduled")),
      {
        reminderId,
        taskId,
        expectedVersion: 2,
        idempotencyKey: "recurrence-scope-past-reminder-0001",
        localDate: "2026-08-10",
        localTime: "09:00",
        timezone: "Europe/Zagreb",
        schedule: { kind: "exact" }
      },
      {
        resolveLocalDateTime: () => ({
          kind: "exact",
          instant: "2026-08-10T07:00:00.000Z"
        })
      }
    );
    if (!scheduled.ok) throw new Error(scheduled.error.message);

    expect(
      expirePastScheduledReminder(scheduled.value.reminder, new Date("2026-08-10T08:00:00.000Z"))
    ).toMatchObject({
      version: 3,
      status: "cancelled",
      cancellationReason: "expired"
    });
  });

  it("keeps a generated recurrence reminder scheduled when its instant is still future", () => {
    expect(
      expirePastScheduledReminder(
        canonicalReminder(reminder("scheduled")),
        new Date("2026-08-10T06:00:00.000Z")
      )
    ).toMatchObject({
      version: 2,
      status: "scheduled",
      cancellationReason: null
    });
  });

  it("derives a due-relative wall-clock schedule while preserving the relative descriptor", async () => {
    const { port, save } = harness(null);

    await expect(
      port.setReminder(ownerId, {
        taskId,
        reminderId,
        expectedVersion: null,
        idempotencyKey: "reminder-relative-set-0001",
        timezone: "Europe/Zagreb",
        now: now.toISOString(),
        schedule: {
          kind: "relative_to_due",
          minutesBeforeDue: 60
        }
      })
    ).resolves.toMatchObject({
      localDate: "2026-08-11",
      localTime: "09:00",
      schedule: {
        kind: "relative_to_due",
        minutesBeforeDue: 60
      }
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        localDate: "2026-08-11",
        localTime: "09:00",
        scheduleKind: "relative_to_due",
        dueOffsetMinutes: 60
      }),
      null
    );
  });

  it("derives a relative reminder from a planned scheduled start without a due date", async () => {
    const { port, save } = harness(null, {
      dueDate: null,
      dueTime: null,
      plannedDate: "2026-08-11",
      plannedStartMinutes: 10 * 60
    });

    await expect(
      port.setReminder(ownerId, {
        taskId,
        reminderId,
        expectedVersion: null,
        idempotencyKey: "reminder-planned-relative-set-0001",
        timezone: "Europe/Zagreb",
        now: now.toISOString(),
        schedule: {
          kind: "relative_to_planned_start",
          minutesBeforeStart: 60
        }
      })
    ).resolves.toMatchObject({
      localDate: "2026-08-11",
      localTime: "09:00",
      schedule: {
        kind: "relative_to_planned_start",
        minutesBeforeStart: 60
      }
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        scheduleKind: "exact",
        dueOffsetMinutes: null,
        plannedStartOffsetMinutes: 60
      }),
      null
    );
  });

  it("passes only the domain command fields when cancelling a reminder", async () => {
    const { port, save } = harness(reminder("scheduled"));

    await expect(
      port.cancelReminder(ownerId, {
        taskId,
        reminderId,
        expectedVersion: 2,
        idempotencyKey: "reminder-cancel-command-0001",
        reason: "reminder_removed"
      })
    ).resolves.toMatchObject({
      status: "cancelled",
      cancellationReason: "reminder_removed"
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        status: "cancelled",
        cancellationReason: "reminder_removed"
      }),
      2
    );
  });

  it("snoozes a delivered reminder as a new exact schedule", async () => {
    const { port, save } = harness(reminder("delivered"));

    await expect(
      port.snoozeReminder(ownerId, {
        taskId,
        reminderId,
        expectedVersion: 2,
        idempotencyKey: "reminder-snooze-command-0001",
        localDate: "2026-08-11",
        localTime: "09:00",
        timezone: "Europe/Zagreb",
        now: now.toISOString()
      })
    ).resolves.toMatchObject({
      version: 3,
      status: "scheduled",
      schedule: { kind: "exact" }
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        status: "scheduled",
        scheduleKind: "exact",
        dueOffsetMinutes: null
      }),
      2
    );
  });

  it("dismisses a delivered reminder into a terminal cancelled state", async () => {
    const { port, save } = harness(reminder("delivered"));

    await expect(
      port.dismissReminder(ownerId, {
        taskId,
        reminderId,
        expectedVersion: 2,
        idempotencyKey: "reminder-dismiss-command-0001"
      })
    ).resolves.toMatchObject({
      version: 3,
      status: "cancelled",
      cancellationReason: "reminder_dismissed"
    });
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        status: "cancelled",
        cancellationReason: "reminder_dismissed"
      }),
      2
    );
  });

  it("reschedules an active due-relative reminder when its task due time changes", async () => {
    const current = reminder("scheduled", {
      scheduleKind: "relative_to_due",
      dueOffsetMinutes: 90
    });
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await rescheduleDueRelativeReminder(
      repository as never,
      ownerId,
      {
        id: taskId,
        dueDate: "2026-08-12",
        dueTime: "10:30"
      },
      now
    );

    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        localDate: "2026-08-12",
        localTime: "09:00",
        scheduleKind: "relative_to_due",
        dueOffsetMinutes: 90,
        status: "scheduled"
      }),
      2
    );
  });

  it("cancels a due-relative reminder when the task due value is removed", async () => {
    const current = reminder("scheduled", {
      scheduleKind: "relative_to_due",
      dueOffsetMinutes: 60
    });
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await cancelDueRelativeReminder(repository as never, ownerId, taskId);

    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        status: "cancelled",
        cancellationReason: "due_removed",
        scheduleKind: "relative_to_due",
        dueOffsetMinutes: 60
      }),
      2
    );
  });

  it("preserves delivered due-relative reminder history when the task due value is removed", async () => {
    const current = reminder("delivered", {
      scheduleKind: "relative_to_due",
      dueOffsetMinutes: 60
    });
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await cancelDueRelativeReminder(repository as never, ownerId, taskId);

    expect(save).not.toHaveBeenCalled();
  });

  it("preserves delivered reminder history when the task lifecycle changes", async () => {
    const current = reminder("delivered");
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await cancelTaskLifecycleReminder(repository as never, ownerId, taskId, "task_completed");

    expect(save).not.toHaveBeenCalled();
  });

  it("cancels instead of blocking a due edit that removes its due time", async () => {
    const current = reminder("scheduled", {
      scheduleKind: "relative_to_due",
      dueOffsetMinutes: 60
    });
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await rescheduleDueRelativeReminder(
      repository as never,
      ownerId,
      {
        id: taskId,
        dueDate: "2026-08-12",
        dueTime: null
      },
      now
    );

    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 3,
        status: "cancelled",
        cancellationReason: "due_removed"
      }),
      2
    );
  });

  it("reschedules and cancels a reminder with its planned scheduled start", async () => {
    const current = reminder("scheduled", {
      plannedStartOffsetMinutes: 30
    });
    const save = vi.fn().mockResolvedValue(current);
    const repository = {
      getForTask: vi.fn().mockResolvedValue(current),
      save
    };

    await reschedulePlannedStartRelativeReminder(
      repository as never,
      ownerId,
      { id: taskId, plannedDate: "2026-08-12", plannedStartMinutes: 10 * 60 },
      now
    );
    expect(save).toHaveBeenLastCalledWith(
      ownerId,
      expect.objectContaining({
        localDate: "2026-08-12",
        localTime: "09:30",
        plannedStartOffsetMinutes: 30,
        status: "scheduled"
      }),
      2
    );

    save.mockClear();
    await reschedulePlannedStartRelativeReminder(
      repository as never,
      ownerId,
      { id: taskId, plannedDate: null, plannedStartMinutes: null },
      now
    );
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        status: "cancelled",
        cancellationReason: "planned_time_removed"
      }),
      2
    );
  });
});
