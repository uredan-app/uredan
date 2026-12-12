import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { positionKeyFromLegacySortKey } from "./position";
import type * as schema from "./schema";
import {
  ownerEntityChanges,
  profiles,
  taskChanges,
  taskSyncRetention,
  taskTrash,
  tasks
} from "./schema";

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
 * The owner head across both change logs (ADR 0055 D2): tasks and other
 * owner entities share one revision sequence. Each `max()` reads one entry of
 * its table's `(owner_id, revision, ...)` primary key, and `greatest` ignores
 * the table that has no row yet. Cast only the result: comparing text casts
 * would put "99" above "750".
 */
function ownerHeadRevisionSql(ownerId: string) {
  return sql<string | null>`greatest(
    (
      select max(${taskChanges.revision})
      from ${taskChanges}
      where ${taskChanges.ownerId} = ${ownerId}
    ),
    (
      select max(${ownerEntityChanges.revision})
      from ${ownerEntityChanges}
      where ${ownerEntityChanges.ownerId} = ${ownerId}
    )
  )::text`;
}

/** The only isolation level under which the revision allocator is correct. */
export const OWNER_REVISION_ISOLATION_LEVEL = "read committed";

/**
 * Thrown when a revision is allocated outside READ COMMITTED. A REPEATABLE
 * READ or SERIALIZABLE transaction takes its snapshot before the owner lock is
 * granted, so its head read can miss the previous lock holder's commit and two
 * writers could share one revision across the task and entity logs.
 */
export class OwnerRevisionIsolationError extends Error {
  constructor(isolation: unknown) {
    super(
      `Owner revisions must be allocated under ${OWNER_REVISION_ISOLATION_LEVEL}, not ${
        typeof isolation === "string" && isolation.length > 0 ? isolation : "an unknown level"
      }.`
    );
    this.name = "OwnerRevisionIsolationError";
  }
}

/**
 * Allocates the next owner-local revision: one more than the greater of the
 * `task_changes` and `owner_entity_changes` maximums, so task and entity
 * writers never reuse each other's revision (ADR 0055 D2). The caller must
 * already hold the owner transaction lock so concurrent writers cannot
 * allocate the same head.
 *
 * It is only correct under READ COMMITTED, where each statement takes a fresh
 * snapshot after the lock is granted, and it throws
 * `OwnerRevisionIsolationError` under any other level. A profile-less owner
 * gets revision 1 without the check: no change row can reference it.
 */
export async function allocateOwnerTaskRevision<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string
): Promise<bigint> {
  const [head] = await database
    .select({
      revision: ownerHeadRevisionSql(ownerId),
      isolation: sql<string>`current_setting('transaction_isolation')`
    })
    .from(profiles)
    .where(eq(profiles.userId, ownerId))
    .limit(1);

  if (head === undefined) return 1n;
  if (head.isolation !== OWNER_REVISION_ISOLATION_LEVEL) {
    throw new OwnerRevisionIsolationError(head.isolation);
  }
  return BigInt(head.revision ?? "0") + 1n;
}

/** The same allocator under the name entity writers use; there is one sequence. */
export const allocateOwnerRevision = allocateOwnerTaskRevision;

export type OwnerTaskSyncPosition = {
  /**
   * Latest recorded owner revision across tasks and entities, or zero before
   * the first change.
   */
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
      headRevision: ownerHeadRevisionSql(ownerId),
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
 * Entity kind tokens share the receipt token pattern, so an older server can
 * still record an unknown kind (ADR 0055). The database has no CHECK on the
 * column; this is the application's validation.
 */
export const OWNER_ENTITY_KIND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

export type OwnerEntityChangeInput = {
  entityKind: string;
  entityId: string;
  changeKind: "upsert" | "delete";
  changedAt?: Date;
};

/**
 * Records entity changes at an owner revision from `allocateOwnerRevision`.
 * The caller must hold the owner lock and write in the same transaction as
 * the entity itself (ADR 0055). Release A has no production caller: it reads
 * the union of both logs but writes no entity rows, so rolling back to a build
 * that allocates from `task_changes` alone stays safe.
 */
export async function recordOwnerEntityChanges<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  revision: bigint,
  changes: readonly OwnerEntityChangeInput[],
  changedAt = new Date()
): Promise<void> {
  if (changes.length === 0) return;
  for (const change of changes) {
    if (!OWNER_ENTITY_KIND_PATTERN.test(change.entityKind)) {
      throw new Error("An owner entity change has an invalid entity kind.");
    }
  }

  await database.insert(ownerEntityChanges).values(
    changes.map((change) => ({
      ownerId,
      revision,
      entityKind: change.entityKind,
      entityId: change.entityId,
      changeKind: change.changeKind,
      changedAt: change.changedAt ?? changedAt
    }))
  );
}

