import { and, desc, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { positionKeyFromLegacySortKey } from "./position";
import type * as schema from "./schema";
import { taskChanges, taskTrash, tasks } from "./schema";

export type TaskSyncDatabase<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT> = PgDatabase<
  TQueryResult,
  typeof schema
>;

export type OwnerTaskChangeInput =
  | {
      taskId: string;
      changeKind: "upsert";
      changedAt: Date;
    }
  | {
      taskId: string;
      changeKind: "delete";
      changedAt?: Date;
    };

export type OwnerTaskReconciliationResult = {
  revision: bigint | null;
  upsertedTaskIds: string[];
  deletedTaskIds: string[];
};

/**
 * Acquires the transaction-scoped lock shared by every task writer for one
 * owner. Callers must pass an open transaction so the lock covers the writes
 * that follow.
 */
export async function lockTaskSyncOwner<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string
): Promise<void> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 0))`);
}

/**
 * Allocates the next owner-local revision. The caller must already hold the
 * owner transaction lock so concurrent writers cannot allocate the same head.
 */
export async function allocateOwnerTaskRevision<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string
): Promise<bigint> {
  const [head] = await database
    .select({ revision: taskChanges.revision })
    .from(taskChanges)
    .where(eq(taskChanges.ownerId, ownerId))
    .orderBy(desc(taskChanges.revision))
    .limit(1);

  return (head?.revision ?? 0n) + 1n;
}

export async function recordOwnerTaskChanges<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  revision: bigint,
  changes: readonly OwnerTaskChangeInput[],
  changedAt = new Date()
): Promise<void> {
  if (changes.length === 0) return;

  await database.insert(taskChanges).values(
    changes.map((change) => ({
      ownerId,
      revision,
      taskId: change.taskId,
      changeKind: change.changeKind,
      changedAt: change.changedAt ?? changedAt
    }))
  );
}

/**
 * Repairs task writes made by a rollback-compatible application that predates
 * the sync log. The caller must pass an open read-write transaction. This
 * helper acquires the owner lock and emits at most one revision for that owner.
 */
export async function reconcileOwnerTaskChanges<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  now = new Date()
): Promise<OwnerTaskReconciliationResult> {
  await lockTaskSyncOwner(database, ownerId);

  const ownerTasks = await database
    .select({
      id: tasks.id,
      sortKey: tasks.sortKey,
      positionKey: tasks.positionKey,
      revision: tasks.revision,
      updatedAt: tasks.updatedAt
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        sql`not exists (
          select 1
          from ${taskTrash}
          where ${taskTrash.taskId} = ${tasks.id}
            and ${taskTrash.ownerId} = ${ownerId}
        )`
      )
    )
    .for("update");
  const latestChanges = await database
    .selectDistinctOn([taskChanges.taskId], {
      taskId: taskChanges.taskId,
      revision: taskChanges.revision,
      changeKind: taskChanges.changeKind,
      changedAt: taskChanges.changedAt
    })
    .from(taskChanges)
    .where(eq(taskChanges.ownerId, ownerId))
    .orderBy(taskChanges.taskId, desc(taskChanges.revision));

  const tasksById = new Map(ownerTasks.map((task) => [task.id, task]));
  const latestByTaskId = new Map(latestChanges.map((change) => [change.taskId, change]));
  const untrackedTasks = ownerTasks.filter((task) => {
    const latest = latestByTaskId.get(task.id);
    return (
      !latest ||
      latest.changeKind !== "upsert" ||
      task.updatedAt.getTime() !== latest.changedAt.getTime() ||
      task.positionKey === null ||
      task.revision === null ||
      task.revision !== latest.revision
    );
  });
  const legacyDeletions = latestChanges.filter(
    (change) => change.changeKind === "upsert" && !tasksById.has(change.taskId)
  );

  if (untrackedTasks.length === 0 && legacyDeletions.length === 0) {
    return { revision: null, upsertedTaskIds: [], deletedTaskIds: [] };
  }

  const revision = await allocateOwnerTaskRevision(database, ownerId);
  for (const task of untrackedTasks) {
    const [updated] = await database
      .update(tasks)
      .set({
        positionKey: positionKeyFromLegacySortKey(task.sortKey),
        revision
      })
      .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, task.id)))
      .returning({ id: tasks.id });
    if (!updated) {
      throw new Error("A task disappeared during sync reconciliation.");
    }
  }

  await recordOwnerTaskChanges(
    database,
    ownerId,
    revision,
    [
      ...untrackedTasks.map((task) => ({
        taskId: task.id,
        changeKind: "upsert" as const,
        changedAt: task.updatedAt
      })),
      ...legacyDeletions.map((change) => ({
        taskId: change.taskId,
        changeKind: "delete" as const,
        changedAt: now
      }))
    ],
    now
  );

  return {
    revision,
    upsertedTaskIds: untrackedTasks.map((task) => task.id),
    deletedTaskIds: legacyDeletions.map((change) => change.taskId)
  };
}
