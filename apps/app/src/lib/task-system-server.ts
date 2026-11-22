import { createHash } from "node:crypto";

import {
  backlogWeekStartSchema,
  createMutationReceiptRepository,
  createTaskAttachmentRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  dateOnlySchema,
  moveTaskInputSchema,
  MutationReceiptConflictError,
  reorderTasksInputSchema,
  TaskConflictError,
  TaskListConflictError,
  TaskListNotEmptyError,
  TaskListNotFoundError,
  TaskNotFoundError,
  TaskNotTrashedError,
  TaskVersionConflictError,
  taskPrioritySchema,
  updateTaskInputSchema,
  type MutationReceiptResult,
  type TaskChecklistRepository,
  type TaskLabelRepository,
  type TaskList,
  type TaskRepositoryDatabase,
  type TaskView
} from "@uredan/db";
import { createDispatchingTaskReminderRepository as createTaskReminderRepository } from "./scheduled-work";
import {
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  taskListColorTokenSchema,
  taskListIconSchema,
  taskQueryFilterSchema
} from "@uredan/application";
import { z } from "zod";

import {
  cancelDueRelativeReminder,
  cancelTaskLifecycleReminder,
  rescheduleDueRelativeReminder,
  reschedulePlannedStartRelativeReminder
} from "./advanced-task-persistence";
import { assertSameOrigin, UnsafeRequestError } from "./http";
import { expandListIdsWithDescendants } from "@/lib/task-list-hierarchy";
import { requestNow } from "./clock";
import {
  getReadablePlannerContext,
  getWritablePlannerContext,
  PlannerAuthenticationError,
  PlannerReadOnlyError
} from "./planner-server";
import {
  enforceRateLimit,
  rateLimitPolicies,
  RateLimitExceededError,
  RateLimitUnavailableError
} from "./rate-limit";
import { getViewerSession, isMockAuthMode } from "./runtime";

const taskVersionSchema = z.number().int().min(0);
const listVersionSchema = z.number().int().min(1);
const mutationIdSchema = z.uuid();
const expectedVersionsSchema = z.record(z.uuid(), taskVersionSchema);
const expectedListVersionsSchema = z.record(z.uuid(), listVersionSchema);
const listNameSchema = z.string().trim().min(1).max(100);

function addExactVersionIssues(
  resourceIds: readonly string[],
  versions: Readonly<Record<string, number>>,
  context: z.RefinementCtx,
  path: PropertyKey[]
): void {
  const resourceIdSet = new Set(resourceIds);
  const versionIds = Object.keys(versions);
  if (
    resourceIdSet.size !== resourceIds.length ||
    versionIds.length !== resourceIdSet.size ||
    versionIds.some((resourceId) => !resourceIdSet.has(resourceId))
  ) {
    context.addIssue({
      code: "custom",
      message: "Expected versions must exactly match the affected resource IDs.",
      path
    });
  }
}

export const createListMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    name: listNameSchema,
    icon: taskListIconSchema.nullable().optional().default(null),
    colorToken: taskListColorTokenSchema.nullable().optional().default(null),
    parentListId: z.uuid().nullable().optional().default(null),
    listId: z.uuid().optional(),
    restoreMutationId: mutationIdSchema.optional(),
    sortKey: z.number().finite().optional()
  })
  .strict()
  .superRefine(({ listId, restoreMutationId, sortKey }, context) => {
    if ((listId === undefined) !== (restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A prior List removal mutation is required to restore an explicit List ID.",
        path: [listId === undefined ? "listId" : "restoreMutationId"]
      });
    }
    if (sortKey !== undefined && (listId === undefined || restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A List sort key can only be restored with a proven List identity.",
        path: ["sortKey"]
      });
    }
  });

export const listMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      mutationId: mutationIdSchema,
      action: z.literal("rename"),
      expectedVersion: listVersionSchema,
      name: listNameSchema,
      icon: taskListIconSchema.nullable(),
      colorToken: taskListColorTokenSchema.nullable(),
      parentListId: z.uuid().nullable()
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      action: z.literal("archive"),
      expectedVersion: listVersionSchema
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      action: z.literal("restore"),
      expectedVersion: listVersionSchema
    })
    .strict()
]);

export const removeListMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    expectedVersion: listVersionSchema,
    expectedTaskVersions: expectedVersionsSchema,
    unassignTasks: z.boolean()
  })
  .strict();

export const reorderListsMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    listIds: z.array(z.uuid()).max(10_000),
    parentByListId: z.record(z.uuid(), z.uuid().nullable()),
    expectedVersions: expectedListVersionsSchema
  })
  .strict()
  .superRefine(({ listIds, parentByListId, expectedVersions }, context) => {
    addExactVersionIssues(listIds, expectedVersions, context, ["expectedVersions"]);
    const ids = new Set(listIds);
    const parentIds = Object.keys(parentByListId);
    if (parentIds.length !== listIds.length || parentIds.some((listId) => !ids.has(listId))) {
      context.addIssue({
        code: "custom",
        message: "Parent assignments must cover each reordered List exactly once.",
        path: ["parentByListId"]
      });
    }
  });

export const assignOrganizationMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskIds: z.array(z.uuid()).min(1).max(10_000),
    listId: z.uuid().nullable(),
    expectedVersions: expectedVersionsSchema,
    expectedListVersion: listVersionSchema.optional(),
    organizationSortKey: z.number().finite().optional()
  })
  .strict()
  .superRefine(({ taskIds, listId, expectedVersions, expectedListVersion }, context) => {
    addExactVersionIssues(taskIds, expectedVersions, context, ["expectedVersions"]);
    if (listId !== null && expectedListVersion === undefined) {
      context.addIssue({
        code: "custom",
        message: "A target List version is required.",
        path: ["expectedListVersion"]
      });
    }
    if (listId === null && expectedListVersion !== undefined) {
      context.addIssue({
        code: "custom",
        message: "No-list assignment does not accept a List version.",
        path: ["expectedListVersion"]
      });
    }
  });

export const reorderOrganizationMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    listId: z.uuid().nullable(),
    taskIds: z.array(z.uuid()).max(10_000),
    expectedVersions: expectedVersionsSchema
  })
  .strict()
  .superRefine(({ taskIds, expectedVersions }, context) => {
    addExactVersionIssues(taskIds, expectedVersions, context, ["expectedVersions"]);
  });

export const reorderPlanningMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    lists: reorderTasksInputSchema.shape.lists,
    expectedVersions: expectedVersionsSchema
  })
  .strict()
  .superRefine(({ lists, expectedVersions }, context) => {
    addExactVersionIssues(
      lists.flatMap(({ taskIds }) => taskIds),
      expectedVersions,
      context,
      ["expectedVersions"]
    );
  });

export const setDueMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    expectedVersion: taskVersionSchema,
    dueDate: dateOnlySchema,
    dueTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .optional()
      .default(null)
  })
  .strict();

export const taskVersionMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    expectedVersion: taskVersionSchema
  })
  .strict();

export const quickAddTaskMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional().default(null),
    plannedMinutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
    priority: taskPrioritySchema,
    listId: z.uuid().nullable(),
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable(),
    dueDate: dateOnlySchema.nullable(),
    dueTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
  })
  .strict()
  .superRefine(({ plannedDate, backlogWeekStart, dueDate, dueTime }, context) => {
    if (plannedDate !== null && backlogWeekStart !== null) {
      context.addIssue({
        code: "custom",
        message: "A task cannot have both a planned day and a weekly backlog.",
        path: ["backlogWeekStart"]
      });
    }
    if (dueDate === null && dueTime !== null) {
      context.addIssue({
        code: "custom",
        message: "A due time requires a due date.",
        path: ["dueTime"]
      });
    }
  });