/** Entity kinds whose writers record changes (ADR 0055, "Every writer records a change"). */
export const OWNER_ENTITY_KINDS = [
  "list",
  "label",
  "saved-view",
  "planner-preferences",
  "trashed-task",
  "attachment",
  "status-catalog"
] as const;
export type OwnerEntityKind = (typeof OWNER_ENTITY_KINDS)[number];

/** The `entityId` of the owner's planner preferences, a singleton entity. */
export const PLANNER_PREFERENCES_ENTITY_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Records one catalog, preference, Trash, or attachment write at a new owner
 * revision (ADR 0055, Release B; ADR 0056). Every writer of `task_lists`,
 * `task_labels`, `task_saved_views`, the planning-preference columns of
 * `profiles`, `task_trash`, `task_attachments`, or the status catalogs
 * (`task_status_catalogs` and `task_status_definitions`) calls it in the same
 * transaction, which must be READ COMMITTED and hold the owner lock. When one
 * write touches an entity twice, its last change wins. Writers that already
 * allocated a task revision in the same transaction pass it as `revision`, so
 * the write stays one revision group.
 */
export async function recordOwnerEntityWrite<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  changes: ReadonlyArray<OwnerEntityChangeInput & { entityKind: OwnerEntityKind }>,
  options: { revision?: bigint; changedAt?: Date } = {}
): Promise<bigint | null> {
  const latest = new Map<string, OwnerEntityChangeInput>();
  for (const change of changes) latest.set(`${change.entityKind}:${change.entityId}`, change);
  if (latest.size === 0) return null;
  const revision = options.revision ?? (await allocateOwnerRevision(database, ownerId));
  await recordOwnerEntityChanges(
    database,
    ownerId,
    revision,
    [...latest.values()],
    options.changedAt ?? new Date()
  );
  return revision;
}

export type OwnerChangeKind = "upsert" | "delete";

/** One row of the owner's union change log, in pull order. */
export type OwnerChange =
  | {
      source: "task";
      revision: bigint;
      taskId: string;
      changeKind: OwnerChangeKind;
    }
  | {
      source: "entity";
      revision: bigint;
      entityKind: string;
      entityId: string;
      changeKind: OwnerChangeKind;
    };

/** The change whose identity anchors a cursor at its revision. */
export type OwnerRevisionAnchorChange =
  | {
      revision: bigint;
      taskId: string;
      changeKind: string;
      changedAt: Date;
    }
  | {
      revision: bigint;
      entityKind: string;
      entityId: string;
      changeKind: string;
      changedAt: Date;
    };

/**
 * A position inside one revision group. Pull order puts a group's task rows
 * first, by task ID, then its entity rows by kind (byte order) and ID, so an
 * entity position means every task row of the group was already served.
 */
export type OwnerChangePosition =
  | { revision: bigint; afterTaskId: string; afterEntity?: undefined }
  | { revision: bigint; afterEntity: { kind: string; id: string } };

/**
 * The first change recorded at `revision` in pull order: the lowest task ID,
 * or, for a revision with only entity rows, the lowest entity kind and ID.
 * Change rows are immutable, so the same revision of the same history always
 * yields the same change. The task lookup is the statement every earlier
 * build used; entity rows are read only when the revision has no task row.
 */
