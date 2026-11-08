import { and, desc, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { positionKeyFromLegacySortKey } from "./position";
import type * as schema from "./schema";
import { profiles, taskChanges, taskSyncRetention, taskTrash, tasks } from "./schema";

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

export type OwnerTaskSyncPosition = {
  /** Latest recorded owner revision, or zero before the first change. */
  headRevision: bigint;
  /**
   * Cursors above zero and below this revision must reset: superseded change
   * rows below it may have been pruned (ADR 0010, 2026-11-08 amendment).
   */
  horizonRevision: bigint;
};

/**
 * Reads the owner's head revision and retention horizon in one statement, or
 * null when the owner has no profile. It takes no lock: revisions commit in
 * allocation order behind the owner lock, so any snapshot sees a gap-free
 * prefix of the owner's history.
 */
export async function readOwnerTaskSyncPosition<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string
): Promise<OwnerTaskSyncPosition | null> {
  const [row] = await database
    .select({
      // max() over the (owner_id, revision) primary key reads one index entry.
      // Cast only the result: comparing text casts would put "99" above "750".
      headRevision: sql<string | null>`(
        select max(${taskChanges.revision})
        from ${taskChanges}
        where ${taskChanges.ownerId} = ${ownerId}
      )::text`,
      horizonRevision: sql<string | null>`(
        select ${taskSyncRetention.changeHorizonRevision}
        from ${taskSyncRetention}
        where ${taskSyncRetention.ownerId} = ${ownerId}
      )::text`
    })
    .from(profiles)
    .where(eq(profiles.userId, ownerId))
    .limit(1);
  if (!row) return null;
  return {
    headRevision: BigInt(row.headRevision ?? "0"),
    horizonRevision: BigInt(row.horizonRevision ?? "0")
  };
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
 * Repairs task writes made by an application that predates the sync log, or
 * by any writer that skipped it. The caller must pass an open read-write
 * transaction. This helper acquires the owner lock and emits at most one
 * revision for that owner.
 *
 * It locks and scans every owner task and the owner's latest change per task,
 * so it is not a per-request operation. Since the 2026-11-08 amendment to
 * ADR 0010 only a snapshot bootstrap (a pull without a cursor) runs it; every
 * writer records its own change, which `task-change-log-contract.test.ts`
 * enforces.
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