export const taskActionMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      mutationId: mutationIdSchema,
      expectedVersion: taskVersionSchema,
      action: z.literal("complete"),
      completed: z.boolean()
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      expectedVersion: taskVersionSchema,
      action: z.literal("update"),
      values: updateTaskInputSchema
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      expectedVersion: taskVersionSchema,
      action: z.literal("move"),
      values: moveTaskInputSchema
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      expectedVersion: taskVersionSchema,
      action: z.literal("set_due"),
      dueDate: dateOnlySchema,
      dueTime: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
        .nullable()
        .optional()
        .default(null)
    })
    .strict(),
  z
    .object({
      mutationId: mutationIdSchema,
      expectedVersion: taskVersionSchema,
      action: z.enum(["clear_due", "trash", "restore", "unlink_calendar_origin"])
    })
    .strict()
]);

export const taskLibraryQuerySchema = z
  .object({
    view: z
      .enum(["today", "upcoming", "all", "important", "overdue", "completed", "trash", "list"])
      .default("all"),
    listId: z.uuid().optional(),
    includeDescendants: z.boolean().optional().default(false),
    savedViewId: z.uuid().optional(),
    query: z.string().trim().max(500).default(""),
    priority: z.enum(["none", "low", "medium", "high"]).optional(),
    placement: z.enum(["unscheduled", "planned", "backlog"]).optional(),
    due: z.enum(["none", "overdue", "today", "upcoming"]).optional(),
    labelIds: z
      .array(z.uuid())
      .min(1)
      .max(100)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    labelMatch: z.enum(["any", "all"]).default("any"),
    filters: z
      .array(taskQueryFilterSchema)
      .max(9)
      .refine((filters) => new Set(filters.map(({ field }) => field)).size === filters.length)
      .default([]),
    sort: z
      .enum([
        "default",
        "title_asc",
        "planned_asc",
        "due_asc",
        "priority_desc",
        "status_asc",
        "completed_desc",
        "created_desc"
      ])
      .default("default"),
    cursor: z.string().max(2_000).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50)
  })
  .strict()
  .superRefine(({ view, listId, includeDescendants }, context) => {
    if (view === "list" && listId === undefined) {
      context.addIssue({
        code: "custom",
        message: "A List ID is required for the List view.",
        path: ["listId"]
      });
    } else if (view !== "list" && listId !== undefined) {
      context.addIssue({
        code: "custom",
        message: "A List ID is valid only for the List view.",
        path: ["listId"]
      });
    }
    if (includeDescendants && view !== "list") {
      context.addIssue({
        code: "custom",
        message: "Including sublists is valid only for the List view.",
        path: ["includeDescendants"]
      });
    }
  });

export type CreateListMutation = z.output<typeof createListMutationSchema>;
export type ListMutation = z.output<typeof listMutationSchema>;
export type RemoveListMutation = z.output<typeof removeListMutationSchema>;
export type ReorderListsMutation = z.output<typeof reorderListsMutationSchema>;
export type AssignOrganizationMutation = z.output<typeof assignOrganizationMutationSchema>;
export type ReorderOrganizationMutation = z.output<typeof reorderOrganizationMutationSchema>;
export type ReorderPlanningMutation = z.output<typeof reorderPlanningMutationSchema>;
export type SetDueMutation = z.output<typeof setDueMutationSchema>;
export type TaskMutation = z.output<typeof taskVersionMutationSchema>;
export type QuickAddTaskMutation = z.output<typeof quickAddTaskMutationSchema>;
export type TaskActionMutation = z.output<typeof taskActionMutationSchema>;
export type TaskLibraryQuery = z.output<typeof taskLibraryQuerySchema>;

type TaskLibraryDateCriterion = Readonly<{
  operator: "before" | "on" | "after" | "between";
  date: string;
  through?: string;
}>;

function taskLibraryCriteria(query: TaskLibraryQuery) {
  let search = query.query;
  let listIds: string[] | undefined;
  let priorities = query.priority ? [query.priority] : undefined;
  let placement = query.placement;
  let dueState = query.due;
  let labelIds = query.labelIds;
  let labelMatch = query.labelMatch;
  let plannedDate: TaskLibraryDateCriterion | undefined;
  let dueDate: TaskLibraryDateCriterion | undefined;
  let completion: "active" | "completed" | undefined;

  for (const filter of query.filters) {
    if (filter.field === "search") {
      search = filter.query;
    } else if (filter.field === "list") {
      listIds = filter.ids;
    } else if (filter.field === "priority") {
      priorities = filter.values;
    } else if (filter.field === "placement") {
      placement = filter.value;
    } else if (filter.field === "due_state") {
      dueState = filter.value;
    } else if (filter.field === "label") {
      labelIds = filter.ids;
      labelMatch = filter.operator === "has_all" ? "all" : "any";
    } else if (filter.field === "planned_date") {
      plannedDate = {
        operator: filter.operator,
        date: filter.date,
        ...(filter.through ? { through: filter.through } : {})
      };
    } else if (filter.field === "due_date") {
      dueDate = {
        operator: filter.operator,
        date: filter.date,
        ...(filter.through ? { through: filter.through } : {})
      };
    } else if (filter.field === "completion") {
      completion = filter.value;
    }
  }

  return {
    search,
    listIds,
    priorities,
    placement,
    dueState,
    labelIds,
    labelMatch,
    plannedDate,
    dueDate,
    completion
  };
}

type TaskRepository = ReturnType<typeof createTaskRepository>;
type TaskAttachmentRepository = ReturnType<typeof createTaskAttachmentRepository>;
type TaskListRepository = ReturnType<typeof createTaskListRepository>;
type TaskRecurrenceRepository = ReturnType<typeof createTaskRecurrenceRepository>;
type TaskReminderRepository = ReturnType<typeof createTaskReminderRepository>;
type MutationReceiptRepository = ReturnType<typeof createMutationReceiptRepository>;

export interface TaskSystemContext {
  ownerId: string;
  today: string;
  now: Date;
  taskRepository: TaskRepository;
  taskAttachmentRepository: TaskAttachmentRepository;
  taskListRepository: TaskListRepository;
  taskChecklistRepository: TaskChecklistRepository;
  taskLabelRepository: TaskLabelRepository;
  taskRecurrenceRepository: TaskRecurrenceRepository;
  taskReminderRepository: TaskReminderRepository;
  mutationReceiptRepository: MutationReceiptRepository;
  repositoriesFor(database: TaskRepositoryDatabase): {
    taskRepository: TaskRepository;
    taskAttachmentRepository: TaskAttachmentRepository;
    taskListRepository: TaskListRepository;
    taskChecklistRepository: TaskChecklistRepository;
    taskLabelRepository: TaskLabelRepository;
    taskRecurrenceRepository: TaskRecurrenceRepository;
    taskReminderRepository: TaskReminderRepository;
  };
}

export class TaskSystemMockModeError extends TaskConflictError {
  constructor() {
    super("Task-system changes are unavailable in the browser-only demo.");
    this.name = "TaskSystemMockModeError";
  }
}

export class TaskSystemVersionSetConflictError extends TaskConflictError {
  constructor() {
    super("The affected resource versions changed. Refresh and try again.");
    this.name = "TaskSystemVersionSetConflictError";
  }
}

export class TaskSystemScopeTooLargeError extends TaskConflictError {
  constructor() {
    super("The affected Trash scope is too large to validate safely.");
    this.name = "TaskSystemScopeTooLargeError";
  }
}