export async function readOwnerRevisionAnchorChange<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  revision: bigint
): Promise<OwnerRevisionAnchorChange | null> {
  if (revision <= 0n) return null;
  const [taskChange] = await database
    .select({
      revision: taskChanges.revision,
      taskId: taskChanges.taskId,
      changeKind: taskChanges.changeKind,
      changedAt: taskChanges.changedAt
    })
    .from(taskChanges)
    .where(and(eq(taskChanges.ownerId, ownerId), eq(taskChanges.revision, revision)))
    .orderBy(asc(taskChanges.taskId))
    .limit(1);
  if (taskChange) return taskChange;
  const [entityChange] = await database
    .select({
      revision: ownerEntityChanges.revision,
      entityKind: ownerEntityChanges.entityKind,
      entityId: ownerEntityChanges.entityId,
      changeKind: ownerEntityChanges.changeKind,
      changedAt: ownerEntityChanges.changedAt
    })
    .from(ownerEntityChanges)
    .where(and(eq(ownerEntityChanges.ownerId, ownerId), eq(ownerEntityChanges.revision, revision)))
    .orderBy(sql`${ownerEntityChanges.entityKind} collate "C"`, asc(ownerEntityChanges.entityId))
    .limit(1);
  return entityChange ?? null;
}

/**
 * Whether the change a continuation points at exists. Change rows are only
 * pruned below the retention horizon, which a valid continuation is above, so
 * a missing row means the continuation belongs to another history.
 */
export async function ownerChangeExists<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  ownerId: string,
  position: OwnerChangePosition
): Promise<boolean> {
  if (position.afterEntity) {
    const [row] = await database
      .select({ entityId: ownerEntityChanges.entityId })
      .from(ownerEntityChanges)
      .where(
        and(
          eq(ownerEntityChanges.ownerId, ownerId),
          eq(ownerEntityChanges.revision, position.revision),
          eq(ownerEntityChanges.entityKind, position.afterEntity.kind),
          eq(ownerEntityChanges.entityId, position.afterEntity.id)
        )
      )
      .limit(1);
    return row !== undefined;
  }
  const [row] = await database
    .select({ taskId: taskChanges.taskId })
    .from(taskChanges)
    .where(
      and(
        eq(taskChanges.ownerId, ownerId),
        eq(taskChanges.revision, position.revision),
        eq(taskChanges.taskId, position.afterTaskId)
      )
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Rows of a raw `execute()` result: an array, or an object with a `rows`
 * array, depending on the driver. Any other shape throws, because an empty
 * page would let a pull advance its cursor past changes it never read.
 */
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: Record<string, unknown>[] }).rows;
  }
  throw new Error("The owner change log query returned an unrecognized result shape.");
}

function changeKindOf(value: unknown): OwnerChangeKind {
  if (value === "upsert" || value === "delete") return value;
  throw new Error("An owner change row has an unknown change kind.");
}

/**
 * Reads the next page of the owner's union change log in pull order:
 * revision, then the group's task rows by task ID, then its entity rows by
 * kind (byte order) and ID. Without `position` it reads forward from
 * `afterRevision`; with one it continues that revision group after it.
 *
 * A change that a later change of the same task or entity supersedes is
 * skipped, because a pull serves only each record's current state. Task rows
 * are always included; entity rows only for `entityKinds`. With no entity
 * kinds this is the single `task_changes` statement that earlier builds ran.
 * Either way it is one statement, so it reads one snapshot: revisions commit
 * in allocation order behind the owner lock, so that snapshot holds a
 * gap-free prefix of both logs. It takes no lock.
 */
