import {
  ApplicationError,
  catalogConflictError,
  createBrowserPrincipal,
  createTaskApplication,
  taskListColorTokenSchema,
  taskListIconSchema,
  type ApplicationPrincipal,
  type TaskAttachment as ApplicationTaskAttachment,
  type PersonalTask as Task,
  type TaskApplication,
  type TaskApplicationPorts,
  type TaskDue,
  type TaskQueryTask,
  type TaskListV4 as ApplicationTaskList,
  type TaskOrganization,
  type PersonalTaskPlacement as TaskPlacement,
  type TaskReceiptOperation
} from "@uredan/application";
import {
  createTaskAttachmentCleanupRepository,
  createProfileRepository,
  TaskConflictError,
  TaskListAlreadyExistsError,
  TaskListConflictError,
  TaskListFieldConflictError,
  TaskListNotFoundError,
  TaskListParentError,
  TaskNotFoundError,
  type ExternalWorkTaskOrigin,
  type IntegrationSourceTaskOrigin,
  type MutationReceiptResult,
  type TaskAttachmentLibraryItem,
  type TaskList,
  type TaskView,
  type TrashedTaskView
} from "@uredan/db";

import {
  getReadableTaskSystemContext,
  loadTrashTaskScope,
  prepareTaskSystemMutation,
  queryTaskLibrary,
  taskSystemRequestHash,
  TaskSystemVersionSetConflictError,
  type TaskLibraryQuery,
  type TaskSystemContext
} from "./task-system-server";
import {
  cancelDueRelativeReminder,
  cancelTaskLifecycleReminder,
  rescheduleDueRelativeReminder,
  reschedulePlannedStartRelativeReminder,
  reopenCompletedRecurringOccurrence,
  type AdvancedRepositories
} from "./advanced-task-persistence";
import {
  decodePlannerListCursor,
  encodePlannerListCursor,
  PlannerListCursorError
} from "./planner-list-cursor";
import { createAiTaskSuggestionPort } from "./task-ai-suggestions";
import {
  deletePrivateTaskAttachment,
  ingestRemoteTaskImage,
  verifyUploadedTaskAttachment
} from "./task-attachment-storage";

export type BrowserTaskPayload = {
  id: string;
  parentTaskId?: string | null;
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  plannedStartMinutes: number | null;
  priority: Task["priority"];
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completedAt: string | null;
  rolloverCount: number;
  sortKey: number;
  version: number;
  listId: string | null;
  organizationSortKey: number;
  dueDate: string | null;
  dueTime: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  checklistProgress?: { completed: number; total: number } | null;
  checklistPlannedMinutes?: number | null;
  labels?: { id: string; name: string }[];
  recurrenceStatus?: "active" | "paused" | null;
  reminder?: {
    localDate: string;
    localTime: string;
    timezone: string;
    status: "scheduled" | "suspended";
  } | null;
  attachmentPreview?: {
    id: string;
    filename: string;
    contentType: string;
  } | null;
  origin?:
    | {
        kind: "google_calendar";
        externalHref: string | null;
      }
    | ExternalWorkTaskOrigin
    | IntegrationSourceTaskOrigin
    | null;
};

export type BrowserTaskListPayload = {
  id: string;
  name: string;
  icon: ApplicationTaskList["icon"];
  colorToken: ApplicationTaskList["colorToken"];
  parentListId: string | null;
  sortKey: number;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  // Omitted by responses that did not resolve custom-icon state, so a caller keeps what it knows.
  hasCustomIcon?: boolean;
};

export type BrowserTaskApplication = {
  application: TaskApplication;
  principal: ApplicationPrincipal;
  serializeTask(task: Task | TaskQueryTask): BrowserTaskPayload;
  serializeList(list: ApplicationTaskList): BrowserTaskListPayload;
};

type ActiveRepositories = ReturnType<TaskSystemContext["repositoriesFor"]>;
type TaskApplicationAuthority = Partial<
  Pick<
    TaskApplicationPorts,
    | "profiles"
    | "entitlements"
    | "rollover"
    | "suggestions"
    | "advanced"
    | "advancedIdempotency"
    | "clock"
    | "attachments"
  >
>;

function createDatabaseProfileAuthority(
  expectedOwnerId: string
): NonNullable<TaskApplicationAuthority["profiles"]> {
  const repository = createProfileRepository();
  const assertProfileOwner = (ownerId: string) => {
    if (ownerId !== expectedOwnerId) {
      throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
    }
  };
  return {
    async ensure({ ownerId }) {
      assertProfileOwner(ownerId);
      const profile = await repository.get(ownerId);
      return {
        timezone: profile?.timezone ?? "UTC",
        workingHoursStartMinutes: profile?.workingHoursStartMinutes ?? 540,
        workingHoursEndMinutes: profile?.workingHoursEndMinutes ?? 1020,
        planningIncrementMinutes: profile?.planningIncrementMinutes ?? 5,
        dailyCapacityMinutes: profile?.dailyCapacityMinutes ?? 360,
        automaticDurationEnabled: profile?.automaticDurationEnabled ?? true,
        plannerQuickLinks: profile?.plannerQuickLinks ?? null
      };
    },
    async updateWorkingHours({ ownerId, startMinutes, endMinutes }) {
      assertProfileOwner(ownerId);
      return repository.updatePreferences(ownerId, {
        workingHoursStartMinutes: startMinutes,
        workingHoursEndMinutes: endMinutes
      });
    },
    async updatePlanningIncrement({ ownerId, planningIncrementMinutes }) {
      assertProfileOwner(ownerId);
      return repository.updatePreferences(ownerId, { planningIncrementMinutes });
    },
    async updateAutomaticDuration({ ownerId, automaticDurationEnabled }) {
      assertProfileOwner(ownerId);
      const profile = await repository.updatePreferences(ownerId, { automaticDurationEnabled });
      return { automaticDurationEnabled: profile.automaticDurationEnabled ?? true };
    },
    async updateDailyCapacity({ ownerId, dailyCapacityMinutes }) {
      assertProfileOwner(ownerId);
      return repository.updatePreferences(ownerId, { dailyCapacityMinutes });
    },
    async updatePlannerQuickLinks({ ownerId, preference, initializeOnly }) {
      assertProfileOwner(ownerId);
      return repository.updatePlannerQuickLinks(ownerId, preference, { initializeOnly });
    },
    async getDailyPlanningSession({ ownerId, localDate }) {
      assertProfileOwner(ownerId);
      const session = await repository.getDailyPlanningSession(ownerId, localDate);
      return session
        ? {
            localDate: session.localDate,
            currentStep: session.currentStep,
            completedAt: session.completedAt?.toISOString() ?? null,
            version: session.version
          }
        : null;
    },
    async saveDailyPlanningSession({ ownerId, localDate, now, ...input }) {
      assertProfileOwner(ownerId);
      const session = await repository.saveDailyPlanningSession(ownerId, localDate, {
        ...input,
        now
      });
      return session
        ? {
            localDate: session.localDate,
            currentStep: session.currentStep,
            completedAt: session.completedAt?.toISOString() ?? null,
            version: session.version
          }
        : null;
    }
  };
}