function createContext(
  plannerContext: Awaited<ReturnType<typeof getReadablePlannerContext>>,
  now: Date
): TaskSystemContext {
  return {
    ownerId: plannerContext.session.user.id,
    today: plannerContext.today,
    now,
    taskRepository: plannerContext.taskRepository,
    taskAttachmentRepository: createTaskAttachmentRepository(),
    taskListRepository: createTaskListRepository(),
    taskChecklistRepository: createTaskChecklistRepository(),
    taskLabelRepository: createTaskLabelRepository(),
    taskRecurrenceRepository: createTaskRecurrenceRepository(),
    taskReminderRepository: createTaskReminderRepository(),
    mutationReceiptRepository: createMutationReceiptRepository(),
    repositoriesFor(database) {
      return {
        taskRepository: createTaskRepository(database),
        taskAttachmentRepository: createTaskAttachmentRepository(database),
        taskListRepository: createTaskListRepository(database),
        taskChecklistRepository: createTaskChecklistRepository(database),
        taskLabelRepository: createTaskLabelRepository(database),
        taskRecurrenceRepository: createTaskRecurrenceRepository(database),
        taskReminderRepository: createTaskReminderRepository(database)
      };
    }
  };
}

export function createTaskSystemContextForOwner(input: {
  ownerId: string;
  today: string;
  now: Date;
}): TaskSystemContext {
  return {
    ownerId: input.ownerId,
    today: input.today,
    now: input.now,
    taskRepository: createTaskRepository(),
    taskAttachmentRepository: createTaskAttachmentRepository(),
    taskListRepository: createTaskListRepository(),
    taskChecklistRepository: createTaskChecklistRepository(),
    taskLabelRepository: createTaskLabelRepository(),
    taskRecurrenceRepository: createTaskRecurrenceRepository(),
    taskReminderRepository: createTaskReminderRepository(),
    mutationReceiptRepository: createMutationReceiptRepository(),
    repositoriesFor(database) {
      return {
        taskRepository: createTaskRepository(database),
        taskAttachmentRepository: createTaskAttachmentRepository(database),
        taskListRepository: createTaskListRepository(database),
        taskChecklistRepository: createTaskChecklistRepository(database),
        taskLabelRepository: createTaskLabelRepository(database),
        taskRecurrenceRepository: createTaskRecurrenceRepository(database),
        taskReminderRepository: createTaskReminderRepository(database)
      };
    }
  };
}

export async function getReadableTaskSystemContext(
  requestHeaders: Headers
): Promise<TaskSystemContext> {
  if (isMockAuthMode()) throw new TaskSystemMockModeError();
  const now = requestNow(requestHeaders);
  return createContext(await getReadablePlannerContext(requestHeaders, now), now);
}

export async function getTaskSystemTask(
  context: TaskSystemContext,
  taskId: string
): Promise<TaskView> {
  return requireActiveTask(context.taskRepository, context.ownerId, taskId);
}

export async function prepareTaskSystemMutation(request: Request): Promise<TaskSystemContext> {
  assertSameOrigin(request);
  if (isMockAuthMode()) throw new TaskSystemMockModeError();
  const session = await getViewerSession(request.headers);
  if (!session) throw new PlannerAuthenticationError();
  await enforceRateLimit({
    request,
    policy: rateLimitPolicies.taskMutation,
    ownerId: session.user.id
  });
  const now = requestNow(request.headers);
  return createContext(await getWritablePlannerContext(request.headers, now), now);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

export function taskSystemRequestHash(operation: string, payload: unknown): string {
  return createHash("sha256")
    .update(operation)
    .update("\0")
    .update(canonicalJson(payload))
    .digest("hex");
}

interface MutationValue<T> {
  value: T;
  resources: MutationReceiptResult["resources"];
}

export async function executeTaskSystemMutation<T>(input: {
  context: TaskSystemContext;
  mutationId: string;
  operation: string;
  payload: unknown;
  execute(
    repositories: ReturnType<TaskSystemContext["repositoriesFor"]>
  ): Promise<MutationValue<T>>;
  replay(result: MutationReceiptResult): Promise<T>;
}): Promise<T> {
  let executed: MutationValue<T> | undefined;
  const receipt = await input.context.mutationReceiptRepository.executeOnce(
    input.context.ownerId,
    {
      mutationId: input.mutationId,
      operation: input.operation,
      requestHash: taskSystemRequestHash(input.operation, input.payload)
    },
    async (database) => {
      executed = await input.execute(input.context.repositoriesFor(database));
      return { resources: executed.resources };
    }
  );

  if (receipt.replayed) return input.replay(receipt.result);
  if (!executed) {
    throw new TaskConflictError("The mutation completed without an authoritative result.");
  }
  return executed.value;
}

async function requireList(
  repository: TaskListRepository,
  ownerId: string,
  listId: string
): Promise<TaskList> {
  const list = await repository.getById(ownerId, listId);
  if (!list) throw new TaskListNotFoundError(listId);
  return list;
}

async function requireActiveTask(
  repository: TaskRepository,
  ownerId: string,
  taskId: string
): Promise<TaskView> {
  const task = await repository.getById(ownerId, taskId);
  if (!task) throw new TaskNotFoundError(taskId);
  return task;
}

async function requireTrashedTask(
  repository: TaskRepository,
  ownerId: string,
  taskId: string
): Promise<TaskView> {
  const task = await repository.getByIdIncludingTrash(ownerId, taskId);
  if (!task || !("deletedAt" in task)) throw new TaskNotFoundError(taskId);
  return task;
}

export async function loadTrashTaskScope(
  repository: Pick<TaskRepository, "getTrashPage">,
  ownerId: string,
  options: {
    listId?: string | null;
    maximum?: number;
  } = {}
): Promise<Awaited<ReturnType<TaskRepository["getTrashPage"]>>["tasks"]> {
  const maximum = z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .parse(options.maximum ?? 10_000);
  const tasks: Awaited<ReturnType<TaskRepository["getTrashPage"]>>["tasks"] = [];
  let cursor: Awaited<ReturnType<TaskRepository["getTrashPage"]>>["nextCursor"] = null;
  do {
    const remainingWithOverflowSentinel = maximum + 1 - tasks.length;
    const page = await repository.getTrashPage(ownerId, {
      limit: Math.min(500, remainingWithOverflowSentinel),
      ...(cursor ? { cursor } : {}),
      ...(options.listId === undefined ? {} : { listId: options.listId })
    });
    tasks.push(...page.tasks);
    if (tasks.length > maximum) throw new TaskSystemScopeTooLargeError();
    cursor = page.nextCursor;
  } while (cursor);
  return tasks;
}

function receiptResource(result: MutationReceiptResult, resourceId: string) {
  const resource = result.resources.find(({ id }) => id === resourceId);
  if (!resource) throw new TaskConflictError("The mutation receipt was incomplete.");
  return resource;
}

export async function createTaskList(
  context: TaskSystemContext,
  input: CreateListMutation
): Promise<TaskList> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "lists.create_v3",
    payload: { name: input.name, icon: input.icon, colorToken: input.colorToken },
    async execute({ taskListRepository }) {
      const list = await taskListRepository.create(context.ownerId, {
        name: input.name,
        icon: input.icon,
        colorToken: input.colorToken
      });
      return {
        value: list,
        resources: [{ id: list.id, version: list.version }]
      };
    },
    async replay(result) {
      const resource = result.resources[0];
      if (!resource) throw new TaskConflictError("The mutation receipt was incomplete.");
      return requireList(context.taskListRepository, context.ownerId, resource.id);
    }
  });
}

