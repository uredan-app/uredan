import { describe, expect, it, vi } from "vitest";

import { positionKeyFromLegacySortKey } from "../src/position";
import { reconcileOwnerTaskChanges, type TaskSyncDatabase } from "../src/task-sync";

const ownerId = "00000000-0000-4000-8000-000000000000";
const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";
const thirdTaskId = "33333333-3333-4333-8333-333333333333";
const deletedTaskId = "44444444-4444-4444-8444-444444444444";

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

function reconciliationDatabase(options: {
  headRevision: bigint;
  latestChanges: {
    taskId: string;
    revision: bigint;
    changeKind: string;
    changedAt: Date;
  }[];
  ownerTasks: {
    id: string;
    sortKey: number;
    positionKey: string | null;
    revision: bigint | null;
    updatedAt: Date;
  }[];
}) {
  const insertedChanges: Record<string, unknown>[] = [];
  const updateSets: Record<string, unknown>[] = [];
  const updateIds = [...options.ownerTasks.map((task) => task.id)];
  const execute = vi.fn(async () => undefined);
  const database = {
    execute,
    insert: vi.fn(() => ({
      values: async (values: Record<string, unknown>[]) => {
        insertedChanges.push(...values);
      }
    })),
    select: vi.fn((selection: Record<string, unknown>) =>
      queryChain(
        Object.keys(selection).length === 1 && "revision" in selection
          ? [{ revision: options.headRevision }]
          : options.ownerTasks
      )
    ),
    selectDistinctOn: vi.fn(() => queryChain(options.latestChanges)),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updateSets.push(values);
        return {
          where: () => ({
            returning: async () => [{ id: updateIds.shift() }]
          })
        };
      }
    }))
  } as unknown as TaskSyncDatabase;

  return { database, execute, insertedChanges, updateSets };
}

describe("owner task sync reconciliation", () => {
  it("repairs untracked rows, legacy sort drift, and deletions in one revision", async () => {
    const firstUpdatedAt = new Date("2026-07-29T08:00:00.000Z");
    const secondUpdatedAt = new Date("2026-07-29T09:00:00.000Z");
    const priorWriterTimestamp = new Date("2026-07-29T09:30:00.000Z");
    const now = new Date("2026-07-29T11:00:00.000Z");
    const database = reconciliationDatabase({
      headRevision: 6n,
      ownerTasks: [
        {
          id: firstTaskId,
          sortKey: 1024,
          positionKey: null,
          revision: null,
          updatedAt: firstUpdatedAt
        },
        {
          id: secondTaskId,
          sortKey: 2048,
          positionKey: positionKeyFromLegacySortKey(2048),
          revision: 4n,
          updatedAt: secondUpdatedAt
        },
        {
          id: thirdTaskId,
          sortKey: 3072,
          positionKey: positionKeyFromLegacySortKey(1024),
          revision: 5n,
          updatedAt: priorWriterTimestamp
        }
      ],
      latestChanges: [
        {
          taskId: secondTaskId,
          revision: 4n,
          changeKind: "upsert",
          changedAt: secondUpdatedAt
        },
        {
          taskId: thirdTaskId,
          revision: 5n,
          changeKind: "upsert",
          changedAt: new Date("2026-07-29T10:00:00.000Z")
        },
        {
          taskId: deletedTaskId,
          revision: 6n,
          changeKind: "upsert",
          changedAt: new Date("2026-07-29T10:30:00.000Z")
        }
      ]
    });

    const result = await reconcileOwnerTaskChanges(database.database, ownerId, now);

    expect(database.execute).toHaveBeenCalledTimes(1);
    expect(database.updateSets).toEqual([
      {
        positionKey: positionKeyFromLegacySortKey(1024),
        revision: 7n
      },
      {
        positionKey: positionKeyFromLegacySortKey(3072),
        revision: 7n
      }
    ]);
    expect(database.insertedChanges).toEqual([
      {
        ownerId,
        revision: 7n,
        taskId: firstTaskId,
        changeKind: "upsert",
        changedAt: firstUpdatedAt
      },
      {
        ownerId,
        revision: 7n,
        taskId: thirdTaskId,
        changeKind: "upsert",
        changedAt: priorWriterTimestamp
      },
      {
        ownerId,
        revision: 7n,
        taskId: deletedTaskId,
        changeKind: "delete",
        changedAt: now
      }
    ]);
    expect(result).toEqual({
      revision: 7n,
      upsertedTaskIds: [firstTaskId, thirdTaskId],
      deletedTaskIds: [deletedTaskId]
    });
  });

  it("does not allocate or write when the owner projection matches its latest changes", async () => {
    const updatedAt = new Date("2026-07-29T09:00:00.000Z");
    const database = reconciliationDatabase({
      headRevision: 4n,
      ownerTasks: [
        {
          id: secondTaskId,
          sortKey: 2048,
          positionKey: positionKeyFromLegacySortKey(2048),
          revision: 4n,
          updatedAt
        }
      ],
      latestChanges: [
        {
          taskId: secondTaskId,
          revision: 4n,
          changeKind: "upsert",
          changedAt: updatedAt
        }
      ]
    });

    await expect(reconcileOwnerTaskChanges(database.database, ownerId)).resolves.toEqual({
      revision: null,
      upsertedTaskIds: [],
      deletedTaskIds: []
    });
    expect(database.updateSets).toEqual([]);
    expect(database.insertedChanges).toEqual([]);
  });
});
