import type {
  PersistRecurrenceTransitionInput,
  TaskRecurrenceSeriesView,
  TaskRepositoryDatabase,
  TaskView
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const seriesId = "20000000-0000-4000-8000-000000000001";
const taskId = "30000000-0000-4000-8000-000000000001";
const nextTaskId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-11T08:00:00.000Z");

const template = {
  title: "Prepare the daily review",
  notes: null,
  plannedMinutes: 20,
  priority: "medium" as const,
  organization: { kind: "braindump" as const },
  labelIds: [],
  checklistTitles: [],
  reminder: null
};

function series(
  anchorKind: "planned_date" | "due_date",
  options: { anchorDate?: string; interval?: number } = {}
): TaskRecurrenceSeriesView {
  return {
    id: seriesId,
    ownerId,
    status: "active",
    timezone: "Europe/Zagreb",
    anchorKind,
    rule: {
      kind: "daily",
      interval: options.interval ?? 1,
      endsOn: null,
      occurrenceCount: null
    },
    template,
    version: 3,
    exceptionDates: [],
    currentOccurrence: {
      taskId,
      ownerId,
      seriesId,
      sequence: 8,
      anchorDate: options.anchorDate ?? "2026-08-11",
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

function task(plannedDate: string | null, dueDate: string | null, rolloverCount = 0): TaskView {
  return {
    id: taskId,
    version: 7,
    plannedDate,
    dueDate,
    rolloverCount
  } as TaskView;
}

async function applyCompletion(options: {
  anchorKind: "planned_date" | "due_date";
  plannedDate: string | null;
  dueDate: string | null;
  rolloverCount?: number;
  occurrenceAnchor?: string;
  interval?: number;
}) {
  const current = series(options.anchorKind, {
    anchorDate: options.occurrenceAnchor,
    interval: options.interval
  });
  const currentTask = task(options.plannedDate, options.dueDate, options.rolloverCount ?? 0);
  const database = {} as TaskRepositoryDatabase;
  let persistedInput: PersistRecurrenceTransitionInput | null = null;
  const persistTransition = vi.fn(
    async (
      _ownerId: string,
      _seriesId: string,
      inputValue:
        | PersistRecurrenceTransitionInput
        | ((
            transaction: TaskRepositoryDatabase,
            lockedCurrent: TaskRecurrenceSeriesView
          ) => Promise<PersistRecurrenceTransitionInput>)
    ) => {
      persistedInput =
        typeof inputValue === "function" ? await inputValue(database, current) : inputValue;
      const next =
        persistedInput.occurrence.kind === "close" ? persistedInput.occurrence.next : null;
      return {
        ...current,
        status: next ? ("active" as const) : ("stopped" as const),
        version: current.version + 1,
        currentOccurrence: next
          ? {
              taskId: next.taskId,
              ownerId,
              seriesId,
              sequence: next.sequence,
              anchorDate: next.anchorDate,
              status: "active" as const,
              version: 1,
              closedAt: null,
              createdAt: now,
              updatedAt: now
            }
          : null
      };
    }
  );
  const getById = vi.fn().mockResolvedValue(currentTask);
  const root = {
    recurrence: {
      getById: vi.fn().mockResolvedValue(current),
      persistTransition
    }
  } as unknown as AdvancedRepositories;
  const scoped = {
    tasks: { getById }
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({
    repositories: root,
    repositoriesFor: () => scoped
  });

  await port.applyRecurrence(ownerId, {
    seriesId,
    command: {
      kind: "complete",
      expectedVersion: current.version,
      idempotencyKey: "recurrence-moved-completion-0001",
      occurrenceId: taskId,
      nextOccurrenceId: nextTaskId,
      localToday: "2026-08-11",
      actionLocalDate: "2026-08-11"
    }
  });

  return { getById, persistedInput };
}

describe("advanced recurrence completion anchor", () => {
  it("persists the planned-date template time on the next occurrence", async () => {
    const current = {
      ...series("planned_date"),
      template: { ...template, plannedStartMinutes: 570 }
    };
    const currentTask = task("2026-08-11", null);
    const insertedValues: unknown[] = [];
    const database = {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => ({ limit: async () => [] }),
            // The owner revision allocator reads the union head (ADR 0055).
            limit: async () => []
          })
        })
      }),
      insert: () => ({
        values: async (value: unknown) => {
          insertedValues.push(value);
        }
      })
    } as unknown as TaskRepositoryDatabase;
    const scoped = {
      tasks: {
        getById: vi.fn().mockResolvedValue(currentTask),
        setCompletion: vi.fn().mockResolvedValue({ ...currentTask, completedAt: now })
      },
      reminders: { getForTask: vi.fn().mockResolvedValue(null) }
    } as unknown as AdvancedRepositories;
    const persistTransition = vi.fn(
      async (
        _ownerId: string,
        _seriesId: string,
        inputValue: (
          transaction: TaskRepositoryDatabase,
          lockedCurrent: TaskRecurrenceSeriesView
        ) => Promise<PersistRecurrenceTransitionInput>,
        applyEffects: (transaction: TaskRepositoryDatabase) => Promise<void>
      ) => {
        const input = await inputValue(database, current);
        await applyEffects(database);
        const next = input.occurrence.kind === "close" ? input.occurrence.next : null;
        return {
          ...current,
          status: next ? ("active" as const) : ("stopped" as const),
          version: current.version + 1,
          currentOccurrence: next
            ? {
                taskId: next.taskId,
                ownerId,
                seriesId,
                sequence: next.sequence,
                anchorDate: next.anchorDate,
                status: "active" as const,
                version: 1,
                closedAt: null,
                createdAt: now,
                updatedAt: now
              }
            : null
        };
      }
    );
    const root = {
      recurrence: {
        getById: vi.fn().mockResolvedValue(current),
        persistTransition
      }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({
      repositories: root,
      repositoriesFor: () => scoped
    });

    await port.applyRecurrence(ownerId, {
      seriesId,
      command: {
        kind: "complete",
        expectedVersion: current.version,
        idempotencyKey: "recurrence-scheduled-time-0001",
        occurrenceId: taskId,
        nextOccurrenceId: nextTaskId,
        localToday: "2026-08-11",
        actionLocalDate: "2026-08-11"
      }
    });

    expect(insertedValues).toContainEqual(
      expect.objectContaining({
        id: nextTaskId,
        plannedDate: "2026-08-12",
        plannedStartMinutes: 570
      })
    );
  });

  it("derives a moved planned-date anchor inside the locked recurrence transition", async () => {
    const { getById, persistedInput } = await applyCompletion({
      anchorKind: "planned_date",
      plannedDate: "2026-08-10",
      dueDate: "2026-08-09"
    });

    expect(getById).toHaveBeenCalledWith(ownerId, taskId);
    expect(persistedInput).toMatchObject({
      occurrence: {
        kind: "close",
        taskId,
        anchorDate: "2026-08-10",
        status: "completed",
        next: {
          taskId: nextTaskId,
          anchorDate: "2026-08-11"
        }
      }
    });
  });

  it("uses only the selected due-date anchor for a due-anchored series", async () => {
    const unchanged = await applyCompletion({
      anchorKind: "due_date",
      plannedDate: "2026-08-10",
      dueDate: "2026-08-11"
    });
    expect(unchanged.persistedInput).toMatchObject({
      occurrence: {
        anchorDate: "2026-08-11",
        next: { anchorDate: "2026-08-12" }
      }
    });

    const moved = await applyCompletion({
      anchorKind: "due_date",
      plannedDate: "2026-08-11",
      dueDate: "2026-08-10"
    });
    expect(moved.persistedInput).toMatchObject({
      occurrence: {
        anchorDate: "2026-08-10",
        next: { anchorDate: "2026-08-11" }
      }
    });
  });

  it("does not mistake automatic rollover for an explicit recurrence rebase", async () => {
    const rolled = await applyCompletion({
      anchorKind: "planned_date",
      plannedDate: "2026-08-11",
      dueDate: null,
      rolloverCount: 3,
      occurrenceAnchor: "2026-08-08",
      interval: 2
    });

    expect(rolled.persistedInput).toMatchObject({
      occurrence: {
        anchorDate: "2026-08-08",
        next: { anchorDate: "2026-08-12" }
      }
    });
  });

  it("preserves overdue catch-up when an occurrence was never moved or rolled", async () => {
    const overdue = await applyCompletion({
      anchorKind: "planned_date",
      plannedDate: "2026-07-01",
      dueDate: null,
      occurrenceAnchor: "2026-07-01"
    });

    expect(overdue.persistedInput).toMatchObject({
      occurrence: {
        anchorDate: "2026-07-01",
        next: { anchorDate: "2026-08-12" }
      }
    });
  });

  it("honors a deliberate backdate even when it restores the stored occurrence anchor", async () => {
    const backdated = await applyCompletion({
      anchorKind: "planned_date",
      plannedDate: "2026-08-10",
      dueDate: null,
      rolloverCount: 1,
      occurrenceAnchor: "2026-08-10"
    });

    expect(backdated.persistedInput).toMatchObject({
      occurrence: {
        anchorDate: "2026-08-10",
        next: { anchorDate: "2026-08-11" }
      }
    });
  });

  it("reports a locked series conflict before looking up a no-longer-current task", async () => {
    const current = series("planned_date");
    const database = {} as TaskRepositoryDatabase;
    const getById = vi.fn().mockResolvedValue(null);
    const root = {
      recurrence: {
        getById: vi.fn().mockResolvedValue(current),
        persistTransition: vi.fn(
          async (
            _ownerId: string,
            _seriesId: string,
            inputValue: (
              transaction: TaskRepositoryDatabase,
              lockedCurrent: TaskRecurrenceSeriesView
            ) => Promise<PersistRecurrenceTransitionInput>
          ) => inputValue(database, current)
        )
      }
    } as unknown as AdvancedRepositories;
    const port = createAdvancedTaskPersistencePort({
      repositories: root,
      repositoriesFor: () =>
        ({
          tasks: { getById }
        }) as unknown as AdvancedRepositories
    });

    await expect(
      port.applyRecurrence(ownerId, {
        seriesId,
        command: {
          kind: "complete",
          expectedVersion: current.version - 1,
          idempotencyKey: "recurrence-stale-completion-0001",
          occurrenceId: taskId,
          nextOccurrenceId: nextTaskId,
          localToday: "2026-08-11",
          actionLocalDate: "2026-08-11"
        }
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(getById).not.toHaveBeenCalled();
  });
});
