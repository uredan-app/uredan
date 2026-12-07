import { and, eq } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { positionKeyFromLegacySortKey } from "../position";
import { tasks, type Task } from "../schema";
import {
  allocateOwnerTaskRevision,
  lockTaskSyncOwner,
  recordOwnerEntityWrite,
  recordOwnerTaskChanges
} from "../task-sync";
import {
  activeTaskCondition,
  expectedTaskVersionCondition,
  getActiveTaskView,
  getTrashedTaskView,
  nextTaskVersion,
  taskVersion,
  TaskVersionConflictError,
  type TaskRepositoryDatabase
} from "./task-helpers";

export class AdvancedEntityNotFoundError extends Error {
  constructor(entity: string) {
    super(`The ${entity} was not found.`);
    this.name = "AdvancedEntityNotFoundError";
  }
}

export class AdvancedEntityConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdvancedEntityConflictError";
  }
}

export class AdvancedEntityVersionConflictError extends AdvancedEntityConflictError {
  readonly actualVersion: number;
  readonly expectedVersion: number;

  constructor(entity: string, expectedVersion: number, actualVersion: number) {
    super(`The ${entity} version did not match the current version.`);
    this.name = "AdvancedEntityVersionConflictError";
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export function normalizeAdvancedName(value: string): string {
  return value.trim().normalize("NFKC").toLocaleLowerCase("en-US");
}

export function assertExactVersionMap(
  current: readonly { id: string; version: number }[],
  expectedVersions: Readonly<Record<string, number>>,
  entity: string
): void {
  const currentIds = new Set(current.map(({ id }) => id));
  const expectedIds = Object.keys(expectedVersions);
  if (
    currentIds.size !== expectedIds.length ||
    expectedIds.some((id) => !currentIds.has(id)) ||
    current.some(({ id, version }) => expectedVersions[id] !== version)
  ) {
    throw new AdvancedEntityConflictError(`The ${entity} set changed.`);
  }
}

export async function requireOwnedTask<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string,
  options: { activeOnly?: boolean; forUpdate?: boolean } = {}
): Promise<Task & { version: number }> {
  let query = database
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.ownerId, ownerId),
        options.activeOnly ? activeTaskCondition(ownerId) : undefined
      )
    );
  if (options.forUpdate) query = query.for("update") as typeof query;
  const [task] = await query.limit(1);
  if (!task) throw new AdvancedEntityNotFoundError("task");
  return { ...task, version: taskVersion(task) };
}

/**
 * Records a metadata change of one task: a new task version at an owner
 * revision. `revision` lets a write that also changes other tasks or entities
 * keep everything in one revision group (ADR 0055 D2); each task may be
 * bumped at most once per revision. A task in Trash records its task change
 * as a delete and, in the same revision, a `trashed-task` upsert, so the
 * replicated Trash view shows the new metadata.
 */
export async function bumpOwnedTaskVersion<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string,
  expectedVersion?: number,
  options: { activeOnly?: boolean; revision?: bigint } = {}
): Promise<number> {
  await lockTaskSyncOwner(database, ownerId);
  const activeCurrent = await getActiveTaskView(database, ownerId, taskId);
  const current =
    activeCurrent ??
    (options.activeOnly === false ? await getTrashedTaskView(database, ownerId, taskId) : null);
  if (!current) throw new AdvancedEntityNotFoundError("task");
  if (expectedVersion !== undefined && current.version !== expectedVersion) {
    throw new TaskVersionConflictError(expectedVersion, current);
  }

  const revision = options.revision ?? (await allocateOwnerTaskRevision(database, ownerId));
  const updatedAt = new Date();
  const [updated] = await database
    .update(tasks)
    .set({
      positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
      revision,
      version: nextTaskVersion(),
      updatedAt
    })
    .where(
      and(
        options.activeOnly === false ? eq(tasks.ownerId, ownerId) : activeTaskCondition(ownerId),
        eq(tasks.id, taskId),
        expectedTaskVersionCondition(expectedVersion)
      )
    )
    .returning({ id: tasks.id, version: tasks.version, updatedAt: tasks.updatedAt });
  if (!updated) {
    const current = await getActiveTaskView(database, ownerId, taskId);
    if (current && expectedVersion !== undefined) {
      throw new TaskVersionConflictError(expectedVersion, current);
    }
    throw new AdvancedEntityNotFoundError("task");
  }
  await recordOwnerTaskChanges(database, ownerId, revision, [
    {
      taskId: updated.id,
      changeKind: activeCurrent ? "upsert" : "delete",
      changedAt: updated.updatedAt
    }
  ]);
  if (!activeCurrent) {
    await recordOwnerEntityWrite(
      database,
      ownerId,
      [{ entityKind: "trashed-task", entityId: updated.id, changeKind: "upsert" }],
      { revision, changedAt: updated.updatedAt }
    );
  }
  return taskVersion(updated);
}
