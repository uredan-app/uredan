import { and, asc, eq, getTableColumns, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type * as schema from "../schema";
import {
  gmailMessageSourceProjections,
  integrationConnections,
  integrationSourceResources,
  taskDue,
  taskExternalWorkLinks,
  taskIntegrationSourceLinks,
  taskOrganization,
  taskTrash,
  tasks,
  type Task
} from "../schema";

export const SORT_KEY_STEP = 1024;
const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);

export type TaskRepositoryDatabase<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT> =
  PgDatabase<TQueryResult, typeof schema>;

export type ExternalWorkTaskOrigin = Readonly<{
  kind: "github";
  externalHref: string;
  repositoryOwner: string;
  repositoryName: string;
  itemNumber: number;
  itemKind: "issue" | "pull_request" | "discussion";
  lifecycleState: "open" | "draft" | "closed" | "merged";
  relationship: "none" | "assigned" | "review_requested" | "author";
  stale: boolean;
  linkVersion: number;
}>;

export type IntegrationSourceTaskOrigin = Readonly<{
  kind: "gmail";
  linkId: string;
  externalHref: string | null;
  accountLabel: string | null;
  connectionState: "connected" | "disconnected";
  sourceState: "available" | "unavailable";
  draftThreadAvailable: boolean;
  capturedAt: string;
  lastConfirmedAt: string;
  linkVersion: number;
}>;

