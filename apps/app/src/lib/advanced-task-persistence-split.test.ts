import type { TaskRepositoryDatabase, TaskView } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const sourceTaskId = "22222222-2222-4222-8222-222222222222";
const createdTaskId = "33333333-3333-4333-8333-333333333333";
const listId = "44444444-4444-4444-8444-444444444444";
const globalLabelId = "55555555-5555-4555-8555-555555555555";
const listLabelId = "66666666-6666-4666-8666-666666666666";

function sourceTask(values: Partial<TaskView> = {}): TaskView {
  return {
    id: sourceTaskId,
    ownerId,
    title: "Prepare release",
    notes: "Keep the context",
    plannedMinutes: 45,
    plannedStartMinutes: 600,
    priority: "high",
    plannedDate: "2026-08-19",
    backlogWeekStart: null,
    sortKey: 2048,
    positionKey: null,
    revision: null,
    completedAt: null,
    rolloverCount: 0,
    version: 3,
    listId,
    organizationSortKey: 1024,
    dueDate: "2026-08-20",
    dueTime: "12:00",
    createdAt: new Date("2026-08-18T08:00:00.000Z"),
    updatedAt: new Date("2026-08-19T08:00:00.000Z"),
    originKind: null,
    originUrl: null,
    originEventId: null,
    ...values
  };
}

function harness(source = sourceTask()) {
  const database = {} as TaskRepositoryDatabase;
  const runOwnerTransaction = vi.fn(
    async <Result>(
      _ownerId: string,
      operation: (taskDatabase: TaskRepositoryDatabase) => Promise<Result>
    ) => operation(database)
  );
  const update = vi.fn(async () => sourceTask({ plannedMinutes: 30, version: 4 }));
  const createWithTaskSystemMetadata = vi.fn(async (_ownerId, input) =>
    sourceTask({
      ...input,
      id: createdTaskId,
      version: 1,
      plannedMinutes: input.plannedMinutes,
      plannedStartMinutes: input.plannedStartMinutes,
      listId: input.listId,
      organizationSortKey: input.organizationSortKey ?? 1024
    })
  );
  const setTaskLabels = vi
    .fn()
    .mockResolvedValueOnce({ taskVersion: 2, labels: [] })
    .mockResolvedValueOnce({ taskVersion: 3, labels: [] });
  const repositories = {
    tasks: {
      runOwnerTransaction,
      getById: vi.fn(async () => source),
      update,
      createWithTaskSystemMetadata
    },
    recurrence: { getByTask: vi.fn().mockResolvedValue(null) },
    checklists: { getParentForLinkedTask: vi.fn().mockResolvedValue(null) },
    labels: {
      getForTask: vi
        .fn()
        .mockResolvedValueOnce([{ id: globalLabelId }])
        .mockResolvedValueOnce([{ id: listLabelId }]),
      setTaskLabels
    }
  } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({
      repositories,
      repositoriesFor: () => repositories
    }),
    runOwnerTransaction,
    update,
    createWithTaskSystemMetadata,
    setTaskLabels
  };
}

describe("task duration split persistence", () => {
  it("reduces the source, creates an adjacent task, and copies both label scopes", async () => {
    const { port, runOwnerTransaction, update, createWithTaskSystemMetadata, setTaskLabels } =
      harness();
    const result = await port.splitTaskDuration(ownerId, {
      idempotencyKey: "split-duration-0001",
      sourceTaskId,
      createdTaskId,
      expectedVersion: 3,
      originalPlannedMinutes: 30,
      createdPlannedMinutes: 15
    });

    expect(runOwnerTransaction).toHaveBeenCalledWith(ownerId, expect.any(Function));
    expect(update).toHaveBeenCalledWith(
      ownerId,
      sourceTaskId,
      { plannedMinutes: 30 },
      { expectedVersion: 3 }
    );
    expect(createWithTaskSystemMetadata).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        id: createdTaskId,
        title: "Prepare release",
        notes: "Keep the context",
        plannedMinutes: 15,
        plannedStartMinutes: 630,
        plannedDate: "2026-08-19",
        sortKey: 2048.5,
        listId,
        organizationSortKey: 1024.5,
        dueDate: "2026-08-20",
        dueTime: "12:00"
      })
    );
    expect(setTaskLabels).toHaveBeenNthCalledWith(1, ownerId, createdTaskId, {
      expectedTaskVersion: 1,
      labelIds: [globalLabelId]
    });
    expect(setTaskLabels).toHaveBeenNthCalledWith(
      2,
      ownerId,
      createdTaskId,
      { expectedTaskVersion: 2, labelIds: [listLabelId] },
      { listId }
    );
    expect(result).toEqual({
      sourceTaskId,
      sourceTaskVersion: 4,
      originalPlannedMinutes: 30,
      createdTaskId,
      createdTaskVersion: 3,
      createdPlannedMinutes: 15
    });
  });

  it("rejects stale and unsupported source tasks before changing either task", async () => {
    for (const source of [
      sourceTask({ version: 4 }),
      sourceTask({ completedAt: new Date("2026-08-19T09:00:00.000Z") }),
      sourceTask({ plannedMinutes: null }),
      sourceTask({ originKind: "google_calendar" })
    ]) {
      const { port, update, createWithTaskSystemMetadata } = harness(source);
      await expect(
        port.splitTaskDuration(ownerId, {
          idempotencyKey: `split-duration-${source.version}-${source.originKind ?? "task"}`,
          sourceTaskId,
          createdTaskId,
          expectedVersion: 3,
          originalPlannedMinutes: 30,
          createdPlannedMinutes: 15
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(update).not.toHaveBeenCalled();
      expect(createWithTaskSystemMetadata).not.toHaveBeenCalled();
    }
  });
});
