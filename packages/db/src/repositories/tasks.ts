import { createHash, randomUUID } from "node:crypto";

import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
  type SQLWrapper
} from "drizzle-orm";
import type { PgQueryResultHKT, PgSelect } from "drizzle-orm/pg-core";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  assertLinearCaptureOwnerAvailable,
  confirmLinearCaptureResource,
  linearCaptureAuthoritySchema,
  releaseLinearCaptureClaim,
  type LinearCaptureAuthority
} from "./linear-capture";
import { readAzureDevOpsCaptureCandidate } from "./azure-devops-work";
import { addCalendarDays } from "../date";
import { positionKeyFromLegacySortKey } from "../position";
import {
  calendarEventPlannerStates,
  calendarProjectionStates,
  externalWorkItemObservations,
  externalWorkItems,
  gmailCaptureReceipts,
  linearTaskCaptureReceipts,
  azureDevOpsTaskCaptureReceipts,
  azureDevOpsTaskSourceSnapshots,
  gmailMessageSourceProjections,
  integrationConnections,
  integrationProviderSubjects,
  integrationSourceResources,
  integrationSourceMutationReceipts,
  taskChecklistItems,
  taskAttachments,
  taskDue,
  taskExternalWorkLinks,
  taskIntegrationSourceLinks,
  taskLabelAssignments,
  taskLabels,
  taskLists,
  taskOrganization,
  taskStatusCatalogs,
  taskStatusDefinitions,
  taskStatusSelections,
  taskTrash,
  tasks,
  workSourceMutationReceipts,
  type Task
} from "../schema";
import { enqueueTaskAttachmentCleanup } from "./attachments";
import {
  setTaskDueInputSchema,
  taskMutationOptionsSchema,
  taskVersionsOptionsSchema,
  type SetTaskDueInput,
  type TaskMutationOptions,
  type TaskVersionsOptions
} from "../task-system-inputs";
import {
  allocateOwnerTaskRevision,
  lockTaskSyncOwner,
  recordOwnerEntityWrite,
  recordOwnerTaskChanges
} from "../task-sync";
import {
  createTaskInputSchema,
  moveTaskInputSchema,
  plannerRangeInputSchema,
  reorderTasksInputSchema,
  updateTaskInputSchema,
  type CreateTaskInput,
  type MoveTaskInput,
  type PlannerRangeInput,
  type ReorderTaskList,
  type ReorderTasksInput,
  type UpdateTaskInput
} from "../task-inputs";
import {
  activeTaskCondition,
  expectedTaskVersionCondition,
  getActiveTaskView,
  getActiveTaskViews,
  getTrashedTaskView,
  listActiveTaskIdsAfter,
  nextTaskVersion,
  requireCurrentTaskVersion,
  SORT_KEY_STEP,
  taskVersion,
  taskViewSelection,
  TaskConflictError,
  TaskNotFoundError,
  TaskNotTrashedError,
  TaskReorderConflictError,
  TaskVersionConflictError,
  type ExternalWorkTaskOrigin,
  type IntegrationSourceTaskOrigin,
  type TaskRepositoryDatabase,
  type TaskView
} from "./task-helpers";

export {
  TaskConflictError,
  TaskNotFoundError,
  TaskNotTrashedError,
  TaskReorderConflictError,
  TaskVersionConflictError,
  type ExternalWorkTaskOrigin,
  type IntegrationSourceTaskOrigin,
  type TaskRepositoryDatabase,
  type TaskView
};

export interface CreateTaskSystemMetadataInput extends CreateTaskInput {
  listId: string | null;
  organizationSortKey?: number;
  dueDate?: string | null;
  dueTime?: string | null;
}

export interface CreateCalendarEventTaskInput extends CreateTaskInput {
  originEventId: string;
  originUrl: string | null;
}

export interface CreateExternalWorkItemTaskInput extends CreateTaskSystemMetadataInput {
  itemId: string;
  idempotencyKey: string;
  labelIds: string[];
  beforeTaskId?: string;
  afterTaskId?: string;
}

export type ExternalWorkSourceIdentityDigestInput = Readonly<{
  ownerId: string;
  identity: Readonly<{
    provider: string;
    providerInstanceId: string;
    resourceType: string;
    immutableResourceId: string;
  }>;
}>;

export type ExternalWorkSourceIdentityDigester = (
  input: ExternalWorkSourceIdentityDigestInput
) => string;

export type TaskRepositoryDependencies = Readonly<{
  createSourceIdentityDigest?: ExternalWorkSourceIdentityDigester;
  /** Required for Linear capture. Recheck trusted owner entitlement for replay;
   * new writes also recheck the exact provider policy and rollout. */
  assertLinearCaptureAllowed?: (ownerId: string, kind: "new" | "replay") => Promise<void>;
}>;

export type CreateExternalWorkItemTaskResult = Readonly<{
  taskId: string;
  itemId: string;
  linkId: string;
  result: "created" | "already_linked";
}>;

export interface CreateLinearWorkResourceTaskInput extends CreateExternalWorkItemTaskInput {
  requestDigest: string;
  authority: LinearCaptureAuthority;
}

export type CreateAzureDevOpsWorkItemTaskInput = z.input<
  typeof createAzureDevOpsWorkItemTaskInputSchema
>;
export type CreateAzureDevOpsWorkItemTaskResult = Readonly<{
  taskId: string;
  resourceId: string;
  linkId: string;
  result: "created" | "already_linked";
}>;

export type CreateLinearWorkResourceTaskResult = Readonly<{
  taskId: string;
  resourceId: string;
  linkId: string;
  result: "created" | "already_linked";
}>;

export interface CreateGmailCurrentMessageTaskInput extends CreateTaskSystemMetadataInput {
  interactionId: string;
  requestDigest: string;
  connectionId: string;
  providerSubjectId: string;
  messageId: string;
  threadId: string;
  subject: string;
  replyTo: string | null;
  rfcMessageId: string | null;
  references: readonly string[];
  externalUrl: string;
  capturedAt: Date;
  labelIds: string[];
  beforeTaskId?: string;
  afterTaskId?: string;
}

export type CreateGmailCurrentMessageTaskResult = Readonly<{
  taskId: string;
  resourceId: string;
  linkId: string;
  connectionId: string;
  result: "created" | "already_linked";
}>;

export type TaskIntegrationSourceProjection = IntegrationSourceTaskOrigin &
  Readonly<{
    linkId: string;
    taskId: string;
    resourceId: string;
    relationshipMode: "created_from" | "attached";
  }>;

export type GmailRetainedDraftThread = Readonly<{
  threadId: string;
  inReplyTo: string;
  references: readonly string[];
}>;

export type DetachIntegrationSourceInput = Readonly<{
  taskId: string;
  linkId: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
}>;

export interface UnlinkExternalWorkItemInput {
  taskId: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
}

export type UnlinkExternalWorkItemResult = Readonly<{
  taskId: string;
  itemId: string;
  unlinked: true;
}>;

export type TrashedTaskView = TaskView & {
  deletedAt: Date;
};

export type TrashTaskCursor = Readonly<{
  deletedAt: Date;
  createdAt: Date;
  taskId: string;
}>;

export type TrashTaskPage = Readonly<{
  tasks: TrashedTaskView[];
  nextCursor: TrashTaskCursor | null;
}>;

export type ReorderTaskMutationOptions = TaskVersionsOptions;

export type CompletedTimelineCorrectionInput = Readonly<{
  plannedStartMinutes: number;
  plannedMinutes: number;
  completedAt: Date;
}>;

async function bumpLinkedCalendarProjectionEpoch<TQueryResult extends PgQueryResultHKT>(
  taskDatabase: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  task: Pick<TaskView, "id" | "originEventId">,
  now: Date
): Promise<void> {
  const linked =
    task.originEventId !== null ||
    Boolean(
      (
        await taskDatabase
          .select({ eventId: calendarEventPlannerStates.eventId })
          .from(calendarEventPlannerStates)
          .where(
            and(
              eq(calendarEventPlannerStates.ownerId, ownerId),
              eq(calendarEventPlannerStates.taskId, task.id)
            )
          )
          .limit(1)
      )[0]
    );
  if (!linked) return;

  const projectionEpoch = randomUUID();
  await taskDatabase.execute(sql`
    insert into ${calendarProjectionStates} (
      owner_id,
      projection_generation,
      projection_epoch,
      updated_at
    )
    values (${ownerId}, 1, ${projectionEpoch}, ${now})
    on conflict (owner_id) do update
      set projection_generation = calendar_projection_states.projection_generation + 1,
          projection_epoch = excluded.projection_epoch,
          updated_at = excluded.updated_at
  `);
}

export type TaskLibraryRepositoryQuery = Readonly<{
  view: "today" | "upcoming" | "all" | "important" | "overdue" | "completed" | "trash" | "list";
  listId?: string;
  membershipListIds?: readonly string[];
  query: string;
  priority?: "none" | "low" | "medium" | "high";
  priorities?: readonly ("none" | "low" | "medium" | "high")[];
  listIds?: readonly string[];
  placement?: "unscheduled" | "planned" | "backlog";
  due?: "none" | "overdue" | "today" | "upcoming";
  plannedDateFilter?: TaskLibraryDateFilter;
  dueDateFilter?: TaskLibraryDateFilter;
  completion?: "active" | "completed";
  labelIds?: readonly string[];
  labelMatch: "any" | "all";
  sort:
    | "default"
    | "title_asc"
    | "planned_asc"
    | "due_asc"
    | "priority_desc"
    | "status_asc"
    | "completed_desc"
    | "created_desc";
  today: string;
  limit: number;
  cursor?: Readonly<{
    offset: number;
    taskId: string;
    version: number;
  }>;
}>;

type TaskLibraryDateFilter = Readonly<{
  operator: "before" | "on" | "after" | "between";
  date: string;
  through?: string;
}>;

export type TaskLibraryRepositoryPage = Readonly<{
  tasks: (TaskView & { deletedAt?: Date })[];
  total: number;
  nextOffset: number | null;
}>;

export type PlannerRangeCursor = Readonly<{
  offset: number;
  taskId?: string;
  version?: number;
}>;

export type PlannerRangePageInput = PlannerRangeInput &
  Readonly<{
    limit: number;
    cursor?: PlannerRangeCursor;
    excludeCompletedBraindump?: boolean;
  }>;

const globalStatusCatalog = alias(taskStatusCatalogs, "task_library_global_status_catalog");
const listStatusCatalog = alias(taskStatusCatalogs, "task_library_list_status_catalog");
const selectedStatus = alias(taskStatusDefinitions, "task_library_selected_status");
const lastNonCompleteStatus = alias(taskStatusDefinitions, "task_library_last_non_complete_status");
const defaultStatus = alias(taskStatusDefinitions, "task_library_default_status");

const effectiveStatusCatalogId = sql<string>`case
  when ${taskOrganization.listId} is not null
    and ${listStatusCatalog.id} is not null
    and ${listStatusCatalog.inherited} = false
    then ${listStatusCatalog.id}
  else ${globalStatusCatalog.id}
end`;
const effectiveStatusEnabled = sql<boolean>`case
  when ${taskOrganization.listId} is null then coalesce(${globalStatusCatalog.enabled}, false)
  else coalesce(${listStatusCatalog.enabled}, false)
end`;
const effectiveStatusAssignByDefault = sql<boolean>`case
  when ${taskOrganization.listId} is null
    then coalesce(${globalStatusCatalog.assignByDefault}, false)
  else coalesce(${listStatusCatalog.assignByDefault}, false)
end`;
const selectedStatusId = sql<string>`case
  when ${tasks.completedAt} is null and ${selectedStatus.category} = 'complete'
    then ${lastNonCompleteStatus.id}
  else ${selectedStatus.id}
end`;
const selectedStatusCategory = sql<string>`case
  when ${tasks.completedAt} is null and ${selectedStatus.category} = 'complete'
    then ${lastNonCompleteStatus.category}
  else ${selectedStatus.category}
end`;
const selectedStatusPosition = sql<number>`case
  when ${tasks.completedAt} is null and ${selectedStatus.category} = 'complete'
    then ${lastNonCompleteStatus.position}
  else ${selectedStatus.position}
end`;

function statusCategoryRank(category: SQLWrapper): SQL<number> {
  return sql<number>`case ${category}
    when 'not_started' then 0
    when 'in_progress' then 1
    when 'complete' then 2
    else 3
  end`;
}

function withTaskLibraryStatusJoins<TQuery extends PgSelect>(query: TQuery) {
  return query
    .leftJoin(
      globalStatusCatalog,
      and(eq(globalStatusCatalog.ownerId, tasks.ownerId), isNull(globalStatusCatalog.listId))
    )
    .leftJoin(
      listStatusCatalog,
      and(
        eq(listStatusCatalog.ownerId, tasks.ownerId),
        eq(listStatusCatalog.listId, taskOrganization.listId)
      )
    )
    .leftJoin(
      taskStatusSelections,
      and(
        eq(taskStatusSelections.ownerId, tasks.ownerId),
        eq(taskStatusSelections.taskId, tasks.id),
        eq(taskStatusSelections.catalogId, effectiveStatusCatalogId)
      )
    )
    .leftJoin(
      selectedStatus,
      and(
        eq(selectedStatus.ownerId, tasks.ownerId),
        eq(selectedStatus.id, taskStatusSelections.statusId)
      )
    )
    .leftJoin(
      lastNonCompleteStatus,
      and(
        eq(lastNonCompleteStatus.ownerId, tasks.ownerId),
        eq(lastNonCompleteStatus.id, taskStatusSelections.lastNonCompleteStatusId)
      )
    )
    .leftJoin(
      defaultStatus,
      and(
        eq(defaultStatus.ownerId, tasks.ownerId),
        eq(defaultStatus.catalogId, effectiveStatusCatalogId),
        eq(defaultStatus.isDefault, true),
        sql`(${defaultStatus.category} = 'complete') = (${tasks.completedAt} is not null)`
      )
    );
}

export type PlannerRangePage = Readonly<{
  tasks: TaskView[];
  nextCursor: Readonly<{
    offset: number;
    taskId: string;
    version: number;
  }> | null;
}>;

type TaskPlacement = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);
const plannerRangePageInputSchema = plannerRangeInputSchema
  .extend({
    limit: z.number().int().min(1).max(100),
    cursor: z
      .object({
        offset: z.number().int().min(0),
        taskId: z.uuid().optional(),
        version: z.number().int().min(0).optional()
      })
      .strict()
      .superRefine(({ taskId, version }, context) => {
        if ((taskId === undefined) !== (version === undefined)) {
          context.addIssue({
            code: "custom",
            message: "A planner cursor checkpoint requires both task ID and version."
          });
        }
      })
      .optional(),
    excludeCompletedBraindump: z.boolean().default(false)
  })
  .strict();

const promoteLegacyChecklistItemsInputSchema = z
  .object({
    expectedTaskVersion: z.number().int().nonnegative(),
    expectedLegacyItemCount: z.number().int().positive().max(100),
    items: z
      .array(
        z
          .object({
            itemId: z.uuid(),
            expectedVersion: z.number().int().nonnegative(),
            taskId: z.uuid()
          })
          .strict()
      )
      .min(1)
      .max(100)
  })
  .strict();

const touchTaskRelationshipMetadataInputSchema = z
  .object({
    taskIds: z
      .array(z.uuid())
      .min(1)
      .max(100)
      .refine((values) => new Set(values).size === values.length),
    expectedVersions: z.record(z.uuid(), z.number().int().nonnegative()),
    clearPlacement: z.boolean().optional().default(false)
  })
  .strict()
  .superRefine(({ taskIds, expectedVersions }, context) => {
    const expectedIds = Object.keys(expectedVersions);
    if (
      expectedIds.length !== taskIds.length ||
      expectedIds.some((taskId) => !taskIds.includes(taskId))
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the relationship task IDs."
      });
    }
  });

function listCondition(ownerId: string, placement: TaskPlacement) {
  return and(
    activeTaskCondition(ownerId),
    placement.plannedDate === null
      ? isNull(tasks.plannedDate)
      : eq(tasks.plannedDate, placement.plannedDate),
    placement.backlogWeekStart === null
      ? isNull(tasks.backlogWeekStart)
      : eq(tasks.backlogWeekStart, placement.backlogWeekStart)
  );
}