export async function mutateTaskList(
  context: TaskSystemContext,
  listId: string,
  input: ListMutation
): Promise<TaskList> {
  const operation = input.action === "rename" ? "lists.update_v3" : `lists.${input.action}_v3`;
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation,
    payload: { listId, ...input, mutationId: undefined },
    async execute({ taskListRepository }) {
      const list =
        input.action === "rename"
          ? await taskListRepository.rename(
              context.ownerId,
              listId,
              { name: input.name, icon: input.icon, colorToken: input.colorToken },
              { expectedVersion: input.expectedVersion }
            )
          : input.action === "archive"
            ? await taskListRepository.archive(context.ownerId, listId, {
                expectedVersion: input.expectedVersion
              })
            : await taskListRepository.restore(context.ownerId, listId, {
                expectedVersion: input.expectedVersion
              });
      return {
        value: list,
        resources: [{ id: list.id, version: list.version }]
      };
    },
    async replay() {
      return requireList(context.taskListRepository, context.ownerId, listId);
    }
  });
}

function assertExactCurrentVersions(
  tasks: readonly TaskView[],
  expectedVersions: Readonly<Record<string, number>>
): void {
  const currentIds = new Set(tasks.map(({ id }) => id));
  const expectedIds = Object.keys(expectedVersions);
  if (
    currentIds.size !== expectedIds.length ||
    expectedIds.some((taskId) => !currentIds.has(taskId)) ||
    tasks.some(({ id, version }) => expectedVersions[id] !== version)
  ) {
    throw new TaskSystemVersionSetConflictError();
  }
}

export async function removeTaskList(
  context: TaskSystemContext,
  listId: string,
  input: RemoveListMutation
): Promise<{ listId: string; removed: true; version: number }> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "lists.remove",
    payload: { listId, ...input, mutationId: undefined },
    async execute({ taskListRepository, taskRepository }) {
      const list = await requireList(taskListRepository, context.ownerId, listId);
      if (list.version !== input.expectedVersion) {
        throw new TaskListConflictError("The List version did not match the current version.");
      }
      const activeTasks = await taskListRepository.getTasks(context.ownerId, listId);
      const trashedTasks = await loadTrashTaskScope(taskRepository, context.ownerId, {
        listId
      });
      assertExactCurrentVersions([...activeTasks, ...trashedTasks], input.expectedTaskVersions);
      await taskListRepository.remove(context.ownerId, listId, {
        expectedVersion: input.expectedVersion,
        unassignTasks: input.unassignTasks
      });
      return {
        value: {
          listId,
          removed: true as const,
          version: input.expectedVersion
        },
        resources: [{ id: listId, version: input.expectedVersion }]
      };
    },
    async replay(result) {
      const resource = receiptResource(result, listId);
      return { listId, removed: true, version: resource.version };
    }
  });
}

export async function reorderTaskLists(
  context: TaskSystemContext,
  input: ReorderListsMutation
): Promise<TaskList[]> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "lists.reorder",
    payload: { ...input, mutationId: undefined },
    async execute({ taskListRepository }) {
      const lists = await taskListRepository.reorder(
        context.ownerId,
        { listIds: input.listIds },
        { expectedVersions: input.expectedVersions }
      );
      return {
        value: lists,
        resources: lists.map(({ id, version }) => ({ id, version }))
      };
    },
    async replay(result) {
      return Promise.all(
        result.resources.map(({ id }) =>
          requireList(context.taskListRepository, context.ownerId, id)
        )
      );
    }
  });
}

export async function assignTaskOrganization(
  context: TaskSystemContext,
  input: AssignOrganizationMutation
): Promise<TaskView[]> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.assign_organization",
    payload: { ...input, mutationId: undefined },
    async execute({ taskListRepository }) {
      if (input.listId !== null) {
        const list = await requireList(taskListRepository, context.ownerId, input.listId);
        if (list.version !== input.expectedListVersion) {
          throw new TaskListConflictError(
            "The target List version did not match the current version."
          );
        }
      }
      const tasks = await taskListRepository.assignTasks(
        context.ownerId,
        {
          taskIds: input.taskIds,
          listId: input.listId,
          organizationSortKey: input.organizationSortKey
        },
        { expectedVersions: input.expectedVersions }
      );
      return {
        value: tasks,
        resources: tasks.map(({ id, version }) => ({ id, version }))
      };
    },
    async replay(result) {
      return Promise.all(
        result.resources.map(({ id }) =>
          requireActiveTask(context.taskRepository, context.ownerId, id)
        )
      );
    }
  });
}

export async function reorderTaskOrganization(
  context: TaskSystemContext,
  input: ReorderOrganizationMutation
): Promise<TaskView[]> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.reorder_organization",
    payload: { ...input, mutationId: undefined },
    async execute({ taskListRepository }) {
      const tasks = await taskListRepository.reorderTasks(
        context.ownerId,
        { listId: input.listId, taskIds: input.taskIds },
        { expectedVersions: input.expectedVersions }
      );
      return {
        value: tasks,
        resources: tasks.map(({ id, version }) => ({ id, version }))
      };
    },
    async replay(result) {
      return Promise.all(
        result.resources.map(({ id }) =>
          requireActiveTask(context.taskRepository, context.ownerId, id)
        )
      );
    }
  });
}

export async function reorderTaskPlanning(
  context: TaskSystemContext,
  input: ReorderPlanningMutation
): Promise<TaskView[]> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.reorder",
    payload: { ...input, mutationId: undefined },
    async execute({ taskRepository }) {
      const tasks = await taskRepository.reorder(
        context.ownerId,
        { lists: input.lists },
        { expectedVersions: input.expectedVersions },
        async (database, updatedTasks) => {
          const reminderRepository = context.repositoriesFor(database).taskReminderRepository;
          for (const task of updatedTasks) {
            await reschedulePlannedStartRelativeReminder(
              reminderRepository,
              context.ownerId,
              task,
              context.now
            );
          }
        }
      );
      return {
        value: tasks,
        resources: tasks.map(({ id, version }) => ({ id, version }))
      };
    },
    async replay(result) {
      return Promise.all(
        result.resources.map(({ id }) =>
          requireActiveTask(context.taskRepository, context.ownerId, id)
        )
      );
    }
  });
}

export async function createQuickAddTask(
  context: TaskSystemContext,
  input: QuickAddTaskMutation
): Promise<TaskView> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.create",
    payload: { ...input, mutationId: undefined },
    async execute({ taskRepository }) {
      const task = await taskRepository.createWithTaskSystemMetadata(context.ownerId, {
        title: input.title,
        notes: input.notes,
        plannedMinutes: input.plannedMinutes,
        priority: input.priority,
        listId: input.listId,
        plannedDate: input.plannedDate,
        backlogWeekStart: input.backlogWeekStart,
        dueDate: input.dueDate,
        dueTime: input.dueTime
      });
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay(result) {
      const resource = result.resources[0];
      if (!resource) throw new TaskConflictError("The mutation receipt was incomplete.");
      return requireActiveTask(context.taskRepository, context.ownerId, resource.id);
    }
  });
}