function iso(value: Date): string {
  return value.toISOString();
}

export function canonicalAttachment(
  attachment: TaskAttachmentLibraryItem
): ApplicationTaskAttachment {
  return {
    id: attachment.id,
    taskId: attachment.taskId,
    taskTitle: attachment.taskTitle,
    taskCompleted: attachment.taskCompletedAt !== null,
    taskTrashed: attachment.taskDeletedAt !== null,
    filename: attachment.filename,
    contentType: attachment.contentType,
    sizeBytes: attachment.sizeBytes,
    createdAt: iso(attachment.createdAt)
  };
}

function encodeAttachmentCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ version: 1, offset })).toString("base64url");
}

function decodeAttachmentCursor(value: string | undefined): number {
  if (!value) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (
      Object.keys(parsed).length !== 2 ||
      parsed.version !== 1 ||
      !Number.isInteger(parsed.offset) ||
      (parsed.offset as number) < 0
    ) {
      throw new Error("invalid");
    }
    return parsed.offset as number;
  } catch {
    throw new ApplicationError("INVALID_INPUT", "The attachment cursor was not valid.");
  }
}

function isTrashedTask(task: TaskView): task is TrashedTaskView {
  return "deletedAt" in task && task.deletedAt instanceof Date;
}

function canonicalTask(task: TaskView): Task {
  const trashed = isTrashedTask(task);
  const completedAt = task.completedAt?.toISOString() ?? null;
  const lifecycle: Task["lifecycle"] = trashed
    ? {
        state: "trashed",
        completedAt,
        trashedAt: task.deletedAt.toISOString()
      }
    : completedAt
      ? {
          state: "completed",
          completedAt,
          trashedAt: null
        }
      : {
          state: "active",
          completedAt: null,
          trashedAt: null
        };

  return {
    id: task.id,
    version: task.version,
    title: task.title,
    notes: task.notes,
    plannedMinutes: task.plannedMinutes,
    priority: task.priority,
    organization: canonicalOrganization(task.listId),
    placement: canonicalPlacement(task.plannedDate, task.backlogWeekStart),
    due: canonicalDue(task.dueDate, task.dueTime),
    lifecycle,
    rolloverCount: task.rolloverCount,
    createdAt: iso(task.createdAt),
    updatedAt: iso(task.updatedAt)
  };
}

function canonicalList(list: TaskList): ApplicationTaskList {
  return {
    id: list.id,
    name: list.name,
    icon: taskListIconSchema.nullable().parse(list.icon),
    colorToken: taskListColorTokenSchema.nullable().parse(list.colorToken),
    parentListId: list.parentListId,
    version: list.version,
    archivedAt: list.archivedAt?.toISOString() ?? null,
    createdAt: iso(list.createdAt),
    updatedAt: iso(list.updatedAt)
  };
}

export function canonicalOrganization(listId: string | null): TaskOrganization {
  return listId === null ? { kind: "braindump" } : { kind: "list", listId };
}

export function canonicalPlacement(
  plannedDate: string | null,
  backlogWeekStart: string | null
): TaskPlacement {
  if (plannedDate !== null) return { kind: "planned_day", date: plannedDate };
  if (backlogWeekStart !== null) {
    return { kind: "weekly_backlog", weekStart: backlogWeekStart };
  }
  return { kind: "none" };
}

export function canonicalDue(dueDate: string | null, dueTime: string | null): TaskDue | null {
  return dueDate === null ? null : { date: dueDate, time: dueTime };
}

export function nativePlacement(placement: TaskPlacement): {
  plannedDate: string | null;
  backlogWeekStart: string | null;
} {
  if (placement.kind === "planned_day") {
    return { plannedDate: placement.date, backlogWeekStart: null };
  }
  if (placement.kind === "weekly_backlog") {
    return { plannedDate: null, backlogWeekStart: placement.weekStart };
  }
  return { plannedDate: null, backlogWeekStart: null };
}

function readPlannerListCursor(
  value: string | undefined,
  expected: Parameters<typeof decodePlannerListCursor>[1]
): ReturnType<typeof decodePlannerListCursor> {
  try {
    return decodePlannerListCursor(value, expected);
  } catch (error) {
    if (error instanceof PlannerListCursorError) {
      throw new ApplicationError("INVALID_INPUT", error.message);
    }
    throw error;
  }
}

/**
 * Reports a List repository conflict from an ADR 0055 catalog write as a typed catalog
 * conflict, so MCP clients and the sync adapter learn which fields or references conflicted.
 * Any other error, including a missing List, passes through unchanged.
 */
async function withCatalogConflicts<Result>(write: () => Promise<Result>): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof TaskListAlreadyExistsError) {
      throw catalogConflictError({ reason: "already-exists" }, error.message);
    }
    if (error instanceof TaskListFieldConflictError) {
      throw catalogConflictError(
        { reason: "changed-field", fields: [...error.fields] },
        error.message
      );
    }
    if (error instanceof TaskListParentError) {
      throw catalogConflictError(
        error.reason === "missing"
          ? { reason: "reference-missing", fields: ["parentListId"] }
          : error.reason === "archived"
            ? { reason: "reference-archived", fields: ["parentListId"] }
            : { reason: "invalid-hierarchy" },
        error.message
      );
    }
    throw error;
  }
}

function mutationResources(result: unknown): MutationReceiptResult["resources"] {
  if (typeof result !== "object" || result === null) {
    throw new TaskConflictError("The mutation completed without an authoritative result.");
  }
  const record = result as Record<string, unknown>;
  if ("entry" in record) {
    const entry = record.entry as { taskId: string; taskVersion: number };
    return [{ id: entry.taskId, version: entry.taskVersion }];
  }
  if ("task" in record) {
    const task = record.task as Task;
    return [{ id: task.id, version: task.version }];
  }
  if ("tasks" in record) {
    return (record.tasks as Task[]).map(({ id, version }) => ({ id, version }));
  }
  if ("list" in record) {
    const list = record.list as ApplicationTaskList;
    return [{ id: list.id, version: list.version }];
  }
  if ("lists" in record) {
    return (record.lists as ApplicationTaskList[]).map(({ id, version }) => ({ id, version }));
  }
  if (
    ("deleted" in record && record.deleted === true) ||
    ("removed" in record && record.removed === true)
  ) {
    const resourceId =
      typeof record.taskId === "string"
        ? record.taskId
        : typeof record.listId === "string"
          ? record.listId
          : null;
    if (resourceId !== null && typeof record.version === "number") {
      return [{ id: resourceId, version: record.version }];
    }
  }
  throw new TaskConflictError("The mutation completed without an authoritative result.");
}