function plannerRangeCondition(
  ownerId: string,
  range: Readonly<{
    startDate: string;
    days: number;
    excludeCompletedBraindump?: boolean;
  }>
): SQL {
  const endDate = addCalendarDays(range.startDate, range.days - 1);
  const isStandaloneOrPlaced = or(
    sql<boolean>`not exists (
      select 1
      from ${taskChecklistItems}
      where ${taskChecklistItems.ownerId} = ${ownerId}
        and ${taskChecklistItems.linkedTaskId} = ${tasks.id}
    )`,
    isNotNull(tasks.plannedDate),
    isNotNull(tasks.backlogWeekStart)
  );
  return and(
    eq(tasks.ownerId, ownerId),
    isNull(taskTrash.taskId),
    isStandaloneOrPlaced,
    range.excludeCompletedBraindump
      ? or(
          isNull(tasks.completedAt),
          isNotNull(taskOrganization.listId),
          between(tasks.plannedDate, range.startDate, endDate),
          between(tasks.backlogWeekStart, range.startDate, endDate)
        )
      : undefined,
    or(
      isNull(taskOrganization.listId),
      between(tasks.plannedDate, range.startDate, endDate),
      between(tasks.backlogWeekStart, range.startDate, endDate)
    )
  ) as SQL;
}

function plannerRangeOrder(): SQL[] {
  return [
    asc(tasks.plannedDate),
    asc(tasks.backlogWeekStart),
    asc(tasks.sortKey),
    asc(tasks.positionKey),
    asc(tasks.createdAt),
    asc(tasks.id)
  ];
}

function requireTask(task: Task | undefined, taskId: string): Task {
  if (!task) {
    throw new TaskNotFoundError(taskId);
  }

  return task;
}

/** The `attachment` entity deletes for attachments removed with their task (ADR 0056). */
function attachmentDeletes(attachments: ReadonlyArray<{ id: string }>) {
  return attachments.map(({ id }) => ({
    entityKind: "attachment" as const,
    entityId: id,
    changeKind: "delete" as const
  }));
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return errorCode(error.cause);
  return undefined;
}

async function runTaskTransaction<TQueryResult extends PgQueryResultHKT, TResult>(
  database: TaskRepositoryDatabase<TQueryResult>,
  transaction: (taskDatabase: TaskRepositoryDatabase<TQueryResult>) => Promise<TResult>,
  conflict: () => TaskConflictError = () => new TaskConflictError()
): Promise<TResult> {
  try {
    return await database.transaction(transaction, {
      // The owner advisory lock serializes task writers. READ COMMITTED lets a
      // waiter observe the predecessor that committed while it acquired the lock.
      isolationLevel: "read committed",
      accessMode: "read write"
    });
  } catch (error) {
    if (error instanceof TaskConflictError || error instanceof TaskNotFoundError) throw error;
    if (TRANSACTION_CONFLICT_CODES.has(errorCode(error) ?? "")) throw conflict();
    throw error;
  }
}

function libraryViewCondition(query: TaskLibraryRepositoryQuery): SQL | undefined {
  if (query.view === "trash") return isNotNull(taskTrash.taskId);
  const active = isNull(taskTrash.taskId);
  const includesCompletedByDefault =
    query.view === "list" || (query.view === "all" && (query.labelIds?.length ?? 0) > 0);
  const lifecycle =
    query.completion === "active"
      ? isNull(tasks.completedAt)
      : query.completion === "completed"
        ? isNotNull(tasks.completedAt)
        : query.view === "completed"
          ? isNotNull(tasks.completedAt)
          : includesCompletedByDefault
            ? undefined
            : isNull(tasks.completedAt);
  if (query.view === "completed") return and(active, lifecycle);
  if (query.view === "list") {
    const membershipIds = query.membershipListIds ?? (query.listId ? [query.listId] : []);
    return and(
      active,
      lifecycle,
      membershipIds.length === 1
        ? eq(taskOrganization.listId, membershipIds[0]!)
        : inArray(taskOrganization.listId, [...membershipIds])
    );
  }
  if (query.view === "today") {
    return and(
      active,
      lifecycle,
      or(sql`${taskDue.dueDate} <= ${query.today}::date`, eq(tasks.plannedDate, query.today))
    );
  }
  if (query.view === "upcoming") {
    return and(
      active,
      lifecycle,
      or(sql`${taskDue.dueDate} > ${query.today}::date`, gt(tasks.plannedDate, query.today))
    );
  }
  if (query.view === "important") {
    return and(active, lifecycle, eq(tasks.priority, "high"));
  }
  if (query.view === "overdue") {
    return and(active, lifecycle, sql`${taskDue.dueDate} < ${query.today}::date`);
  }
  return and(active, lifecycle);
}

function taskLibraryCondition(ownerId: string, query: TaskLibraryRepositoryQuery): SQL | undefined {
  const priorities = query.priorities ?? (query.priority ? [query.priority] : undefined);
  const dateCondition = (
    column: typeof tasks.plannedDate | typeof taskDue.dueDate,
    filter: TaskLibraryDateFilter | undefined
  ): SQL | undefined =>
    filter === undefined
      ? undefined
      : filter.operator === "before"
        ? lt(column, filter.date)
        : filter.operator === "on"
          ? eq(column, filter.date)
          : filter.operator === "after"
            ? gt(column, filter.date)
            : between(column, filter.date, filter.through!);
  const labelCondition =
    query.labelIds === undefined
      ? undefined
      : query.labelMatch === "any"
        ? sql<boolean>`exists (
            select 1
            from ${taskLabelAssignments}
            where ${taskLabelAssignments.ownerId} = ${ownerId}
              and ${taskLabelAssignments.taskId} = ${tasks.id}
              and ${inArray(taskLabelAssignments.labelId, [...query.labelIds])}
          )`
        : sql<boolean>`(
            select count(distinct ${taskLabelAssignments.labelId})
            from ${taskLabelAssignments}
            where ${taskLabelAssignments.ownerId} = ${ownerId}
              and ${taskLabelAssignments.taskId} = ${tasks.id}
              and ${inArray(taskLabelAssignments.labelId, [...query.labelIds])}
          ) = ${query.labelIds.length}`;
  const searchCondition =
    query.query.length === 0
      ? undefined
      : or(
          sql<boolean>`position(lower(${query.query}) in lower(${tasks.title})) > 0`,
          sql<boolean>`position(lower(${query.query}) in lower(coalesce(${tasks.notes}, ''))) > 0`,
          sql<boolean>`position(lower(${query.query}) in lower(coalesce(${taskLists.name}, ''))) > 0`,
          sql<boolean>`exists (
            select 1
            from ${taskLabelAssignments}
            inner join ${taskLabels}
              on ${taskLabels.ownerId} = ${taskLabelAssignments.ownerId}
             and ${taskLabels.id} = ${taskLabelAssignments.labelId}
            where ${taskLabelAssignments.ownerId} = ${ownerId}
              and ${taskLabelAssignments.taskId} = ${tasks.id}
              and position(lower(${query.query}) in lower(${taskLabels.name})) > 0
          )`,
          sql<boolean>`exists (
            select 1
            from ${taskChecklistItems}
            where ${taskChecklistItems.ownerId} = ${ownerId}
              and ${taskChecklistItems.taskId} = ${tasks.id}
              and position(lower(${query.query}) in lower(${taskChecklistItems.title})) > 0
          )`
        );

  const hideInlineChecklistTasks =
    query.view === "all" || query.view === "list"
      ? sql<boolean>`not exists (
          select 1
          from ${taskChecklistItems}
          where ${taskChecklistItems.ownerId} = ${ownerId}
            and ${taskChecklistItems.linkedTaskId} = ${tasks.id}
        )`
      : undefined;

  return and(
    eq(tasks.ownerId, ownerId),
    libraryViewCondition(query),
    hideInlineChecklistTasks,
    priorities === undefined ? undefined : inArray(tasks.priority, [...priorities]),
    query.listIds === undefined ? undefined : inArray(taskOrganization.listId, [...query.listIds]),
    query.placement === undefined
      ? undefined
      : query.placement === "unscheduled"
        ? and(isNull(tasks.plannedDate), isNull(tasks.backlogWeekStart))
        : query.placement === "planned"
          ? isNotNull(tasks.plannedDate)
          : isNotNull(tasks.backlogWeekStart),
    query.due === undefined
      ? undefined
      : query.due === "none"
        ? isNull(taskDue.dueDate)
        : query.due === "overdue"
          ? sql`${taskDue.dueDate} < ${query.today}::date`
          : query.due === "today"
            ? eq(taskDue.dueDate, query.today)
            : sql`${taskDue.dueDate} > ${query.today}::date`,
    dateCondition(tasks.plannedDate, query.plannedDateFilter),
    dateCondition(taskDue.dueDate, query.dueDateFilter),
    query.completion === undefined
      ? undefined
      : query.completion === "active"
        ? isNull(tasks.completedAt)
        : isNotNull(tasks.completedAt),
    labelCondition,
    searchCondition
  );
}

function taskLibraryOrder(query: TaskLibraryRepositoryQuery): SQL[] {
  if (query.sort === "title_asc") {
    return [asc(sql`lower(${tasks.title}) collate "C"`), asc(tasks.id)];
  }
  if (query.sort === "planned_asc") {
    return [
      asc(sql`coalesce(${tasks.plannedDate}, '9999-12-31'::date)`),
      asc(tasks.sortKey),
      asc(tasks.id)
    ];
  }
  if (query.sort === "due_asc") {
    return [
      asc(sql`coalesce(${taskDue.dueDate}, '9999-12-31'::date)`),
      asc(sql`coalesce(${taskDue.dueTime}, '23:59'::time)`),
      asc(tasks.id)
    ];
  }
  if (query.sort === "priority_desc") {
    return [
      desc(sql`case ${tasks.priority}
        when 'high' then 3
        when 'medium' then 2
        when 'low' then 1
        else 0
      end`),
      asc(tasks.id)
    ];
  }
  if (query.sort === "status_asc") {
    const selectedMatchesLifecycle = sql<boolean>`
      (${selectedStatusCategory} = 'complete') = (${tasks.completedAt} is not null)
    `;
    const useDefault = sql<boolean>`
      (${selectedStatusId} is not null or ${effectiveStatusAssignByDefault})
    `;
    const categoryOrder = sql<number>`case
      when not ${effectiveStatusEnabled} then 3
      when ${selectedStatusId} is not null and ${selectedMatchesLifecycle}
        then ${statusCategoryRank(selectedStatusCategory)}
      when ${useDefault} and ${defaultStatus.id} is not null
        then ${statusCategoryRank(defaultStatus.category)}
      else 3
    end`;
    const positionOrder = sql<number>`case
      when not ${effectiveStatusEnabled} then 2147483647
      when ${selectedStatusId} is not null and ${selectedMatchesLifecycle}
        then ${selectedStatusPosition}
      when ${useDefault} and ${defaultStatus.id} is not null
        then ${defaultStatus.position}
      else 2147483647
    end`;
    return [
      asc(categoryOrder),
      asc(positionOrder),
      asc(sql`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`),
      asc(tasks.id)
    ];
  }
  if (query.sort === "completed_desc") {
    return [desc(sql`coalesce(${tasks.completedAt}, 'epoch'::timestamptz)`), asc(tasks.id)];
  }
  if (query.sort === "created_desc") {
    return [desc(tasks.createdAt), asc(tasks.id)];
  }
  if (query.view === "completed") {
    return [desc(tasks.completedAt), asc(tasks.id)];
  }
  if (query.view === "trash") {
    return [desc(taskTrash.deletedAt), asc(tasks.id)];
  }
  if (query.view === "today") {
    return [
      asc(sql`case
        when ${taskDue.dueDate} < ${query.today}::date then 0
        when ${taskDue.dueDate} = ${query.today}::date then 1
        when ${tasks.plannedDate} = ${query.today}::date then 2
        else 3
      end`),
      asc(tasks.id)
    ];
  }
  if (query.view === "upcoming") {
    return [
      asc(sql`least(
        case when ${taskDue.dueDate} > ${query.today}::date then ${taskDue.dueDate} else '9999-12-31'::date end,
        case when ${tasks.plannedDate} > ${query.today}::date then ${tasks.plannedDate} else '9999-12-31'::date end
      )`),
      asc(tasks.id)
    ];
  }
  if (query.view === "overdue") {
    return [asc(taskDue.dueDate), asc(tasks.id)];
  }
  if (query.view === "list") {
    return [
      asc(sql`case when ${tasks.completedAt} is null then 0 else 1 end`),
      desc(sql`coalesce(${tasks.completedAt}, 'epoch'::timestamptz)`),
      asc(sql`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`),
      asc(tasks.id)
    ];
  }
  return [desc(tasks.createdAt), asc(tasks.id)];
}

function affectedListsCondition(ownerId: string, lists: ReorderTaskList[]) {
  return or(
    ...lists.map(({ plannedDate, backlogWeekStart }) =>
      listCondition(ownerId, { plannedDate, backlogWeekStart })
    )
  );
}

export function assertExactAffectedTaskUnion(
  currentTasks: readonly Pick<Task, "id">[],
  lists: readonly ReorderTaskList[]
): void {
  const currentIds = new Set(currentTasks.map(({ id }) => id));
  const requestedIds = lists.flatMap(({ taskIds }) => taskIds);

  if (
    currentIds.size !== requestedIds.length ||
    requestedIds.some((taskId) => !currentIds.has(taskId))
  ) {
    throw new TaskReorderConflictError();
  }
}

function parseReorderMutationOptions(
  options: ReorderTaskMutationOptions | undefined
): ReorderTaskMutationOptions {
  return taskVersionsOptionsSchema.parse(options ?? {});
}

function stableMutationHash(value: unknown): string {
  const sortValue = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sortValue);
    if (input === null || typeof input !== "object") return input;
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortValue(entry)])
    );
  };
  return createHash("sha256")
    .update(JSON.stringify(sortValue(value)))
    .digest("hex");
}

const createExternalWorkItemTaskInputSchema = z
  .object({
    itemId: z.uuid(),
    idempotencyKey: z.uuid(),
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(500),
    notes: z.string().max(10_000).nullable().optional().default(null),
    plannedMinutes: z.number().int().min(1).max(1_440).nullable().optional().default(null),
    plannedStartMinutes: z
      .number()
      .int()
      .min(0)
      .max(1_439)
      .multipleOf(5)
      .nullable()
      .optional()
      .default(null),
    priority: z.enum(["none", "low", "medium", "high"]).optional().default("none"),
    plannedDate: z.string().nullable().optional().default(null),
    backlogWeekStart: z.string().nullable().optional().default(null),
    sortKey: z.number().finite().optional(),
    listId: z.uuid().nullable(),
    organizationSortKey: z.number().finite().optional(),
    dueDate: z.string().nullable().optional().default(null),
    dueTime: z.string().nullable().optional().default(null),
    labelIds: z.array(z.uuid()).max(100),
    beforeTaskId: z.uuid().optional(),
    afterTaskId: z.uuid().optional()
  })
  .strict()
  .superRefine(({ beforeTaskId, afterTaskId, labelIds }, context) => {
    if (beforeTaskId && afterTaskId) {
      context.addIssue({
        code: "custom",
        message: "A destination can use a before or after anchor, not both."
      });
    }
    if (new Set(labelIds).size !== labelIds.length) {
      context.addIssue({ code: "custom", message: "Label IDs must be unique." });
    }
  });

const capturedTaskPlacementFields = {
  requestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  plannedDate: createTaskInputSchema.shape.plannedDate,
  backlogWeekStart: createTaskInputSchema.shape.backlogWeekStart,
  dueDate: setTaskDueInputSchema.shape.dueDate.nullable().optional().default(null),
  dueTime: setTaskDueInputSchema.shape.dueTime.nullable().optional().default(null)
} as const;

function validateCapturedTaskInput(
  input: z.output<typeof createExternalWorkItemTaskInputSchema> & {
    plannedDate: string | null;
    backlogWeekStart: string | null;
    dueDate: string | null;
    dueTime: string | null;
  },
  context: z.RefinementCtx
) {
  const task = createTaskInputSchema.safeParse({
    id: input.id,
    title: input.title,
    notes: input.notes,
    plannedMinutes: input.plannedMinutes,
    plannedStartMinutes: input.plannedStartMinutes,
    priority: input.priority,
    plannedDate: input.plannedDate,
    backlogWeekStart: input.backlogWeekStart,
    sortKey: input.sortKey
  });
  if (!task.success)
    for (const issue of task.error.issues)
      context.addIssue({ code: "custom", message: issue.message, path: issue.path });
  if (input.dueTime !== null && input.dueDate === null)
    context.addIssue({
      code: "custom",
      message: "A due time requires a due date.",
      path: ["dueTime"]
    });
}

// A null title means "use the freshly confirmed source title", resolved inside
// the capture transaction from the same observation that authorizes it.
const createAzureDevOpsWorkItemTaskInputSchema = z
  .object({
    ...createExternalWorkItemTaskInputSchema.shape,
    ...capturedTaskPlacementFields,
    title: createExternalWorkItemTaskInputSchema.shape.title.nullable(),
    allowedItemKinds: z
      .array(z.enum(["work_item", "pull_request"]))
      .min(1)
      .max(2)
  })
  .strict()
  .superRefine((input, context) => {
    if (input.beforeTaskId && input.afterTaskId)
      context.addIssue({
        code: "custom",
        message: "A destination can use a before or after anchor, not both."
      });
    if (new Set(input.labelIds).size !== input.labelIds.length)
      context.addIssue({ code: "custom", message: "Label IDs must be unique." });
    validateCapturedTaskInput({ ...input, title: input.title ?? "Source title" }, context);
  });