export type TaskView = Omit<Task, "version"> & {
  version: number;
  listId: string | null;
  organizationSortKey: number;
  dueDate: string | null;
  dueTime: string | null;
  externalWorkOrigin?: ExternalWorkTaskOrigin | null;
  integrationSourceOrigin?: IntegrationSourceTaskOrigin | null;
};

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`);
    this.name = "TaskNotFoundError";
  }
}

export class TaskConflictError extends Error {
  constructor(message = "The task changed while it was being saved. Refresh and try again.") {
    super(message);
    this.name = "TaskConflictError";
  }
}

export class TaskVersionConflictError extends TaskConflictError {
  readonly currentVersion: number;
  readonly expectedVersion: number;
  readonly task: TaskView;

  constructor(expectedVersion: number, task: TaskView) {
    super("The task version did not match the current server version.");
    this.name = "TaskVersionConflictError";
    this.expectedVersion = expectedVersion;
    this.currentVersion = task.version;
    this.task = task;
  }
}

export class TaskReorderConflictError extends TaskConflictError {
  constructor() {
    super("The affected task lists changed. Refresh them and try the reorder again.");
    this.name = "TaskReorderConflictError";
  }
}

export class TaskNotTrashedError extends TaskConflictError {
  constructor() {
    super("The task must be in Trash for this operation.");
    this.name = "TaskNotTrashedError";
  }
}

const taskColumns = getTableColumns(tasks);

export const taskViewSelection = {
  ...taskColumns,
  version: sql<number>`coalesce(${tasks.version}, 0)`,
  listId: taskOrganization.listId,
  organizationSortKey: sql<number>`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`,
  dueDate: taskDue.dueDate,
  dueTime: sql<string | null>`
    case
      when ${taskDue.dueTime} is null then null
      else to_char(${taskDue.dueTime}, 'HH24:MI')
    end
  `,
  externalWorkOrigin: sql<ExternalWorkTaskOrigin | null>`(
    select jsonb_build_object(
      'kind', 'github',
      'externalHref', ${taskExternalWorkLinks.externalUrl},
      'repositoryOwner', ${taskExternalWorkLinks.repositoryOwner},
      'repositoryName', ${taskExternalWorkLinks.repositoryName},
      'itemNumber', ${taskExternalWorkLinks.itemNumber},
      'itemKind', ${taskExternalWorkLinks.itemKind},
      'lifecycleState', ${taskExternalWorkLinks.lifecycleState},
      'relationship', ${taskExternalWorkLinks.relationship},
      'stale', ${taskExternalWorkLinks.stale},
      'linkVersion', ${taskExternalWorkLinks.version}
    )
    from ${taskExternalWorkLinks}
    where ${taskExternalWorkLinks.ownerId} = ${tasks.ownerId}
      and ${taskExternalWorkLinks.taskId} = ${tasks.id}
      and coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'
    order by
      case coalesce(${taskExternalWorkLinks.relationshipMode}, 'created_from')
        when 'created_from' then 0
        else 1
      end,
      ${taskExternalWorkLinks.createdAt} asc,
      ${taskExternalWorkLinks.id} asc
    limit 1
  )`,
  integrationSourceOrigin: sql<IntegrationSourceTaskOrigin | null>`(
    select jsonb_build_object(
      'kind', 'gmail',
      'linkId', ${taskIntegrationSourceLinks.id},
      'externalHref', case
        when ${integrationSourceResources.lifecycleState} = 'available'
          and ${gmailMessageSourceProjections.backlinkState} = 'available'
          and ${integrationConnections.id} is not null
          and ${integrationConnections.health} = 'healthy'
          and ${integrationConnections.state} is null
        then ${gmailMessageSourceProjections.externalUrl}
        else null
      end,
      'accountLabel', ${gmailMessageSourceProjections.accountLabel},
      'connectionState', case
        when ${integrationConnections.id} is not null
          and ${integrationConnections.health} = 'healthy'
          and ${integrationConnections.state} is null
        then 'connected'
        else 'disconnected'
      end,
      'sourceState', case
        when ${integrationSourceResources.lifecycleState} = 'available'
          and ${gmailMessageSourceProjections.backlinkState} = 'available'
          and ${integrationConnections.id} is not null
          and ${integrationConnections.health} = 'healthy'
          and ${integrationConnections.state} is null
        then 'available'
        else 'unavailable'
      end,
      'draftThreadAvailable', ${gmailMessageSourceProjections.rfcMessageId} is not null
        and ${integrationSourceResources.lifecycleState} = 'available'
        and ${gmailMessageSourceProjections.backlinkState} = 'available'
        and ${integrationConnections.id} is not null
        and ${integrationConnections.health} = 'healthy'
        and ${integrationConnections.state} is null,
      'capturedAt', ${gmailMessageSourceProjections.capturedAt},
      'lastConfirmedAt', ${gmailMessageSourceProjections.lastConfirmedAt},
      'linkVersion', ${taskIntegrationSourceLinks.version}
    )
    from ${taskIntegrationSourceLinks}
    inner join ${gmailMessageSourceProjections}
      on ${gmailMessageSourceProjections.ownerId} = ${taskIntegrationSourceLinks.ownerId}
     and ${gmailMessageSourceProjections.resourceId} = ${taskIntegrationSourceLinks.resourceId}
     and ${gmailMessageSourceProjections.provider} = ${taskIntegrationSourceLinks.provider}
    inner join ${integrationSourceResources}
      on ${integrationSourceResources.ownerId} = ${taskIntegrationSourceLinks.ownerId}
     and ${integrationSourceResources.id} = ${taskIntegrationSourceLinks.resourceId}
     and ${integrationSourceResources.provider} = ${taskIntegrationSourceLinks.provider}
    left join ${integrationConnections}
      on ${integrationConnections.ownerId} = ${taskIntegrationSourceLinks.ownerId}
     and ${integrationConnections.id} = ${gmailMessageSourceProjections.connectionId}
    where ${taskIntegrationSourceLinks.ownerId} = ${tasks.ownerId}
      and ${taskIntegrationSourceLinks.taskId} = ${tasks.id}
      and ${taskIntegrationSourceLinks.provider} = 'gmail'
      and ${taskIntegrationSourceLinks.state} = 'active'
    order by
      case ${taskIntegrationSourceLinks.relationshipMode}
        when 'created_from' then 0
        else 1
      end,
      ${taskIntegrationSourceLinks.createdAt} asc,
      ${taskIntegrationSourceLinks.id} asc
    limit 1
  )`
};

export function activeTaskCondition(ownerId: string): SQL {
  return and(
    eq(tasks.ownerId, ownerId),
    sql`not exists (
      select 1
      from ${taskTrash}
      where ${taskTrash.taskId} = ${tasks.id}
        and ${taskTrash.ownerId} = ${ownerId}
    )`
  ) as SQL;
}

export function taskVersion(task: Pick<Task, "version">): number {
  return task.version ?? 0;
}

export function nextTaskVersion() {
  return sql<number>`coalesce(${tasks.version}, 0) + 1`;
}

export function expectedTaskVersionCondition(expectedVersion?: number): SQL | undefined {
  return expectedVersion === undefined
    ? undefined
    : sql`coalesce(${tasks.version}, 0) = ${expectedVersion}`;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return errorCode(error.cause);
  return undefined;
}

export async function runTaskTransaction<TQueryResult extends PgQueryResultHKT, TResult>(
  database: TaskRepositoryDatabase<TQueryResult>,
  transaction: (taskDatabase: TaskRepositoryDatabase<TQueryResult>) => Promise<TResult>,
  conflict: () => TaskConflictError = () => new TaskConflictError()
): Promise<TResult> {
  try {
    return await database.transaction(transaction, {
      // The owner advisory lock is the serialization boundary. READ COMMITTED
      // gives a waiter a fresh statement snapshot after the predecessor
      // commits, so matching mutation receipts replay instead of racing a
      // stale SERIALIZABLE snapshot.
      isolationLevel: "read committed",
      accessMode: "read write"
    });
  } catch (error) {
    if (error instanceof TaskConflictError || error instanceof TaskNotFoundError) throw error;
    if (TRANSACTION_CONFLICT_CODES.has(errorCode(error) ?? "")) throw conflict();
    throw error;
  }
}

export async function lockTaskOwner<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string
): Promise<void> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 0))`);
}

