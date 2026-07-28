import { describe, expect, it, vi } from "vitest";

import {
  assertExactAffectedTaskUnion,
  createTaskRepository,
  type TaskRepositoryDatabase,
  TaskReorderConflictError
} from "../src/repositories/tasks";
import { taskChanges, tasks, type Task } from "../src/schema";
import { positionKeyFromLegacySortKey } from "../src/position";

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
    positionKey: positionKeyFromLegacySortKey(sortKey),
    revision: 0n,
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
  createdTask?: Task;
  deletedTaskId?: string;
  headRevision?: bigint;
  lastSortKey?: number;
  reconciliationChanges?: {
    taskId: string;
    revision: bigint;
    changeKind: string;
    changedAt: Date;
  }[];
  reconciliationTasks?: Task[];
  returningTasks?: Task[];
  selectedTasks: Task[];
}) {
  const insertedChanges: Record<string, unknown>[] = [];
  const insertedTaskValues: Record<string, unknown>[] = [];
  const updateSets: Record<string, unknown>[] = [];
  let headRevision = options.headRevision;
  const reconciliationTasks = options.reconciliationTasks ?? [];
  const reconciliationUpdateIds = reconciliationTasks.map((task) => task.id);
  const returningTasks = [...(options.returningTasks ?? options.selectedTasks)];
  const ownerLock = vi.fn(async () => undefined);
  const database: Record<string, unknown> = {
    execute: ownerLock,
    delete: vi.fn(() => ({
      where: () => ({
        returning: async () =>
          options.deletedTaskId === undefined ? [] : [{ id: options.deletedTaskId }]
      })
    })),
    insert: vi.fn((table: unknown) => ({
      values: (values: Record<string, unknown> | Record<string, unknown>[]) => {
        const records = Array.isArray(values) ? values : [values];
        if (table === taskChanges) {
          insertedChanges.push(...records);
          for (const record of records) {
            if (
              typeof record.revision === "bigint" &&
              (headRevision === undefined || record.revision > headRevision)
            ) {
              headRevision = record.revision;
            }
          }
          return Promise.resolve();
        }
        if (table !== tasks) throw new Error("Unexpected insert table.");
        insertedTaskValues.push(...records);
        return {
          returning: async () =>
            options.createdTask ? [{ ...options.createdTask, ...records[0] }] : []
        };
      }
    })),
    selectDistinctOn: vi.fn(() => queryChain(options.reconciliationChanges ?? [])),
    select: vi.fn((selection?: Record<string, unknown>) => {
      if (selection === undefined) return queryChain(options.selectedTasks);
      if ("id" in selection && "updatedAt" in selection && "positionKey" in selection) {
        return queryChain(reconciliationTasks);
      }
      if ("sortKey" in selection) {
        return queryChain(
          options.lastSortKey === undefined ? [] : [{ sortKey: options.lastSortKey }]
        );
      }
      if ("revision" in selection) {
        return queryChain(headRevision === undefined ? [] : [{ revision: headRevision }]);
      }
      return queryChain([]);
    }),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updateSets.push(values);
        return {
          where: () => ({
            returning: async () => {
              if (!("updatedAt" in values)) {
                const id = reconciliationUpdateIds.shift();
                if (!id) return [];
                for (const task of [...reconciliationTasks, ...options.selectedTasks]) {
                  if (task.id === id) Object.assign(task, values);
                }
                return [{ id }];
              }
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
    insertedChanges,
    insertedTaskValues,
    ownerLock,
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

  it("uses the owner lock with read committed and re-keys every validated final list", async () => {
    const first = task(firstTaskId, null, 1024);
    const second = task(secondTaskId, "2026-07-28", 1024);
    const fake = fakeDatabase({
      selectedTasks: [first, second],
      headRevision: 7n,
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
      isolationLevel: "read committed",
      accessMode: "read write"
    });
    expect(fake.ownerLock).toHaveBeenCalledTimes(1);
    expect(fake.updateSets).toEqual([
      expect.objectContaining({
        plannedDate: "2026-07-28",
        sortKey: 1024,
        positionKey: positionKeyFromLegacySortKey(1024),
        revision: 8n
      }),
      expect.objectContaining({
        plannedDate: "2026-07-28",
        sortKey: 2048,
        positionKey: positionKeyFromLegacySortKey(2048),
        revision: 8n
      })
    ]);
    expect(fake.insertedChanges).toEqual([
      expect.objectContaining({
        ownerId,
        revision: 8n,
        taskId: secondTaskId,
        changeKind: "upsert",
        changedAt: expect.any(Date)
      }),
      expect.objectContaining({
        ownerId,
        revision: 8n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: expect.any(Date)
      })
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
      headRevision: 4n,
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
        sortKey: 3072,
        positionKey: positionKeyFromLegacySortKey(3072),
        revision: 5n
      })
    ]);
    expect(fake.insertedChanges).toEqual([
      expect.objectContaining({
        ownerId,
        revision: 5n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: updated.updatedAt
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
      headRevision: 5n,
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
        sortKey: 3072,
        positionKey: positionKeyFromLegacySortKey(3072),
        revision: 6n
      })
    ]);
    expect(fake.insertedChanges).toEqual([
      expect.objectContaining({
        ownerId,
        revision: 6n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: updated.updatedAt
      })
    ]);
    expect(updated).toMatchObject({
      id: firstTaskId,
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      sortKey: 3072
    });
  });

  it("logs legacy order drift before recording a fresh completion revision", async () => {
    const existing = task(firstTaskId, "2026-07-28", 4096);
    existing.positionKey = positionKeyFromLegacySortKey(1024);
    existing.revision = 12n;
    existing.updatedAt = new Date("2026-07-29T09:00:00.000Z");
    const now = new Date("2026-07-29T09:30:00.000Z");
    const fake = fakeDatabase({
      selectedTasks: [existing],
      headRevision: 12n,
      reconciliationTasks: [existing],
      reconciliationChanges: [
        {
          taskId: firstTaskId,
          revision: 12n,
          changeKind: "upsert",
          changedAt: new Date("2026-07-29T08:00:00.000Z")
        }
      ]
    });
    const repository = createTaskRepository(fake.database);

    const updated = await repository.setCompletion(ownerId, firstTaskId, true, now);

    expect(fake.updateSets).toEqual([
      {
        positionKey: positionKeyFromLegacySortKey(4096),
        revision: 13n
      },
      expect.objectContaining({
        completedAt: now,
        positionKey: positionKeyFromLegacySortKey(4096),
        revision: 14n,
        updatedAt: now
      })
    ]);
    expect(fake.insertedChanges).toEqual([
      {
        ownerId,
        revision: 13n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: existing.updatedAt
      },
      expect.objectContaining({
        ownerId,
        revision: 14n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: updated.updatedAt
      })
    ]);
  });

  it("dual-writes sync metadata and an exact upsert for legacy task creation", async () => {
    const createdTask = task(firstTaskId, null, 1024);
    const fake = fakeDatabase({
      createdTask,
      selectedTasks: [],
      headRevision: 2n
    });
    const repository = createTaskRepository(fake.database);

    const created = await repository.create(ownerId, {
      title: "Capture this"
    });

    expect(fake.insertedTaskValues).toEqual([
      expect.objectContaining({
        ownerId,
        title: "Capture this",
        sortKey: 1024,
        positionKey: positionKeyFromLegacySortKey(1024),
        revision: 3n
      })
    ]);
    expect(fake.insertedChanges).toEqual([
      expect.objectContaining({
        ownerId,
        revision: 3n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: created.updatedAt
      })
    ]);
  });

  it("records a deletion tombstone under the next owner revision", async () => {
    const fake = fakeDatabase({
      deletedTaskId: firstTaskId,
      selectedTasks: [],
      headRevision: 9n
    });
    const repository = createTaskRepository(fake.database);

    await repository.delete(ownerId, firstTaskId);

    expect(fake.insertedChanges).toEqual([
      expect.objectContaining({
        ownerId,
        revision: 10n,
        taskId: firstTaskId,
        changeKind: "delete",
        changedAt: expect.any(Date)
      })
    ]);
  });
});