const createLinearWorkResourceTaskInputSchema = createExternalWorkItemTaskInputSchema
  .safeExtend({
    requestDigest: z.string().regex(/^[a-f0-9]{64}$/),
    authority: linearCaptureAuthoritySchema,
    plannedDate: createTaskInputSchema.shape.plannedDate,
    backlogWeekStart: createTaskInputSchema.shape.backlogWeekStart,
    dueDate: setTaskDueInputSchema.shape.dueDate.nullable().optional().default(null),
    dueTime: setTaskDueInputSchema.shape.dueTime.nullable().optional().default(null)
  })
  .superRefine((input, context) => {
    const task = createTaskInputSchema.safeParse({
      id: input.id,
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      plannedStartMinutes: input.plannedStartMinutes,
      priority: input.priority,
      plannedDate: input.plannedDate,
      backlogWeekStart: input.backlogWeekStart,
      sortKey: input.sortKey
    });
    if (!task.success)
      for (const issue of task.error.issues)
        context.addIssue({ code: "custom", message: issue.message, path: issue.path });
    if (input.dueTime !== null && input.dueDate === null)
      context.addIssue({
        code: "custom",
        message: "A due time requires a due date.",
        path: ["dueTime"]
      });
  });

const gmailProviderIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
const gmailRfcMessageIdSchema = z
  .string()
  .max(512)
  .regex(/^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/);
const sourceIdentityDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const gmailCurrentMessageTaskInputSchema = z
  .object({
    interactionId: z.uuid(),
    requestDigest: sourceIdentityDigestSchema,
    connectionId: z.uuid(),
    providerSubjectId: z.uuid(),
    messageId: gmailProviderIdSchema,
    threadId: gmailProviderIdSchema,
    subject: z.string().trim().min(1).max(500),
    replyTo: z.email().max(320).nullable(),
    rfcMessageId: gmailRfcMessageIdSchema.nullable(),
    references: z.array(gmailRfcMessageIdSchema).max(50),
    externalUrl: z
      .url()
      .max(2_048)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          url.hostname === "mail.google.com" &&
          !url.username &&
          !url.password &&
          !url.hash &&
          /^\/mail\/u\/[0-9]+\/$/.test(url.pathname)
        );
      }),
    capturedAt: z.date(),
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(500),
    notes: z.string().max(10_000).nullable().optional().default(null),
    plannedMinutes: z.number().int().min(1).max(1_440).nullable().optional().default(null),
    plannedStartMinutes: z
      .number()
      .int()
      .min(0)
      .max(1_439)
      .multipleOf(5)
      .nullable()
      .optional()
      .default(null),
    priority: z.enum(["none", "low", "medium", "high"]).optional().default("none"),
    plannedDate: z.string().nullable().optional().default(null),
    backlogWeekStart: z.string().nullable().optional().default(null),
    sortKey: z.number().finite().optional(),
    listId: z.uuid().nullable(),
    organizationSortKey: z.number().finite().optional(),
    dueDate: z.string().nullable().optional().default(null),
    dueTime: z.string().nullable().optional().default(null),
    labelIds: z.array(z.uuid()).max(100),
    beforeTaskId: z.uuid().optional(),
    afterTaskId: z.uuid().optional()
  })
  .strict()
  .superRefine(
    (
      { beforeTaskId, afterTaskId, labelIds, references, providerSubjectId, messageId },
      context
    ) => {
      if (beforeTaskId && afterTaskId) {
        context.addIssue({
          code: "custom",
          message: "A destination can use a before or after anchor, not both."
        });
      }
      if (new Set(labelIds).size !== labelIds.length) {
        context.addIssue({ code: "custom", message: "Label IDs must be unique." });
      }
      if (new Set(references).size !== references.length) {
        context.addIssue({ code: "custom", message: "Gmail References must be unique." });
      }
      if (`${providerSubjectId}:${messageId}`.length > 512) {
        context.addIssue({ code: "custom", message: "The Gmail message identity is too long." });
      }
    }
  );

const detachIntegrationSourceInputSchema = z
  .object({
    taskId: z.uuid(),
    linkId: z.uuid(),
    expectedLinkVersion: z.number().int().positive(),
    idempotencyKey: z.uuid()
  })
  .strict();

const unlinkExternalWorkItemInputSchema = z
  .object({
    taskId: z.uuid(),
    expectedLinkVersion: z.number().int().positive(),
    idempotencyKey: z.uuid()
  })
  .strict();

const EXTERNAL_WORK_IDENTITY_UNAVAILABLE = "The external work item identity could not be verified.";
const EXTERNAL_WORK_IDENTITY_CONFLICT =
  "The external work item identity conflicts with an existing task link.";

