import { describe, expect, it, vi } from "vitest";

import {
  assertExactAffectedTaskUnion,
  createTaskRepository,
  type TaskRepositoryDatabase,
  TaskReorderConflictError
} from "../src/repositories/tasks";
import type { Task } from "../src/schema";

const ownerId = "00000000-0000-4000-8000-000000000000";
const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";

function task(id: string, plannedDate: string | null, sortKey: number): Task {
  return {
    id,
    ownerId,
    title: id,
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate,
    backlogWeekStart: null,
    sortKey,
    completedAt: null,
    rolloverCount: 0,
    createdAt: new Date("2026-07-27T08:00:00.000Z"),
    updatedAt: new Date("2026-07-27T08:00:00.000Z")
  };
}

function queryChain(rows: unknown[]): object {
  const promise = Promise.resolve(rows);
  const chain = new Proxy(promise, {
    get(target, property, receiver) {
      if (property === "then") return target.then.bind(target);
      if (property === "limit") return () => promise;
      return () => receiver;
    }
  });
  return chain;
}

function fakeDatabase(options: {
  selectedTasks: Task[];
  lastSortKey?: number;
  returningTasks?: Task[];
}) {
  const updateSets: Record<string, unknown>[] = [];
  const returningTasks = [...(options.returningTasks ?? options.selectedTasks)];
  const database: Record<string, unknown> = {
    execute: vi.fn(async () => undefined),
    select: vi.fn((selection?: unknown) =>
      queryChain(
        selection === undefined
          ? options.selectedTasks
          : options.lastSortKey === undefined
            ? []
            : [{ sortKey: options.lastSortKey }]
      )
    ),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updateSets.push(values);
        return {
          where: () => ({
            returning: async () => {
              const returned = returningTasks.shift();
              return returned ? [{ ...returned, ...values }] : [];
            }
          })
        };
      }
    }))
  };
  const transaction = vi.fn(
    async (
      callback: (taskDatabase: unknown) => Promise<unknown>,
      _config: Record<string, unknown>
    ) => callback(database)
  );
  database.transaction = transaction;

  return {
    database: database as unknown as TaskRepositoryDatabase,
    transaction,
    updateSets
  };
}

describe("task repository reorder validation", () => {
  it("accepts the exact union across affected final lists", () => {
    expect(() =>
      assertExactAffectedTaskUnion(
        [{ id: firstTaskId }, { id: secondTaskId }],
        [
          { plannedDate: null, backlogWeekStart: null, taskIds: [] },
          {
            plannedDate: "2026-07-28",
            backlogWeekStart: null,
            taskIds: [secondTaskId, firstTaskId]
          }
        ]
      )
    ).not.toThrow();
  });

  it.each([
    {
      label: "omits a task currently in an affected list",
      currentTasks: [{ id: firstTaskId }, { id: secondTaskId }],
      lists: [{ plannedDate: null, backlogWeekStart: null, taskIds: [firstTaskId] }]
    },
    {
      label: "supplies a task outside the affected lists",
      currentTasks: [{ id: firstTaskId }],
      lists: [
        {
          plannedDate: null,
          backlogWeekStart: null,
          taskIds: [firstTaskId, secondTaskId]
        }
      ]
    }
  ])("rejects a request that $label before any writes", ({ currentTasks, lists }) => {
    expect(() => assertExactAffectedTaskUnion(currentTasks, lists)).toThrow(
      TaskReorderConflictError
    );
  });

  it("validates the complete affected union before writing and re-keys every final list", async () => {
    const first = task(firstTaskId, null, 1024);
    const second = task(secondTaskId, "2026-07-28", 1024);
    const fake = fakeDatabase({
      selectedTasks: [first, second],
      returningTasks: [second, first]
    });
    const repository = createTaskRepository(fake.database);

    const result = await repository.reorder(ownerId, {
      lists: [
        { plannedDate: null, taskIds: [] },
        {
          plannedDate: "2026-07-28",
          taskIds: [secondTaskId, firstTaskId]
        }
      ]
    });

    expect(fake.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "serializable",
      accessMode: "read write"
    });
    expect(fake.updateSets).toEqual([
      expect.objectContaining({ plannedDate: "2026-07-28", sortKey: 1024 }),
      expect.objectContaining({ plannedDate: "2026-07-28", sortKey: 2048 })
    ]);
    expect(result.map(({ id, sortKey }) => ({ id, sortKey }))).toEqual([
      { id: secondTaskId, sortKey: 1024 },
      { id: firstTaskId, sortKey: 2048 }
    ]);
  });

  it("performs no writes when the final-list union is stale", async () => {
    const fake = fakeDatabase({
      selectedTasks: [task(firstTaskId, null, 1024), task(secondTaskId, null, 2048)]
    });
    const repository = createTaskRepository(fake.database);

    await expect(
      repository.reorder(ownerId, {
        lists: [{ plannedDate: null, taskIds: [firstTaskId] }]
      })
    ).rejects.toBeInstanceOf(TaskReorderConflictError);
    expect(fake.updateSets).toEqual([]);
  });

  it("appends and re-keys a combined update inside the same transaction", async () => {
    const existing = task(firstTaskId, null, 1024);
    const fake = fakeDatabase({
      selectedTasks: [existing],
      lastSortKey: 2048
    });
    const repository = createTaskRepository(fake.database);

    const updated = await repository.update(ownerId, firstTaskId, {
      title: "Plan the launch",
      plannedDate: "2026-07-28"
    });

    expect(fake.transaction).toHaveBeenCalledTimes(1);
    expect(fake.updateSets).toEqual([
      expect.objectContaining({
        title: "Plan the launch",
        plannedDate: "2026-07-28",
        sortKey: 3072
      })
    ]);
    expect(updated).toMatchObject({
      id: firstTaskId,
      title: "Plan the launch",
      plannedDate: "2026-07-28",
      sortKey: 3072
    });
  });

  it("moves a dated task into a Monday weekly backlog and clears its day", async () => {
    const existing = task(firstTaskId, "2026-07-28", 1024);
    const fake = fakeDatabase({
      selectedTasks: [existing],
      lastSortKey: 2048
    });
    const repository = createTaskRepository(fake.database);

    const updated = await repository.update(ownerId, firstTaskId, {
      backlogWeekStart: "2026-07-27"
    });

    expect(fake.updateSets).toEqual([
      expect.objectContaining({
        plannedDate: null,
        backlogWeekStart: "2026-07-27",
        sortKey: 3072
      })
    ]);
    expect(updated).toMatchObject({
      id: firstTaskId,
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      sortKey: 3072
    });
  });
});