export async function mutateTask(
  context: TaskSystemContext,
  taskId: string,
  input: TaskActionMutation
): Promise<TaskView> {
  const operations: Record<TaskActionMutation["action"], string> = {
    complete: "tasks.set_completed",
    update: "tasks.update",
    unlink_calendar_origin: "tasks.unlink_calendar_origin",
    move: "tasks.move",
    set_due: "tasks.set_due",
    clear_due: "tasks.clear_due",
    trash: "tasks.trash",
    restore: "tasks.restore"
  };
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: operations[input.action],
    payload: { taskId, ...input, mutationId: undefined },
    async execute({ taskRepository }) {
      const options = { expectedVersion: input.expectedVersion };
      const task =
        input.action === "complete"
          ? await taskRepository.setCompletion(
              context.ownerId,
              taskId,
              input.completed,
              new Date(),
              options,
              input.completed
                ? async (database) => {
                    await cancelTaskLifecycleReminder(
                      context.repositoriesFor(database).taskReminderRepository,
                      context.ownerId,
                      taskId,
                      "task_completed"
                    );
                  }
                : undefined
            )
          : input.action === "update"
            ? await taskRepository.update(
                context.ownerId,
                taskId,
                input.values,
                options,
                async (database, updatedTask) => {
                  await reschedulePlannedStartRelativeReminder(
                    context.repositoriesFor(database).taskReminderRepository,
                    context.ownerId,
                    updatedTask,
                    context.now
                  );
                }
              )
            : input.action === "unlink_calendar_origin"
              ? await taskRepository.unlinkCalendarOrigin(context.ownerId, taskId, options)
              : input.action === "move"
                ? await taskRepository.move(
                    context.ownerId,
                    taskId,
                    input.values,
                    options,
                    async (database, updatedTask) => {
                      await reschedulePlannedStartRelativeReminder(
                        context.repositoriesFor(database).taskReminderRepository,
                        context.ownerId,
                        updatedTask,
                        context.now
                      );
                    }
                  )
                : input.action === "set_due"
                  ? await taskRepository.setDue(
                      context.ownerId,
                      taskId,
                      {
                        dueDate: input.dueDate,
                        dueTime: input.dueTime
                      },
                      options,
                      async (database, updatedTask) => {
                        await rescheduleDueRelativeReminder(
                          context.repositoriesFor(database).taskReminderRepository,
                          context.ownerId,
                          updatedTask,
                          context.now
                        );
                      }
                    )
                  : input.action === "clear_due"
                    ? await taskRepository.clearDue(
                        context.ownerId,
                        taskId,
                        options,
                        async (database) => {
                          await cancelDueRelativeReminder(
                            context.repositoriesFor(database).taskReminderRepository,
                            context.ownerId,
                            taskId
                          );
                        }
                      )
                    : input.action === "trash"
                      ? await taskRepository.trash(
                          context.ownerId,
                          taskId,
                          options,
                          async (database) => {
                            await cancelTaskLifecycleReminder(
                              context.repositoriesFor(database).taskReminderRepository,
                              context.ownerId,
                              taskId,
                              "task_trashed"
                            );
                          }
                        )
                      : await taskRepository.restore(context.ownerId, taskId, options);
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay() {
      return input.action === "trash"
        ? requireTrashedTask(context.taskRepository, context.ownerId, taskId)
        : requireActiveTask(context.taskRepository, context.ownerId, taskId);
    }
  });
}

export async function setTaskDue(
  context: TaskSystemContext,
  taskId: string,
  input: SetDueMutation
): Promise<TaskView> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.set_due",
    payload: { taskId, ...input, mutationId: undefined },
    async execute({ taskRepository }) {
      const task = await taskRepository.setDue(
        context.ownerId,
        taskId,
        { dueDate: input.dueDate, dueTime: input.dueTime },
        { expectedVersion: input.expectedVersion },
        async (database, updatedTask) => {
          await rescheduleDueRelativeReminder(
            context.repositoriesFor(database).taskReminderRepository,
            context.ownerId,
            updatedTask,
            context.now
          );
        }
      );
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay() {
      return requireActiveTask(context.taskRepository, context.ownerId, taskId);
    }
  });
}

export async function clearTaskDue(
  context: TaskSystemContext,
  taskId: string,
  input: TaskMutation
): Promise<TaskView> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.clear_due",
    payload: { taskId, expectedVersion: input.expectedVersion },
    async execute({ taskRepository }) {
      const task = await taskRepository.clearDue(
        context.ownerId,
        taskId,
        {
          expectedVersion: input.expectedVersion
        },
        async (database) => {
          await cancelDueRelativeReminder(
            context.repositoriesFor(database).taskReminderRepository,
            context.ownerId,
            taskId
          );
        }
      );
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay() {
      return requireActiveTask(context.taskRepository, context.ownerId, taskId);
    }
  });
}

export async function trashTask(
  context: TaskSystemContext,
  taskId: string,
  input: TaskMutation
): Promise<TaskView> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.trash",
    payload: { taskId, expectedVersion: input.expectedVersion },
    async execute({ taskRepository }) {
      const task = await taskRepository.trash(
        context.ownerId,
        taskId,
        {
          expectedVersion: input.expectedVersion
        },
        async (database) => {
          await cancelTaskLifecycleReminder(
            context.repositoriesFor(database).taskReminderRepository,
            context.ownerId,
            taskId,
            "task_trashed"
          );
        }
      );
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay() {
      return requireTrashedTask(context.taskRepository, context.ownerId, taskId);
    }
  });
}

export async function restoreTask(
  context: TaskSystemContext,
  taskId: string,
  input: TaskMutation
): Promise<TaskView> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.restore",
    payload: { taskId, expectedVersion: input.expectedVersion },
    async execute({ taskRepository }) {
      const task = await taskRepository.restore(context.ownerId, taskId, {
        expectedVersion: input.expectedVersion
      });
      return {
        value: task,
        resources: [{ id: task.id, version: task.version }]
      };
    },
    async replay() {
      return requireActiveTask(context.taskRepository, context.ownerId, taskId);
    }
  });
}

export async function permanentlyDeleteTask(
  context: TaskSystemContext,
  taskId: string,
  input: TaskMutation
): Promise<{ deleted: true; taskId: string; version: number }> {
  return executeTaskSystemMutation({
    context,
    mutationId: input.mutationId,
    operation: "tasks.delete",
    payload: { taskId, expectedVersion: input.expectedVersion },
    async execute({ taskRepository }) {
      await taskRepository.permanentlyDelete(context.ownerId, taskId, {
        expectedVersion: input.expectedVersion
      });
      return {
        value: {
          deleted: true as const,
          taskId,
          version: input.expectedVersion
        },
        resources: [{ id: taskId, version: input.expectedVersion }]
      };
    },
    async replay(result) {
      const resource = receiptResource(result, taskId);
      return { deleted: true, taskId, version: resource.version };
    }
  });
}

function nextRelevantDate(task: TaskView, today: string): string | null {
  const candidates = [task.dueDate, task.plannedDate].filter(
    (date): date is string => date !== null && date > today
  );
  return candidates.sort()[0] ?? null;
}

function todayGroup(task: TaskView, today: string): number {
  if (task.dueDate !== null && task.dueDate < today) return 0;
  if (task.dueDate === today) return 1;
  if (task.plannedDate === today) return 2;
  return 3;
}

function byId(left: TaskView, right: TaskView): number {
  return left.id.localeCompare(right.id);
}