export function createTaskRepository<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>,
  dependencies: TaskRepositoryDependencies = {}
) {
  async function nextPlanSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    placement: TaskPlacement
  ): Promise<number> {
    const [lastTask] = await taskDatabase
      .select({ sortKey: tasks.sortKey })
      .from(tasks)
      .where(listCondition(ownerId, placement))
      .orderBy(desc(tasks.sortKey))
      .limit(1);

    return (lastTask?.sortKey ?? 0) + SORT_KEY_STEP;
  }

  async function firstPlanSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    placement: TaskPlacement
  ): Promise<number> {
    const [firstTask] = await taskDatabase
      .select({ sortKey: tasks.sortKey })
      .from(tasks)
      .where(listCondition(ownerId, placement))
      .orderBy(asc(tasks.sortKey))
      .limit(1);

    return firstTask ? firstTask.sortKey - SORT_KEY_STEP : SORT_KEY_STEP;
  }

  async function firstOrganizationSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    listId: string | null
  ): Promise<number> {
    const effectiveSortKey = sql<number>`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`;
    const [firstTask] = await taskDatabase
      .select({ sortKey: effectiveSortKey })
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .where(
        and(
          activeTaskCondition(ownerId),
          listId === null ? isNull(taskOrganization.listId) : eq(taskOrganization.listId, listId)
        )
      )
      .orderBy(asc(effectiveSortKey))
      .limit(1);

    return firstTask ? firstTask.sortKey - SORT_KEY_STEP : SORT_KEY_STEP;
  }

  async function anchoredSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    input: Readonly<{
      beforeTaskId?: string;
      afterTaskId?: string;
      placement: TaskPlacement;
      listId: string | null;
      organization: boolean;
    }>
  ): Promise<number | undefined> {
    const anchorId = input.beforeTaskId ?? input.afterTaskId;
    if (!anchorId) return undefined;
    const effectiveSortKey = input.organization
      ? sql<number>`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`
      : sql<number>`${tasks.sortKey}`;
    const condition = and(
      activeTaskCondition(ownerId),
      eq(tasks.id, anchorId),
      input.organization
        ? input.listId === null
          ? isNull(taskOrganization.listId)
          : eq(taskOrganization.listId, input.listId)
        : listCondition(ownerId, input.placement)
    );
    const [anchor] = await taskDatabase
      .select({ sortKey: effectiveSortKey })
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .leftJoin(
        taskTrash,
        and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
      )
      .where(condition)
      .limit(1);
    if (!anchor) throw new TaskConflictError("The destination anchor is unavailable.");

    const neighborCondition = and(
      activeTaskCondition(ownerId),
      input.organization
        ? input.listId === null
          ? isNull(taskOrganization.listId)
          : eq(taskOrganization.listId, input.listId)
        : listCondition(ownerId, input.placement),
      input.beforeTaskId
        ? lt(effectiveSortKey, anchor.sortKey)
        : gt(effectiveSortKey, anchor.sortKey)
    );
    const [neighbor] = await taskDatabase
      .select({ sortKey: effectiveSortKey })
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .leftJoin(
        taskTrash,
        and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
      )
      .where(neighborCondition)
      .orderBy(input.beforeTaskId ? desc(effectiveSortKey) : asc(effectiveSortKey))
      .limit(1);
    return neighbor
      ? (neighbor.sortKey + anchor.sortKey) / 2
      : anchor.sortKey + (input.beforeTaskId ? -SORT_KEY_STEP : SORT_KEY_STEP);
  }

  async function getRequiredActiveView(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    taskId: string
  ): Promise<TaskView> {
    const task = await getActiveTaskView(taskDatabase, ownerId, taskId);
    if (!task) throw new TaskNotFoundError(taskId);
    return task;
  }

  async function createTaskRecord(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    input: CreateTaskInput,
    metadata: {
      listId: string | null;
      organizationSortKey?: number;
      dueDate: string | null;
      dueTime: string | null;
      completedAt?: Date | null;
      originKind?: "google_calendar" | null;
      originUrl?: string | null;
      originEventId?: string | null;
    }
  ): Promise<TaskView> {
    const parsed = createTaskInputSchema.parse(input);
    if (metadata.listId !== null) {
      const [list] = await taskDatabase
        .select({ id: taskLists.id })
        .from(taskLists)
        .where(
          and(
            eq(taskLists.id, metadata.listId),
            eq(taskLists.ownerId, ownerId),
            isNull(taskLists.archivedAt)
          )
        )
        .limit(1);
      if (!list) throw new TaskConflictError("The selected List is unavailable.");
    }
    if (metadata.dueDate === null && metadata.dueTime !== null) {
      throw new TaskConflictError("A due time requires a due date.");
    }
    const due =
      metadata.dueDate === null
        ? null
        : setTaskDueInputSchema.parse({
            dueDate: metadata.dueDate,
            dueTime: metadata.dueTime
          });
    const sortKey =
      parsed.sortKey ??
      (await firstPlanSortKey(taskDatabase, ownerId, {
        plannedDate: parsed.plannedDate,
        backlogWeekStart: parsed.backlogWeekStart
      }));
    const organizationSortKey =
      metadata.organizationSortKey ??
      (await firstOrganizationSortKey(taskDatabase, ownerId, metadata.listId));
    const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
    let created: Task | undefined;
    try {
      [created] = await taskDatabase
        .insert(tasks)
        .values({
          ...(parsed.id ? { id: parsed.id } : {}),
          ownerId,
          title: parsed.title,
          notes: parsed.notes,
          originKind: metadata.originKind ?? null,
          originUrl: metadata.originUrl ?? null,
          originEventId: metadata.originEventId ?? null,
          plannedMinutes: parsed.plannedMinutes,
          plannedStartMinutes: parsed.plannedStartMinutes,
          priority: parsed.priority,
          plannedDate: parsed.plannedDate,
          backlogWeekStart: parsed.backlogWeekStart,
          completedAt: metadata.completedAt ?? null,
          sortKey,
          positionKey: positionKeyFromLegacySortKey(sortKey),
          revision,
          version: 1
        })
        .returning();
    } catch (error) {
      if (errorCode(error) === "23505") {
        throw new TaskConflictError("The task ID is already in use.");
      }
      throw error;
    }
    if (!created) throw new TaskConflictError("The task could not be created.");
    const task = created;
    const now = new Date();

    await taskDatabase.insert(taskOrganization).values({
      taskId: task.id,
      ownerId,
      listId: metadata.listId,
      sortKey: organizationSortKey,
      createdAt: now,
      updatedAt: now
    });
    if (due !== null) {
      await taskDatabase.insert(taskDue).values({
        taskId: task.id,
        ownerId,
        dueDate: due.dueDate,
        dueTime: due.dueTime,
        createdAt: now,
        updatedAt: now
      });
    }
    await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
      { taskId: task.id, changeKind: "upsert", changedAt: task.updatedAt }
    ]);
    return getRequiredActiveView(taskDatabase, ownerId, task.id);
  }

  async function updateTaskVersion(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    taskId: string,
    expectedVersion?: number
  ): Promise<void> {
    const current = await getRequiredActiveView(taskDatabase, ownerId, taskId);
    const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
    const updatedAt = new Date();
    const [updated] = await taskDatabase
      .update(tasks)
      .set({
        positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
        revision,
        version: nextTaskVersion(),
        updatedAt
      })
      .where(
        and(
          activeTaskCondition(ownerId),
          eq(tasks.id, taskId),
          expectedTaskVersionCondition(expectedVersion)
        )
      )
      .returning({ id: tasks.id, updatedAt: tasks.updatedAt });
    if (!updated) {
      const current = await getActiveTaskView(taskDatabase, ownerId, taskId);
      if (current && expectedVersion !== undefined) {
        throw new TaskVersionConflictError(expectedVersion, current);
      }
      throw new TaskNotFoundError(taskId);
    }
    await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
      { taskId: updated.id, changeKind: "upsert", changedAt: updated.updatedAt }
    ]);
  }

  async function trashTask(
    ownerId: string,
    taskId: string,
    options: TaskMutationOptions = {},
    afterChange?: (
      taskDatabase: TaskRepositoryDatabase<TQueryResult>,
      task: TaskView
    ) => Promise<void>
  ): Promise<TaskView> {
    const parsedOptions = taskMutationOptionsSchema.parse(options);
    return runTaskTransaction(database, async (taskDatabase) => {
      await lockTaskSyncOwner(taskDatabase, ownerId);
      const current = await requireCurrentTaskVersion(
        taskDatabase,
        ownerId,
        taskId,
        parsedOptions.expectedVersion
      );
      const now = new Date();
      const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);

      await taskDatabase.insert(taskTrash).values({
        taskId,
        ownerId,
        deletedAt: now
      });

      const [updated] = await taskDatabase
        .update(tasks)
        .set({
          positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
          revision,
          version: nextTaskVersion(),
          updatedAt: now
        })
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.ownerId, ownerId),
            expectedTaskVersionCondition(parsedOptions.expectedVersion)
          )
        )
        .returning();
      requireTask(updated, taskId);
      await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
        { taskId, changeKind: "delete", changedAt: updated.updatedAt }
      ]);
      // The task leaves the active replica and enters the Trash view in one revision.
      await recordOwnerEntityWrite(
        taskDatabase,
        ownerId,
        [{ entityKind: "trashed-task", entityId: taskId, changeKind: "upsert" }],
        { revision, changedAt: updated.updatedAt }
      );
      await bumpLinkedCalendarProjectionEpoch(taskDatabase, ownerId, current, now);

      const trashed = await getTrashedTaskView(taskDatabase, ownerId, taskId);
      if (!trashed) throw new TaskNotFoundError(taskId);
      if (afterChange) await afterChange(taskDatabase, trashed);
      const updatedTrashed = await getTrashedTaskView(taskDatabase, ownerId, taskId);
      if (!updatedTrashed) throw new TaskNotFoundError(taskId);
      return updatedTrashed;
    });
  }

  async function getTrashPage(
    ownerId: string,
    options: {
      limit?: number;
      cursor?: TrashTaskCursor;
      listId?: string | null;
    } = {}
  ): Promise<TrashTaskPage> {
    const parsedLimit = z
      .number()
      .int()
      .min(1)
      .max(500)
      .parse(options.limit ?? 100);
    const cursor = options.cursor
      ? {
          deletedAt: z.date().parse(options.cursor.deletedAt),
          createdAt: z.date().parse(options.cursor.createdAt),
          taskId: z.uuid().parse(options.cursor.taskId)
        }
      : null;
    const listId =
      options.listId === undefined ? undefined : z.uuid().nullable().parse(options.listId);
    const cursorCondition = cursor
      ? or(
          lt(taskTrash.deletedAt, cursor.deletedAt),
          and(eq(taskTrash.deletedAt, cursor.deletedAt), lt(tasks.createdAt, cursor.createdAt)),
          and(
            eq(taskTrash.deletedAt, cursor.deletedAt),
            eq(tasks.createdAt, cursor.createdAt),
            lt(tasks.id, cursor.taskId)
          )
        )
      : undefined;
    const rows = await database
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
      .where(
        and(
          eq(tasks.ownerId, ownerId),
          cursorCondition,
          listId === undefined
            ? undefined
            : listId === null
              ? isNull(taskOrganization.listId)
              : eq(taskOrganization.listId, listId)
        )
      )
      .orderBy(desc(taskTrash.deletedAt), desc(tasks.createdAt), desc(tasks.id))
      .limit(parsedLimit + 1);
    const page = rows.slice(0, parsedLimit);
    const last = page.at(-1);
    return {
      tasks: page,
      nextCursor:
        rows.length > parsedLimit && last
          ? {
              deletedAt: last.deletedAt,
              createdAt: last.createdAt,
              taskId: last.id
            }
          : null
    };
  }

  async function detachSource(
    ownerIdValue: string,
    inputValue: DetachIntegrationSourceInput,
    version: 1 | 2 | 3
  ): Promise<{ taskId: string; linkId: string; detached: true }> {
    const ownerId = z.uuid().parse(ownerIdValue);
    const input = (
      version === 1
        ? detachIntegrationSourceInputSchema
        : detachIntegrationSourceInputSchema.extend({
            expectedLinkVersion: z.number().int().positive().max(2_147_483_647)
          })
    ).parse(inputValue);
    // v3 hashes as v2 for Gmail/Linear links so a v2 receipt replays under v3.
    const requestHash = stableMutationHash(version === 1 ? input : { version: 2, ...input });
    return runTaskTransaction(database, async (taskDatabase) => {
      await lockTaskSyncOwner(taskDatabase, ownerId);
      const [receipt] = await taskDatabase
        .select()
        .from(integrationSourceMutationReceipts)
        .where(
          and(
            eq(integrationSourceMutationReceipts.ownerId, ownerId),
            eq(integrationSourceMutationReceipts.idempotencyKey, input.idempotencyKey)
          )
        )
        .limit(1);
      if (receipt) {
        if (
          receipt.operation !== "detach" ||
          receipt.requestHash !== requestHash ||
          receipt.taskId !== input.taskId ||
          receipt.linkId !== input.linkId
        ) {
          throw new TaskConflictError("The idempotency key was already used for another change.");
        }
        return { taskId: receipt.taskId, linkId: receipt.linkId, detached: true as const };
      }
      const detachedAt = new Date();
      const [detached] = await taskDatabase
        .update(taskIntegrationSourceLinks)
        .set({
          state: "detached",
          detachedAt,
          detachedReason: "user_unlinked",
          version: sql`${taskIntegrationSourceLinks.version} + 1`,
          updatedAt: detachedAt
        })
        .where(
          and(
            eq(taskIntegrationSourceLinks.ownerId, ownerId),
            eq(taskIntegrationSourceLinks.id, input.linkId),
            eq(taskIntegrationSourceLinks.taskId, input.taskId),
            inArray(
              taskIntegrationSourceLinks.provider,
              version === 1
                ? ["gmail"]
                : version === 2
                  ? ["gmail", "linear"]
                  : ["gmail", "linear", "azure_devops"]
            ),
            eq(taskIntegrationSourceLinks.state, "active"),
            eq(taskIntegrationSourceLinks.version, input.expectedLinkVersion),
            version >= 2 ? lt(taskIntegrationSourceLinks.version, 2_147_483_647) : undefined
          )
        )
        .returning({ id: taskIntegrationSourceLinks.id });
      if (!detached) {
        throw new TaskConflictError(
          version === 1
            ? "The Gmail source link changed. Refresh and try again."
            : "The source link changed. Refresh and try again."
        );
      }
      await updateTaskVersion(taskDatabase, ownerId, input.taskId);
      await taskDatabase.insert(integrationSourceMutationReceipts).values({
        ownerId,
        idempotencyKey: input.idempotencyKey,
        operation: "detach",
        requestHash,
        taskId: input.taskId,
        linkId: detached.id,
        createdAt: detachedAt
      });
      return { taskId: input.taskId, linkId: detached.id, detached: true };
    });
  }

  return {
    async listRecentDurationExamples(
      ownerId: string,
      limit = 40
    ): Promise<{ title: string; plannedMinutes: number }[]> {
      const parsedLimit = z.number().int().min(1).max(100).parse(limit);
      const rows = await database
        .select({ title: tasks.title, plannedMinutes: tasks.plannedMinutes })
        .from(tasks)
        .leftJoin(
          taskTrash,
          and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
        )
        .where(
          and(eq(tasks.ownerId, ownerId), isNull(taskTrash.taskId), isNotNull(tasks.plannedMinutes))
        )
        .orderBy(desc(tasks.updatedAt), desc(tasks.createdAt), desc(tasks.id))
        .limit(parsedLimit);
      return rows.flatMap(({ title, plannedMinutes }) =>
        plannedMinutes === null ? [] : [{ title, plannedMinutes }]
      );
    },

    async getAllForOwner(ownerId: string): Promise<Task[]> {
      return database
        .select()
        .from(tasks)
        .where(eq(tasks.ownerId, ownerId))
        .orderBy(
          asc(tasks.plannedDate),
          asc(tasks.backlogWeekStart),
          asc(tasks.sortKey),
          asc(tasks.positionKey),
          asc(tasks.createdAt),
          asc(tasks.id)
        );
    },

    async getPlacement(ownerId: string, placement: TaskPlacement): Promise<Task[]> {
      return database
        .select()
        .from(tasks)
        .where(listCondition(ownerId, placement))
        .orderBy(asc(tasks.sortKey), asc(tasks.positionKey), asc(tasks.createdAt), asc(tasks.id));
    },

    async queryLibraryPage(
      ownerId: string,
      query: TaskLibraryRepositoryQuery
    ): Promise<TaskLibraryRepositoryPage> {
      const condition = taskLibraryCondition(ownerId, query);
      const order = taskLibraryOrder(query);
      const offset = query.cursor?.offset ?? 0;
      const pageOffset = Math.max(0, offset - 1);
      const pageLimit = query.limit + (offset > 0 ? 2 : 1);
      const baseSelection = {
        ...taskViewSelection,
        deletedAt: taskTrash.deletedAt
      };
      const countQuery = database
        .select({ value: count() })
        .from(tasks)
        .leftJoin(
          taskOrganization,
          and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
        )
        .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
        .leftJoin(
          taskTrash,
          and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
        )
        .leftJoin(
          taskLists,
          and(
            eq(taskLists.id, taskOrganization.listId),
            eq(taskLists.ownerId, taskOrganization.ownerId)
          )
        );
      const rowsQuery = database
        .select(baseSelection)
        .from(tasks)
        .leftJoin(
          taskOrganization,
          and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
        )
        .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
        .leftJoin(
          taskTrash,
          and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
        )
        .leftJoin(
          taskLists,
          and(
            eq(taskLists.id, taskOrganization.listId),
            eq(taskLists.ownerId, taskOrganization.ownerId)
          )
        );
      const [countRows, rows] =
        query.sort === "status_asc"
          ? await Promise.all([
              withTaskLibraryStatusJoins(countQuery.$dynamic()).where(condition),
              withTaskLibraryStatusJoins(rowsQuery.$dynamic())
                .where(condition)
                .orderBy(...order)
                .offset(pageOffset)
                .limit(pageLimit)
            ])
          : await Promise.all([
              countQuery.where(condition),
              rowsQuery
                .where(condition)
                .orderBy(...order)
                .offset(pageOffset)
                .limit(pageLimit)
            ]);
      const total = countRows[0]?.value ?? 0;
      const cursorRow = offset > 0 ? rows[0] : undefined;
      if (
        query.cursor &&
        (!cursorRow ||
          cursorRow.id !== query.cursor.taskId ||
          cursorRow.version !== query.cursor.version)
      ) {
        throw new TaskConflictError(
          "The task-library results changed. Refresh before loading more."
        );
      }
      const pageRows = rows.slice(offset > 0 ? 1 : 0, (offset > 0 ? 1 : 0) + query.limit);
      const nextOffset = offset + pageRows.length;
      return {
        tasks: pageRows.map(({ deletedAt, ...task }) => ({
          ...task,
          ...(deletedAt === null ? {} : { deletedAt })
        })),
        total,
        nextOffset: nextOffset < total ? nextOffset : null
      };
    },

    async getPlannerRangePage(
      ownerId: string,
      input: PlannerRangePageInput
    ): Promise<PlannerRangePage> {
      const range = plannerRangePageInputSchema.parse(input);
      const offset = range.cursor?.offset ?? 0;
      const pageOffset = offset > 0 ? offset - 1 : 0;
      const checkpointRows = offset > 0 ? 1 : 0;
      const rows = await database
        .select(taskViewSelection)
        .from(tasks)
        .leftJoin(
          taskOrganization,
          and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
        )
        .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
        .leftJoin(
          taskTrash,
          and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
        )
        .where(plannerRangeCondition(ownerId, range))
        .orderBy(...plannerRangeOrder())
        .offset(pageOffset)
        .limit(range.limit + checkpointRows + 1);
      const cursorRow = offset > 0 ? rows[0] : undefined;
      if (
        range.cursor &&
        (!cursorRow ||
          (range.cursor.taskId !== undefined &&
            (cursorRow.id !== range.cursor.taskId || cursorRow.version !== range.cursor.version)))
      ) {
        throw new TaskConflictError(
          "The planner range changed. Refresh before loading more tasks."
        );
      }
      const pageRows = rows.slice(checkpointRows, checkpointRows + range.limit);
      const last = pageRows.at(-1);
      return {
        tasks: pageRows,
        nextCursor:
          rows.length > checkpointRows + range.limit && last
            ? {
                offset: offset + pageRows.length,
                taskId: last.id,
                version: last.version
              }
            : null
      };
    },

    async getPlannerRange(ownerId: string, input: PlannerRangeInput): Promise<TaskView[]> {
      const range = plannerRangeInputSchema.parse(input);

      return database
        .select(taskViewSelection)
        .from(tasks)
        .leftJoin(
          taskOrganization,
          and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
        )
        .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
        .leftJoin(
          taskTrash,
          and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
        )
        .where(plannerRangeCondition(ownerId, range))
        .orderBy(...plannerRangeOrder());
    },

    async getById(ownerId: string, taskId: string): Promise<TaskView | null> {
      return getActiveTaskView(database, ownerId, taskId);
    },

    /** Active tasks among `taskIds`, in no particular order; trashed and missing IDs are omitted. */
    async getManyByIds(ownerId: string, taskIds: readonly string[]): Promise<TaskView[]> {
      return getActiveTaskViews(database, ownerId, taskIds);
    },

    /** One page of active task IDs after `afterTaskId` in UUID order. */
    async listActiveIdsAfter(
      ownerId: string,
      afterTaskId: string | null,
      limit: number
    ): Promise<string[]> {
      return listActiveTaskIdsAfter(database, ownerId, afterTaskId, limit);
    },

    async getByIdIncludingTrash(
      ownerId: string,
      taskId: string
    ): Promise<TaskView | TrashedTaskView | null> {
      return (
        (await getActiveTaskView(database, ownerId, taskId)) ??
        (await getTrashedTaskView(database, ownerId, taskId))
      );
    },

    async runOwnerTransaction<TResult>(
      ownerId: string,
      operation: (taskDatabase: TaskRepositoryDatabase<TQueryResult>) => Promise<TResult>
    ): Promise<TResult> {
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        return operation(taskDatabase);
      });
    },

    async touchRelationshipMetadata(
      ownerId: string,
      inputValue: z.input<typeof touchTaskRelationshipMetadataInputSchema>
    ): Promise<TaskView[]> {
      const input = touchTaskRelationshipMetadataInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        for (const taskId of input.taskIds) {
          await requireCurrentTaskVersion(
            taskDatabase,
            ownerId,
            taskId,
            input.expectedVersions[taskId]
          );
        }

        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const updatedAt = new Date();
        await taskDatabase
          .update(tasks)
          .set({
            ...(input.clearPlacement
              ? {
                  plannedDate: null,
                  backlogWeekStart: null,
                  plannedStartMinutes: null
                }
              : {}),
            revision,
            version: nextTaskVersion(),
            updatedAt
          })
          .where(and(activeTaskCondition(ownerId), inArray(tasks.id, input.taskIds)));
        await recordOwnerTaskChanges(
          taskDatabase,
          ownerId,
          revision,
          input.taskIds.map((taskId) => ({
            taskId,
            changeKind: "upsert" as const,
            changedAt: updatedAt
          }))
        );

        const updatedTasks = await Promise.all(
          input.taskIds.map((taskId) => getActiveTaskView(taskDatabase, ownerId, taskId))
        );
        if (updatedTasks.some((task) => task === null)) {
          throw new TaskConflictError("A linked checklist task became unavailable.");
        }
        return updatedTasks as TaskView[];
      });
    },

    getTrashPage,

    async getTrash(ownerId: string, limit = 100): Promise<TrashedTaskView[]> {
      const parsedLimit = z.number().int().min(1).max(500).parse(limit);
      return (await getTrashPage(ownerId, { limit: parsedLimit })).tasks;
    },

    async create(ownerId: string, input: CreateTaskInput): Promise<TaskView> {
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        return createTaskRecord(taskDatabase, ownerId, input, {
          listId: null,
          dueDate: null,
          dueTime: null
        });
      });
    },

    async createFromCalendarEvent(
      ownerId: string,
      input: CreateCalendarEventTaskInput
    ): Promise<TaskView> {
      const { originEventId: originEventIdInput, originUrl: originUrlInput, ...taskInput } = input;
      const originEventId = z.uuid().parse(originEventIdInput);
      const originUrl = z.string().url().max(4_096).nullable().parse(originUrlInput);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        return createTaskRecord(taskDatabase, ownerId, taskInput, {
          listId: null,
          dueDate: null,
          dueTime: null,
          originKind: "google_calendar",
          originUrl,
          originEventId
        });
      });
    },

    async createFromExternalWorkItem(
      ownerId: string,
      inputValue: CreateExternalWorkItemTaskInput
    ): Promise<CreateExternalWorkItemTaskResult> {
      const input = createExternalWorkItemTaskInputSchema.parse(inputValue);
      const requestHash = stableMutationHash({
        ...input,
        labelIds: [...input.labelIds].sort()
      });
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const [receipt] = await taskDatabase
          .select()
          .from(workSourceMutationReceipts)
          .where(
            and(
              eq(workSourceMutationReceipts.ownerId, ownerId),
              eq(workSourceMutationReceipts.idempotencyKey, input.idempotencyKey)
            )
          )
          .limit(1);
        if (receipt) {
          if (
            receipt.operation !== "create_task" ||
            receipt.requestHash !== requestHash ||
            !receipt.taskId ||
            !receipt.itemId ||
            !receipt.linkId
          ) {
            throw new TaskConflictError("The idempotency key was already used for another change.");
          }
          return {
            taskId: receipt.taskId,
            itemId: receipt.itemId,
            linkId: receipt.linkId,
            result: receipt.created ? "created" : "already_linked"
          };
        }

        const relationship = sql<"none" | "assigned" | "review_requested" | "author">`coalesce((
          select ${externalWorkItemObservations.relationship}
          from ${externalWorkItemObservations}
          where ${externalWorkItemObservations.ownerId} = ${ownerId}
            and ${externalWorkItemObservations.itemId} = ${externalWorkItems.id}
            and ${externalWorkItemObservations.stale} = false
          order by case ${externalWorkItemObservations.relationship}
            when 'review_requested' then 0
            when 'assigned' then 1
            when 'author' then 2
            else 3
          end, ${externalWorkItemObservations.lastConfirmedAt} desc
          limit 1
        ), 'none')`;
        const [item] = await taskDatabase
          .select({
            id: externalWorkItems.id,
            provider: externalWorkItems.provider,
            providerInstance: externalWorkItems.providerInstance,
            resourceType: externalWorkItems.resourceType,
            providerResourceId: externalWorkItems.providerResourceId,
            itemNodeId: externalWorkItems.itemNodeId,
            repositoryOwner: externalWorkItems.repositoryOwner,
            repositoryName: externalWorkItems.repositoryName,
            itemNumber: externalWorkItems.itemNumber,
            itemKind: externalWorkItems.itemKind,
            lifecycleState: externalWorkItems.lifecycleState,
            title: externalWorkItems.title,
            externalUrl: externalWorkItems.externalUrl,
            stale: externalWorkItems.stale,
            relationship
          })
          .from(externalWorkItems)
          .where(
            and(
              eq(externalWorkItems.ownerId, ownerId),
              eq(externalWorkItems.id, input.itemId),
              eq(externalWorkItems.stale, false)
            )
          )
          .limit(1)
          .for("key share");
        if (!item) throw new TaskConflictError("The GitHub item is no longer available.");

        if (
          item.providerInstance === null ||
          item.resourceType === null ||
          item.providerResourceId === null ||
          item.providerInstance !== "github.com" ||
          item.resourceType !== item.itemKind ||
          item.providerResourceId !== item.itemNodeId ||
          !dependencies.createSourceIdentityDigest
        ) {
          throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_UNAVAILABLE);
        }

        const sourceIdentity = {
          provider: item.provider,
          providerInstanceId: item.providerInstance,
          resourceType: item.resourceType,
          immutableResourceId: item.providerResourceId
        };
        let sourceIdentityDigest: string;
        try {
          sourceIdentityDigest = dependencies.createSourceIdentityDigest({
            ownerId,
            identity: sourceIdentity
          });
        } catch {
          throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_UNAVAILABLE);
        }
        if (!sourceIdentityDigestSchema.safeParse(sourceIdentityDigest).success) {
          throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_UNAVAILABLE);
        }

        const rawIdentityCondition = and(
          eq(taskExternalWorkLinks.provider, sourceIdentity.provider),
          eq(taskExternalWorkLinks.providerInstance, sourceIdentity.providerInstanceId),
          eq(taskExternalWorkLinks.resourceType, sourceIdentity.resourceType),
          eq(taskExternalWorkLinks.providerResourceId, sourceIdentity.immutableResourceId)
        );
        const rawIdentityDiffersCondition = or(
          sql`${taskExternalWorkLinks.provider} is distinct from ${sourceIdentity.provider}`,
          sql`${taskExternalWorkLinks.providerInstance} is distinct from ${sourceIdentity.providerInstanceId}`,
          sql`${taskExternalWorkLinks.resourceType} is distinct from ${sourceIdentity.resourceType}`,
          sql`${taskExternalWorkLinks.providerResourceId} is distinct from ${sourceIdentity.immutableResourceId}`
        );
        const referencedItemIdentityMatches = sql<boolean>`exists (
          select 1
            from ${externalWorkItems} linked_item
           where linked_item.owner_id = ${ownerId}
             and linked_item.id = ${taskExternalWorkLinks.itemId}
             and (linked_item.provider,
                  coalesce(linked_item.provider_instance, 'github.com'),
                  coalesce(linked_item.resource_type, linked_item.item_kind),
                  coalesce(linked_item.provider_resource_id, linked_item.item_node_id))
                 = (${sourceIdentity.provider}, ${sourceIdentity.providerInstanceId},
                    ${sourceIdentity.resourceType}, ${sourceIdentity.immutableResourceId})
        )`;
        const [identityIntegrityConflict] = await taskDatabase
          .select({ id: taskExternalWorkLinks.id })
          .from(taskExternalWorkLinks)
          .where(
            and(
              eq(taskExternalWorkLinks.ownerId, ownerId),
              or(
                and(
                  eq(taskExternalWorkLinks.sourceIdentityDigest, sourceIdentityDigest),
                  rawIdentityDiffersCondition
                ),
                and(
                  or(rawIdentityCondition, referencedItemIdentityMatches),
                  isNotNull(taskExternalWorkLinks.sourceIdentityDigest),
                  sql`${taskExternalWorkLinks.sourceIdentityDigest} is distinct from ${sourceIdentityDigest}`
                )
              )
            )
          )
          .limit(1)
          .for("update");
        if (identityIntegrityConflict) {
          throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_CONFLICT);
        }

        const activeCandidateLinks = await taskDatabase
          .select({
            id: taskExternalWorkLinks.id,
            itemId: taskExternalWorkLinks.itemId,
            taskId: taskExternalWorkLinks.taskId,
            provider: taskExternalWorkLinks.provider,
            providerInstance: taskExternalWorkLinks.providerInstance,
            resourceType: taskExternalWorkLinks.resourceType,
            providerResourceId: taskExternalWorkLinks.providerResourceId,
            sourceIdentityDigest: taskExternalWorkLinks.sourceIdentityDigest,
            referencedItemIdentityMatches: referencedItemIdentityMatches.as(
              "referenced_item_identity_matches"
            )
          })
          .from(taskExternalWorkLinks)
          .where(
            and(
              eq(taskExternalWorkLinks.ownerId, ownerId),
              sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`,
              or(
                eq(taskExternalWorkLinks.itemId, item.id),
                rawIdentityCondition,
                eq(taskExternalWorkLinks.sourceIdentityDigest, sourceIdentityDigest),
                referencedItemIdentityMatches
              )
            )
          )
          .orderBy(asc(taskExternalWorkLinks.createdAt), asc(taskExternalWorkLinks.id))
          .limit(3)
          .for("update");

        for (const candidate of activeCandidateLinks) {
          if (typeof candidate.itemId !== "string") {
            throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_CONFLICT);
          }
          const rawIdentityIsEmpty =
            candidate.providerInstance === null &&
            candidate.resourceType === null &&
            candidate.providerResourceId === null;
          const rawIdentityMatches =
            candidate.provider === sourceIdentity.provider &&
            candidate.providerInstance === sourceIdentity.providerInstanceId &&
            candidate.resourceType === sourceIdentity.resourceType &&
            candidate.providerResourceId === sourceIdentity.immutableResourceId;
          const legacyItemMatches =
            candidate.itemId === item.id || candidate.referencedItemIdentityMatches;

          if (
            (candidate.sourceIdentityDigest !== null &&
              candidate.sourceIdentityDigest !== sourceIdentityDigest) ||
            !legacyItemMatches ||
            (!rawIdentityMatches && !(legacyItemMatches && rawIdentityIsEmpty))
          ) {
            throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_CONFLICT);
          }
        }

        if (activeCandidateLinks.length > 1) {
          throw new TaskConflictError(EXTERNAL_WORK_IDENTITY_CONFLICT);
        }

        const [existingLink] = activeCandidateLinks;
        if (existingLink) {
          await taskDatabase.insert(workSourceMutationReceipts).values({
            ownerId,
            idempotencyKey: input.idempotencyKey,
            operation: "create_task",
            requestHash,
            taskId: existingLink.taskId,
            itemId: existingLink.itemId,
            linkId: existingLink.id,
            created: false
          });
          return {
            taskId: existingLink.taskId,
            itemId: existingLink.itemId,
            linkId: existingLink.id,
            result: "already_linked"
          };
        }

        if (input.labelIds.length > 0) {
          const labels = await taskDatabase
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                inArray(taskLabels.id, input.labelIds),
                isNull(taskLabels.archivedAt),
                input.listId === null
                  ? isNull(taskLabels.listId)
                  : eq(taskLabels.listId, input.listId)
              )
            );
          if (labels.length !== input.labelIds.length) {
            throw new TaskConflictError("A selected label is unavailable for this destination.");
          }
        }

        const placement = {
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart
        };
        const anchoredPlanKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: false
        });
        const anchoredOrganizationKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: true
        });
        const task = await createTaskRecord(
          taskDatabase,
          ownerId,
          {
            id: input.id,
            title: input.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            plannedStartMinutes: input.plannedStartMinutes,
            priority: input.priority,
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            sortKey: anchoredPlanKey ?? input.sortKey
          },
          {
            listId: input.listId,
            organizationSortKey: anchoredOrganizationKey ?? input.organizationSortKey,
            dueDate: input.dueDate,
            dueTime: input.dueTime
          }
        );
        if (input.labelIds.length > 0) {
          await taskDatabase
            .insert(taskLabelAssignments)
            .values(input.labelIds.map((labelId) => ({ ownerId, taskId: task.id, labelId })));
        }
        const [link] = await taskDatabase
          .insert(taskExternalWorkLinks)
          .values({
            ownerId,
            taskId: task.id,
            itemId: item.id,
            provider: item.provider,
            providerInstance: sourceIdentity.providerInstanceId,
            resourceType: sourceIdentity.resourceType,
            providerResourceId: sourceIdentity.immutableResourceId,
            sourceIdentityDigest,
            repositoryOwner: item.repositoryOwner,
            repositoryName: item.repositoryName,
            itemNumber: item.itemNumber,
            itemKind: item.itemKind,
            lifecycleState: item.lifecycleState,
            relationship: item.relationship,
            title: item.title,
            externalUrl: item.externalUrl,
            stale: item.stale,
            state: "active",
            relationshipMode: "created_from",
            directionPolicyVersion: "github-read-only-v1"
          })
          .returning({ id: taskExternalWorkLinks.id });
        if (!link) throw new TaskConflictError("The GitHub task link could not be created.");
        await taskDatabase.insert(workSourceMutationReceipts).values({
          ownerId,
          idempotencyKey: input.idempotencyKey,
          operation: "create_task",
          requestHash,
          taskId: task.id,
          itemId: item.id,
          linkId: link.id,
          created: true
        });
        return {
          taskId: task.id,
          itemId: item.id,
          linkId: link.id,
          result: "created"
        };
      });
    },

    async getLinearTaskCaptureReceipt(
      ownerIdValue: string,
      idempotencyKeyValue: string,
      requestDigestValue: string
    ): Promise<CreateLinearWorkResourceTaskResult | null> {
      const ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
      const idempotencyKey = z.uuid().parse(idempotencyKeyValue);
      const requestDigest = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(requestDigestValue);
      if (!dependencies.assertLinearCaptureAllowed)
        throw new TaskConflictError("Linear capture is unavailable.");
      await dependencies.assertLinearCaptureAllowed(ownerId, "replay");
      await assertLinearCaptureOwnerAvailable(database as unknown as Database, ownerId);
      const [receipt] = await database
        .select({
          taskId: linearTaskCaptureReceipts.taskId,
          resourceId: linearTaskCaptureReceipts.resourceId,
          linkId: linearTaskCaptureReceipts.linkId,
          requestDigest: linearTaskCaptureReceipts.requestDigest,
          created: linearTaskCaptureReceipts.created
        })
        .from(linearTaskCaptureReceipts)
        .innerJoin(
          tasks,
          and(eq(tasks.ownerId, ownerId), eq(tasks.id, linearTaskCaptureReceipts.taskId))
        )
        .innerJoin(
          taskIntegrationSourceLinks,
          and(
            eq(taskIntegrationSourceLinks.ownerId, ownerId),
            eq(taskIntegrationSourceLinks.id, linearTaskCaptureReceipts.linkId),
            eq(taskIntegrationSourceLinks.taskId, linearTaskCaptureReceipts.taskId),
            eq(taskIntegrationSourceLinks.resourceId, linearTaskCaptureReceipts.resourceId),
            eq(taskIntegrationSourceLinks.provider, "linear")
          )
        )
        .where(
          and(
            eq(linearTaskCaptureReceipts.ownerId, ownerId),
            eq(linearTaskCaptureReceipts.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);
      if (!receipt) return null;
      if (receipt.requestDigest !== requestDigest)
        throw new TaskConflictError("The idempotency key was already used for another change.");
      return {
        taskId: receipt.taskId,
        resourceId: receipt.resourceId,
        linkId: receipt.linkId,
        result: receipt.created ? "created" : "already_linked"
      };
    },

    async createFromLinearWorkResource(
      ownerIdValue: string,
      inputValue: CreateLinearWorkResourceTaskInput
    ): Promise<CreateLinearWorkResourceTaskResult> {
      const ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
      if (Buffer.byteLength(JSON.stringify(inputValue), "utf8") > 512 * 1_024)
        throw new TaskConflictError("Linear capture is unavailable.");
      const input = createLinearWorkResourceTaskInputSchema.parse(inputValue);
      const allowed = dependencies.assertLinearCaptureAllowed;
      if (!allowed) throw new TaskConflictError("Linear capture is unavailable.");
      return runTaskTransaction(database, async (taskDatabase) => {
        // Credential, scope and deletion writers take 31 → 19. Every task
        // writer takes 0; acquire it before source row locks as well.
        await taskDatabase.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await taskDatabase.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        await taskDatabase.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 0))`
        );
        await assertLinearCaptureOwnerAvailable(taskDatabase as unknown as Database, ownerId);
        const [receipt] = await taskDatabase
          .select({
            taskId: linearTaskCaptureReceipts.taskId,
            resourceId: linearTaskCaptureReceipts.resourceId,
            linkId: linearTaskCaptureReceipts.linkId,
            requestDigest: linearTaskCaptureReceipts.requestDigest,
            created: linearTaskCaptureReceipts.created
          })
          .from(linearTaskCaptureReceipts)
          .innerJoin(
            tasks,
            and(eq(tasks.ownerId, ownerId), eq(tasks.id, linearTaskCaptureReceipts.taskId))
          )
          .innerJoin(
            taskIntegrationSourceLinks,
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.id, linearTaskCaptureReceipts.linkId),
              eq(taskIntegrationSourceLinks.taskId, linearTaskCaptureReceipts.taskId),
              eq(taskIntegrationSourceLinks.resourceId, linearTaskCaptureReceipts.resourceId),
              eq(taskIntegrationSourceLinks.provider, "linear")
            )
          )
          .where(
            and(
              eq(linearTaskCaptureReceipts.ownerId, ownerId),
              eq(linearTaskCaptureReceipts.idempotencyKey, input.idempotencyKey)
            )
          )
          .limit(1);
        if (receipt) {
          await allowed(ownerId, "replay");
          if (receipt.requestDigest !== input.requestDigest)
            throw new TaskConflictError("The idempotency key was already used for another change.");
          return {
            taskId: receipt.taskId,
            resourceId: receipt.resourceId,
            linkId: receipt.linkId,
            result: receipt.created ? "created" : "already_linked"
          };
        }
        await allowed(ownerId, "new");
        const scoped = taskDatabase as unknown as Database;
        const { existingLink, confirmedAt } = await confirmLinearCaptureResource(
          scoped,
          ownerId,
          input.itemId,
          input.authority
        );
        if (existingLink) {
          await taskDatabase.insert(linearTaskCaptureReceipts).values({
            ownerId,
            idempotencyKey: input.idempotencyKey,
            requestDigest: input.requestDigest,
            resourceId: input.itemId,
            taskId: existingLink.taskId,
            linkId: existingLink.id,
            created: false,
            createdAt: confirmedAt
          });
          await allowed(ownerId, "new");
          await releaseLinearCaptureClaim(scoped, ownerId, input.authority);
          return {
            taskId: existingLink.taskId,
            resourceId: input.itemId,
            linkId: existingLink.id,
            result: "already_linked"
          };
        }
        await lockTaskSyncOwner(taskDatabase, ownerId);
        if (input.labelIds.length > 0) {
          const labels = await taskDatabase
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                inArray(taskLabels.id, input.labelIds),
                isNull(taskLabels.archivedAt),
                input.listId === null
                  ? isNull(taskLabels.listId)
                  : eq(taskLabels.listId, input.listId)
              )
            );
          if (labels.length !== input.labelIds.length) {
            throw new TaskConflictError("A selected label is unavailable for this destination.");
          }
        }

        const placement = {
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart
        };
        const anchoredPlanKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: false
        });
        const anchoredOrganizationKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: true
        });
        const task = await createTaskRecord(
          taskDatabase,
          ownerId,
          {
            id: input.id,
            title: input.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            plannedStartMinutes: input.plannedStartMinutes,
            priority: input.priority,
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            sortKey: anchoredPlanKey ?? input.sortKey
          },
          {
            listId: input.listId,
            organizationSortKey: anchoredOrganizationKey ?? input.organizationSortKey,
            dueDate: input.dueDate,
            dueTime: input.dueTime
          }
        );
        if (input.labelIds.length > 0) {
          await taskDatabase
            .insert(taskLabelAssignments)
            .values(input.labelIds.map((labelId) => ({ ownerId, taskId: task.id, labelId })));
        }
        const [link] = await taskDatabase
          .insert(taskIntegrationSourceLinks)
          .values({
            ownerId,
            taskId: task.id,
            resourceId: input.itemId,
            provider: "linear",
            relationshipMode: "created_from",
            directionPolicyVersion: "linear.read-only.v1",
            createdAt: confirmedAt,
            updatedAt: confirmedAt
          })
          .returning({ id: taskIntegrationSourceLinks.id });
        if (!link) throw new TaskConflictError("The source link could not be created.");
        await taskDatabase.insert(linearTaskCaptureReceipts).values({
          ownerId,
          idempotencyKey: input.idempotencyKey,
          requestDigest: input.requestDigest,
          resourceId: input.itemId,
          taskId: task.id,
          linkId: link.id,
          created: true,
          createdAt: confirmedAt
        });
        await allowed(ownerId, "new");
        await releaseLinearCaptureClaim(scoped, ownerId, input.authority);
        return { taskId: task.id, resourceId: input.itemId, linkId: link.id, result: "created" };
      });
    },

    async getAzureDevOpsTaskCaptureReceipt(
      ownerIdValue: string,
      idempotencyKeyValue: string,
      requestDigestValue: string
    ): Promise<CreateAzureDevOpsWorkItemTaskResult | null> {
      const ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
      const idempotencyKey = z.uuid().parse(idempotencyKeyValue);
      const requestDigest = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(requestDigestValue);
      const [receipt] = await database
        .select({
          taskId: azureDevOpsTaskCaptureReceipts.taskId,
          resourceId: azureDevOpsTaskCaptureReceipts.resourceId,
          linkId: azureDevOpsTaskCaptureReceipts.linkId,
          requestDigest: azureDevOpsTaskCaptureReceipts.requestDigest,
          created: azureDevOpsTaskCaptureReceipts.created
        })
        .from(azureDevOpsTaskCaptureReceipts)
        .where(
          and(
            eq(azureDevOpsTaskCaptureReceipts.ownerId, ownerId),
            eq(azureDevOpsTaskCaptureReceipts.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);
      if (!receipt) return null;
      if (receipt.requestDigest !== requestDigest)
        throw new TaskConflictError("The idempotency key was already used for another change.");
      return {
        taskId: receipt.taskId,
        resourceId: receipt.resourceId,
        linkId: receipt.linkId,
        result: receipt.created ? "created" : "already_linked"
      };
    },

    /**
     * Creates one task linked to an exact Azure DevOps item in one owner
     * transaction: canonical source lock, receipt replay, existing-link
     * return, fresh-observation check, task/placement/order, link, provenance
     * snapshot, and receipt commit together. Azure is never contacted.
     */
    async createFromAzureDevOpsWorkItem(
      ownerIdValue: string,
      inputValue: CreateAzureDevOpsWorkItemTaskInput
    ): Promise<CreateAzureDevOpsWorkItemTaskResult> {
      const ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
      const input = createAzureDevOpsWorkItemTaskInputSchema.parse(inputValue);
      const unavailable = () =>
        new TaskConflictError(
          "The Azure DevOps item is no longer available. Reload and try again."
        );
      return runTaskTransaction(database, async (taskDatabase) => {
        // Connection, resource and item writers take 31; every task writer 0.
        await taskDatabase.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await taskDatabase.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 0))`
        );
        const scoped = taskDatabase as unknown as Database;
        await assertLinearCaptureOwnerAvailable(scoped, ownerId);
        const [receipt] = await taskDatabase
          .select({
            taskId: azureDevOpsTaskCaptureReceipts.taskId,
            resourceId: azureDevOpsTaskCaptureReceipts.resourceId,
            linkId: azureDevOpsTaskCaptureReceipts.linkId,
            requestDigest: azureDevOpsTaskCaptureReceipts.requestDigest,
            created: azureDevOpsTaskCaptureReceipts.created
          })
          .from(azureDevOpsTaskCaptureReceipts)
          .where(
            and(
              eq(azureDevOpsTaskCaptureReceipts.ownerId, ownerId),
              eq(azureDevOpsTaskCaptureReceipts.idempotencyKey, input.idempotencyKey)
            )
          )
          .limit(1);
        if (receipt) {
          if (receipt.requestDigest !== input.requestDigest)
            throw new TaskConflictError("The idempotency key was already used for another change.");
          return {
            taskId: receipt.taskId,
            resourceId: receipt.resourceId,
            linkId: receipt.linkId,
            result: receipt.created ? "created" : "already_linked"
          };
        }
        const [resource] = await taskDatabase
          .select({ lifecycle: integrationSourceResources.lifecycleState })
          .from(integrationSourceResources)
          .where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.id, input.itemId),
              eq(integrationSourceResources.provider, "azure_devops"),
              inArray(integrationSourceResources.resourceType, ["work_item", "pull_request"])
            )
          )
          .limit(1)
          .for("update");
        if (!resource || resource.lifecycle !== "available") throw unavailable();
        const [existingLink] = await taskDatabase
          .select({ id: taskIntegrationSourceLinks.id, taskId: tasks.id })
          .from(taskIntegrationSourceLinks)
          .innerJoin(
            tasks,
            and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskIntegrationSourceLinks.taskId))
          )
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.resourceId, input.itemId),
              eq(taskIntegrationSourceLinks.provider, "azure_devops"),
              eq(taskIntegrationSourceLinks.state, "active")
            )
          )
          .limit(1)
          .for("update");
        if (existingLink) {
          await taskDatabase.insert(azureDevOpsTaskCaptureReceipts).values({
            ownerId,
            idempotencyKey: input.idempotencyKey,
            requestDigest: input.requestDigest,
            resourceId: input.itemId,
            taskId: existingLink.taskId,
            linkId: existingLink.id,
            created: false
          });
          return {
            taskId: existingLink.taskId,
            resourceId: input.itemId,
            linkId: existingLink.id,
            result: "already_linked"
          };
        }
        const candidate = await readAzureDevOpsCaptureCandidate(
          scoped,
          ownerId,
          input.itemId,
          input.allowedItemKinds
        );
        if (!candidate) throw unavailable();
        await lockTaskSyncOwner(taskDatabase, ownerId);
        if (input.labelIds.length > 0) {
          const labels = await taskDatabase
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                inArray(taskLabels.id, input.labelIds),
                isNull(taskLabels.archivedAt),
                input.listId === null
                  ? isNull(taskLabels.listId)
                  : eq(taskLabels.listId, input.listId)
              )
            );
          if (labels.length !== input.labelIds.length) {
            throw new TaskConflictError("A selected label is unavailable for this destination.");
          }
        }
        const placement = {
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart
        };
        const anchoredPlanKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: false
        });
        const anchoredOrganizationKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: true
        });
        const task = await createTaskRecord(
          taskDatabase,
          ownerId,
          {
            id: input.id,
            title: input.title ?? candidate.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            plannedStartMinutes: input.plannedStartMinutes,
            priority: input.priority,
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            sortKey: anchoredPlanKey ?? input.sortKey
          },
          {
            listId: input.listId,
            organizationSortKey: anchoredOrganizationKey ?? input.organizationSortKey,
            dueDate: input.dueDate,
            dueTime: input.dueTime
          }
        );
        if (input.labelIds.length > 0) {
          await taskDatabase
            .insert(taskLabelAssignments)
            .values(input.labelIds.map((labelId) => ({ ownerId, taskId: task.id, labelId })));
        }
        const [link] = await taskDatabase
          .insert(taskIntegrationSourceLinks)
          .values({
            ownerId,
            taskId: task.id,
            resourceId: input.itemId,
            provider: "azure_devops",
            relationshipMode: "created_from",
            directionPolicyVersion: "azure-devops.read-only.v1"
          })
          .returning({ id: taskIntegrationSourceLinks.id });
        if (!link) throw new TaskConflictError("The source link could not be created.");
        const snapshot = {
          itemKind: candidate.itemKind,
          sourceNumber: candidate.number,
          title: candidate.title,
          typeLabel: candidate.typeLabel,
          stateLabel: candidate.stateLabel,
          organizationLabel: candidate.organizationName,
          projectLabel: candidate.projectName,
          repositoryLabel: candidate.repositoryName,
          externalUrl: candidate.externalUrl,
          lastConfirmedAt: candidate.lastConfirmedAt,
          updatedAt: sql`clock_timestamp()`
        };
        await taskDatabase
          .insert(azureDevOpsTaskSourceSnapshots)
          .values({ ownerId, resourceId: input.itemId, ...snapshot })
          .onConflictDoUpdate({
            target: [
              azureDevOpsTaskSourceSnapshots.ownerId,
              azureDevOpsTaskSourceSnapshots.resourceId
            ],
            set: snapshot
          });
        await taskDatabase.insert(azureDevOpsTaskCaptureReceipts).values({
          ownerId,
          idempotencyKey: input.idempotencyKey,
          requestDigest: input.requestDigest,
          resourceId: input.itemId,
          taskId: task.id,
          linkId: link.id,
          created: true
        });
        return { taskId: task.id, resourceId: input.itemId, linkId: link.id, result: "created" };
      });
    },

    async createFromGmailCurrentMessage(
      ownerIdValue: string,
      inputValue: CreateGmailCurrentMessageTaskInput
    ): Promise<CreateGmailCurrentMessageTaskResult> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const input = gmailCurrentMessageTaskInputSchema.parse(inputValue);
      const requestDigest = input.requestDigest;
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const [receipt] = await taskDatabase
          .select()
          .from(gmailCaptureReceipts)
          .where(
            and(
              eq(gmailCaptureReceipts.ownerId, ownerId),
              eq(gmailCaptureReceipts.interactionId, input.interactionId)
            )
          )
          .limit(1);
        if (receipt) {
          if (receipt.requestDigest !== requestDigest) {
            throw new TaskConflictError(
              "The Gmail interaction was already used for another capture."
            );
          }
          return {
            taskId: receipt.taskId,
            resourceId: receipt.resourceId,
            linkId: receipt.linkId,
            connectionId: receipt.connectionId,
            result: receipt.created ? "created" : "already_linked"
          };
        }

        const [connection] = await taskDatabase
          .select({
            id: integrationConnections.id,
            providerSubjectId: integrationConnections.providerSubjectId,
            accountLabel: integrationConnections.accountLabel,
            health: integrationConnections.health,
            state: integrationConnections.state
          })
          .from(integrationConnections)
          .innerJoin(
            integrationProviderSubjects,
            and(
              eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
              eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
            )
          )
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, input.connectionId),
              eq(integrationConnections.providerSubjectId, input.providerSubjectId),
              eq(integrationProviderSubjects.provider, "gmail"),
              eq(integrationProviderSubjects.providerInstance, "gmail.google.com")
            )
          )
          .limit(1)
          .for("key share");
        if (!connection || connection.health !== "healthy" || connection.state !== null) {
          throw new TaskConflictError("The Gmail account is unavailable for capture.");
        }

        const immutableResourceId = `${connection.providerSubjectId}:${input.messageId}`;
        if (immutableResourceId.length > 512) {
          throw new TaskConflictError("The Gmail message identity could not be verified.");
        }
        const sourceIdentity = {
          provider: "gmail",
          providerInstanceId: "gmail.google.com",
          resourceType: "message",
          immutableResourceId
        } as const;
        let sourceIdentityDigest: string;
        try {
          if (!dependencies.createSourceIdentityDigest) throw new Error("missing digester");
          sourceIdentityDigest = dependencies.createSourceIdentityDigest({
            ownerId,
            identity: sourceIdentity
          });
        } catch {
          throw new TaskConflictError("The Gmail message identity could not be verified.");
        }
        if (!sourceIdentityDigestSchema.safeParse(sourceIdentityDigest).success) {
          throw new TaskConflictError("The Gmail message identity could not be verified.");
        }

        const [retainedResource] = await taskDatabase
          .select()
          .from(integrationSourceResources)
          .where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.sourceIdentityDigest, sourceIdentityDigest)
            )
          )
          .limit(1)
          .for("update");
        if (
          retainedResource &&
          (retainedResource.provider !== sourceIdentity.provider ||
            retainedResource.providerInstance !== sourceIdentity.providerInstanceId ||
            retainedResource.resourceType !== sourceIdentity.resourceType ||
            retainedResource.immutableResourceId !== sourceIdentity.immutableResourceId ||
            retainedResource.lifecycleState !== "available")
        ) {
          throw new TaskConflictError(
            "The Gmail message identity conflicts with a retained source."
          );
        }
        const [createdResource] = retainedResource
          ? [retainedResource]
          : await taskDatabase
              .insert(integrationSourceResources)
              .values({
                ownerId,
                provider: sourceIdentity.provider,
                providerInstance: sourceIdentity.providerInstanceId,
                resourceType: sourceIdentity.resourceType,
                immutableResourceId: sourceIdentity.immutableResourceId,
                sourceIdentityDigest,
                createdAt: input.capturedAt,
                updatedAt: input.capturedAt
              })
              .returning();
        if (!createdResource) {
          throw new TaskConflictError("The Gmail source could not be retained.");
        }
        const resource = createdResource;

        const [existingLink] = await taskDatabase
          .select({
            id: taskIntegrationSourceLinks.id,
            taskId: taskIntegrationSourceLinks.taskId
          })
          .from(taskIntegrationSourceLinks)
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.resourceId, resource.id),
              eq(taskIntegrationSourceLinks.provider, "gmail"),
              eq(taskIntegrationSourceLinks.state, "active")
            )
          )
          .limit(1)
          .for("update");
        if (existingLink) {
          const [projection] = await taskDatabase
            .select({
              resourceId: gmailMessageSourceProjections.resourceId,
              messageId: gmailMessageSourceProjections.messageId,
              threadId: gmailMessageSourceProjections.threadId
            })
            .from(gmailMessageSourceProjections)
            .where(
              and(
                eq(gmailMessageSourceProjections.ownerId, ownerId),
                eq(gmailMessageSourceProjections.resourceId, resource.id),
                eq(gmailMessageSourceProjections.provider, "gmail")
              )
            )
            .limit(1);
          if (!projection) {
            throw new TaskConflictError("The retained Gmail source is incomplete.");
          }
          if (projection.messageId !== input.messageId || projection.threadId !== input.threadId) {
            throw new TaskConflictError(
              "The Gmail message conflicts with its retained projection."
            );
          }
          await taskDatabase
            .update(gmailMessageSourceProjections)
            .set({
              connectionId: connection.id,
              providerSubjectId: connection.providerSubjectId,
              accountLabel: connection.accountLabel,
              subject: input.subject,
              replyTo: input.replyTo,
              rfcMessageId: input.rfcMessageId,
              references: [...input.references],
              externalUrl: input.externalUrl,
              backlinkState: "available",
              backlinkUnavailableReason: null,
              lastConfirmedAt: input.capturedAt,
              version: sql`${gmailMessageSourceProjections.version} + 1`,
              updatedAt: input.capturedAt
            })
            .where(
              and(
                eq(gmailMessageSourceProjections.ownerId, ownerId),
                eq(gmailMessageSourceProjections.resourceId, resource.id),
                eq(gmailMessageSourceProjections.provider, "gmail")
              )
            );
          await taskDatabase.insert(gmailCaptureReceipts).values({
            ownerId,
            interactionId: input.interactionId,
            requestDigest,
            connectionId: connection.id,
            providerSubjectId: connection.providerSubjectId,
            taskId: existingLink.taskId,
            resourceId: resource.id,
            linkId: existingLink.id,
            created: false,
            createdAt: input.capturedAt
          });
          return {
            taskId: existingLink.taskId,
            resourceId: resource.id,
            linkId: existingLink.id,
            connectionId: connection.id,
            result: "already_linked"
          };
        }

        if (input.labelIds.length > 0) {
          const labels = await taskDatabase
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                inArray(taskLabels.id, input.labelIds),
                isNull(taskLabels.archivedAt),
                input.listId === null
                  ? isNull(taskLabels.listId)
                  : eq(taskLabels.listId, input.listId)
              )
            );
          if (labels.length !== input.labelIds.length) {
            throw new TaskConflictError("A selected label is unavailable for this destination.");
          }
        }

        const placement = {
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart
        };
        const anchoredPlanKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: false
        });
        const anchoredOrganizationKey = await anchoredSortKey(taskDatabase, ownerId, {
          beforeTaskId: input.beforeTaskId,
          afterTaskId: input.afterTaskId,
          placement,
          listId: input.listId,
          organization: true
        });
        const task = await createTaskRecord(
          taskDatabase,
          ownerId,
          {
            id: input.id,
            title: input.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            plannedStartMinutes: input.plannedStartMinutes,
            priority: input.priority,
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            sortKey: anchoredPlanKey ?? input.sortKey
          },
          {
            listId: input.listId,
            organizationSortKey: anchoredOrganizationKey ?? input.organizationSortKey,
            dueDate: input.dueDate,
            dueTime: input.dueTime
          }
        );
        if (input.labelIds.length > 0) {
          await taskDatabase
            .insert(taskLabelAssignments)
            .values(input.labelIds.map((labelId) => ({ ownerId, taskId: task.id, labelId })));
        }

        const [retainedProjection] = await taskDatabase
          .select()
          .from(gmailMessageSourceProjections)
          .where(
            and(
              eq(gmailMessageSourceProjections.ownerId, ownerId),
              eq(gmailMessageSourceProjections.resourceId, resource.id)
            )
          )
          .limit(1)
          .for("update");
        if (
          retainedProjection &&
          (retainedProjection.provider !== "gmail" ||
            retainedProjection.messageId !== input.messageId ||
            retainedProjection.threadId !== input.threadId)
        ) {
          throw new TaskConflictError("The Gmail message conflicts with its retained projection.");
        }
        if (retainedProjection) {
          await taskDatabase
            .update(gmailMessageSourceProjections)
            .set({
              connectionId: connection.id,
              providerSubjectId: connection.providerSubjectId,
              accountLabel: connection.accountLabel,
              subject: input.subject,
              replyTo: input.replyTo,
              rfcMessageId: input.rfcMessageId,
              references: [...input.references],
              externalUrl: input.externalUrl,
              backlinkState: "available",
              backlinkUnavailableReason: null,
              lastConfirmedAt: input.capturedAt,
              version: sql`${gmailMessageSourceProjections.version} + 1`,
              updatedAt: input.capturedAt
            })
            .where(
              and(
                eq(gmailMessageSourceProjections.ownerId, ownerId),
                eq(gmailMessageSourceProjections.resourceId, resource.id)
              )
            );
        } else {
          await taskDatabase.insert(gmailMessageSourceProjections).values({
            ownerId,
            resourceId: resource.id,
            provider: "gmail",
            connectionId: connection.id,
            providerSubjectId: connection.providerSubjectId,
            accountLabel: connection.accountLabel,
            messageId: input.messageId,
            threadId: input.threadId,
            subject: input.subject,
            replyTo: input.replyTo,
            rfcMessageId: input.rfcMessageId,
            references: [...input.references],
            externalUrl: input.externalUrl,
            capturedAt: input.capturedAt,
            lastConfirmedAt: input.capturedAt,
            createdAt: input.capturedAt,
            updatedAt: input.capturedAt
          });
        }
        const [link] = await taskDatabase
          .insert(taskIntegrationSourceLinks)
          .values({
            ownerId,
            taskId: task.id,
            resourceId: resource.id,
            provider: "gmail",
            relationshipMode: "created_from",
            directionPolicyVersion: "gmail-capture-read-only-v1",
            state: "active",
            createdAt: input.capturedAt,
            updatedAt: input.capturedAt
          })
          .returning({ id: taskIntegrationSourceLinks.id });
        if (!link) throw new TaskConflictError("The Gmail task link could not be created.");
        await taskDatabase.insert(gmailCaptureReceipts).values({
          ownerId,
          interactionId: input.interactionId,
          requestDigest,
          connectionId: connection.id,
          providerSubjectId: connection.providerSubjectId,
          taskId: task.id,
          resourceId: resource.id,
          linkId: link.id,
          created: true,
          createdAt: input.capturedAt
        });
        return {
          taskId: task.id,
          resourceId: resource.id,
          linkId: link.id,
          connectionId: connection.id,
          result: "created"
        };
      });
    },

    async listTaskIntegrationSources(
      ownerIdValue: string,
      taskIdValue: string
    ): Promise<TaskIntegrationSourceProjection[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const taskId = z.uuid().parse(taskIdValue);
      return database
        .select({
          linkId: taskIntegrationSourceLinks.id,
          taskId: taskIntegrationSourceLinks.taskId,
          resourceId: taskIntegrationSourceLinks.resourceId,
          relationshipMode: taskIntegrationSourceLinks.relationshipMode,
          kind: sql<"gmail">`'gmail'`,
          externalHref: sql<string | null>`case
            when ${integrationSourceResources.lifecycleState} = 'available'
              and ${gmailMessageSourceProjections.backlinkState} = 'available'
              and ${integrationConnections.id} is not null
              and ${integrationConnections.health} = 'healthy'
              and ${integrationConnections.state} is null
            then ${gmailMessageSourceProjections.externalUrl}
            else null
          end`,
          accountLabel: gmailMessageSourceProjections.accountLabel,
          connectionState: sql<IntegrationSourceTaskOrigin["connectionState"]>`case
            when ${integrationConnections.id} is not null
              and ${integrationConnections.health} = 'healthy'
              and ${integrationConnections.state} is null
            then 'connected'
            else 'disconnected'
          end`,
          sourceState: sql<IntegrationSourceTaskOrigin["sourceState"]>`case
            when ${integrationSourceResources.lifecycleState} = 'available'
              and ${gmailMessageSourceProjections.backlinkState} = 'available'
              and ${integrationConnections.id} is not null
              and ${integrationConnections.health} = 'healthy'
              and ${integrationConnections.state} is null
            then 'available'
            else 'unavailable'
          end`,
          draftThreadAvailable: sql<boolean>`${gmailMessageSourceProjections.rfcMessageId} is not null
            and ${integrationSourceResources.lifecycleState} = 'available'
            and ${gmailMessageSourceProjections.backlinkState} = 'available'
            and ${integrationConnections.id} is not null
            and ${integrationConnections.health} = 'healthy'
            and ${integrationConnections.state} is null`,
          capturedAt: sql<string>`${gmailMessageSourceProjections.capturedAt}::text`,
          lastConfirmedAt: sql<string>`${gmailMessageSourceProjections.lastConfirmedAt}::text`,
          linkVersion: taskIntegrationSourceLinks.version
        })
        .from(taskIntegrationSourceLinks)
        .innerJoin(
          gmailMessageSourceProjections,
          and(
            eq(gmailMessageSourceProjections.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(gmailMessageSourceProjections.resourceId, taskIntegrationSourceLinks.resourceId),
            eq(gmailMessageSourceProjections.provider, taskIntegrationSourceLinks.provider)
          )
        )
        .innerJoin(
          integrationSourceResources,
          and(
            eq(integrationSourceResources.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(integrationSourceResources.id, taskIntegrationSourceLinks.resourceId),
            eq(integrationSourceResources.provider, taskIntegrationSourceLinks.provider)
          )
        )
        .leftJoin(
          integrationConnections,
          and(
            eq(integrationConnections.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(integrationConnections.id, gmailMessageSourceProjections.connectionId)
          )
        )
        .where(
          and(
            eq(taskIntegrationSourceLinks.ownerId, ownerId),
            eq(taskIntegrationSourceLinks.taskId, taskId),
            eq(taskIntegrationSourceLinks.provider, "gmail"),
            eq(taskIntegrationSourceLinks.state, "active")
          )
        )
        .orderBy(
          sql`case ${taskIntegrationSourceLinks.relationshipMode} when 'created_from' then 0 else 1 end`,
          asc(taskIntegrationSourceLinks.createdAt),
          asc(taskIntegrationSourceLinks.id)
        ) as Promise<TaskIntegrationSourceProjection[]>;
    },

    async getGmailRetainedDraftThread(
      ownerIdValue: string,
      inputValue: Readonly<{ taskId: string; connectionId: string }>
    ): Promise<GmailRetainedDraftThread | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const input = z
        .object({ taskId: z.uuid(), connectionId: z.uuid() })
        .strict()
        .parse(inputValue);
      const [thread] = await database
        .select({
          threadId: gmailMessageSourceProjections.threadId,
          inReplyTo: gmailMessageSourceProjections.rfcMessageId,
          references: gmailMessageSourceProjections.references
        })
        .from(taskIntegrationSourceLinks)
        .innerJoin(
          gmailMessageSourceProjections,
          and(
            eq(gmailMessageSourceProjections.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(gmailMessageSourceProjections.resourceId, taskIntegrationSourceLinks.resourceId),
            eq(gmailMessageSourceProjections.provider, taskIntegrationSourceLinks.provider)
          )
        )
        .innerJoin(
          integrationSourceResources,
          and(
            eq(integrationSourceResources.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(integrationSourceResources.id, taskIntegrationSourceLinks.resourceId),
            eq(integrationSourceResources.provider, taskIntegrationSourceLinks.provider)
          )
        )
        .innerJoin(
          integrationConnections,
          and(
            eq(integrationConnections.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(integrationConnections.id, gmailMessageSourceProjections.connectionId),
            eq(
              integrationConnections.providerSubjectId,
              gmailMessageSourceProjections.providerSubjectId
            )
          )
        )
        .innerJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, taskIntegrationSourceLinks.ownerId),
            eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId),
            eq(integrationProviderSubjects.provider, "gmail"),
            eq(integrationProviderSubjects.providerInstance, "gmail.google.com")
          )
        )
        .where(
          and(
            eq(taskIntegrationSourceLinks.ownerId, ownerId),
            eq(taskIntegrationSourceLinks.taskId, input.taskId),
            eq(taskIntegrationSourceLinks.provider, "gmail"),
            eq(taskIntegrationSourceLinks.state, "active"),
            eq(integrationConnections.id, input.connectionId),
            eq(integrationConnections.health, "healthy"),
            isNull(integrationConnections.state),
            eq(integrationSourceResources.lifecycleState, "available"),
            eq(gmailMessageSourceProjections.backlinkState, "available"),
            isNotNull(gmailMessageSourceProjections.rfcMessageId)
          )
        )
        .orderBy(
          sql`case ${taskIntegrationSourceLinks.relationshipMode} when 'created_from' then 0 else 1 end`,
          asc(taskIntegrationSourceLinks.createdAt),
          asc(taskIntegrationSourceLinks.id)
        )
        .limit(1);
      if (!thread?.inReplyTo) return null;
      return {
        threadId: thread.threadId,
        inReplyTo: thread.inReplyTo,
        references: thread.references
      };
    },

    detachIntegrationSource(ownerId: string, input: DetachIntegrationSourceInput) {
      return detachSource(ownerId, input, 1);
    },

    detachIntegrationSourceV2(ownerId: string, input: DetachIntegrationSourceInput) {
      return detachSource(ownerId, input, 2);
    },

    detachIntegrationSourceV3(ownerId: string, input: DetachIntegrationSourceInput) {
      return detachSource(ownerId, input, 3);
    },

    async unlinkExternalWorkItem(
      ownerId: string,
      inputValue: UnlinkExternalWorkItemInput
    ): Promise<UnlinkExternalWorkItemResult> {
      const input = unlinkExternalWorkItemInputSchema.parse(inputValue);
      const requestHash = stableMutationHash(input);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const [receipt] = await taskDatabase
          .select()
          .from(workSourceMutationReceipts)
          .where(
            and(
              eq(workSourceMutationReceipts.ownerId, ownerId),
              eq(workSourceMutationReceipts.idempotencyKey, input.idempotencyKey)
            )
          )
          .limit(1);
        if (receipt) {
          if (
            receipt.operation !== "unlink" ||
            receipt.requestHash !== requestHash ||
            !receipt.taskId ||
            !receipt.itemId
          ) {
            throw new TaskConflictError("The idempotency key was already used for another change.");
          }
          return { taskId: receipt.taskId, itemId: receipt.itemId, unlinked: true };
        }

        const links = await taskDatabase
          .select()
          .from(taskExternalWorkLinks)
          .where(
            and(
              eq(taskExternalWorkLinks.ownerId, ownerId),
              eq(taskExternalWorkLinks.taskId, input.taskId),
              sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`
            )
          )
          .orderBy(
            sql`case coalesce(${taskExternalWorkLinks.relationshipMode}, 'created_from') when 'created_from' then 0 else 1 end`,
            asc(taskExternalWorkLinks.createdAt),
            asc(taskExternalWorkLinks.id)
          )
          .limit(2)
          .for("update");
        if (links.length > 1) {
          throw new TaskConflictError(
            "The task has multiple external sources. Refresh and remove the intended source."
          );
        }
        const link = links[0];
        if (!link) throw new TaskConflictError("The task is no longer linked to GitHub.");
        if (typeof link.itemId !== "string" || link.provider !== "github") {
          throw new TaskConflictError(
            "The task link is not compatible with this GitHub action. Refresh and try again."
          );
        }
        if (link.version !== input.expectedLinkVersion) {
          throw new TaskConflictError("The GitHub task link changed. Refresh and try again.");
        }
        const [taskState] = await taskDatabase
          .select({ id: tasks.id, trashedAt: taskTrash.deletedAt })
          .from(tasks)
          .leftJoin(
            taskTrash,
            and(eq(taskTrash.ownerId, tasks.ownerId), eq(taskTrash.taskId, tasks.id))
          )
          .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, input.taskId)))
          .limit(1);
        if (!taskState) throw new TaskNotFoundError(input.taskId);
        const [deletedLink] = await taskDatabase
          .delete(taskExternalWorkLinks)
          .where(
            and(
              eq(taskExternalWorkLinks.ownerId, ownerId),
              eq(taskExternalWorkLinks.id, link.id),
              eq(taskExternalWorkLinks.version, input.expectedLinkVersion),
              sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`
            )
          )
          .returning({ id: taskExternalWorkLinks.id });
        if (!deletedLink) {
          throw new TaskConflictError("The GitHub task link changed. Refresh and try again.");
        }
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const updatedAt = new Date();
        await taskDatabase
          .update(tasks)
          .set({ revision, version: nextTaskVersion(), updatedAt })
          .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, input.taskId)));
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          {
            taskId: input.taskId,
            changeKind: taskState.trashedAt ? "delete" : "upsert",
            changedAt: updatedAt
          }
        ]);
        await taskDatabase.insert(workSourceMutationReceipts).values({
          ownerId,
          idempotencyKey: input.idempotencyKey,
          operation: "unlink",
          requestHash,
          taskId: input.taskId,
          itemId: link.itemId,
          linkId: link.id,
          created: false
        });
        return { taskId: input.taskId, itemId: link.itemId, unlinked: true };
      });
    },

    async createWithTaskSystemMetadata(
      ownerId: string,
      input: CreateTaskSystemMetadataInput
    ): Promise<TaskView> {
      const listId = z.uuid().nullable().parse(input.listId);
      const organizationSortKey = z.number().finite().optional().parse(input.organizationSortKey);
      const dueDate = z.string().nullable().optional().parse(input.dueDate) ?? null;
      const dueTime = z.string().nullable().optional().parse(input.dueTime) ?? null;
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        return createTaskRecord(
          taskDatabase,
          ownerId,
          {
            id: input.id,
            title: input.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            plannedStartMinutes: input.plannedStartMinutes,
            priority: input.priority,
            plannedDate: input.plannedDate,
            backlogWeekStart: input.backlogWeekStart,
            sortKey: input.sortKey
          },
          {
            listId,
            organizationSortKey,
            dueDate,
            dueTime
          }
        );
      });
    },

    async promoteLegacyChecklistItems(
      ownerId: string,
      parentTaskId: string,
      inputValue: z.input<typeof promoteLegacyChecklistItemsInputSchema>
    ): Promise<{ items: Array<typeof taskChecklistItems.$inferSelect>; taskVersion: number }> {
      const input = promoteLegacyChecklistItemsInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const parent = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          parentTaskId,
          input.expectedTaskVersion
        );
        const [parentLink] = await taskDatabase
          .select({ id: taskChecklistItems.id })
          .from(taskChecklistItems)
          .where(
            and(
              eq(taskChecklistItems.ownerId, ownerId),
              eq(taskChecklistItems.linkedTaskId, parentTaskId)
            )
          )
          .limit(1);
        if (parentLink) {
          throw new TaskConflictError("A checklist task cannot contain another checklist.");
        }

        const currentRows = await taskDatabase
          .select()
          .from(taskChecklistItems)
          .where(
            and(
              eq(taskChecklistItems.ownerId, ownerId),
              eq(taskChecklistItems.taskId, parentTaskId)
            )
          )
          .orderBy(asc(taskChecklistItems.sortKey), asc(taskChecklistItems.id))
          .for("update");
        const legacyRows = currentRows.filter(({ linkedTaskId }) => linkedTaskId === null);
        if (
          legacyRows.length !== input.expectedLegacyItemCount ||
          input.items.length !== input.expectedLegacyItemCount
        ) {
          throw new TaskConflictError("The legacy checklist items changed before the upgrade.");
        }
        const legacyRowsById = new Map(legacyRows.map((row) => [row.id, row]));
        if (
          new Set(input.items.map(({ itemId }) => itemId)).size !== input.items.length ||
          new Set(input.items.map(({ taskId }) => taskId)).size !== input.items.length ||
          input.items.some(({ itemId, expectedVersion, taskId }) => {
            const row = legacyRowsById.get(itemId);
            return !row || row.version !== expectedVersion || taskId === parentTaskId;
          })
        ) {
          throw new TaskConflictError("The legacy checklist items changed before the upgrade.");
        }

        const upgradedAt = new Date();
        for (const item of input.items) {
          const row = legacyRowsById.get(item.itemId)!;
          await createTaskRecord(
            taskDatabase,
            ownerId,
            {
              id: item.taskId,
              title: row.title,
              notes: null,
              plannedMinutes: null,
              plannedStartMinutes: null,
              priority: "none",
              plannedDate: null,
              backlogWeekStart: null
            },
            {
              listId: parent.listId,
              dueDate: null,
              dueTime: null,
              completedAt: row.completed ? upgradedAt : null
            }
          );
          const [updated] = await taskDatabase
            .update(taskChecklistItems)
            .set({
              linkedTaskId: item.taskId,
              version: row.version + 1,
              updatedAt: upgradedAt
            })
            .where(
              and(
                eq(taskChecklistItems.ownerId, ownerId),
                eq(taskChecklistItems.taskId, parentTaskId),
                eq(taskChecklistItems.id, row.id),
                eq(taskChecklistItems.version, row.version),
                isNull(taskChecklistItems.linkedTaskId)
              )
            )
            .returning({ id: taskChecklistItems.id });
          if (!updated) {
            throw new TaskConflictError("A legacy checklist item changed during the upgrade.");
          }
        }

        await updateTaskVersion(taskDatabase, ownerId, parentTaskId, input.expectedTaskVersion);
        const upgradedParent = await getRequiredActiveView(taskDatabase, ownerId, parentTaskId);
        return {
          items: await taskDatabase
            .select()
            .from(taskChecklistItems)
            .where(
              and(
                eq(taskChecklistItems.ownerId, ownerId),
                eq(taskChecklistItems.taskId, parentTaskId)
              )
            )
            .orderBy(asc(taskChecklistItems.sortKey), asc(taskChecklistItems.id)),
          taskVersion: upgradedParent.version
        };
      });
    },

    async update(
      ownerId: string,
      taskId: string,
      input: UpdateTaskInput,
      options: TaskMutationOptions = {},
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        task: TaskView
      ) => Promise<void>
    ): Promise<TaskView> {
      const parsed = updateTaskInputSchema.parse(input);
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const existing = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        const changesPlannedDate = Object.prototype.hasOwnProperty.call(parsed, "plannedDate");
        const changesBacklogWeek = Object.prototype.hasOwnProperty.call(parsed, "backlogWeekStart");
        const placementChanges = changesPlannedDate || changesBacklogWeek;
        const plannedDate = changesBacklogWeek
          ? (parsed.plannedDate ?? null)
          : changesPlannedDate
            ? (parsed.plannedDate ?? null)
            : existing.plannedDate;
        const backlogWeekStart = changesPlannedDate
          ? (parsed.backlogWeekStart ?? null)
          : changesBacklogWeek
            ? (parsed.backlogWeekStart ?? null)
            : existing.backlogWeekStart;
        if (parsed.plannedStartMinutes != null && plannedDate === null) {
          throw new TaskConflictError("A timeline start requires a planned day.");
        }
        const movesToAnotherList =
          placementChanges &&
          (plannedDate !== existing.plannedDate || backlogWeekStart !== existing.backlogWeekStart);
        const sortKey = movesToAnotherList
          ? await nextPlanSortKey(taskDatabase, ownerId, {
              plannedDate,
              backlogWeekStart
            })
          : existing.sortKey;
        const placementUpdate = placementChanges
          ? {
              plannedDate,
              backlogWeekStart,
              ...(plannedDate === null ? { plannedStartMinutes: null } : {})
            }
          : {};
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            ...parsed,
            ...placementUpdate,
            sortKey,
            positionKey:
              movesToAnotherList || existing.positionKey === null
                ? positionKeyFromLegacySortKey(sortKey)
                : existing.positionKey,
            revision,
            version: nextTaskVersion(),
            updatedAt: new Date()
          })
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();

        if (!updated && parsedOptions.expectedVersion !== undefined) {
          const current = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (current) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, current);
          }
        }
        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        const changed = await getRequiredActiveView(taskDatabase, ownerId, taskId);
        if (afterChange) await afterChange(taskDatabase, changed);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async unlinkCalendarOrigin(
      ownerId: string,
      taskId: string,
      options: TaskMutationOptions = {}
    ): Promise<TaskView> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const existing = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        if (existing.originKind !== "google_calendar") {
          throw new TaskConflictError("The task is not linked to Google Calendar.");
        }

        const updatedAt = new Date();
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            originKind: null,
            originUrl: null,
            originEventId: null,
            revision,
            version: nextTaskVersion(),
            updatedAt
          })
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              eq(tasks.originKind, "google_calendar"),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new TaskConflictError("The calendar link changed before unlinking.");

        const plannerLinkCondition = existing.originEventId
          ? or(
              eq(calendarEventPlannerStates.eventId, existing.originEventId),
              eq(calendarEventPlannerStates.taskId, taskId)
            )
          : eq(calendarEventPlannerStates.taskId, taskId);
        await taskDatabase
          .delete(calendarEventPlannerStates)
          .where(and(eq(calendarEventPlannerStates.ownerId, ownerId), plannerLinkCondition));
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: updatedAt }
        ]);
        await bumpLinkedCalendarProjectionEpoch(taskDatabase, ownerId, existing, updatedAt);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async move(
      ownerId: string,
      taskId: string,
      input: MoveTaskInput,
      options: TaskMutationOptions = {},
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        task: TaskView
      ) => Promise<void>
    ): Promise<TaskView> {
      const parsed = moveTaskInputSchema.parse(input);
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        const sortKey =
          parsed.sortKey ??
          (await nextPlanSortKey(taskDatabase, ownerId, {
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart
          }));
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart,
            plannedStartMinutes: parsed.plannedDate === null ? null : current.plannedStartMinutes,
            sortKey,
            positionKey: positionKeyFromLegacySortKey(sortKey),
            revision,
            version: nextTaskVersion(),
            updatedAt: new Date()
          })
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();

        if (!updated && parsedOptions.expectedVersion !== undefined) {
          const current = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (current) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, current);
          }
        }
        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        const changed = await getRequiredActiveView(taskDatabase, ownerId, taskId);
        if (afterChange) await afterChange(taskDatabase, changed);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async reorder(
      ownerId: string,
      input: ReorderTasksInput,
      options?: ReorderTaskMutationOptions,
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        tasks: TaskView[]
      ) => Promise<void>
    ): Promise<TaskView[]> {
      const parsed = reorderTasksInputSchema.parse(input);
      const parsedOptions = parseReorderMutationOptions(options);
      return runTaskTransaction(
        database,
        async (taskDatabase) => {
          await lockTaskSyncOwner(taskDatabase, ownerId);
          const currentTasks = await taskDatabase
            .select()
            .from(tasks)
            .where(affectedListsCondition(ownerId, parsed.lists))
            .for("update");
          assertExactAffectedTaskUnion(currentTasks, parsed.lists);

          for (const task of currentTasks) {
            const expectedVersion = parsedOptions.expectedVersions?.[task.id];
            if (expectedVersion !== undefined && taskVersion(task) !== expectedVersion) {
              const current = await getRequiredActiveView(taskDatabase, ownerId, task.id);
              throw new TaskVersionConflictError(expectedVersion, current);
            }
          }

          const requestedIds: string[] = [];
          const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
          const updatedTasks: { id: string; updatedAt: Date }[] = [];
          const updatedAt = new Date();
          for (const list of parsed.lists) {
            for (const [index, taskId] of list.taskIds.entries()) {
              requestedIds.push(taskId);
              const [updated] = await taskDatabase
                .update(tasks)
                .set({
                  plannedDate: list.plannedDate,
                  backlogWeekStart: list.backlogWeekStart,
                  ...(list.plannedDate === null ? { plannedStartMinutes: null } : {}),
                  sortKey: (index + 1) * SORT_KEY_STEP,
                  positionKey: positionKeyFromLegacySortKey((index + 1) * SORT_KEY_STEP),
                  revision,
                  version: nextTaskVersion(),
                  updatedAt
                })
                .where(
                  and(
                    activeTaskCondition(ownerId),
                    eq(tasks.id, taskId),
                    expectedTaskVersionCondition(parsedOptions.expectedVersions?.[taskId])
                  )
                )
                .returning({ id: tasks.id, updatedAt: tasks.updatedAt });
              if (!updated) throw new TaskReorderConflictError();
              updatedTasks.push(updated);
            }
          }

          await recordOwnerTaskChanges(
            taskDatabase,
            ownerId,
            revision,
            updatedTasks.map((task) => ({
              taskId: task.id,
              changeKind: "upsert",
              changedAt: task.updatedAt
            }))
          );
          const views = await getActiveTaskViews(taskDatabase, ownerId, requestedIds);
          const viewsById = new Map(views.map((task) => [task.id, task]));
          const ordered = requestedIds.map((taskId) => {
            const task = viewsById.get(taskId);
            if (!task) throw new TaskReorderConflictError();
            return task;
          });
          if (afterChange) await afterChange(taskDatabase, ordered);
          return ordered;
        },
        () => new TaskReorderConflictError()
      );
    },

    async setCompletion(
      ownerId: string,
      taskId: string,
      completed: boolean,
      now = new Date(),
      options: TaskMutationOptions = {},
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        task: TaskView
      ) => Promise<void>
    ): Promise<TaskView> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            completedAt: completed ? now : null,
            positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
            revision,
            version: nextTaskVersion(),
            updatedAt: now
          })
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();

        if (!updated && parsedOptions.expectedVersion !== undefined) {
          const current = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (current) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, current);
          }
        }
        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        const changed = await getRequiredActiveView(taskDatabase, ownerId, taskId);
        if (afterChange) await afterChange(taskDatabase, changed);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async correctCompletedTimeline(
      ownerId: string,
      taskId: string,
      input: CompletedTimelineCorrectionInput,
      options: TaskMutationOptions = {}
    ): Promise<TaskView> {
      const parsedInput = z
        .object({
          // Completed history may start at the exact minute of an earlier completion.
          plannedStartMinutes: z.number().int().min(0).max(1439),
          plannedMinutes: z.number().int().min(1).max(1440),
          completedAt: z.date()
        })
        .strict()
        .refine(
          ({ plannedStartMinutes, plannedMinutes }) => plannedStartMinutes + plannedMinutes <= 1440,
          { path: ["plannedMinutes"] }
        )
        .parse(input);
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        if (current.completedAt === null || current.plannedDate === null) {
          throw new TaskConflictError(
            "Only a completed task on a planned day can correct Timeline history."
          );
        }
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const updatedAt = new Date();
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            plannedStartMinutes: parsedInput.plannedStartMinutes,
            plannedMinutes: parsedInput.plannedMinutes,
            completedAt: parsedInput.completedAt,
            positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
            revision,
            version: nextTaskVersion(),
            updatedAt
          })
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              isNotNull(tasks.completedAt),
              isNotNull(tasks.plannedDate),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();

        if (!updated && parsedOptions.expectedVersion !== undefined) {
          const latest = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (latest) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, latest);
          }
        }
        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async setDue(
      ownerId: string,
      taskId: string,
      input: SetTaskDueInput,
      options: TaskMutationOptions = {},
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        task: TaskView
      ) => Promise<void>
    ): Promise<TaskView> {
      const parsed = setTaskDueInputSchema.parse(input);
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        if (current.dueDate === parsed.dueDate && current.dueTime === parsed.dueTime) {
          return current;
        }

        const now = new Date();
        await taskDatabase
          .insert(taskDue)
          .values({
            taskId,
            ownerId,
            dueDate: parsed.dueDate,
            dueTime: parsed.dueTime,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: taskDue.taskId,
            set: {
              ownerId,
              dueDate: parsed.dueDate,
              dueTime: parsed.dueTime,
              updatedAt: now
            }
          });
        await updateTaskVersion(taskDatabase, ownerId, taskId, parsedOptions.expectedVersion);
        const updated = await getRequiredActiveView(taskDatabase, ownerId, taskId);
        if (afterChange) await afterChange(taskDatabase, updated);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async clearDue(
      ownerId: string,
      taskId: string,
      options: TaskMutationOptions = {},
      afterChange?: (
        taskDatabase: TaskRepositoryDatabase<TQueryResult>,
        task: TaskView
      ) => Promise<void>
    ): Promise<TaskView> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        if (current.dueDate === null) return current;

        await taskDatabase
          .delete(taskDue)
          .where(and(eq(taskDue.taskId, taskId), eq(taskDue.ownerId, ownerId)));
        await updateTaskVersion(taskDatabase, ownerId, taskId, parsedOptions.expectedVersion);
        const updated = await getRequiredActiveView(taskDatabase, ownerId, taskId);
        if (afterChange) await afterChange(taskDatabase, updated);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    trash: trashTask,

    async delete(ownerId: string, taskId: string): Promise<TaskView> {
      return trashTask(ownerId, taskId);
    },

    async restore(
      ownerId: string,
      taskId: string,
      options: TaskMutationOptions = {}
    ): Promise<TaskView> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion,
          { trashed: true }
        );
        const [trash] = await taskDatabase
          .select()
          .from(taskTrash)
          .where(and(eq(taskTrash.taskId, taskId), eq(taskTrash.ownerId, ownerId)))
          .for("update")
          .limit(1);
        if (!trash) throw new TaskNotTrashedError();

        const now = new Date();
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            positionKey: current.positionKey ?? positionKeyFromLegacySortKey(current.sortKey),
            revision,
            version: nextTaskVersion(),
            updatedAt: now
          })
          .where(
            and(
              eq(tasks.id, taskId),
              eq(tasks.ownerId, ownerId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          const current = await getTrashedTaskView(taskDatabase, ownerId, taskId);
          if (current && parsedOptions.expectedVersion !== undefined) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, current);
          }
          throw new TaskNotFoundError(taskId);
        }

        await taskDatabase
          .delete(taskTrash)
          .where(and(eq(taskTrash.taskId, taskId), eq(taskTrash.ownerId, ownerId)));
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: updated.updatedAt }
        ]);
        await recordOwnerEntityWrite(
          taskDatabase,
          ownerId,
          [{ entityKind: "trashed-task", entityId: taskId, changeKind: "delete" }],
          { revision, changedAt: updated.updatedAt }
        );
        await bumpLinkedCalendarProjectionEpoch(taskDatabase, ownerId, current, now);
        return getRequiredActiveView(taskDatabase, ownerId, taskId);
      });
    },

    async permanentlyDelete(
      ownerId: string,
      taskId: string,
      options: TaskMutationOptions = {}
    ): Promise<void> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      await runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        const current = await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion,
          { trashed: true }
        );
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const retainedSourceLinks = await taskDatabase
          .select({
            id: taskIntegrationSourceLinks.id,
            resourceId: taskIntegrationSourceLinks.resourceId
          })
          .from(taskIntegrationSourceLinks)
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.taskId, taskId)
            )
          );
        const attachmentPathnames = await taskDatabase
          .select({ id: taskAttachments.id, pathname: taskAttachments.pathname })
          .from(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.taskId, taskId)));
        await enqueueTaskAttachmentCleanup(
          taskDatabase,
          attachmentPathnames.map(({ pathname }) => pathname)
        );
        await taskDatabase
          .delete(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.taskId, taskId)));
        const [deleted] = await taskDatabase
          .delete(tasks)
          .where(
            and(
              eq(tasks.id, taskId),
              eq(tasks.ownerId, ownerId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion),
              sql`exists (
                select 1
                from ${taskTrash}
                where ${taskTrash.taskId} = ${tasks.id}
                  and ${taskTrash.ownerId} = ${ownerId}
              )`
            )
          )
          .returning({ id: tasks.id });

        if (!deleted) {
          const active = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (active) throw new TaskNotTrashedError();
          throw new TaskNotFoundError(taskId);
        }
        await taskDatabase
          .delete(gmailCaptureReceipts)
          .where(
            and(eq(gmailCaptureReceipts.ownerId, ownerId), eq(gmailCaptureReceipts.taskId, taskId))
          );
        if (retainedSourceLinks.length > 0) {
          const linkIds = retainedSourceLinks.map(({ id }) => id);
          const resourceIds = [...new Set(retainedSourceLinks.map(({ resourceId }) => resourceId))];
          await taskDatabase
            .delete(integrationSourceMutationReceipts)
            .where(
              and(
                eq(integrationSourceMutationReceipts.ownerId, ownerId),
                inArray(integrationSourceMutationReceipts.linkId, linkIds)
              )
            );
          await taskDatabase.delete(integrationSourceResources).where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              inArray(integrationSourceResources.id, resourceIds),
              sql`not exists (
                  select 1 from ${taskIntegrationSourceLinks} retained_link
                   where retained_link.owner_id = ${ownerId}
                     and retained_link.resource_id = ${integrationSourceResources.id}
                )`
            )
          );
        }
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "delete" }
        ]);
        // Deleting the task row also removed its Trash row, and its
        // attachments went with it (ADR 0056).
        await recordOwnerEntityWrite(
          taskDatabase,
          ownerId,
          [
            { entityKind: "trashed-task", entityId: taskId, changeKind: "delete" },
            ...attachmentDeletes(attachmentPathnames)
          ],
          { revision }
        );
        await bumpLinkedCalendarProjectionEpoch(taskDatabase, ownerId, current, new Date());
      });
    },

    async deleteActiveGeneratedTask(
      ownerId: string,
      taskId: string,
      options: TaskMutationOptions = {}
    ): Promise<void> {
      const parsedOptions = taskMutationOptionsSchema.parse(options);
      if (parsedOptions.expectedVersion !== 1) {
        throw new TaskConflictError(
          "Only an untouched generated recurrence task can be removed during Undo."
        );
      }
      await runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskSyncOwner(taskDatabase, ownerId);
        await requireCurrentTaskVersion(
          taskDatabase,
          ownerId,
          taskId,
          parsedOptions.expectedVersion
        );
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const attachmentPathnames = await taskDatabase
          .select({ id: taskAttachments.id, pathname: taskAttachments.pathname })
          .from(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.taskId, taskId)));
        await enqueueTaskAttachmentCleanup(
          taskDatabase,
          attachmentPathnames.map(({ pathname }) => pathname)
        );
        await taskDatabase
          .delete(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.taskId, taskId)));
        const [deleted] = await taskDatabase
          .delete(tasks)
          .where(
            and(
              activeTaskCondition(ownerId),
              eq(tasks.id, taskId),
              expectedTaskVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning({ id: tasks.id });
        if (!deleted) {
          const current = await getActiveTaskView(taskDatabase, ownerId, taskId);
          if (current && parsedOptions.expectedVersion !== undefined) {
            throw new TaskVersionConflictError(parsedOptions.expectedVersion, current);
          }
          throw new TaskNotFoundError(taskId);
        }
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "delete" }
        ]);
        await recordOwnerEntityWrite(
          taskDatabase,
          ownerId,
          attachmentDeletes(attachmentPathnames),
          { revision }
        );
      });
    }
  };
}

export type TaskRepository = ReturnType<typeof createTaskRepository>;