/** How `replayMutation` rebuilds a committed result from its mutation receipt. */
type TaskReceiptReplay =
  | "task"
  | "tasks"
  | "trashed-task"
  | "task-delete"
  | "timeline-entry"
  | "list"
  | "lists"
  | "list-remove";

/**
 * How a retry that finds an operation's mutation receipt gets the committed result back, as an
 * MCP client's retry with the same idempotency key does. Every operation that can reach the task
 * idempotency port (`TaskReceiptOperation`) needs an entry, so one added without its replay fails
 * typecheck with its name, instead of answering every retry with a conflict.
 */
export const TASK_RECEIPT_REPLAYS = {
  "tasks.create": "task",
  "tasks.update": "task",
  "tasks.unlink_calendar_origin": "task",
  "tasks.set_completed": "task",
  "tasks.move": "task",
  "tasks.set_due": "task",
  "tasks.clear_due": "task",
  "tasks.restore": "task",
  "tasks.correct_completed_timeline": "task",
  "tasks.reorder": "tasks",
  "tasks.assign_organization": "tasks",
  "tasks.reorder_organization": "tasks",
  "tasks.set_timeline": "timeline-entry",
  "tasks.trash": "trashed-task",
  "tasks.delete": "task-delete",
  "lists.create": "list",
  "lists.create_v2": "list",
  "lists.create_v3": "list",
  "lists.create_v4": "list",
  "lists.create_v5": "list",
  "lists.update": "list",
  "lists.update_v2": "list",
  "lists.update_v3": "list",
  "lists.update_v4": "list",
  "lists.update_v5": "list",
  "lists.archive": "list",
  "lists.archive_v2": "list",
  "lists.archive_v3": "list",
  "lists.archive_v4": "list",
  "lists.restore": "list",
  "lists.restore_v2": "list",
  "lists.restore_v3": "list",
  "lists.restore_v4": "list",
  "lists.move": "list",
  "lists.reorder": "lists",
  "lists.reorder_v2": "lists",
  "lists.reorder_v3": "lists",
  "lists.reorder_v4": "lists",
  "lists.remove": "list-remove"
} as const satisfies Record<TaskReceiptOperation, TaskReceiptReplay>;