function taskLibraryComparator(
  query: TaskLibraryQuery,
  today: string
): (left: TaskView, right: TaskView) => number {
  if (query.sort === "title_asc") {
    return (left, right) =>
      left.title.localeCompare(right.title, "en", { sensitivity: "base" }) || byId(left, right);
  }
  if (query.sort === "planned_asc") {
    return (left, right) =>
      (left.plannedDate ?? "9999-12-31").localeCompare(right.plannedDate ?? "9999-12-31") ||
      left.sortKey - right.sortKey ||
      byId(left, right);
  }
  if (query.sort === "due_asc") {
    return (left, right) =>
      (left.dueDate ?? "9999-12-31").localeCompare(right.dueDate ?? "9999-12-31") ||
      (left.dueTime ?? "23:59").localeCompare(right.dueTime ?? "23:59") ||
      byId(left, right);
  }
  if (query.sort === "priority_desc") {
    const priorityRank = { none: 0, low: 1, medium: 2, high: 3 };
    return (left, right) =>
      priorityRank[right.priority] - priorityRank[left.priority] || byId(left, right);
  }
  if (query.sort === "status_asc") {
    return byId;
  }
  if (query.sort === "completed_desc") {
    return (left, right) =>
      (right.completedAt?.getTime() ?? 0) - (left.completedAt?.getTime() ?? 0) || byId(left, right);
  }
  if (query.sort === "created_desc") {
    return (left, right) =>
      right.createdAt.getTime() - left.createdAt.getTime() || byId(left, right);
  }

  const view = query.view;
  if (view === "completed") {
    return (left, right) =>
      (right.completedAt?.getTime() ?? 0) - (left.completedAt?.getTime() ?? 0) || byId(left, right);
  }
  if (view === "trash") {
    return (left, right) => {
      const leftDeletedAt = (left as TaskView & { deletedAt?: Date }).deletedAt?.getTime();
      const rightDeletedAt = (right as TaskView & { deletedAt?: Date }).deletedAt?.getTime();
      return (
        (rightDeletedAt ?? right.updatedAt.getTime()) -
          (leftDeletedAt ?? left.updatedAt.getTime()) || byId(left, right)
      );
    };
  }
  if (view === "today") {
    return (left, right) => todayGroup(left, today) - todayGroup(right, today) || byId(left, right);
  }
  if (view === "upcoming") {
    return (left, right) =>
      (nextRelevantDate(left, today) ?? "").localeCompare(nextRelevantDate(right, today) ?? "") ||
      byId(left, right);
  }
  if (view === "overdue") {
    return (left, right) =>
      (left.dueDate ?? "").localeCompare(right.dueDate ?? "") || byId(left, right);
  }
  if (view === "list") {
    return (left, right) => {
      const completionGroup =
        Number(left.completedAt !== null) - Number(right.completedAt !== null);
      if (completionGroup !== 0) return completionGroup;
      if (left.completedAt !== null && right.completedAt !== null) {
        return right.completedAt.getTime() - left.completedAt.getTime() || byId(left, right);
      }
      return left.organizationSortKey - right.organizationSortKey || byId(left, right);
    };
  }
  return (left, right) => right.createdAt.getTime() - left.createdAt.getTime() || byId(left, right);
}

function matchesLibraryView(
  task: TaskView,
  view: TaskLibraryQuery["view"],
  today: string,
  completionOverride?: "active" | "completed",
  includeCompletedByDefault = false
): boolean {
  if (view === "trash") return true;
  if (view === "completed") {
    return completionOverride === undefined ? task.completedAt !== null : true;
  }
  if (view === "list") return true;
  if (completionOverride === undefined && task.completedAt !== null && !includeCompletedByDefault) {
    return false;
  }
  if (view === "today") {
    return (task.dueDate !== null && task.dueDate <= today) || task.plannedDate === today;
  }
  if (view === "upcoming") return nextRelevantDate(task, today) !== null;
  if (view === "important") return task.priority === "high";
  if (view === "overdue") {
    return task.dueDate !== null && task.dueDate < today;
  }
  return true;
}

function taskLibraryCursorScope(query: TaskLibraryQuery): string {
  return taskSystemRequestHash("tasks.query", {
    savedViewId: query.savedViewId,
    view: query.view,
    listId: query.listId,
    includeDescendants: query.includeDescendants === true,
    query: query.query,
    priority: query.priority,
    placement: query.placement,
    due: query.due,
    labelIds: query.labelIds,
    labelMatch: query.labelMatch,
    filters: query.filters,
    sort: query.sort
  });
}

function encodeCursor(task: TaskView, query: TaskLibraryQuery, offset: number): string {
  return Buffer.from(
    JSON.stringify({
      taskId: task.id,
      version: task.version,
      offset,
      scope: taskLibraryCursorScope(query)
    })
  ).toString("base64url");
}

function decodeCursor(
  cursor: string,
  query: TaskLibraryQuery
): { taskId: string; version: number; offset: number } {
  try {
    const parsed = z
      .object({
        taskId: z.uuid(),
        version: taskVersionSchema,
        offset: z.number().int().min(1),
        scope: z.string().length(64)
      })
      .strict()
      .parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    if (parsed.scope !== taskLibraryCursorScope(query)) {
      throw new Error("Cursor scope mismatch.");
    }
    return parsed;
  } catch {
    throw new z.ZodError([
      {
        code: "custom",
        message: "The pagination cursor was not valid.",
        path: ["cursor"]
      }
    ]);
  }
}

export interface TaskLibraryPage {
  tasks: TaskView[];
  nextCursor: string | null;
  total: number;
}

function matchesDateCriterion(
  value: string | null,
  criterion: TaskLibraryDateCriterion | undefined
): boolean {
  if (!criterion) return true;
  if (value === null) return false;
  if (criterion.operator === "before") return value < criterion.date;
  if (criterion.operator === "on") return value === criterion.date;
  if (criterion.operator === "after") return value > criterion.date;
  return value >= criterion.date && value <= criterion.through!;
}

export function filterTaskLibrary(
  candidates: readonly TaskView[],
  query: TaskLibraryQuery,
  today: string,
  matchingListIds: ReadonlySet<string> = new Set(),
  matchingLabelTaskIds: ReadonlySet<string> | null = null,
  matchingSearchTaskIds: ReadonlySet<string> = new Set()
): TaskLibraryPage {
  const criteria = taskLibraryCriteria(query);
  const normalizedQuery = criteria.search.toLocaleLowerCase("en");
  const tasks = [...candidates]
    .filter((task) =>
      matchesLibraryView(
        task,
        query.view,
        today,
        criteria.completion,
        query.view === "all" && criteria.labelIds !== undefined
      )
    )
    .filter((task) => matchingLabelTaskIds === null || matchingLabelTaskIds.has(task.id))
    .filter(
      (task) =>
        criteria.listIds === undefined ||
        (task.listId !== null && criteria.listIds.includes(task.listId))
    )
    .filter(
      (task) => criteria.priorities === undefined || criteria.priorities.includes(task.priority)
    )
    .filter(
      (task) =>
        criteria.placement === undefined ||
        (criteria.placement === "unscheduled" &&
          task.plannedDate === null &&
          task.backlogWeekStart === null) ||
        (criteria.placement === "planned" && task.plannedDate !== null) ||
        (criteria.placement === "backlog" && task.backlogWeekStart !== null)
    )
    .filter(
      (task) =>
        criteria.dueState === undefined ||
        (criteria.dueState === "none" && task.dueDate === null) ||
        (criteria.dueState === "overdue" && task.dueDate !== null && task.dueDate < today) ||
        (criteria.dueState === "today" && task.dueDate === today) ||
        (criteria.dueState === "upcoming" && task.dueDate !== null && task.dueDate > today)
    )
    .filter((task) => matchesDateCriterion(task.plannedDate, criteria.plannedDate))
    .filter((task) => matchesDateCriterion(task.dueDate, criteria.dueDate))
    .filter(
      (task) =>
        criteria.completion === undefined ||
        (criteria.completion === "active" && task.completedAt === null) ||
        (criteria.completion === "completed" && task.completedAt !== null)
    )
    .filter(
      (task) =>
        normalizedQuery.length === 0 ||
        task.title.toLocaleLowerCase("en").includes(normalizedQuery) ||
        (task.notes ?? "").toLocaleLowerCase("en").includes(normalizedQuery) ||
        (task.listId !== null && matchingListIds.has(task.listId)) ||
        matchingSearchTaskIds.has(task.id)
    )
    .sort(taskLibraryComparator(query, today));

  let offset = 0;
  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor, query);
    const cursorIndex = tasks.findIndex(({ id }) => id === cursor.taskId);
    if (
      cursorIndex < 0 ||
      cursorIndex + 1 !== cursor.offset ||
      tasks[cursorIndex]?.version !== cursor.version
    ) {
      throw new TaskConflictError("The task-library results changed. Refresh before loading more.");
    }
    offset = cursor.offset;
  }

  const page = tasks.slice(offset, offset + query.limit);
  const hasMore = offset + page.length < tasks.length;
  return {
    tasks: page,
    nextCursor:
      hasMore && page.length > 0
        ? encodeCursor(page[page.length - 1]!, query, offset + page.length)
        : null,
    total: tasks.length
  };
}