function taskViewQuery<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>
) {
  return database
    .select(taskViewSelection)
    .from(tasks)
    .leftJoin(
      taskOrganization,
      and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
    )
    .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)));
}

export async function getActiveTaskView<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<TaskView | null> {
  const [task] = await taskViewQuery(database)
    .where(and(activeTaskCondition(ownerId), eq(tasks.id, taskId)))
    .limit(1);

  return task ?? null;
}

export async function getActiveTaskViews<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskIds: readonly string[]
): Promise<TaskView[]> {
  if (taskIds.length === 0) return [];

  return taskViewQuery(database).where(
    and(activeTaskCondition(ownerId), inArray(tasks.id, [...taskIds]))
  );
}

/**
 * One page of the owner's active task IDs in UUID order, for a sync snapshot.
 * IDs are read first so the view's per-row subqueries run only for the page.
 */
export async function listActiveTaskIdsAfter<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  afterTaskId: string | null,
  limit: number
): Promise<string[]> {
  const rows = await database
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        activeTaskCondition(ownerId),
        afterTaskId === null ? undefined : gt(tasks.id, afterTaskId)
      )
    )
    .orderBy(asc(tasks.id))
    .limit(limit);
  return rows.map(({ id }) => id);
}

export async function getTrashedTaskView<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<(TaskView & { deletedAt: Date }) | null> {
  const [task] = await database
    .select({
      ...taskViewSelection,
      deletedAt: taskTrash.deletedAt
    })
    .from(tasks)
    .leftJoin(
      taskOrganization,
      and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
    )
    .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
    .innerJoin(
      taskTrash,
      and(
        eq(taskTrash.taskId, tasks.id),
        eq(taskTrash.ownerId, ownerId),
        eq(tasks.ownerId, ownerId)
      )
    )
    .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)))
    .limit(1);

  return task ?? null;
}

export async function requireCurrentTaskVersion<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string,
  expectedVersion?: number,
  options: { trashed?: boolean } = {}
): Promise<TaskView> {
  const current = options.trashed
    ? await getTrashedTaskView(database, ownerId, taskId)
    : await getActiveTaskView(database, ownerId, taskId);
  if (!current) throw new TaskNotFoundError(taskId);
  if (expectedVersion !== undefined && current.version !== expectedVersion) {
    throw new TaskVersionConflictError(expectedVersion, current);
  }
  return current;
}