function requireReceiptResource(
  result: MutationReceiptResult,
  resourceId?: string
): MutationReceiptResult["resources"][number] {
  const resource =
    resourceId === undefined
      ? result.resources[0]
      : result.resources.find(({ id }) => id === resourceId);
  if (!resource) throw new TaskConflictError("The mutation receipt was incomplete.");
  return resource;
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

export function createBrowserTaskApplication(
  context: TaskSystemContext,
  authority?: TaskApplicationAuthority
): BrowserTaskApplication {
  const taskViews = new Map<string, TaskView>();
  const checklistParents = new Map<string, string>();
  const checklistPlannedMinutes = new Map<string, number | null>();
  const customIconByList = new Map<string, boolean>();
  const attachmentPreviews = new Map<
    string,
    { id: string; filename: string; contentType: string }
  >();
  const taskLists = new Map<string, TaskList>();
  let activeRepositories: ActiveRepositories = {
    taskRepository: context.taskRepository,
    taskListRepository: context.taskListRepository,
    taskChecklistRepository: context.taskChecklistRepository,
    taskLabelRepository: context.taskLabelRepository,
    taskRecurrenceRepository: context.taskRecurrenceRepository,
    taskReminderRepository: context.taskReminderRepository,
    taskAttachmentRepository: context.taskAttachmentRepository
  };

  function recurrenceRepositories(scoped: ActiveRepositories): AdvancedRepositories {
    return {
      recurrence: scoped.taskRecurrenceRepository,
      reminders: scoped.taskReminderRepository,
      tasks: scoped.taskRepository
    } as AdvancedRepositories;
  }

  function assertOwner(ownerId: string): void {
    if (ownerId !== context.ownerId) {
      throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
    }
  }

  function cacheTask(task: TaskView): Task {
    taskViews.set(task.id, task);
    return canonicalTask(task);
  }

  async function cacheChecklistParents(tasks: readonly Pick<TaskView, "id">[]): Promise<void> {
    const rows = await activeRepositories.taskChecklistRepository.getParentsForLinkedTasks(
      context.ownerId,
      tasks.map(({ id }) => id)
    );
    for (const row of rows) checklistParents.set(row.linkedTaskId, row.parentTaskId);
  }

  async function synchronizeLinkedChecklistItem(
    ownerId: string,
    linkedTaskId: string,
    changes: { title?: string; completed?: boolean }
  ): Promise<void> {
    const link = await activeRepositories.taskChecklistRepository.getParentForLinkedTask(
      ownerId,
      linkedTaskId
    );
    if (!link) return;
    const [parent, items] = await Promise.all([
      activeRepositories.taskRepository.getById(ownerId, link.parentTaskId),
      activeRepositories.taskChecklistRepository.listForTask(ownerId, link.parentTaskId)
    ]);
    if (!parent) throw new TaskConflictError("The checklist parent is unavailable.");
    const current = items.find(({ id }) => id === link.itemId);
    if (!current) throw new TaskConflictError("The checklist item is unavailable.");
    const title = changes.title ?? current.title;
    const completed = changes.completed ?? current.completed;
    if (title === current.title && completed === current.completed) return;
    await activeRepositories.taskChecklistRepository.replace(ownerId, parent.id, {
      expectedTaskVersion: parent.version,
      expectedItemVersions: Object.fromEntries(items.map(({ id, version }) => [id, version])),
      items: items.map((item) => ({
        id: item.id,
        linkedTaskId: item.linkedTaskId,
        title: item.id === current.id ? title : item.title,
        completed: item.id === current.id ? completed : item.completed,
        version: item.id === current.id ? item.version + 1 : item.version
      }))
    });
    checklistParents.set(linkedTaskId, parent.id);
  }

  function cacheList(list: TaskList): ApplicationTaskList {
    taskLists.set(list.id, list);
    return canonicalList(list);
  }

  async function requireActiveTask(taskId: string): Promise<Task> {
    const task = await activeRepositories.taskRepository.getById(context.ownerId, taskId);
    if (!task) throw new TaskNotFoundError(taskId);
    return cacheTask(task);
  }

  async function requireTrashedTask(taskId: string): Promise<Task> {
    const task = await activeRepositories.taskRepository.getByIdIncludingTrash(
      context.ownerId,
      taskId
    );
    if (!task || !isTrashedTask(task)) throw new TaskNotFoundError(taskId);
    return cacheTask(task);
  }

  async function requireList(listId: string): Promise<ApplicationTaskList> {
    const list = await activeRepositories.taskListRepository.getById(context.ownerId, listId);
    if (!list) throw new TaskListNotFoundError(listId);
    return cacheList(list);
  }

  async function requireListRestoreProof(
    ownerId: string,
    listId: string,
    restoreMutationId: string
  ): Promise<void> {
    const receipt = await context.mutationReceiptRepository.get(ownerId, restoreMutationId);
    const [resource] = receipt?.result.resources ?? [];
    if (
      !receipt ||
      receipt.ownerId !== ownerId ||
      receipt.mutationId !== restoreMutationId ||
      receipt.operation !== "lists.remove" ||
      receipt.result.resources.length !== 1 ||
      resource?.id !== listId
    ) {
      throw new TaskConflictError("The List restore proof was invalid.");
    }
  }

  async function rejectRecurrenceLifecycleBypass(taskId: string): Promise<void> {
    const occurrence = await activeRepositories.taskRecurrenceRepository.getOccurrenceByTask(
      context.ownerId,
      taskId
    );
    if (occurrence && occurrence.status !== "detached") {
      throw new ApplicationError(
        "CONFLICT",
        "This recurring task must be changed through its recurrence series.",
        {
          requiredCapability: "recurrence.apply",
          seriesId: occurrence.seriesId,
          occurrenceId: taskId
        }
      );
    }
  }

  async function rejectClosedRecurrenceMutation(taskIds: readonly string[]): Promise<void> {
    const occurrences = await activeRepositories.taskRecurrenceRepository.getOccurrencesByTasks(
      context.ownerId,
      taskIds
    );
    const closed = occurrences.find(({ status }) => status !== "active" && status !== "detached");
    if (closed) {
      throw new ApplicationError("CONFLICT", "A closed recurring occurrence cannot be changed.", {
        conflictKind: "recurrence_history_locked",
        seriesId: closed.seriesId,
        occurrenceId: closed.taskId,
        occurrenceStatus: closed.status
      });
    }
  }

  async function replayMutation(
    operation: string,
    payload: unknown,
    receipt: MutationReceiptResult
  ): Promise<unknown> {
    const replay = Object.hasOwn(TASK_RECEIPT_REPLAYS, operation)
      ? TASK_RECEIPT_REPLAYS[operation as TaskReceiptOperation]
      : undefined;
    switch (replay) {
      case "task-delete": {
        const taskId = (payload as { taskId: string }).taskId;
        const resource = requireReceiptResource(receipt, taskId);
        return { deleted: true, taskId, version: resource.version };
      }
      case "list-remove": {
        const input = payload as {
          listId: string;
          unassignTasks: boolean;
          expectedTaskVersions: Record<string, number>;
        };
        const resource = requireReceiptResource(receipt, input.listId);
        return {
          listId: input.listId,
          removed: true,
          version: resource.version,
          unassignedTaskCount: input.unassignTasks
            ? Object.keys(input.expectedTaskVersions).length
            : 0
        };
      }
      case "trashed-task": {
        const resource = requireReceiptResource(receipt);
        return { task: await requireTrashedTask(resource.id) };
      }
      case "tasks":
        return {
          tasks: await Promise.all(receipt.resources.map(({ id }) => requireActiveTask(id)))
        };
      case "task": {
        const resource = requireReceiptResource(receipt);
        return { task: await requireActiveTask(resource.id) };
      }
      case "timeline-entry": {
        const resource = requireReceiptResource(receipt);
        const task = await activeRepositories.taskRepository.getById(context.ownerId, resource.id);
        if (!task?.plannedDate) throw new TaskConflictError("The timeline task is unavailable.");
        return {
          entry: {
            taskId: task.id,
            taskVersion: task.version,
            plannedDate: task.plannedDate,
            plannedStartMinutes: task.plannedStartMinutes ?? null,
            plannedMinutes: task.plannedMinutes,
            dueTime: task.dueTime
          }
        };
      }
      case "lists":
        return {
          lists: await Promise.all(receipt.resources.map(({ id }) => requireList(id)))
        };
      case "list": {
        const resource = requireReceiptResource(receipt);
        return { list: await requireList(resource.id) };
      }
      case undefined:
        throw new TaskConflictError("The mutation receipt operation was not recognized.");
    }
  }

  async function executeIdempotently<TResult>(
    input: {
      ownerId: string;
      mutationId: string;
      operation: TaskReceiptOperation;
      payload: unknown;
    },
    mutation: () => Promise<TResult>
  ): Promise<TResult> {
    assertOwner(input.ownerId);
    let executed = false;
    let value: TResult | undefined;
    const receipt = await context.mutationReceiptRepository.executeOnce(
      context.ownerId,
      {
        mutationId: input.mutationId,
        operation: input.operation,
        requestHash: taskSystemRequestHash(input.operation, input.payload)
      },
      async (database) => {
        const previousRepositories = activeRepositories;
        activeRepositories = context.repositoriesFor(database);
        try {
          value = await mutation();
          executed = true;
          return { resources: mutationResources(value) };
        } finally {
          activeRepositories = previousRepositories;
        }
      }
    );

    if (receipt.replayed) {
      return (await replayMutation(input.operation, input.payload, receipt.result)) as TResult;
    }
    if (!executed) {
      throw new TaskConflictError("The mutation completed without an authoritative result.");
    }
    return value as TResult;
  }

  const ports: TaskApplicationPorts = {
    advanced: authority?.advanced,
    advancedIdempotency: authority?.advancedIdempotency,
    profiles: authority?.profiles ?? {
      async ensure({ ownerId }) {
        assertOwner(ownerId);
        return {
          timezone: "UTC",
          workingHoursStartMinutes: 540,
          workingHoursEndMinutes: 1020,
          planningIncrementMinutes: 5,
          dailyCapacityMinutes: 360,
          automaticDurationEnabled: true,
          plannerQuickLinks: null
        };
      }
    },
    entitlements: authority?.entitlements ?? {
      async evaluate({ ownerId }) {
        assertOwner(ownerId);
        return { canWrite: true };
      }
    },
    rollover: authority?.rollover ?? {
      async run({ ownerId }) {
        assertOwner(ownerId);
      }
    },
    suggestions:
      authority?.suggestions ??
      createAiTaskSuggestionPort({
        async listActiveLabels(ownerId, listId) {
          assertOwner(ownerId);
          const catalogs = await Promise.all([
            activeRepositories.taskLabelRepository.list(ownerId, { archived: false }),
            listId
              ? activeRepositories.taskLabelRepository.list(ownerId, {
                  archived: false,
                  listId
                })
              : Promise.resolve([])
          ]);
          return catalogs.flat().map(({ id, name }) => ({ id, name }));
        }
      }),
    // Sync supplies its own port, which leaves file deletion to the cleanup queue: its writes
    // commit with the sync transaction, after any deletion here would already have run.
    attachments: authority?.attachments ?? {
      async list(ownerId, input) {
        assertOwner(ownerId);
        const page = await activeRepositories.taskAttachmentRepository.list(ownerId, {
          category: input.category,
          ...(input.taskId ? { taskId: input.taskId } : {}),
          ...(input.query ? { query: input.query } : {}),
          limit: input.limit,
          offset: decodeAttachmentCursor(input.cursor)
        });
        return {
          attachments: page.attachments.map(canonicalAttachment),
          nextCursor: page.nextOffset === null ? null : encodeAttachmentCursor(page.nextOffset),
          total: page.total
        };
      },
      async add(ownerId, input, observer) {
        assertOwner(ownerId);
        // A task in Trash keeps its attachments and can take more (ADR 0056, "Task in Trash").
        const task = await activeRepositories.taskRepository.getByIdIncludingTrash(
          ownerId,
          input.taskId
        );
        if (!task) throw new TaskNotFoundError(input.taskId);
        let stored: Awaited<ReturnType<typeof ingestRemoteTaskImage>> | undefined;
        try {
          stored =
            input.source.kind === "image_url"
              ? await ingestRemoteTaskImage({
                  ownerId,
                  taskId: input.taskId,
                  attachmentId: input.attachmentId,
                  url: input.source.url
                })
              : await verifyUploadedTaskAttachment({
                  ownerId,
                  taskId: input.taskId,
                  attachmentId: input.attachmentId,
                  ...input.source
                });
          const created = await activeRepositories.taskAttachmentRepository.create(
            ownerId,
            { id: input.attachmentId, taskId: input.taskId, ...stored },
            observer ?? {}
          );
          attachmentPreviews.set(task.id, {
            id: created.id,
            filename: created.filename,
            contentType: created.contentType
          });
          return canonicalAttachment({
            ...created,
            taskTitle: task.title,
            taskCompletedAt: task.completedAt,
            taskDeletedAt: "deletedAt" in task ? task.deletedAt : null
          });
        } catch (error) {
          if (stored) await deletePrivateTaskAttachment(stored.pathname).catch(() => undefined);
          throw error;
        }
      },
      async remove(ownerId, input, observer) {
        assertOwner(ownerId);
        const removed = await activeRepositories.taskAttachmentRepository.remove(
          ownerId,
          input.attachmentId,
          observer ?? {}
        );
        if (!removed) return false;
        const cleanup = createTaskAttachmentCleanupRepository();
        try {
          await deletePrivateTaskAttachment(removed.pathname);
          await cleanup.complete(removed.pathname);
        } catch {
          await cleanup.fail(removed.pathname, "blob_delete_failed");
        }
        return true;
      }
    },
    idempotency: {
      execute: executeIdempotently
    },
    tasks: {
      async list(ownerId, input) {
        assertOwner(ownerId);
        const startDate = input.startDate ?? context.today;
        const cursor = readPlannerListCursor(input.cursor, {
          startDate,
          days: input.days
        });
        const page = await activeRepositories.taskRepository.getPlannerRangePage(ownerId, {
          startDate,
          days: input.days,
          limit: input.limit,
          ...(cursor ? { cursor } : {})
        });
        const taskIds = page.tasks.map(({ id }) => id);
        await cacheChecklistParents(page.tasks);
        const [
          labelRows,
          checklistProgressRows,
          recurrenceStatusRows,
          reminderRows,
          attachmentPreviewRows
        ] = await Promise.all([
          activeRepositories.taskLabelRepository.listForTasks(ownerId, taskIds),
          activeRepositories.taskChecklistRepository.listProgressForTasks(ownerId, taskIds),
          activeRepositories.taskRecurrenceRepository.getStatusesByTasks(ownerId, taskIds),
          activeRepositories.taskReminderRepository.listForTasks(ownerId, taskIds),
          activeRepositories.taskAttachmentRepository.listPreviewsForTasks(ownerId, taskIds)
        ]);
        for (const preview of attachmentPreviewRows) {
          attachmentPreviews.set(preview.taskId, preview);
        }
        const labelsByTask = new Map<string, { id: string; name: string }[]>();
        for (const { taskId, label } of labelRows) {
          const labels = labelsByTask.get(taskId) ?? [];
          labels.push({ id: label.id, name: label.name });
          labelsByTask.set(taskId, labels);
        }
        const checklistProgressByTask = new Map(
          checklistProgressRows.map(({ taskId, completed, total }) => [
            taskId,
            { completed, total }
          ])
        );
        const plannedMinutesByTask = new Map(
          checklistProgressRows.map(({ taskId, plannedMinutes }) => [taskId, plannedMinutes])
        );
        for (const taskId of taskIds) {
          checklistPlannedMinutes.set(taskId, plannedMinutesByTask.get(taskId) ?? null);
        }
        const recurrenceStatusByTask = new Map(
          recurrenceStatusRows.map(({ taskId, status }) => [taskId, status])
        );
        const reminderByTask = new Map(
          reminderRows.flatMap((reminder) =>
            reminder.status === "scheduled" || reminder.status === "suspended"
              ? [
                  [
                    reminder.taskId,
                    {
                      localDate: reminder.localDate,
                      localTime: reminder.localTime,
                      timezone: reminder.timezone,
                      status: reminder.status
                    }
                  ] as const
                ]
              : []
          )
        );
        return {
          tasks: page.tasks.map((task) => ({
            ...cacheTask(task),
            checklistProgress: checklistProgressByTask.get(task.id) ?? null,
            labels: labelsByTask.get(task.id) ?? [],
            recurrenceStatus: recurrenceStatusByTask.get(task.id) ?? null,
            reminder: reminderByTask.get(task.id) ?? null
          })),
          nextCursor:
            page.nextCursor === null
              ? null
              : encodePlannerListCursor({
                  startDate,
                  days: input.days,
                  ...page.nextCursor
                })
        };
      },
      async query(ownerId, input) {
        assertOwner(ownerId);
        const { localToday: _localToday, ...query } = input;
        const page = await queryTaskLibrary(
          {
            ...context,
            taskRepository: activeRepositories.taskRepository,
            taskListRepository: activeRepositories.taskListRepository,
            taskChecklistRepository: activeRepositories.taskChecklistRepository,
            taskLabelRepository: activeRepositories.taskLabelRepository
          },
          query as TaskLibraryQuery
        );
        const previewRows = await activeRepositories.taskAttachmentRepository.listPreviewsForTasks(
          ownerId,
          page.tasks.map(({ id }) => id)
        );
        await cacheChecklistParents(page.tasks);
        for (const preview of previewRows) attachmentPreviews.set(preview.taskId, preview);
        return {
          tasks: page.tasks.map((task) => {
            const progress = page.checklistProgressByTask[task.id];
            checklistPlannedMinutes.set(task.id, progress ? progress.plannedMinutes : null);
            return {
              ...cacheTask(task),
              checklistProgress: progress
                ? { completed: progress.completed, total: progress.total }
                : null,
              labels: page.labelsByTask[task.id] ?? [],
              recurrenceStatus: page.recurrenceStatusByTask[task.id] ?? null,
              reminder: page.reminderByTask[task.id] ?? null
            };
          }),
          nextCursor: page.nextCursor,
          total: page.total
        };
      },
      async get(ownerId, taskId) {
        assertOwner(ownerId);
        const task = await activeRepositories.taskRepository.getByIdIncludingTrash(ownerId, taskId);
        if (!task) throw new TaskNotFoundError(taskId);
        await cacheChecklistParents([task]);
        const [previewRows, progressRows] = await Promise.all([
          activeRepositories.taskAttachmentRepository.listPreviewsForTasks(ownerId, [taskId]),
          activeRepositories.taskChecklistRepository.listProgressForTasks(ownerId, [taskId])
        ]);
        const [preview] = previewRows;
        const [progress] = progressRows;
        if (preview) attachmentPreviews.set(taskId, preview);
        checklistPlannedMinutes.set(taskId, progress ? progress.plannedMinutes : null);
        return cacheTask(task);
      },
      async listRecentDurationExamples(ownerId, limit) {
        assertOwner(ownerId);
        return activeRepositories.taskRepository.listRecentDurationExamples(ownerId, limit);
      },
      async create(ownerId, input) {
        assertOwner(ownerId);
        const placement = nativePlacement(input.placement);
        const task = await activeRepositories.taskRepository.createWithTaskSystemMetadata(ownerId, {
          ...(input.taskId ? { id: input.taskId } : {}),
          title: input.title,
          notes: input.notes,
          plannedMinutes: input.plannedMinutes,
          priority: input.priority,
          ...placement,
          listId: input.organization.kind === "list" ? input.organization.listId : null,
          dueDate: input.due?.date ?? null,
          dueTime: input.due?.time ?? null
        });
        return cacheTask(task);
      },
      async update(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        const task = await activeRepositories.taskRepository.update(
          ownerId,
          input.taskId,
          input.changes,
          { expectedVersion: input.expectedVersion }
        );
        if (input.changes.title !== undefined) {
          await synchronizeLinkedChecklistItem(ownerId, input.taskId, {
            title: input.changes.title
          });
        }
        return cacheTask(task);
      },
      async unlinkCalendarOrigin(ownerId, input) {
        assertOwner(ownerId);
        return cacheTask(
          await activeRepositories.taskRepository.unlinkCalendarOrigin(ownerId, input.taskId, {
            expectedVersion: input.expectedVersion
          })
        );
      },
      async setCompleted(ownerId, input) {
        assertOwner(ownerId);
        if (!input.completed) {
          const reopened = await reopenCompletedRecurringOccurrence(
            ownerId,
            { taskId: input.taskId, expectedTaskVersion: input.expectedVersion },
            {
              getRepositories: () => recurrenceRepositories(activeRepositories),
              repositoriesFor: (database) =>
                recurrenceRepositories(context.repositoriesFor(database))
            }
          );
          if (reopened) return cacheTask(reopened);
        }
        await rejectRecurrenceLifecycleBypass(input.taskId);
        const task = await activeRepositories.taskRepository.setCompletion(
          ownerId,
          input.taskId,
          input.completed,
          new Date(),
          { expectedVersion: input.expectedVersion },
          input.completed
            ? async (database) => {
                await cancelTaskLifecycleReminder(
                  context.repositoriesFor(database).taskReminderRepository,
                  ownerId,
                  input.taskId,
                  "task_completed"
                );
              }
            : undefined
        );
        await synchronizeLinkedChecklistItem(ownerId, input.taskId, {
          completed: input.completed
        });
        return cacheTask(task);
      },
      async move(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        return cacheTask(
          await activeRepositories.taskRepository.move(
            ownerId,
            input.taskId,
            nativePlacement(input.placement),
            { expectedVersion: input.expectedVersion },
            async (database, task) => {
              await reschedulePlannedStartRelativeReminder(
                context.repositoriesFor(database).taskReminderRepository,
                ownerId,
                task,
                context.now
              );
            }
          )
        );
      },
      async reorder(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation(input.lists.flatMap(({ taskIds }) => taskIds));
        const tasks = await activeRepositories.taskRepository.reorder(
          ownerId,
          {
            lists: input.lists.map(({ placement, taskIds }) => ({
              ...nativePlacement(placement),
              taskIds
            }))
          },
          { expectedVersions: input.expectedVersions },
          async (database, updatedTasks) => {
            const reminderRepository = context.repositoriesFor(database).taskReminderRepository;
            for (const task of updatedTasks) {
              await reschedulePlannedStartRelativeReminder(
                reminderRepository,
                ownerId,
                task,
                context.now
              );
            }
          }
        );
        return tasks.map(cacheTask);
      },
      async assignOrganization(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation(input.taskIds);
        const linkedChildren =
          await activeRepositories.taskChecklistRepository.getParentsForLinkedTasks(
            ownerId,
            input.taskIds
          );
        if (linkedChildren.length > 0) {
          throw new ApplicationError(
            "CONFLICT",
            "A checklist task inherits its parent List and cannot move independently."
          );
        }
        const listId = input.organization.kind === "list" ? input.organization.listId : null;
        if (listId !== null) {
          const list = await activeRepositories.taskListRepository.getById(ownerId, listId);
          if (!list) throw new TaskListNotFoundError(listId);
          // ADR 0055: a List archived elsewhere is a conflict on `listId`, whatever version the
          // caller last read; only a List that no longer exists is missing.
          if (list.archivedAt !== null) {
            throw new TaskListConflictError("The target List is archived.");
          }
          if (list.version !== input.expectedListVersion) {
            throw new TaskListConflictError(
              "The target List version did not match the current version."
            );
          }
        }
        const tasks = await activeRepositories.taskListRepository.assignTasks(
          ownerId,
          { taskIds: input.taskIds, listId },
          { expectedVersions: input.expectedVersions }
        );
        for (const parentTask of tasks) {
          const checklist = await activeRepositories.taskChecklistRepository.listForTask(
            ownerId,
            parentTask.id
          );
          const childIds = checklist.flatMap(({ linkedTaskId }) =>
            linkedTaskId === null ? [] : [linkedTaskId]
          );
          if (childIds.length === 0) continue;
          const children = await Promise.all(
            childIds.map((taskId) => activeRepositories.taskRepository.getById(ownerId, taskId))
          );
          const activeChildren = children.filter((task): task is TaskView => task !== null);
          if (activeChildren.length > 0) {
            await activeRepositories.taskListRepository.assignTasks(
              ownerId,
              { taskIds: activeChildren.map(({ id }) => id), listId },
              {
                expectedVersions: Object.fromEntries(
                  activeChildren.map(({ id, version }) => [id, version])
                )
              }
            );
          }
        }
        return tasks.map(cacheTask);
      },
      async reorderOrganization(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation(input.taskIds);
        const tasks = await activeRepositories.taskListRepository.reorderTasks(
          ownerId,
          {
            listId: input.organization.kind === "list" ? input.organization.listId : null,
            taskIds: input.taskIds
          },
          { expectedVersions: input.expectedVersions }
        );
        return tasks.map(cacheTask);
      },
      async setDue(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        return cacheTask(
          await activeRepositories.taskRepository.setDue(
            ownerId,
            input.taskId,
            { dueDate: input.due.date, dueTime: input.due.time },
            { expectedVersion: input.expectedVersion },
            async (database, task) => {
              const scoped = context.repositoriesFor(database);
              await rescheduleDueRelativeReminder(
                scoped.taskReminderRepository,
                ownerId,
                task,
                context.now
              );
            }
          )
        );
      },
      async clearDue(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        return cacheTask(
          await activeRepositories.taskRepository.clearDue(
            ownerId,
            input.taskId,
            {
              expectedVersion: input.expectedVersion
            },
            async (database) => {
              const scoped = context.repositoriesFor(database);
              await cancelDueRelativeReminder(scoped.taskReminderRepository, ownerId, input.taskId);
            }
          )
        );
      },
      async getTimeline(ownerId, input) {
        assertOwner(ownerId);
        const timelineTasks = await activeRepositories.taskRepository.getPlannerRange(ownerId, {
          startDate: input.date,
          days: 1
        });
        return {
          date: input.date,
          entries: timelineTasks
            .filter((task) => task.plannedDate === input.date)
            .map((task) => ({
              taskId: task.id,
              taskVersion: task.version,
              plannedDate: input.date,
              plannedStartMinutes: task.plannedStartMinutes,
              plannedMinutes: task.plannedMinutes,
              dueTime: task.dueTime
            }))
        };
      },
      async setTimeline(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        const current = await activeRepositories.taskRepository.getById(ownerId, input.taskId);
        if (!current?.plannedDate) {
          throw new ApplicationError("CONFLICT", "A task must be planned for a day first.");
        }
        const task = await activeRepositories.taskRepository.update(
          ownerId,
          input.taskId,
          { plannedStartMinutes: input.plannedStartMinutes },
          { expectedVersion: input.expectedVersion },
          async (database, updatedTask) => {
            await reschedulePlannedStartRelativeReminder(
              context.repositoriesFor(database).taskReminderRepository,
              ownerId,
              updatedTask,
              context.now
            );
          }
        );
        cacheTask(task);
        return {
          entry: {
            taskId: task.id,
            taskVersion: task.version,
            plannedDate: task.plannedDate!,
            plannedStartMinutes: task.plannedStartMinutes ?? null,
            plannedMinutes: task.plannedMinutes,
            dueTime: task.dueTime
          }
        };
      },
      async correctCompletedTimeline(ownerId, input) {
        assertOwner(ownerId);
        const task = await activeRepositories.taskRepository.correctCompletedTimeline(
          ownerId,
          input.taskId,
          {
            plannedStartMinutes: input.plannedStartMinutes,
            plannedMinutes: input.plannedMinutes,
            completedAt: input.completedAt
          },
          { expectedVersion: input.expectedVersion }
        );
        return cacheTask(task);
      },
      async trash(ownerId, input) {
        assertOwner(ownerId);
        await rejectRecurrenceLifecycleBypass(input.taskId);
        const task = await activeRepositories.taskRepository.trash(
          ownerId,
          input.taskId,
          {
            expectedVersion: input.expectedVersion
          },
          async (database) => {
            await cancelTaskLifecycleReminder(
              context.repositoriesFor(database).taskReminderRepository,
              ownerId,
              input.taskId,
              "task_trashed"
            );
          }
        );
        return cacheTask(task);
      },
      async restore(ownerId, input) {
        assertOwner(ownerId);
        await rejectClosedRecurrenceMutation([input.taskId]);
        return cacheTask(
          await activeRepositories.taskRepository.restore(ownerId, input.taskId, {
            expectedVersion: input.expectedVersion
          })
        );
      },
      async delete(ownerId, input) {
        assertOwner(ownerId);
        await activeRepositories.taskRepository.permanentlyDelete(ownerId, input.taskId, {
          expectedVersion: input.expectedVersion
        });
        return true;
      }
    },
    lists: {
      async list(ownerId, input) {
        assertOwner(ownerId);
        const [lists, customIconListIds] = await Promise.all([
          activeRepositories.taskListRepository.list(ownerId, { archived: input.archived }),
          activeRepositories.taskListRepository.listCustomIconListIds(ownerId)
        ]);
        const withCustomIcon = new Set(customIconListIds);
        for (const list of lists) customIconByList.set(list.id, withCustomIcon.has(list.id));
        return lists.map(cacheList);
      },
      async create(ownerId, input) {
        assertOwner(ownerId);
        if (input.listId !== undefined) {
          if (input.restoreMutationId === undefined) {
            throw new TaskConflictError("The List restore proof was invalid.");
          }
          await requireListRestoreProof(ownerId, input.listId, input.restoreMutationId);
        }
        return cacheList(
          await activeRepositories.taskListRepository.create(ownerId, {
            id: input.listId,
            name: input.name,
            ...(input.icon !== undefined ? { icon: input.icon } : {}),
            ...(input.colorToken !== undefined ? { colorToken: input.colorToken } : {}),
            ...(input.parentListId !== undefined ? { parentListId: input.parentListId } : {}),
            sortKey: input.sortKey
          })
        );
      },
      async update(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await activeRepositories.taskListRepository.rename(
            ownerId,
            input.listId,
            {
              name: input.name,
              ...(input.icon !== undefined ? { icon: input.icon } : {}),
              ...(input.colorToken !== undefined ? { colorToken: input.colorToken } : {}),
              ...(input.parentListId !== undefined ? { parentListId: input.parentListId } : {})
            },
            { expectedVersion: input.expectedVersion }
          )
        );
      },
      async archive(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await activeRepositories.taskListRepository.archive(ownerId, input.listId, {
            expectedVersion: input.expectedVersion
          })
        );
      },
      async restore(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await activeRepositories.taskListRepository.restore(ownerId, input.listId, {
            expectedVersion: input.expectedVersion
          })
        );
      },
      async reorder(ownerId, input) {
        assertOwner(ownerId);
        return (
          await activeRepositories.taskListRepository.reorder(
            ownerId,
            { listIds: input.listIds, parentByListId: input.parentByListId },
            { expectedVersions: input.expectedVersions }
          )
        ).map(cacheList);
      },
      async createWithId(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await withCatalogConflicts(() =>
            activeRepositories.taskListRepository.createWithId(ownerId, {
              id: input.listId,
              name: input.name,
              icon: input.icon,
              colorToken: input.colorToken,
              parentListId: input.parentListId
            })
          )
        );
      },
      async updateFields(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await withCatalogConflicts(() =>
            activeRepositories.taskListRepository.updateFields(ownerId, input.listId, {
              values: input.values,
              ...(input.expected ? { expected: input.expected } : {})
            })
          )
        );
      },
      async move(ownerId, input) {
        assertOwner(ownerId);
        return cacheList(
          await withCatalogConflicts(() =>
            activeRepositories.taskListRepository.move(ownerId, input.listId, {
              parentListId: input.parentListId,
              afterId: input.afterId,
              beforeId: input.beforeId
            })
          )
        );
      },
      async remove(ownerId, input) {
        assertOwner(ownerId);
        const list = await activeRepositories.taskListRepository.getById(ownerId, input.listId);
        if (!list) throw new TaskListNotFoundError(input.listId);
        if (list.version !== input.expectedVersion) {
          throw new TaskListConflictError("The List version did not match the current version.");
        }
        const activeTasks = await activeRepositories.taskListRepository.getTasks(
          ownerId,
          input.listId
        );
        const trashedTasks = await loadTrashTaskScope(activeRepositories.taskRepository, ownerId, {
          listId: input.listId
        });
        assertExactCurrentVersions([...activeTasks, ...trashedTasks], input.expectedTaskVersions);
        const result = await activeRepositories.taskListRepository.remove(ownerId, input.listId, {
          expectedVersion: input.expectedVersion,
          unassignTasks: input.unassignTasks
        });
        return {
          listId: input.listId,
          removed: true,
          version: input.expectedVersion,
          unassignedTaskCount: result.unassignedTaskCount
        };
      }
    },
    clock: authority?.clock ?? (() => new Date(`${context.today}T12:00:00.000Z`))
  };

  const application = createTaskApplication(ports);
  const principal = createBrowserPrincipal(context.ownerId);

  return {
    application,
    principal,
    serializeTask(task) {
      const native = taskViews.get(task.id);
      if (!native) {
        throw new TaskConflictError("The authoritative task payload was unavailable.");
      }
      const plannedDate = task.placement.kind === "planned_day" ? task.placement.date : null;
      const backlogWeekStart =
        task.placement.kind === "weekly_backlog" ? task.placement.weekStart : null;
      const completedAt = task.lifecycle.state === "active" ? null : task.lifecycle.completedAt;
      return {
        id: task.id,
        ...(checklistParents.has(task.id) ? { parentTaskId: checklistParents.get(task.id)! } : {}),
        title: task.title,
        notes: task.notes,
        plannedMinutes: task.plannedMinutes,
        plannedStartMinutes: native.plannedStartMinutes ?? null,
        priority: task.priority,
        plannedDate,
        backlogWeekStart,
        completedAt,
        rolloverCount: task.rolloverCount,
        sortKey: native.sortKey,
        version: task.version,
        listId: task.organization.kind === "list" ? task.organization.listId : null,
        organizationSortKey: native.organizationSortKey,
        dueDate: task.due?.date ?? null,
        dueTime: task.due?.time ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        ...("checklistProgress" in task ? { checklistProgress: task.checklistProgress } : {}),
        ...(checklistPlannedMinutes.has(task.id)
          ? { checklistPlannedMinutes: checklistPlannedMinutes.get(task.id) ?? null }
          : {}),
        ...("labels" in task ? { labels: task.labels } : {}),
        ...("recurrenceStatus" in task ? { recurrenceStatus: task.recurrenceStatus } : {}),
        ...("reminder" in task ? { reminder: task.reminder } : {}),
        attachmentPreview: attachmentPreviews.get(task.id) ?? null,
        origin:
          native.integrationSourceOrigin ??
          native.externalWorkOrigin ??
          (native.originKind === "google_calendar"
            ? { kind: "google_calendar", externalHref: native.originUrl }
            : null),
        ...(task.lifecycle.state === "trashed" ? { deletedAt: task.lifecycle.trashedAt } : {})
      };
    },
    serializeList(list) {
      const native = taskLists.get(list.id);
      if (!native) {
        throw new TaskListConflictError("The authoritative List payload was unavailable.");
      }
      return {
        id: list.id,
        name: list.name,
        icon: list.icon,
        colorToken: list.colorToken,
        parentListId: list.parentListId,
        sortKey: native.sortKey,
        archivedAt: list.archivedAt,
        version: list.version,
        createdAt: list.createdAt,
        updatedAt: list.updatedAt,
        ...(customIconByList.has(list.id)
          ? { hasCustomIcon: customIconByList.get(list.id) === true }
          : {})
      };
    }
  };
}

export async function getReadableBrowserTaskApplication(
  requestHeaders: Headers
): Promise<BrowserTaskApplication> {
  const context = await getReadableTaskSystemContext(requestHeaders);
  return createBrowserTaskApplication(context, {
    profiles: createDatabaseProfileAuthority(context.ownerId)
  });
}

export async function prepareBrowserTaskApplicationMutation(
  request: Request
): Promise<BrowserTaskApplication> {
  const context = await prepareTaskSystemMutation(request);
  return createBrowserTaskApplication(context, {
    profiles: createDatabaseProfileAuthority(context.ownerId)
  });
}