async function resolveListMembershipIds(
  context: TaskSystemContext,
  query: TaskLibraryQuery & { membershipListIds?: readonly string[] }
): Promise<string[] | undefined> {
  if (query.view !== "list" || query.listId === undefined) return undefined;
  if (query.membershipListIds && query.membershipListIds.length > 0) {
    return [...query.membershipListIds];
  }
  if (!query.includeDescendants) return [query.listId];
  const [activeLists, archivedLists] = await Promise.all([
    context.taskListRepository.list(context.ownerId),
    context.taskListRepository.list(context.ownerId, { archived: true })
  ]);
  return expandListIdsWithDescendants(
    [...activeLists, ...archivedLists].map((list) => ({
      id: list.id,
      parentListId: list.parentListId ?? null
    })),
    [query.listId]
  );
}

export async function queryTaskLibrary(
  context: TaskSystemContext,
  query: TaskLibraryQuery & { membershipListIds?: readonly string[] }
): Promise<
  TaskLibraryPage & {
    checklistProgressByTask: Record<
      string,
      { completed: number; total: number; plannedMinutes: number }
    >;
    labelsByTask: Record<string, { id: string; name: string }[]>;
    recurrenceStatusByTask: Record<string, "active" | "paused">;
    reminderByTask: Record<
      string,
      {
        localDate: string;
        localTime: string;
        timezone: string;
        status: "scheduled" | "suspended";
      }
    >;
  }
> {
  const criteria = taskLibraryCriteria(query);
  const membershipListIds = await resolveListMembershipIds(context, query);
  if (typeof context.taskRepository.queryLibraryPage === "function") {
    if (query.view === "list") {
      await requireList(context.taskListRepository, context.ownerId, query.listId!);
    }
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, query);
    const boundedPage = await context.taskRepository.queryLibraryPage(context.ownerId, {
      view: query.view,
      ...(query.listId === undefined ? {} : { listId: query.listId }),
      ...(membershipListIds === undefined ? {} : { membershipListIds }),
      query: criteria.search,
      ...(criteria.listIds === undefined ? {} : { listIds: criteria.listIds }),
      ...(criteria.priorities === undefined ? {} : { priorities: criteria.priorities }),
      ...(criteria.placement === undefined ? {} : { placement: criteria.placement }),
      ...(criteria.dueState === undefined ? {} : { due: criteria.dueState }),
      ...(criteria.labelIds === undefined ? {} : { labelIds: criteria.labelIds }),
      labelMatch: criteria.labelMatch,
      ...(criteria.plannedDate === undefined ? {} : { plannedDateFilter: criteria.plannedDate }),
      ...(criteria.dueDate === undefined ? {} : { dueDateFilter: criteria.dueDate }),
      ...(criteria.completion === undefined ? {} : { completion: criteria.completion }),
      sort: query.sort,
      today: context.today,
      limit: query.limit,
      ...(cursor === undefined ? {} : { cursor })
    });
    const page: TaskLibraryPage = {
      tasks: boundedPage.tasks,
      total: boundedPage.total,
      nextCursor:
        boundedPage.nextOffset !== null && boundedPage.tasks.length > 0
          ? encodeCursor(
              boundedPage.tasks[boundedPage.tasks.length - 1]!,
              query,
              boundedPage.nextOffset
            )
          : null
    };
    return attachTaskLibraryMetadata(context, page);
  }

  let candidates: TaskView[];
  let searchableLists: TaskList[];
  if (query.view === "trash") {
    const [trash, activeLists, archivedLists] = await Promise.all([
      loadTrashTaskScope(context.taskRepository, context.ownerId),
      context.taskListRepository.list(context.ownerId),
      context.taskListRepository.list(context.ownerId, { archived: true })
    ]);
    candidates = trash;
    searchableLists = [...activeLists, ...archivedLists];
  } else if (query.view === "list") {
    const list = await requireList(context.taskListRepository, context.ownerId, query.listId!);
    const membershipIds = membershipListIds ?? [list.id];
    const [activeLists, archivedLists, membershipTasks] = await Promise.all([
      context.taskListRepository.list(context.ownerId),
      context.taskListRepository.list(context.ownerId, { archived: true }),
      Promise.all(
        membershipIds.map((listId) => context.taskListRepository.getTasks(context.ownerId, listId))
      )
    ]);
    const uniqueTasks = new Map<string, TaskView>();
    for (const task of membershipTasks.flat()) uniqueTasks.set(task.id, task);
    candidates = [...uniqueTasks.values()];
    searchableLists = [...activeLists, ...archivedLists].filter((candidate) =>
      membershipIds.includes(candidate.id)
    );
    if (!searchableLists.some((candidate) => candidate.id === list.id)) {
      searchableLists = [list, ...searchableLists];
    }
  } else {
    const [activeLists, archivedLists, braindump] = await Promise.all([
      context.taskListRepository.list(context.ownerId),
      context.taskListRepository.list(context.ownerId, { archived: true }),
      context.taskListRepository.getTasks(context.ownerId, null)
    ]);
    const listTasks = await Promise.all(
      [...activeLists, ...archivedLists].map(({ id }) =>
        context.taskListRepository.getTasks(context.ownerId, id)
      )
    );
    searchableLists = [...activeLists, ...archivedLists];
    const uniqueTasks = new Map<string, TaskView>();
    for (const task of [...braindump, ...listTasks.flat()]) {
      uniqueTasks.set(task.id, task);
    }
    candidates = [...uniqueTasks.values()];
  }
  const normalizedQuery = criteria.search.toLocaleLowerCase("en");
  const matchingListIds = new Set(
    searchableLists
      .filter(({ name }) => name.toLocaleLowerCase("en").includes(normalizedQuery))
      .map(({ id }) => id)
  );
  const [labelNameTaskIds, checklistTitleTaskIds, filteredLabelTaskIds] = await Promise.all([
    normalizedQuery.length === 0
      ? Promise.resolve([])
      : context.taskLabelRepository.findTaskIdsByName(context.ownerId, criteria.search),
    normalizedQuery.length === 0
      ? Promise.resolve([])
      : context.taskChecklistRepository.findTaskIdsByTitle(context.ownerId, criteria.search),
    criteria.labelIds === undefined
      ? Promise.resolve(null)
      : context.taskLabelRepository.findMatchingTaskIds(context.ownerId, {
          labelIds: criteria.labelIds,
          match: criteria.labelMatch
        })
  ]);
  const matchingLabelTaskIds = filteredLabelTaskIds === null ? null : new Set(filteredLabelTaskIds);
  const matchingSearchTaskIds = new Set([...labelNameTaskIds, ...checklistTitleTaskIds]);
  const page = filterTaskLibrary(
    candidates,
    query,
    context.today,
    matchingListIds,
    matchingLabelTaskIds,
    matchingSearchTaskIds
  );
  return attachTaskLibraryMetadata(context, page);
}

async function attachTaskLibraryMetadata(
  context: TaskSystemContext,
  page: TaskLibraryPage
): Promise<
  TaskLibraryPage & {
    checklistProgressByTask: Record<
      string,
      { completed: number; total: number; plannedMinutes: number }
    >;
    labelsByTask: Record<string, { id: string; name: string }[]>;
    recurrenceStatusByTask: Record<string, "active" | "paused">;
    reminderByTask: Record<
      string,
      {
        localDate: string;
        localTime: string;
        timezone: string;
        status: "scheduled" | "suspended";
      }
    >;
  }