export async function listOwnerChanges<TQueryResult extends PgQueryResultHKT>(
  database: TaskSyncDatabase<TQueryResult>,
  input: {
    ownerId: string;
    afterRevision: bigint;
    position: OwnerChangePosition | null;
    entityKinds: readonly string[];
    limit: number;
  }
): Promise<OwnerChange[]> {
  const { ownerId, afterRevision, position, limit } = input;
  const entityKinds = [...new Set(input.entityKinds)];
  for (const kind of entityKinds) {
    if (!OWNER_ENTITY_KIND_PATTERN.test(kind)) {
      throw new Error("An owner change page requested an invalid entity kind.");
    }
  }

  if (entityKinds.length === 0) {
    // An entity position means the group's task rows were all served, and
    // this caller serves no entity rows: the group is complete.
    if (position?.afterEntity) return [];
    const latestForTask = sql`not exists (
      select 1
      from ${taskChanges} later
      where later.owner_id = ${ownerId}
        and later.task_id = ${taskChanges.taskId}
        and later.revision > ${taskChanges.revision}
    )`;
    const rows = position
      ? await database
          .select({
            revision: taskChanges.revision,
            taskId: taskChanges.taskId,
            changeKind: taskChanges.changeKind
          })
          .from(taskChanges)
          .where(
            and(
              eq(taskChanges.ownerId, ownerId),
              eq(taskChanges.revision, position.revision),
              gt(taskChanges.taskId, position.afterTaskId),
              latestForTask
            )
          )
          .orderBy(asc(taskChanges.taskId))
          .limit(limit)
      : await database
          .select({
            revision: taskChanges.revision,
            taskId: taskChanges.taskId,
            changeKind: taskChanges.changeKind
          })
          .from(taskChanges)
          .where(
            and(
              eq(taskChanges.ownerId, ownerId),
              gt(taskChanges.revision, afterRevision),
              latestForTask
            )
          )
          .orderBy(asc(taskChanges.revision), asc(taskChanges.taskId))
          .limit(limit);
    return rows.map((row) => ({
      source: "task" as const,
      revision: row.revision,
      taskId: row.taskId,
      changeKind: changeKindOf(row.changeKind)
    }));
  }

  const taskRange = !position
    ? sql`task_change.revision > ${afterRevision.toString()}::bigint`
    : position.afterEntity
      ? sql`false`
      : sql`task_change.revision = ${position.revision.toString()}::bigint
          and task_change.task_id > ${position.afterTaskId}::uuid`;
  const entityRange = !position
    ? sql`entity_change.revision > ${afterRevision.toString()}::bigint`
    : position.afterEntity
      ? sql`entity_change.revision = ${position.revision.toString()}::bigint
          and (
            entity_change.entity_kind collate "C" > ${position.afterEntity.kind} collate "C"
            or (
              entity_change.entity_kind = ${position.afterEntity.kind}
              and entity_change.entity_id > ${position.afterEntity.id}::uuid
            )
          )`
      : sql`entity_change.revision = ${position.revision.toString()}::bigint`;
  const kinds = sql.join(
    entityKinds.map((kind) => sql`${kind}`),
    sql`, `
  );
  const result = await database.execute(sql`
    select
      changes.revision::text as revision,
      changes.source,
      changes.task_id::text as task_id,
      changes.entity_kind,
      changes.entity_id::text as entity_id,
      changes.change_kind
    from (
      select
        task_change.revision,
        0 as source,
        task_change.task_id,
        null::text as entity_kind,
        null::uuid as entity_id,
        task_change.change_kind
      from task_changes task_change
      where task_change.owner_id = ${ownerId}
        and ${taskRange}
        and not exists (
          select 1
          from task_changes later
          where later.owner_id = ${ownerId}
            and later.task_id = task_change.task_id
            and later.revision > task_change.revision
        )
      union all
      select
        entity_change.revision,
        1 as source,
        null::uuid as task_id,
        entity_change.entity_kind,
        entity_change.entity_id,
        entity_change.change_kind
      from owner_entity_changes entity_change
      where entity_change.owner_id = ${ownerId}
        and entity_change.entity_kind in (${kinds})
        and ${entityRange}
        and not exists (
          select 1
          from owner_entity_changes later
          where later.owner_id = ${ownerId}
            and later.entity_kind = entity_change.entity_kind
            and later.entity_id = entity_change.entity_id
            and later.revision > entity_change.revision
        )
    ) changes
    order by
      changes.revision,
      changes.source,
      changes.task_id,
      changes.entity_kind collate "C",
      changes.entity_id
    limit ${limit}
  `);
  return rowsOf(result).map((row): OwnerChange => {
    const revision = BigInt(String(row.revision));
    const changeKind = changeKindOf(row.change_kind);
    if (Number(row.source) === 0) {
      return { source: "task", revision, taskId: String(row.task_id), changeKind };
    }
    return {
      source: "entity",
      revision,
      entityKind: String(row.entity_kind),
      entityId: String(row.entity_id),
      changeKind
    };
  });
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