> {
  const pageTaskIds = page.tasks.map(({ id }) => id);
  const [labelRows, checklistProgressRows, recurrenceStatusRows, reminderRows] = await Promise.all([
    context.taskLabelRepository.listForTasks(context.ownerId, pageTaskIds),
    context.taskChecklistRepository.listProgressForTasks(context.ownerId, pageTaskIds),
    context.taskRecurrenceRepository.getStatusesByTasks(context.ownerId, pageTaskIds),
    context.taskReminderRepository.listForTasks(context.ownerId, pageTaskIds)
  ]);
  const labelsByTask: Record<string, { id: string; name: string }[]> = {};
  for (const { taskId, label } of labelRows) {
    (labelsByTask[taskId] ??= []).push({ id: label.id, name: label.name });
  }
  const checklistProgressByTask: Record<
    string,
    { completed: number; total: number; plannedMinutes: number }
  > = {};
  for (const { taskId, completed, total, plannedMinutes } of checklistProgressRows) {
    checklistProgressByTask[taskId] = { completed, total, plannedMinutes };
  }
  const recurrenceStatusByTask: Record<string, "active" | "paused"> = {};
  for (const { taskId, status } of recurrenceStatusRows) {
    recurrenceStatusByTask[taskId] = status;
  }
  const reminderByTask: Record<
    string,
    {
      localDate: string;
      localTime: string;
      timezone: string;
      status: "scheduled" | "suspended";
    }
  > = {};
  for (const reminder of reminderRows) {
    if (reminder.status === "scheduled" || reminder.status === "suspended") {
      reminderByTask[reminder.taskId] = {
        localDate: reminder.localDate,
        localTime: reminder.localTime,
        timezone: reminder.timezone,
        status: reminder.status
      };
    }
  }
  return {
    ...page,
    checklistProgressByTask,
    labelsByTask,
    recurrenceStatusByTask,
    reminderByTask
  };
}

function errorBody(
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {}
): Response {
  return Response.json(
    { error: message, code, ...details },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

function serializeTaskVersionConflict(task: TaskView) {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    plannedMinutes: task.plannedMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    completedAt: task.completedAt?.toISOString() ?? null,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey,
    version: task.version,
    listId: task.listId,
    organizationSortKey: task.organizationSortKey,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    origin:
      task.integrationSourceOrigin ??
      task.externalWorkOrigin ??
      (task.originKind === "google_calendar"
        ? { kind: "google_calendar" as const, externalHref: task.originUrl }
        : null),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    ...("deletedAt" in task && task.deletedAt instanceof Date
      ? { deletedAt: task.deletedAt.toISOString() }
      : {})
  };
}

export function taskSystemRouteError(error: unknown): Response {
  if (error instanceof TaskListNotFoundError) {
    return errorBody(404, "list_not_found", "The List was not found.");
  }
  if (error instanceof TaskNotFoundError) {
    return errorBody(404, "task_not_found", "The task was not found.");
  }
  if (error instanceof TaskVersionConflictError) {
    return errorBody(409, "version_conflict", error.message, {
      expectedVersion: error.expectedVersion,
      currentVersion: error.currentVersion,
      task: serializeTaskVersionConflict(error.task)
    });
  }
  if (error instanceof TaskListNotEmptyError) {
    return errorBody(409, "list_not_empty", error.message, {
      taskCount: error.taskCount
    });
  }
  if (error instanceof MutationReceiptConflictError) {
    return errorBody(409, "mutation_id_reused", error.message);
  }
  if (error instanceof TaskNotTrashedError) {
    return errorBody(409, "task_not_trashed", error.message);
  }
  if (error instanceof TaskSystemVersionSetConflictError) {
    return errorBody(409, "version_set_conflict", error.message);
  }
  if (error instanceof TaskSystemScopeTooLargeError) {
    return errorBody(409, "scope_too_large", error.message);
  }
  if (error instanceof TaskSystemMockModeError) {
    return errorBody(409, "demo_unavailable", error.message);
  }
  if (error instanceof TaskListConflictError) {
    return errorBody(409, "list_conflict", error.message);
  }
  if (error instanceof TaskConflictError) {
    return errorBody(409, "task_conflict", error.message);
  }
  if (error instanceof PlannerAuthenticationError) {
    return errorBody(401, "authentication_required", error.message);
  }
  if (error instanceof PlannerReadOnlyError) {
    return errorBody(403, "read_only", error.message);
  }
  if (error instanceof UnsafeRequestError) {
    return errorBody(403, "unsafe_request", error.message);
  }
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return errorBody(400, "invalid_request", "The request was not valid.");
  }
  if (error instanceof RateLimitExceededError) {
    return Response.json(
      { error: error.message, code: "rate_limited" },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(error.retryAfterSeconds)
        }
      }
    );
  }
  if (error instanceof RateLimitUnavailableError) {
    return errorBody(503, "rate_limit_unavailable", error.message);
  }
  if (
    error instanceof Error &&
    error.name === "ApplicationError" &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    if (error.code === "INVALID_INPUT") {
      const details =
        "details" in error && typeof error.details === "object" && error.details !== null
          ? (error.details as Record<string, unknown>)
          : {};
      if (details.reason === "import_preview_too_large") {
        return errorBody(
          400,
          "import_preview_too_large",
          "The mapped import preview is too large. Split the import into smaller files."
        );
      }
      return errorBody(400, "invalid_request", "The request was not valid.");
    }
    if (error.code === "NOT_FOUND") {
      return errorBody(404, "not_found", "The requested item was not found.");
    }
    if (error.code === "READ_ONLY") {
      return errorBody(403, "read_only", "The planner is read-only.");
    }
    if (error.code === "CONFLICT") {
      const details =
        "details" in error && typeof error.details === "object" && error.details !== null
          ? (error.details as Record<string, unknown>)
          : {};
      if (
        details.requiredCapability === "recurrence.apply" &&
        typeof details.seriesId === "string" &&
        typeof details.occurrenceId === "string"
      ) {
        return errorBody(
          409,
          "recurrence_transition_required",
          "This recurring task must be changed through its recurrence series.",
          {
            requiredCapability: "recurrence.apply",
            seriesId: details.seriesId,
            occurrenceId: details.occurrenceId
          }
        );
      }
      if (
        details.conflictKind === "recurrence_history_locked" &&
        typeof details.seriesId === "string" &&
        typeof details.occurrenceId === "string" &&
        typeof details.occurrenceStatus === "string"
      ) {
        return errorBody(
          409,
          "recurrence_history_locked",
          "A closed recurring occurrence cannot be changed.",
          {
            seriesId: details.seriesId,
            occurrenceId: details.occurrenceId,
            occurrenceStatus: details.occurrenceStatus
          }
        );
      }
      if (
        details.conflictKind === "recurrence_undo_generated_occurrence_changed" &&
        typeof details.seriesId === "string" &&
        typeof details.occurrenceId === "string"
      ) {
        return errorBody(
          409,
          "recurrence_undo_conflict",
          "Undo is no longer available because the generated occurrence changed.",
          {
            seriesId: details.seriesId,
            occurrenceId: details.occurrenceId
          }
        );
      }
      return errorBody(409, "task_conflict", "The requested item changed. Refresh and try again.");
    }
    if (error.code === "RATE_LIMITED") {
      return errorBody(429, "rate_limited", "Too many task requests were made. Try again later.");
    }
    if (error.code === "PERMISSION_DENIED") {
      return errorBody(403, "insufficient_scope", "The request does not have task permission.");
    }
    return errorBody(503, "unavailable", "The task service is temporarily unavailable.");
  }
  console.error("Uredan task-system request failed", {
    errorType: error instanceof Error ? error.name : "UnknownError"
  });
  return errorBody(500, "internal_error", "Something went wrong. Please try again.");
}
