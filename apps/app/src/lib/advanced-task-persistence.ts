import { createHash, randomUUID } from "node:crypto";

import {
  ApplicationError,
  catalogConflictError,
  taskAdvancedChecklists,
  taskAdvancedImports,
  taskAdvancedLabelsAndSavedViews,
  taskAdvancedRecurrence,
  taskAdvancedReminders,
  taskAdvancedStatuses,
  taskAdvancedWorkSessions,
  taskAdvancedShared,
  type AdvancedTaskApplicationPort,
  type AdvancedTaskVersionObserver,
  type TaskWorkSessionActor,
  type AdvancedTaskMutationCapabilityId
} from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  allocateOwnerTaskRevision,
  createTaskChecklistRepository,
  createTaskImportRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  createTaskSavedViewRepository,
  createTaskStatusRepository,
  createTaskWorkSessionRepository,
  positionKeyFromLegacySortKey,
  recordOwnerTaskChanges,
  taskChecklistItems,
  taskDue,
  taskLabelAssignments,
  taskOrganization,
  taskReminders,
  tasks,
  TaskConflictError,
  TaskLabelAlreadyExistsError,
  TaskLabelFieldConflictError,
  TaskLabelLimitError,
  TaskSavedViewAlreadyExistsError,
  TaskSavedViewFieldConflictError,
  TaskSavedViewLimitError,
  TaskSavedViewReferenceMissingError,
  TaskLabelScopeError,
  TaskListNotFoundError,
  TaskNotFoundError,
  type Task,
  type TaskImportBatchView,
  type TaskLabel,
  type AdvancedMutationResult,
  type TaskRecurrenceSeriesView,
  type TaskReminder,
  type TaskRepositoryDatabase,
  type TaskSavedView,
  type TaskView
} from "@uredan/db";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import {
  addChecklistItems,
  checklistAddViolation,
  checklistChildFields,
  checklistChildListId,
  checklistItemTitle,
  CHECKLIST_RULE_MESSAGES,
  checklistRestoreApplied,
  checklistRestoreChildChanged,
  checklistRestoreViolation,
  groupChecklistItems,
  groupParentPosition,
  groupSourceChanges,
  groupSourceViolation,
  legacySortKeyOf,
  newChecklistAdditions,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  splitCreatedPosition,
  splitCreatedStartMinutes,
  splitSourceViolation,
  type ChecklistPosition,
  type ChecklistRuleItem,
  type ChecklistRuleViolation
} from "./checklist-rules";
import { createTaskReminderRepository, signalReminderSchedule } from "./reminder-wakeup";

export type AdvancedRepositories = {
  checklists: ReturnType<typeof createTaskChecklistRepository>;
  imports: ReturnType<typeof createTaskImportRepository>;
  labels: ReturnType<typeof createTaskLabelRepository>;
  lists: ReturnType<typeof createTaskListRepository>;
  recurrence: ReturnType<typeof createTaskRecurrenceRepository>;
  reminders: ReturnType<typeof createTaskReminderRepository>;
  savedViews: ReturnType<typeof createTaskSavedViewRepository>;
  statuses: ReturnType<typeof createTaskStatusRepository>;
  workSessions: ReturnType<typeof createTaskWorkSessionRepository>;
  tasks: ReturnType<typeof createTaskRepository>;
};

export function createAdvancedRepositories(
  database?: TaskRepositoryDatabase
): AdvancedRepositories {
  return {
    checklists: database
      ? createTaskChecklistRepository(database)
      : createTaskChecklistRepository(),
    imports: database ? createTaskImportRepository(database) : createTaskImportRepository(),
    labels: database ? createTaskLabelRepository(database) : createTaskLabelRepository(),
    lists: database ? createTaskListRepository(database) : createTaskListRepository(),
    recurrence: database
      ? createTaskRecurrenceRepository(database)
      : createTaskRecurrenceRepository(),
    reminders: database ? createTaskReminderRepository(database) : createTaskReminderRepository(),
    savedViews: database
      ? createTaskSavedViewRepository(database)
      : createTaskSavedViewRepository(),
    statuses: database ? createTaskStatusRepository(database) : createTaskStatusRepository(),
    workSessions: database
      ? createTaskWorkSessionRepository(database)
      : createTaskWorkSessionRepository(),
    tasks: database ? createTaskRepository(database) : createTaskRepository()
  };
}

export async function reopenCompletedRecurringOccurrence(
  ownerId: string,
  input: { taskId: string; expectedTaskVersion: number },
  options: {
    repositories?: AdvancedRepositories;
    getRepositories?: () => AdvancedRepositories;
    repositoriesFor?: (database: TaskRepositoryDatabase) => AdvancedRepositories;
  } = {}
): Promise<TaskView | null> {
  const repositories = () =>
    options.getRepositories?.() ?? options.repositories ?? createAdvancedRepositories();
  const occurrence = await repositories().recurrence.getOccurrenceByTask(ownerId, input.taskId);
  if (!occurrence || occurrence.status === "detached") return null;
  if (occurrence.status !== "completed") {
    throw new ApplicationError(
      "CONFLICT",
      "Only a completed recurring occurrence can be reopened."
    );
  }
  const series = await repositories().recurrence.getById(ownerId, occurrence.seriesId);
  if (!series?.currentOccurrence) {
    throw new ApplicationError(
      "CONFLICT",
      "The following occurrence is no longer available for this reopen."
    );
  }

  const port = createAdvancedTaskPersistencePort(options);
  await port.applyRecurrence(ownerId, {
    seriesId: series.id,
    command: {
      kind: "reopen_completed",
      expectedVersion: series.version,
      idempotencyKey: randomUUID(),
      previousOccurrence: {
        id: occurrence.taskId,
        sequence: occurrence.sequence,
        anchorDate: occurrence.anchorDate
      },
      generatedOccurrenceId: series.currentOccurrence.taskId,
      expectedOccurrenceVersion: input.expectedTaskVersion
    }
  });

  const reopened = await repositories().tasks.getById(ownerId, input.taskId);
  if (!reopened) {
    throw new ApplicationError("CONFLICT", "The reopened occurrence is no longer available.");
  }
  return reopened;
}

export function canonicalWorkSession(
  session: Awaited<ReturnType<AdvancedRepositories["workSessions"]["listForTask"]>>[number]
): taskAdvancedWorkSessions.TaskWorkSession {
  return taskAdvancedWorkSessions.taskWorkSessionSchema.parse({
    id: session.id,
    taskId: session.taskId,
    provider: session.provider,
    clientName: session.clientName,
    role: session.role,
    status: session.status,
    referenceId: session.referenceId,
    referenceUrl: session.referenceUrl,
    version: session.version,
    startedAt: session.startedAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    finishedAt: session.finishedAt?.toISOString() ?? null
  });
}

const digestPort = {
  digest(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }
};

const GENERATED_RECURRENCE_TASK_INITIAL_VERSION = 1;

function recurrenceCompletionContext(
  series: TaskRecurrenceSeriesView,
  task: TaskView,
  localToday: string
): taskAdvancedRecurrence.RecurrenceTransitionContext {
  const currentTaskAnchorDate =
    series.anchorKind === "planned_date" ? task.plannedDate : task.dueDate;
  const storedAnchorDate = series.currentOccurrence?.anchorDate ?? null;
  const rebaseFromCurrentTaskAnchor =
    currentTaskAnchorDate !== null &&
    (series.anchorKind === "due_date"
      ? currentTaskAnchorDate !== storedAnchorDate
      : task.rolloverCount > 0
        ? currentTaskAnchorDate !== localToday
        : currentTaskAnchorDate !== storedAnchorDate);

  return {
    currentTaskAnchorDate,
    rebaseFromCurrentTaskAnchor,
    exceptionDates: series.exceptionDates
  };
}

function recurrenceUndoGeneratedOccurrenceConflict(
  seriesId: string,
  occurrenceId: string
): ApplicationError {
  return new ApplicationError(
    "CONFLICT",
    "Undo is no longer available because the generated occurrence changed.",
    {
      conflictKind: "recurrence_undo_generated_occurrence_changed",
      seriesId,
      occurrenceId
    }
  );
}

function generatedOccurrenceIsUntouched(
  series: TaskRecurrenceSeriesView,
  task: TaskView,
  reminder: TaskReminder | null
): boolean {
  const occurrence = series.currentOccurrence;
  if (!occurrence || occurrence.taskId !== task.id) return false;

  const expectedListId =
    series.template.organization.kind === "list" ? series.template.organization.listId : null;
  const taskMatches =
    task.version === GENERATED_RECURRENCE_TASK_INITIAL_VERSION &&
    task.title === series.template.title &&
    task.notes === series.template.notes &&
    task.plannedMinutes === series.template.plannedMinutes &&
    task.plannedStartMinutes === (series.template.plannedStartMinutes ?? null) &&
    task.priority === series.template.priority &&
    task.listId === expectedListId &&
    task.sortKey === 1024 &&
    task.organizationSortKey === 1024 &&
    task.plannedDate === (series.anchorKind === "planned_date" ? occurrence.anchorDate : null) &&
    task.backlogWeekStart === null &&
    task.dueDate === (series.anchorKind === "due_date" ? occurrence.anchorDate : null) &&
    task.dueTime === null &&
    task.completedAt === null &&
    task.rolloverCount === 0;
  if (!taskMatches) return false;

  const reminderTemplate = series.template.reminder;
  if (!reminderTemplate) return reminder === null;
  const expectedExpiredAtCreation =
    reminder !== null && reminder.resolvedAt.getTime() <= reminder.createdAt.getTime();
  return (
    reminder !== null &&
    reminder.taskId === task.id &&
    reminder.version === 1 &&
    reminder.localDate ===
      taskAdvancedShared.addDateOnlyDays(
        occurrence.anchorDate,
        reminderTemplate.dayOffsetFromAnchor
      ) &&
    reminder.localTime === reminderTemplate.localTime &&
    reminder.timezone === series.timezone &&
    reminder.status === (expectedExpiredAtCreation ? "cancelled" : "scheduled") &&
    reminder.deliveredAt === null &&
    reminder.suspensionReason === null &&
    reminder.cancellationReason === (expectedExpiredAtCreation ? "expired" : null) &&
    reminder.deliveryClaimedAt === null &&
    reminder.deliveryClaimToken === null &&
    reminder.deliveryAttempts === 0 &&
    reminder.nextDeliveryAttemptAt === null
  );
}

/**
 * The trailing repository arguments that report committed task versions to a command's
 * observer (ADR 0057 A.3): none without an observer, so the repository call is unchanged.
 */
function reportTaskVersion(
  taskId: string,
  observe: AdvancedTaskVersionObserver | undefined
): [] | [{ onTaskVersion: (taskVersion: number) => void }] {
  return observe ? [{ onTaskVersion: (taskVersion) => observe({ [taskId]: taskVersion }) }] : [];
}

function reportTaskVersions(
  observe: AdvancedTaskVersionObserver | undefined
): [] | [AdvancedTaskVersionObserver] {
  return observe ? [observe] : [];
}

/**
 * Runs an ADR 0055 label write (`labels.apply_v2`, `list_labels.apply_v2`), reporting a label
 * repository conflict as a typed catalog conflict, so MCP clients and the sync adapter learn
 * which fields or references conflicted. A label missing for the owner, or outside the scope the
 * command names, is `NOT_FOUND`.
 */
async function withLabelCatalogConflicts<Result>(write: () => Promise<Result>): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof TaskLabelAlreadyExistsError) {
      throw catalogConflictError({ reason: "already-exists" }, error.message);
    }
    if (error instanceof TaskLabelFieldConflictError) {
      throw catalogConflictError(
        { reason: "changed-field", fields: [...error.fields] },
        error.message
      );
    }
    if (error instanceof TaskLabelScopeError) {
      throw catalogConflictError(
        error.reason === "missing"
          ? { reason: "reference-missing", fields: ["listId"] }
          : { reason: "reference-archived", fields: ["listId"] },
        error.message
      );
    }
    if (error instanceof TaskLabelLimitError) {
      throw catalogConflictError({ reason: "limit-reached" }, error.message);
    }
    if (error instanceof AdvancedEntityNotFoundError) {
      throw new ApplicationError("NOT_FOUND", "The label was not found.");
    }
    if (error instanceof AdvancedEntityConflictError) {
      throw new ApplicationError("CONFLICT", "The label changed. Refresh and try again.");
    }
    throw error;
  }
}

/**
 * Runs an ADR 0055 saved-view write (`saved_views.apply_v2`), reporting a repository conflict as
 * a typed catalog conflict, as `withLabelCatalogConflicts` does for labels. A List or label the
 * definition names that the owner does not have is `reference-missing` on `definition`.
 */
async function withSavedViewCatalogConflicts<Result>(
  write: () => Promise<Result>
): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof TaskSavedViewAlreadyExistsError) {
      throw catalogConflictError({ reason: "already-exists" }, error.message);
    }
    if (error instanceof TaskSavedViewFieldConflictError) {
      throw catalogConflictError(
        { reason: "changed-field", fields: [...error.fields] },
        error.message
      );
    }
    if (error instanceof TaskSavedViewReferenceMissingError) {
      throw catalogConflictError(
        { reason: "reference-missing", fields: ["definition"] },
        error.message
      );
    }
    if (error instanceof TaskSavedViewLimitError) {
      throw catalogConflictError({ reason: "limit-reached" }, error.message);
    }
    if (error instanceof AdvancedEntityNotFoundError) {
      throw new ApplicationError("NOT_FOUND", "The saved view was not found.");
    }
    if (error instanceof AdvancedEntityConflictError) {
      throw new ApplicationError("CONFLICT", "The saved view changed. Refresh and try again.");
    }
    throw error;
  }
}

/** One v2 label command against the owner's labels in `listId`'s scope (global when null). */
async function applyLabelCommandV2(
  repository: ReturnType<typeof createTaskLabelRepository>,
  ownerId: string,
  listId: string | null,
  command: taskAdvancedLabelsAndSavedViews.LabelCommandV2
): Promise<TaskLabel> {
  return withLabelCatalogConflicts(() => {
    switch (command.kind) {
      case "create":
        return repository.createWithId(ownerId, {
          id: command.id,
          listId,
          name: command.name,
          colorToken: command.colorToken,
          icon: command.icon
        });
      case "update":
        return repository.updateFields(
          ownerId,
          command.labelId,
          { values: command.values, ...(command.expected ? { expected: command.expected } : {}) },
          { listId }
        );
      case "move":
        return repository.move(
          ownerId,
          command.labelId,
          { afterId: command.afterId, beforeId: command.beforeId },
          { listId }
        );
    }
  });
}

function requireDomainResult<T>(
  result:
    | Readonly<{ ok: true; value: T }>
    | Readonly<{
        ok: false;
        error: {
          code: string;
          message: string;
          details?: Readonly<Record<string, unknown>>;
        };
      }>
): T {
  if (result.ok) return result.value;
  const code =
    result.error.code === "NOT_FOUND"
      ? "NOT_FOUND"
      : result.error.code === "INVALID_INPUT"
        ? "INVALID_INPUT"
        : result.error.code === "UNAVAILABLE"
          ? "UNAVAILABLE"
          : "CONFLICT";
  throw new ApplicationError(code, result.error.message, result.error.details);
}

function canonicalRecurrence(
  series: TaskRecurrenceSeriesView
): taskAdvancedRecurrence.RecurrenceSeries {
  return taskAdvancedRecurrence.recurrenceSeriesSchema.parse({
    id: series.id,
    version: series.version,
    status: series.status,
    timezone: series.timezone,
    anchorKind: series.anchorKind,
    rule: series.rule,
    template: series.template,
    currentOccurrence: series.currentOccurrence
      ? {
          id: series.currentOccurrence.taskId,
          sequence: series.currentOccurrence.sequence,
          anchorDate: series.currentOccurrence.anchorDate
        }
      : null
  });
}

export function canonicalReminder(reminder: TaskReminder): taskAdvancedReminders.Reminder {
  return taskAdvancedReminders.reminderSchema.parse({
    id: reminder.id,
    taskId: reminder.taskId,
    version: reminder.version,
    localDate: reminder.localDate,
    localTime: reminder.localTime,
    timezone: reminder.timezone,
    schedule:
      reminder.plannedStartOffsetMinutes != null
        ? {
            kind: "relative_to_planned_start",
            minutesBeforeStart: reminder.plannedStartOffsetMinutes
          }
        : reminder.scheduleKind === "relative_to_due"
          ? {
              kind: "relative_to_due",
              minutesBeforeDue: reminder.dueOffsetMinutes
            }
          : { kind: "exact" },
    resolved: {
      instant: reminder.resolvedAt.toISOString(),
      resolution: reminder.resolution
    },
    status: reminder.status,
    deliveryKey: reminder.deliveryKey,
    deliveredAt: reminder.deliveredAt?.toISOString() ?? null,
    suspensionReason: reminder.suspensionReason,
    cancellationReason: reminder.cancellationReason
  });
}

export function persistedReminder(reminder: taskAdvancedReminders.Reminder) {
  return {
    id: reminder.id,
    taskId: reminder.taskId,
    version: reminder.version,
    scheduleVersion: reminder.version,
    localDate: reminder.localDate,
    localTime: reminder.localTime,
    timezone: reminder.timezone,
    scheduleKind:
      reminder.schedule.kind === "relative_to_planned_start" ? "exact" : reminder.schedule.kind,
    dueOffsetMinutes:
      reminder.schedule.kind === "relative_to_due" ? reminder.schedule.minutesBeforeDue : null,
    plannedStartOffsetMinutes:
      reminder.schedule.kind === "relative_to_planned_start"
        ? reminder.schedule.minutesBeforeStart
        : null,
    resolvedAt: new Date(reminder.resolved.instant),
    resolution: reminder.resolved.resolution,
    status: reminder.status,
    deliveryKey: reminder.deliveryKey,
    deliveredAt: reminder.deliveredAt ? new Date(reminder.deliveredAt) : null,
    suspensionReason: reminder.suspensionReason,
    cancellationReason: reminder.cancellationReason
  };
}

export function expirePastScheduledReminder(
  reminder: taskAdvancedReminders.Reminder,
  now: Date
): taskAdvancedReminders.Reminder {
  if (new Date(reminder.resolved.instant).getTime() > now.getTime()) return reminder;
  // The scheduled intermediate state has not been persisted or dispatched.
  // Store one terminal transition at the version allocated by setReminder so
  // repository optimistic-concurrency invariants still advance exactly once.
  return taskAdvancedReminders.reminderSchema.parse({
    ...reminder,
    status: "cancelled",
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: "expired"
  });
}

const CUSTOM_ICON_MAX_BYTES = 131_072;
const CUSTOM_ICON_MAX_EDGE = 512;

/**
 * A stored custom icon is owner-private content served straight back to the browser, so the
 * bytes are decoded and probed before any write: the declared size must match, the payload must
 * round-trip as base64, and the real image must be a static raster of the declared media type.
 */
async function assertValidCustomIcon(icon: {
  contentType: "image/png" | "image/jpeg" | "image/webp";
  contentBase64: string;
  byteSize: number;
}): Promise<void> {
  const bytes = Buffer.from(icon.contentBase64, "base64");
  if (
    bytes.byteLength !== icon.byteSize ||
    bytes.byteLength > CUSTOM_ICON_MAX_BYTES ||
    bytes.toString("base64") !== icon.contentBase64
  ) {
    throw new ApplicationError("INVALID_INPUT", "The custom icon was not valid.");
  }
  let metadata: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    metadata = await sharp(bytes, {
      animated: false,
      limitInputPixels: CUSTOM_ICON_MAX_EDGE * CUSTOM_ICON_MAX_EDGE
    }).metadata();
  } catch {
    throw new ApplicationError("INVALID_INPUT", "Use a valid static PNG, JPEG, or WebP icon.");
  }
  const expectedFormat =
    icon.contentType === "image/png" ? "png" : icon.contentType === "image/jpeg" ? "jpeg" : "webp";
  if (
    metadata.format !== expectedFormat ||
    !metadata.width ||
    !metadata.height ||
    metadata.width > CUSTOM_ICON_MAX_EDGE ||
    metadata.height > CUSTOM_ICON_MAX_EDGE ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new ApplicationError(
      "INVALID_INPUT",
      "Use a static PNG, JPEG, or WebP icon no larger than 512 by 512 pixels."
    );
  }
}

function serializeCustomIcon(icon: {
  contentType: string;
  contentBase64: string;
  byteSize: number;
  updatedAt: Date;
}) {
  return {
    contentType: icon.contentType as "image/png" | "image/jpeg" | "image/webp",
    contentBase64: icon.contentBase64,
    byteSize: icon.byteSize,
    updatedAt: icon.updatedAt.toISOString()
  };
}

function canonicalLabel(
  label: TaskLabel,
  hasCustomIcon?: boolean
): taskAdvancedLabelsAndSavedViews.Label {
  return taskAdvancedLabelsAndSavedViews.labelSchema.parse({
    id: label.id,
    name: label.name,
    normalizedName: label.normalizedName,
    colorToken: label.colorToken,
    icon: label.icon,
    ...(hasCustomIcon === undefined ? {} : { hasCustomIcon }),
    archived: label.archivedAt !== null,
    version: label.version
  });
}

function canonicalListLabel(
  label: TaskLabel,
  hasCustomIcon?: boolean
): taskAdvancedLabelsAndSavedViews.ListLabel {
  if (label.listId === null) {
    throw new ApplicationError("UNAVAILABLE", "The List label could not be resolved.");
  }
  return taskAdvancedLabelsAndSavedViews.listLabelSchema.parse({
    ...canonicalLabel(label, hasCustomIcon),
    listId: label.listId
  });
}

function canonicalStatusCatalog(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["listCatalog"]>>
) {
  return taskAdvancedStatuses.taskStatusCatalogSchema.parse({
    id: value.id,
    listId: value.listId,
    inherited: value.inherited,
    version: value.version,
    privateVersion: value.privateVersion,
    statuses: value.statuses.map((status) => ({
      id: status.id,
      name: status.name,
      normalizedName: status.normalizedName,
      colorToken: status.colorToken,
      category: status.category,
      isDefault: status.isDefault,
      position: status.position
    }))
  });
}

function canonicalStatusCatalogV2(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["listCatalog"]>>
) {
  return taskAdvancedStatuses.taskStatusCatalogV2Schema.parse({
    ...canonicalStatusCatalog(value),
    enabled: value.listId === null ? false : value.enabled,
    assignByDefault: value.listId === null ? false : value.assignByDefault
  });
}

function canonicalStatusCatalogV3(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["listCatalog"]>>
) {
  return taskAdvancedStatuses.taskStatusCatalogV3Schema.parse({
    ...canonicalStatusCatalog(value),
    enabled: value.enabled,
    assignByDefault: value.assignByDefault
  });
}

function canonicalStatusSelection(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["getForTasks"]>>[number]
) {
  if (!value.status) {
    throw new ApplicationError("UNAVAILABLE", "The task does not have an assigned status.");
  }
  return taskAdvancedStatuses.taskStatusSelectionSchema.parse({
    taskId: value.taskId,
    taskVersion: value.taskVersion,
    catalog: canonicalStatusCatalog(value.catalog),
    status: {
      id: value.status.id,
      name: value.status.name,
      normalizedName: value.status.normalizedName,
      colorToken: value.status.colorToken,
      category: value.status.category,
      isDefault: value.status.isDefault,
      position: value.status.position
    }
  });
}

function canonicalStatusSelectionV2(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["getForTasks"]>>[number]
) {
  return taskAdvancedStatuses.taskStatusSelectionV2Schema.parse({
    taskId: value.taskId,
    taskVersion: value.taskVersion,
    catalog: canonicalStatusCatalogV2(value.catalog),
    status: value.status
      ? {
          id: value.status.id,
          name: value.status.name,
          normalizedName: value.status.normalizedName,
          colorToken: value.status.colorToken,
          category: value.status.category,
          isDefault: value.status.isDefault,
          position: value.status.position
        }
      : null
  });
}

function canonicalStatusSelectionV3(
  value: Awaited<ReturnType<AdvancedRepositories["statuses"]["getForTasks"]>>[number]
) {
  return taskAdvancedStatuses.taskStatusSelectionV3Schema.parse({
    taskId: value.taskId,
    taskVersion: value.taskVersion,
    catalog: canonicalStatusCatalogV3(value.catalog),
    status: value.status
      ? {
          id: value.status.id,
          name: value.status.name,
          normalizedName: value.status.normalizedName,
          colorToken: value.status.colorToken,
          category: value.status.category,
          isDefault: value.status.isDefault,
          position: value.status.position
        }
      : null
  });
}

function canonicalChecklist(
  items: readonly { id: string; title: string; completed: boolean; version: number }[]
): taskAdvancedChecklists.ChecklistItem[] {
  return taskAdvancedChecklists.checklistSchema.parse(
    items.map(({ id, title, completed, version }) => ({ id, title, completed, version }))
  );
}

function canonicalChecklistTasks(
  items: readonly {
    id: string;
    linkedTaskId: string | null;
    title: string;
    completed: boolean;
    version: number;
  }[]
): taskAdvancedChecklists.ChecklistTaskItem[] {
  return taskAdvancedChecklists.checklistTasksSchema.parse(
    items.map(({ id, linkedTaskId, title, completed, version }) => ({
      id,
      taskId: linkedTaskId,
      title,
      completed,
      version
    }))
  );
}

/** Refuses a checklist rule violation with the message the server has always used for it. */
function requireChecklistRule(violation: ChecklistRuleViolation | null): void {
  if (violation === null) return;
  throw new ApplicationError("CONFLICT", CHECKLIST_RULE_MESSAGES[violation], {
    details: { rule: violation }
  });
}

/** A task's position facts as the checklist rules read them. */
function checklistPositionOf(task: Task | TaskView): ChecklistPosition {
  return {
    id: task.id,
    positionKey: task.positionKey ?? positionKeyFromLegacySortKey(task.sortKey),
    organizationSortKey: "organizationSortKey" in task ? task.organizationSortKey : task.sortKey
  };
}

/**
 * Stores a position key the rules chose exactly, with the legacy sort key it stands for, as sync
 * placement does. Creating a task derives its key from a numeric sort key, which cannot hold
 * every key between two neighbours.
 *
 * Only for a task this owner transaction just created: the create recorded the task at this
 * revision, and a pull serves its current row, so the adjustment needs no change of its own
 * (`task-change-log-contract.test.ts`, "same-revision adjustments").
 */
async function storeExactPositionKey(
  database: TaskRepositoryDatabase,
  ownerId: string,
  created: Pick<Task, "id" | "positionKey" | "sortKey">,
  positionKey: string
): Promise<void> {
  const sortKey = legacySortKeyOf(positionKey);
  if (created.positionKey === positionKey && created.sortKey === sortKey) return;
  await database
    .update(tasks)
    .set({ positionKey, sortKey })
    .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, created.id)));
}

/** A checklist rule item as the checklist repository stores it. */
function checklistItemRecord({ id, taskId, title, completed, version }: ChecklistRuleItem) {
  return { id, linkedTaskId: taskId, title, completed, version };
}

function placementOf(task: TaskView) {
  return {
    listId: task.listId,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart
  };
}

function canonicalSavedView(view: TaskSavedView): taskAdvancedLabelsAndSavedViews.SavedTaskView {
  return taskAdvancedLabelsAndSavedViews.savedTaskViewSchema.parse({
    id: view.id,
    name: view.name,
    normalizedName: view.normalizedName,
    definition: view.definition,
    archived: view.archivedAt !== null,
    version: view.version
  });
}

function canonicalImportBatch(view: TaskImportBatchView): taskAdvancedImports.ImportBatchState {
  const { batch } = view;
  const committed =
    batch.status === "committed" ||
    batch.status === "rolling_back" ||
    batch.status === "rolled_back"
      ? {
          tasks: view.importedTasks.map(({ taskId, initialVersion }) => ({
            taskId,
            initialVersion
          })),
          createdListIds: view.createdEntities
            .filter(({ entityKind }) => entityKind === "list")
            .map(({ entityId }) => entityId),
          createdLabelIds: view.createdEntities
            .filter(({ entityKind }) => entityKind === "label")
            .map(({ entityId }) => entityId)
        }
      : null;

  return taskAdvancedImports.importBatchStateSchema.parse({
    id: batch.id,
    source: batch.source,
    sourceFingerprint: batch.sourceFingerprint,
    mappingVersion: batch.mappingVersion,
    previewVersion: batch.previewVersion,
    previewFingerprint: batch.previewFingerprint,
    taskCount: batch.taskCount,
    blockingErrorCount: batch.blockingErrorCount,
    status: batch.status,
    commitAttempt:
      batch.commitIdempotencyKey && batch.commitFingerprint
        ? {
            idempotencyKey: batch.commitIdempotencyKey,
            fingerprint: batch.commitFingerprint
          }
        : null,
    committed,
    rollbackAttempt:
      batch.rollbackIdempotencyKey && batch.rollbackFingerprint
        ? {
            idempotencyKey: batch.rollbackIdempotencyKey,
            fingerprint: batch.rollbackFingerprint
          }
        : null
  });
}

type LocalParts = {
  date: string;
  time: string;
  wall: string;
};

const reminderFormatterCache = new Map<string, Intl.DateTimeFormat>();
const reminderResolutionCache = new Map<string, taskAdvancedReminders.ReminderTimeResolution>();
const MAX_REMINDER_FORMATTERS = 64;
const MAX_REMINDER_RESOLUTIONS = 2_048;

function cachedFormatter(timezone: string): Intl.DateTimeFormat {
  const existing = reminderFormatterCache.get(timezone);
  if (existing) return existing;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });
  if (reminderFormatterCache.size >= MAX_REMINDER_FORMATTERS) {
    const oldest = reminderFormatterCache.keys().next().value;
    if (oldest) reminderFormatterCache.delete(oldest);
  }
  reminderFormatterCache.set(timezone, formatter);
  return formatter;
}

function localParts(instant: Date, formatter: Intl.DateTimeFormat): LocalParts {
  const parts = formatter.formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const date = `${values.year}-${values.month}-${values.day}`;
  const time = `${values.hour}:${values.minute}`;
  return { date, time, wall: `${date}T${time}` };
}

function localDateTimeMinusMinutes(
  localDate: string,
  localTime: string,
  minutes: number
): { localDate: string; localTime: string } {
  const [year, month, day] = localDate.split("-").map(Number);
  const [hour, minute] = localTime.split(":").map(Number);
  const adjusted = new Date(Date.UTC(year!, month! - 1, day!, hour!, minute! - minutes));
  return {
    localDate: adjusted.toISOString().slice(0, 10),
    localTime: adjusted.toISOString().slice(11, 16)
  };
}

function localTimeFromPlannedStart(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function recurringReminderTemplate(
  reminder: taskAdvancedReminders.Reminder,
  anchorDate: string
): { dayOffsetFromAnchor: number; localTime: string } | null {
  if (reminder.status !== "scheduled" && reminder.status !== "suspended") return null;
  const anchor = Date.parse(`${anchorDate}T00:00:00.000Z`);
  const reminderDate = Date.parse(`${reminder.localDate}T00:00:00.000Z`);
  const dayOffsetFromAnchor = Math.round((reminderDate - anchor) / 86_400_000);
  if (dayOffsetFromAnchor < -365 || dayOffsetFromAnchor > 365) {
    throw new ApplicationError(
      "INVALID_INPUT",
      "A recurring reminder must stay within one year of its occurrence."
    );
  }
  return { dayOffsetFromAnchor, localTime: reminder.localTime };
}

function rememberResolution(
  key: string,
  resolution: taskAdvancedReminders.ReminderTimeResolution
): taskAdvancedReminders.ReminderTimeResolution {
  if (reminderResolutionCache.size >= MAX_REMINDER_RESOLUTIONS) {
    const oldest = reminderResolutionCache.keys().next().value;
    if (oldest) reminderResolutionCache.delete(oldest);
  }
  reminderResolutionCache.set(key, resolution);
  return resolution;
}

/**
 * Resolve a local wall-clock minute without silently changing DST semantics.
 * Ambiguous minutes choose the earlier instant; gap minutes advance to the
 * first representable wall-clock minute, matching the advanced domain policy.
 */
export function resolveReminderLocalDateTime(input: {
  localDate: string;
  localTime: string;
  timezone: string;
}): taskAdvancedReminders.ReminderTimeResolution {
  const cacheKey = `${input.timezone}\0${input.localDate}T${input.localTime}`;
  const cached = reminderResolutionCache.get(cacheKey);
  if (cached) return cached;
  // Constructing the cached formatter validates the IANA identifier.
  const formatter = cachedFormatter(input.timezone);
  const targetWall = `${input.localDate}T${input.localTime}`;
  const naive = Date.parse(`${targetWall}:00.000Z`);
  const offsets = new Set<number>();

  for (let hours = -48; hours <= 48; hours += 6) {
    const sample = new Date(naive + hours * 60 * 60 * 1000);
    const wall = localParts(sample, formatter);
    const wallAsUtc = Date.parse(`${wall.wall}:00.000Z`);
    offsets.add(wallAsUtc - sample.getTime());
  }

  function candidatesFor(wall: string, wallAsUtc: number): Date[] {
    return [...offsets]
      .map((offset) => new Date(wallAsUtc - offset))
      .filter((candidate) => localParts(candidate, formatter).wall === wall)
      .sort((left, right) => left.getTime() - right.getTime());
  }

  const candidates = candidatesFor(targetWall, naive);
  const uniqueCandidates = candidates.filter(
    (candidate, index) => index === 0 || candidate.getTime() !== candidates[index - 1]!.getTime()
  );

  if (uniqueCandidates.length === 1) {
    return rememberResolution(cacheKey, {
      kind: "exact",
      instant: uniqueCandidates[0]!.toISOString()
    });
  }
  if (uniqueCandidates.length > 1) {
    return rememberResolution(cacheKey, {
      kind: "ambiguous",
      earlierInstant: uniqueCandidates[0]!.toISOString(),
      laterInstant: uniqueCandidates.at(-1)!.toISOString()
    });
  }

  // Walk forward in wall-clock minutes rather than scanning every instant
  // around the transition. Typical DST gaps resolve in at most 60 iterations;
  // the 36-hour bound also covers historical whole-day timezone skips.
  for (let minutes = 1; minutes <= 36 * 60; minutes += 1) {
    const shiftedNaive = naive + minutes * 60_000;
    const shiftedWall = new Date(shiftedNaive).toISOString().slice(0, 16);
    const [firstValidInstant] = candidatesFor(shiftedWall, shiftedNaive);
    if (firstValidInstant) {
      const local = localParts(firstValidInstant, formatter);
      return rememberResolution(cacheKey, {
        kind: "gap",
        firstValidInstant: firstValidInstant.toISOString(),
        adjustedLocalDate: local.date,
        adjustedLocalTime: local.time
      });
    }
  }
  throw new ApplicationError("UNAVAILABLE", "The reminder time could not be resolved.");
}

const reminderTimeZonePort = {
  resolveLocalDateTime: resolveReminderLocalDateTime
};

type DueRelativeReminderRepository = Pick<
  ReturnType<typeof createTaskReminderRepository>,
  "getForTask" | "save"
>;

export async function rescheduleDueRelativeReminder(
  reminderRepository: DueRelativeReminderRepository,
  ownerId: string,
  task: Pick<TaskView, "id" | "dueDate" | "dueTime">,
  now = new Date()
): Promise<void> {
  const current = await reminderRepository.getForTask(ownerId, task.id, {
    forUpdate: true
  });
  if (
    !current ||
    current.scheduleKind !== "relative_to_due" ||
    current.dueOffsetMinutes === null ||
    (current.status !== "scheduled" && current.status !== "suspended")
  ) {
    return;
  }
  if (!task.dueDate || !task.dueTime) {
    const transition = requireDomainResult(
      taskAdvancedReminders.cancelReminder(canonicalReminder(current), {
        expectedVersion: current.version,
        idempotencyKey: `due-removed-${current.id}-v${current.version}`,
        reason: "due_removed"
      })
    );
    await reminderRepository.save(ownerId, persistedReminder(transition.reminder), current.version);
    return;
  }

  const effective = localDateTimeMinusMinutes(task.dueDate, task.dueTime, current.dueOffsetMinutes);
  const scheduled = requireDomainResult(
    taskAdvancedReminders.setReminder(
      canonicalReminder(current),
      {
        reminderId: current.id,
        taskId: current.taskId,
        expectedVersion: current.version,
        idempotencyKey: `due-reschedule-${current.id}-v${current.version}`,
        ...effective,
        timezone: current.timezone,
        schedule: {
          kind: "relative_to_due",
          minutesBeforeDue: current.dueOffsetMinutes
        }
      },
      reminderTimeZonePort
    )
  );
  const next =
    new Date(scheduled.reminder.resolved.instant) <= now
      ? taskAdvancedReminders.reminderSchema.parse({
          ...scheduled.reminder,
          status: "cancelled",
          deliveredAt: null,
          suspensionReason: null,
          cancellationReason: "expired"
        })
      : scheduled.reminder;
  await reminderRepository.save(ownerId, persistedReminder(next), current.version);
}

export async function cancelDueRelativeReminder(
  reminderRepository: DueRelativeReminderRepository,
  ownerId: string,
  taskId: string
): Promise<void> {
  const current = await reminderRepository.getForTask(ownerId, taskId, {
    forUpdate: true
  });
  if (
    !current ||
    current.scheduleKind !== "relative_to_due" ||
    (current.status !== "scheduled" && current.status !== "suspended")
  ) {
    return;
  }
  const transition = requireDomainResult(
    taskAdvancedReminders.cancelReminder(canonicalReminder(current), {
      expectedVersion: current.version,
      idempotencyKey: `due-removed-${current.id}-v${current.version}`,
      reason: "due_removed"
    })
  );
  await reminderRepository.save(ownerId, persistedReminder(transition.reminder), current.version);
}

export async function reschedulePlannedStartRelativeReminder(
  reminderRepository: DueRelativeReminderRepository,
  ownerId: string,
  task: Pick<TaskView, "id" | "plannedDate" | "plannedStartMinutes">,
  now = new Date()
): Promise<void> {
  const current = await reminderRepository.getForTask(ownerId, task.id, {
    forUpdate: true
  });
  if (
    !current ||
    current.plannedStartOffsetMinutes == null ||
    (current.status !== "scheduled" && current.status !== "suspended")
  ) {
    return;
  }
  if (!task.plannedDate || task.plannedStartMinutes === null) {
    const transition = requireDomainResult(
      taskAdvancedReminders.cancelReminder(canonicalReminder(current), {
        expectedVersion: current.version,
        idempotencyKey: `planned-time-removed-${current.id}-v${current.version}`,
        reason: "planned_time_removed"
      })
    );
    await reminderRepository.save(ownerId, persistedReminder(transition.reminder), current.version);
    return;
  }

  const effective = localDateTimeMinusMinutes(
    task.plannedDate,
    localTimeFromPlannedStart(task.plannedStartMinutes),
    current.plannedStartOffsetMinutes
  );
  const scheduled = requireDomainResult(
    taskAdvancedReminders.setReminder(
      canonicalReminder(current),
      {
        reminderId: current.id,
        taskId: current.taskId,
        expectedVersion: current.version,
        idempotencyKey: `planned-time-reschedule-${current.id}-v${current.version}`,
        ...effective,
        timezone: current.timezone,
        schedule: {
          kind: "relative_to_planned_start",
          minutesBeforeStart: current.plannedStartOffsetMinutes
        }
      },
      reminderTimeZonePort
    )
  );
  const next =
    new Date(scheduled.reminder.resolved.instant) <= now
      ? taskAdvancedReminders.reminderSchema.parse({
          ...scheduled.reminder,
          status: "cancelled",
          deliveredAt: null,
          suspensionReason: null,
          cancellationReason: "expired"
        })
      : scheduled.reminder;
  await reminderRepository.save(ownerId, persistedReminder(next), current.version);
}

export async function cancelTaskLifecycleReminder(
  reminderRepository: DueRelativeReminderRepository,
  ownerId: string,
  taskId: string,
  reason: "task_completed" | "task_trashed"
): Promise<void> {
  const current = await reminderRepository.getForTask(ownerId, taskId, {
    forUpdate: true
  });
  if (!current || current.status === "cancelled" || current.status === "delivered") {
    return;
  }
  const transition = requireDomainResult(
    taskAdvancedReminders.cancelReminder(canonicalReminder(current), {
      expectedVersion: current.version,
      idempotencyKey: `task-lifecycle-${current.id}-v${current.version}`,
      reason
    })
  );
  await reminderRepository.save(ownerId, persistedReminder(transition.reminder), current.version);
}

async function applyRecurrenceTemplateToCurrent(
  scoped: AdvancedRepositories,
  ownerId: string,
  series: taskAdvancedRecurrence.RecurrenceSeries,
  effect: Extract<taskAdvancedRecurrence.RecurrenceEffect, { kind: "apply_template_to_current" }>
): Promise<void> {
  let task = await scoped.tasks.getById(ownerId, effect.occurrenceId);
  if (!task) throw new AdvancedEntityNotFoundError("task");
  if (task.version !== effect.expectedOccurrenceVersion) {
    throw new AdvancedEntityConflictError(
      "The current recurring occurrence changed before its scoped edit."
    );
  }

  task = await scoped.tasks.update(
    ownerId,
    task.id,
    {
      title: effect.template.title,
      notes: effect.template.notes,
      plannedMinutes: effect.template.plannedMinutes,
      ...(series.anchorKind === "planned_date"
        ? { plannedStartMinutes: effect.template.plannedStartMinutes ?? null }
        : {}),
      priority: effect.template.priority
    },
    { expectedVersion: task.version }
  );

  const targetListId =
    effect.template.organization.kind === "list" ? effect.template.organization.listId : null;
  if (task.listId !== targetListId) {
    [task] = await scoped.lists.assignTasks(
      ownerId,
      { taskIds: [task.id], listId: targetListId },
      { expectedVersions: { [task.id]: task.version } }
    );
  }

  const assignedLabels = await scoped.labels.setTaskLabels(ownerId, task.id, {
    expectedTaskVersion: task.version,
    labelIds: effect.template.labelIds
  });
  task = (await scoped.tasks.getById(ownerId, task.id))!;
  if (task.version !== assignedLabels.taskVersion) {
    throw new AdvancedEntityConflictError(
      "The current recurring occurrence changed while applying labels."
    );
  }

  const checklist = await scoped.checklists.listForTask(ownerId, task.id);
  const checklistResult = await scoped.checklists.replace(ownerId, task.id, {
    expectedTaskVersion: task.version,
    expectedItemVersions: Object.fromEntries(checklist.map(({ id, version }) => [id, version])),
    items: effect.template.checklistTitles.map((title, index) => {
      const current = checklist[index];
      return current
        ? {
            id: current.id,
            title,
            completed: current.completed,
            version: current.title === title ? current.version : current.version + 1
          }
        : {
            id: randomUUID(),
            title,
            completed: false,
            version: 1
          };
    })
  });
  task = (await scoped.tasks.getById(ownerId, task.id))!;
  if (task.version !== checklistResult.taskVersion) {
    throw new AdvancedEntityConflictError(
      "The current recurring occurrence changed while applying its checklist."
    );
  }

  const reminder = await scoped.reminders.getForTask(ownerId, task.id, {
    forUpdate: true
  });
  if (!effect.template.reminder) {
    if (reminder && reminder.status !== "cancelled") {
      const transition = requireDomainResult(
        taskAdvancedReminders.cancelReminder(canonicalReminder(reminder), {
          expectedVersion: reminder.version,
          idempotencyKey: `recurrence-scope-${series.id}-v${series.version}`,
          reason: "reminder_removed"
        })
      );
      await scoped.reminders.save(
        ownerId,
        persistedReminder(transition.reminder),
        reminder.version
      );
    }
    return;
  }

  const anchorDate = series.currentOccurrence?.anchorDate;
  if (!anchorDate || series.currentOccurrence?.id !== task.id) {
    throw new AdvancedEntityConflictError(
      "The current recurring occurrence changed before its reminder was applied."
    );
  }
  const localDate = taskAdvancedShared.addDateOnlyDays(
    anchorDate,
    effect.template.reminder.dayOffsetFromAnchor
  );
  const transition = requireDomainResult(
    taskAdvancedReminders.setReminder(
      reminder ? canonicalReminder(reminder) : null,
      {
        reminderId: reminder?.id ?? randomUUID(),
        taskId: task.id,
        expectedVersion: reminder?.version ?? null,
        idempotencyKey: `recurrence-scope-${series.id}-v${series.version}`,
        localDate,
        localTime: effect.template.reminder.localTime,
        timezone: series.timezone,
        schedule: { kind: "exact" }
      },
      reminderTimeZonePort
    )
  );
  const next = expirePastScheduledReminder(transition.reminder, new Date());
  await scoped.reminders.save(ownerId, persistedReminder(next), reminder?.version ?? null);
}

async function materializeRecurringOccurrence(
  database: TaskRepositoryDatabase,
  ownerId: string,
  occurrence: taskAdvancedRecurrence.MaterializedRecurringOccurrence
): Promise<void> {
  const listId =
    occurrence.task.organization.kind === "list" ? occurrence.task.organization.listId : null;
  const plannedDate = occurrence.anchorKind === "planned_date" ? occurrence.anchorDate : null;
  const dueDate = occurrence.anchorKind === "due_date" ? occurrence.anchorDate : null;
  const now = new Date();
  const sortKey = 1024;
  const revision = await allocateOwnerTaskRevision(database, ownerId);

  await database.insert(tasks).values({
    id: occurrence.id,
    ownerId,
    title: occurrence.task.title,
    notes: occurrence.task.notes,
    plannedMinutes: occurrence.task.plannedMinutes,
    plannedStartMinutes: plannedDate ? (occurrence.task.plannedStartMinutes ?? null) : null,
    priority: occurrence.task.priority,
    plannedDate,
    sortKey,
    positionKey: positionKeyFromLegacySortKey(sortKey),
    revision,
    version: 1,
    createdAt: now,
    updatedAt: now
  });
  await database.insert(taskOrganization).values({
    taskId: occurrence.id,
    ownerId,
    listId,
    sortKey: 1024,
    createdAt: now,
    updatedAt: now
  });
  if (dueDate) {
    await database.insert(taskDue).values({
      taskId: occurrence.id,
      ownerId,
      dueDate,
      dueTime: null,
      createdAt: now,
      updatedAt: now
    });
  }
  if (occurrence.checklistTitles.length > 0) {
    await database.insert(taskChecklistItems).values(
      occurrence.checklistTitles.map((title, index) => ({
        id: randomUUID(),
        taskId: occurrence.id,
        ownerId,
        title,
        completed: false,
        sortKey: index + 1,
        version: 1,
        createdAt: now,
        updatedAt: now
      }))
    );
  }
  if (occurrence.task.labelIds.length > 0) {
    await database.insert(taskLabelAssignments).values(
      occurrence.task.labelIds.map((labelId) => ({
        ownerId,
        taskId: occurrence.id,
        labelId,
        createdAt: now
      }))
    );
  }
  if (occurrence.reminderIntent) {
    const reminderId = randomUUID();
    const transition = requireDomainResult(
      taskAdvancedReminders.setReminder(
        null,
        {
          reminderId,
          taskId: occurrence.id,
          expectedVersion: null,
          idempotencyKey: `recurrence-reminder-${reminderId}`,
          localDate: occurrence.reminderIntent.localDate,
          localTime: occurrence.reminderIntent.localTime,
          timezone: occurrence.reminderIntent.timezone
        },
        reminderTimeZonePort
      )
    );
    const reminder = expirePastScheduledReminder(transition.reminder, now);
    const persisted = persistedReminder(reminder);
    await database.insert(taskReminders).values({
      ...persisted,
      ownerId,
      createdAt: now,
      updatedAt: now
    });
    if (persisted.status === "scheduled")
      await signalReminderSchedule(database, persisted.resolvedAt);
  }
  await recordOwnerTaskChanges(database, ownerId, revision, [
    { taskId: occurrence.id, changeKind: "upsert", changedAt: now }
  ]);
}

async function cancelOccurrenceReminder(
  repositories: AdvancedRepositories,
  ownerId: string,
  taskId: string,
  reason: "series_skipped" | "series_stopped" | "task_completed" | "task_trashed"
): Promise<void> {
  const current = await repositories.reminders.getForTask(ownerId, taskId, { forUpdate: true });
  if (!current || current.status === "cancelled" || current.status === "delivered") return;
  const transition = requireDomainResult(
    taskAdvancedReminders.cancelReminder(canonicalReminder(current), {
      expectedVersion: current.version,
      idempotencyKey: `lifecycle-reminder-${current.id}-v${current.version}`,
      reason
    })
  );
  await repositories.reminders.save(
    ownerId,
    persistedReminder(transition.reminder),
    current.version
  );
}

async function stopImportedRecurrenceForRollback(
  repositories: AdvancedRepositories,
  ownerId: string,
  importedTaskId: string
): Promise<{ detachedOccurrenceTaskId: string | null }> {
  const current = await repositories.recurrence.getByTask(ownerId, importedTaskId);
  if (!current || current.status === "stopped") {
    return { detachedOccurrenceTaskId: null };
  }

  const transition = requireDomainResult(
    taskAdvancedRecurrence.transitionRecurrence(canonicalRecurrence(current), {
      kind: "stop",
      expectedVersion: current.version,
      idempotencyKey: `import-rollback-stop-${current.id}-v${current.version}`
    })
  );
  const detachedOccurrenceTaskId = current.currentOccurrence?.taskId ?? null;
  await repositories.recurrence.persistTransition(ownerId, current.id, {
    expectedVersion: current.version,
    status: transition.series.status,
    timezone: transition.series.timezone,
    anchorKind: transition.series.anchorKind,
    rule: transition.series.rule,
    template: transition.series.template,
    occurrence: detachedOccurrenceTaskId
      ? {
          kind: "detach",
          taskId: detachedOccurrenceTaskId
        }
      : { kind: "preserve" }
  });
  return { detachedOccurrenceTaskId };
}

async function restoreLifecycleCancelledOccurrenceReminder(
  repositories: AdvancedRepositories,
  ownerId: string,
  taskId: string,
  cancellationReason: "series_skipped" | "series_stopped",
  idempotencyScope: "undo-skip" | "undo-stop"
): Promise<void> {
  const current = await repositories.reminders.getForTask(ownerId, taskId, {
    forUpdate: true
  });
  const now = new Date();
  if (
    !current ||
    current.status !== "cancelled" ||
    current.cancellationReason !== cancellationReason ||
    current.resolvedAt.getTime() <= now.getTime()
  ) {
    return;
  }
  const transition = requireDomainResult(
    taskAdvancedReminders.setReminder(
      canonicalReminder(current),
      {
        reminderId: current.id,
        taskId,
        expectedVersion: current.version,
        idempotencyKey: `${idempotencyScope}-reminder-${current.id}-v${current.version}`,
        localDate: current.localDate,
        localTime: current.localTime,
        timezone: current.timezone
      },
      reminderTimeZonePort,
      now.toISOString()
    )
  );
  await repositories.reminders.save(
    ownerId,
    persistedReminder(transition.reminder),
    current.version
  );
}

function importPreviewFromView(view: TaskImportBatchView): taskAdvancedImports.ImportPreview {
  const rows = view.rows.map(({ payload }) =>
    taskAdvancedImports.importPreviewRowSchema.parse(payload)
  );
  const validRows = rows.filter(
    (
      row
    ): row is Extract<
      (typeof rows)[number],
      {
        status: "valid";
      }
    > => row.status === "valid"
  );
  const mappedLists = new Map<
    string,
    Extract<(typeof validRows)[number]["list"], { kind: "new" | "matched" }>
  >();
  const mappedLabels = new Map<string, (typeof validRows)[number]["labels"][number]>();
  for (const row of validRows) {
    if (row.list) {
      mappedLists.set(
        taskAdvancedLabelsAndSavedViews.labelNameSchema.parse(row.list.name).toLocaleLowerCase(),
        row.list
      );
    }
    for (const label of row.labels) {
      mappedLabels.set(label.name.trim().normalize("NFKC").toLocaleLowerCase("en-US"), label);
    }
  }
  const invalidRows = rows.length - validRows.length;
  return taskAdvancedImports.importPreviewSchema.parse({
    batchId: view.batch.id,
    source: view.batch.source,
    sourceFingerprint: view.batch.sourceFingerprint,
    mappingVersion: view.batch.mappingVersion,
    timezone: view.batch.timezone,
    previewFingerprint: view.batch.previewFingerprint,
    rows,
    totals: {
      tasks: validRows.length,
      invalidRows,
      completedTasks: validRows.filter(({ row }) => row.completed).length,
      checklistItems: validRows.reduce((total, { row }) => total + row.checklistTitles.length, 0),
      newLists: [...mappedLists.values()].filter(({ kind }) => kind === "new").length,
      matchedLists: [...mappedLists.values()].filter(({ kind }) => kind === "matched").length,
      newLabels: [...mappedLabels.values()].filter(({ kind }) => kind === "new").length,
      matchedLabels: [...mappedLabels.values()].filter(({ kind }) => kind === "matched").length
    },
    hasBlockingErrors: invalidRows > 0
  });
}

/**
 * Reports a single-task List move's repository errors as typed application errors, so an MCP
 * client reads `NOT_FOUND` or `CONFLICT` rather than `INTERNAL`. Each keeps the repository error
 * as its `cause`: the sync handler settles a missing List as a `deleted` conflict on `listId`.
 */
async function moveInListErrors<Result>(move: () => Promise<Result>): Promise<Result> {
  try {
    return await move();
  } catch (error) {
    if (error instanceof TaskListNotFoundError) {
      throw new ApplicationError("NOT_FOUND", "The List was not found.", { cause: error });
    }
    if (error instanceof TaskNotFoundError) {
      throw new ApplicationError("NOT_FOUND", "The task was not found.", { cause: error });
    }
    if (error instanceof TaskConflictError) {
      throw new ApplicationError("CONFLICT", error.message, { cause: error });
    }
    throw error;
  }
}

export function createAdvancedTaskPersistencePort(
  options: {
    repositories?: AdvancedRepositories;
    getRepositories?: () => AdvancedRepositories;
    repositoriesFor?: (database: TaskRepositoryDatabase) => AdvancedRepositories;
  } = {}
): AdvancedTaskApplicationPort {
  const repositories = () =>
    options.getRepositories?.() ?? options.repositories ?? createAdvancedRepositories();
  const repositoriesFor = options.repositoriesFor ?? createAdvancedRepositories;

  const readTaskStatus = (ownerId: string, taskId: string) =>
    Promise.all([
      repositories()
        .statuses.getForTasks(ownerId, [taskId])
        .then(([selection]) => selection),
      repositories().tasks.getById(ownerId, taskId)
    ]);

  const assignStatus = async (
    ownerId: string,
    input: { taskId: string; statusId: string; expectedTaskVersion: number },
    allowGlobal = false,
    preloaded?: Awaited<ReturnType<typeof readTaskStatus>>
  ) => {
    const [current, task] = preloaded ?? (await readTaskStatus(ownerId, input.taskId));
    if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
    if (!current || (!allowGlobal && current.catalog.listId === null)) {
      throw new ApplicationError("CONFLICT", "Statuses are not enabled for this task's List.");
    }
    const next = current.catalog.statuses.find(({ id }) => id === input.statusId);
    if (!next) throw new ApplicationError("NOT_FOUND", "The status was not found.");
    let expectedVersion = input.expectedTaskVersion;
    const currentCompleted = task.completedAt !== null;
    const nextCompleted = next.category === "complete";
    if (currentCompleted !== nextCompleted) {
      const recurrence = await repositories().recurrence.getByTask(ownerId, input.taskId);
      let recurrenceHandled = false;
      if (recurrence) {
        if (nextCompleted) {
          throw new ApplicationError(
            "CONFLICT",
            "Complete this recurring task with its Complete action."
          );
        }
        const reopened = await reopenCompletedRecurringOccurrence(
          ownerId,
          { taskId: input.taskId, expectedTaskVersion: expectedVersion },
          options
        );
        if (reopened) {
          expectedVersion = reopened.version;
          recurrenceHandled = true;
        }
      }
      if (!recurrenceHandled) {
        const updated = await repositories().tasks.setCompletion(
          ownerId,
          input.taskId,
          nextCompleted,
          new Date(),
          { expectedVersion },
          nextCompleted
            ? async (database) => {
                await cancelTaskLifecycleReminder(
                  createAdvancedRepositories(database).reminders,
                  ownerId,
                  input.taskId,
                  "task_completed"
                );
              }
            : undefined
        );
        expectedVersion = updated.version;
      }
    }
    return repositories().statuses.assign(ownerId, input.taskId, input.statusId, expectedVersion);
  };

  return {
    async getRecurrence(ownerId, input) {
      const value = input.seriesId
        ? await repositories().recurrence.getById(ownerId, input.seriesId)
        : await repositories().recurrence.getByTask(ownerId, input.taskId!);
      return value ? canonicalRecurrence(value) : null;
    },

    async createRecurrence(ownerId, input, observeTaskVersions) {
      if (await repositories().checklists.getParentForLinkedTask(ownerId, input.taskId)) {
        throw new ApplicationError("CONFLICT", "Checklist tasks cannot repeat.");
      }
      const series = {
        id: input.seriesId,
        status: "active" as const,
        timezone: input.timezone,
        anchorKind: input.anchorKind,
        rule: input.rule,
        template: input.template,
        occurrence: {
          taskId: input.taskId,
          sequence: 1,
          anchorDate: input.anchorDate
        }
      };
      const created = observeTaskVersions
        ? await repositories().recurrence.create(ownerId, series, undefined, observeTaskVersions)
        : await repositories().recurrence.create(ownerId, series);
      return canonicalRecurrence(created);
    },

    async applyRecurrence(ownerId, input, observeTaskVersions) {
      const current = await repositories().recurrence.getById(ownerId, input.seriesId);
      if (!current) {
        throw new ApplicationError("NOT_FOUND", "The recurrence series was not found.");
      }
      let transition: taskAdvancedRecurrence.RecurrenceTransition | null = null;
      let currentForEffects = current;
      let preparedCompletionTask: TaskView | null = null;

      const prepareTransition = (
        transitionCurrent: TaskRecurrenceSeriesView,
        context: taskAdvancedRecurrence.RecurrenceTransitionContext = {}
      ) => {
        currentForEffects = transitionCurrent;
        transition = requireDomainResult(
          taskAdvancedRecurrence.transitionRecurrence(
            canonicalRecurrence(transitionCurrent),
            input.command,
            { ...context, exceptionDates: transitionCurrent.exceptionDates }
          )
        );
        const occurrence =
          input.command.kind === "stop"
            ? transitionCurrent.currentOccurrence
              ? {
                  kind: "detach" as const,
                  taskId: transitionCurrent.currentOccurrence.taskId
                }
              : { kind: "preserve" as const }
            : input.command.kind === "undo_stop"
              ? {
                  kind: "reattach" as const,
                  occurrence: {
                    taskId: input.command.occurrence.id,
                    sequence: input.command.occurrence.sequence,
                    anchorDate: input.command.occurrence.anchorDate
                  }
                }
              : input.command.kind === "undo_skip"
                ? {
                    kind: "undo_close" as const,
                    previous: {
                      taskId: input.command.previousOccurrence.id,
                      sequence: input.command.previousOccurrence.sequence,
                      anchorDate: input.command.previousOccurrence.anchorDate
                    },
                    generatedTaskId: input.command.generatedOccurrenceId
                  }
                : input.command.kind === "reopen_completed"
                  ? {
                      kind: "reopen_completed" as const,
                      previous: {
                        taskId: input.command.previousOccurrence.id,
                        sequence: input.command.previousOccurrence.sequence,
                        anchorDate: input.command.previousOccurrence.anchorDate
                      },
                      generatedTaskId: input.command.generatedOccurrenceId
                    }
                  : input.command.kind === "complete" ||
                      input.command.kind === "skip" ||
                      input.command.kind === "trash"
                    ? {
                        kind: "close" as const,
                        taskId: input.command.occurrenceId,
                        ...(transition.closedOccurrence
                          ? { anchorDate: transition.closedOccurrence.anchorDate }
                          : {}),
                        status:
                          input.command.kind === "complete"
                            ? ("completed" as const)
                            : input.command.kind === "skip"
                              ? ("skipped" as const)
                              : ("trashed" as const),
                        next: transition.nextOccurrence
                          ? {
                              taskId: transition.nextOccurrence.id,
                              sequence: transition.nextOccurrence.sequence,
                              anchorDate: transition.nextOccurrence.anchorDate
                            }
                          : null
                      }
                    : { kind: "preserve" as const };

        return {
          expectedVersion: input.command.expectedVersion,
          status: transition.series.status,
          timezone: transition.series.timezone,
          anchorKind: transition.series.anchorKind,
          rule: transition.series.rule,
          template: transition.series.template,
          occurrence
        };
      };

      const completionCommand = input.command.kind === "complete" ? input.command : null;
      const persistenceInput = completionCommand
        ? async (database: TaskRepositoryDatabase, lockedCurrent: TaskRecurrenceSeriesView) => {
            // Preserve recurrence/version conflict precedence before resolving the
            // selected anchor from the active task under the same owner lock.
            prepareTransition(lockedCurrent);
            const scoped = repositoriesFor(database);
            const task = await scoped.tasks.getById(ownerId, completionCommand.occurrenceId);
            if (!task) throw new AdvancedEntityNotFoundError("task");
            preparedCompletionTask = task;
            return prepareTransition(
              lockedCurrent,
              recurrenceCompletionContext(lockedCurrent, task, completionCommand.localToday)
            );
          }
        : prepareTransition(current);

      const persisted = await repositories().recurrence.persistTransition(
        ownerId,
        input.seriesId,
        persistenceInput,
        async (database) => {
          if (!transition) {
            throw new AdvancedEntityConflictError("The recurrence transition was not prepared.");
          }
          const scoped = repositoriesFor(database);
          const scopedTemplateEffect = transition.effects.find(
            (
              effect
            ): effect is Extract<
              taskAdvancedRecurrence.RecurrenceEffect,
              { kind: "apply_template_to_current" }
            > => effect.kind === "apply_template_to_current"
          );
          if (scopedTemplateEffect) {
            await applyRecurrenceTemplateToCurrent(
              scoped,
              ownerId,
              transition.series,
              scopedTemplateEffect
            );
          } else if (input.command.kind === "stop" && currentForEffects.currentOccurrence) {
            await cancelOccurrenceReminder(
              scoped,
              ownerId,
              currentForEffects.currentOccurrence.taskId,
              "series_stopped"
            );
          } else if (
            input.command.kind === "complete" ||
            input.command.kind === "skip" ||
            input.command.kind === "trash"
          ) {
            const task =
              input.command.kind === "complete" && preparedCompletionTask
                ? preparedCompletionTask
                : await scoped.tasks.getById(ownerId, input.command.occurrenceId);
            if (!task) throw new AdvancedEntityNotFoundError("task");
            if (input.command.kind === "complete") {
              await scoped.tasks.setCompletion(ownerId, task.id, true, new Date(), {
                expectedVersion: task.version
              });
            } else {
              await scoped.tasks.trash(ownerId, task.id, {
                expectedVersion: task.version
              });
            }
            await cancelOccurrenceReminder(
              scoped,
              ownerId,
              task.id,
              input.command.kind === "complete"
                ? "task_completed"
                : input.command.kind === "trash"
                  ? "task_trashed"
                  : "series_skipped"
            );
          } else if (input.command.kind === "undo_stop") {
            await restoreLifecycleCancelledOccurrenceReminder(
              scoped,
              ownerId,
              input.command.occurrence.id,
              "series_stopped",
              "undo-stop"
            );
          } else if (input.command.kind === "reopen_completed") {
            const [previousTask, generatedTask] = await Promise.all([
              scoped.tasks.getById(ownerId, input.command.previousOccurrence.id),
              scoped.tasks.getById(ownerId, input.command.generatedOccurrenceId)
            ]);
            if (
              !previousTask ||
              previousTask.completedAt === null ||
              previousTask.version !== input.command.expectedOccurrenceVersion
            ) {
              throw new ApplicationError(
                "CONFLICT",
                "The completed occurrence changed before it could be reopened."
              );
            }
            if (!generatedTask || generatedTask.completedAt !== null) {
              throw new ApplicationError(
                "CONFLICT",
                "The following occurrence must still be incomplete before the previous one can be reopened."
              );
            }
            await scoped.tasks.trash(
              ownerId,
              generatedTask.id,
              { expectedVersion: generatedTask.version },
              async (database) => {
                await cancelTaskLifecycleReminder(
                  repositoriesFor(database).reminders,
                  ownerId,
                  generatedTask.id,
                  "task_trashed"
                );
              }
            );
            await scoped.tasks.setCompletion(ownerId, previousTask.id, false, new Date(), {
              expectedVersion: previousTask.version
            });
          } else if (input.command.kind === "undo_skip") {
            const previousTask = await scoped.tasks.getByIdIncludingTrash(
              ownerId,
              input.command.previousOccurrence.id
            );
            if (!previousTask || !("deletedAt" in previousTask)) {
              throw new AdvancedEntityConflictError(
                "The skipped task is no longer available to restore."
              );
            }
            let generatedTask: TaskView | null = null;
            if (input.command.generatedOccurrenceId) {
              generatedTask = await scoped.tasks.getById(
                ownerId,
                input.command.generatedOccurrenceId
              );
              if (!generatedTask) {
                throw recurrenceUndoGeneratedOccurrenceConflict(
                  input.seriesId,
                  input.command.generatedOccurrenceId
                );
              }
              // persistTransition holds the owner advisory transaction lock used
              // by task and reminder mutations. That lock protects the
              // no-reminder case; FOR UPDATE also pins an existing reminder
              // through the version/state proof and cascade delete.
              const generatedReminder = await scoped.reminders.getForTask(
                ownerId,
                generatedTask.id,
                { forUpdate: true }
              );
              if (
                !generatedOccurrenceIsUntouched(currentForEffects, generatedTask, generatedReminder)
              ) {
                throw recurrenceUndoGeneratedOccurrenceConflict(input.seriesId, generatedTask.id);
              }
            }
            await scoped.tasks.restore(ownerId, previousTask.id, {
              expectedVersion: previousTask.version
            });
            await restoreLifecycleCancelledOccurrenceReminder(
              scoped,
              ownerId,
              previousTask.id,
              "series_skipped",
              "undo-skip"
            );
            if (generatedTask) {
              try {
                await scoped.tasks.deleteActiveGeneratedTask(ownerId, generatedTask.id, {
                  expectedVersion: GENERATED_RECURRENCE_TASK_INITIAL_VERSION
                });
              } catch (error) {
                if (error instanceof TaskConflictError || error instanceof TaskNotFoundError) {
                  throw recurrenceUndoGeneratedOccurrenceConflict(input.seriesId, generatedTask.id);
                }
                throw error;
              }
            }
          }
          if (transition.nextOccurrence) {
            await materializeRecurringOccurrence(database, ownerId, transition.nextOccurrence);
          }
        },
        ...reportTaskVersions(observeTaskVersions)
      );
      return canonicalRecurrence(persisted);
    },

    async listRecurrenceExceptionDates(ownerId, seriesId) {
      return repositories().recurrence.listExceptionDates(ownerId, seriesId);
    },

    async setRecurrencePreviewVisibility(ownerId, input) {
      const current = await repositories().recurrence.getByTask(ownerId, input.taskId);
      if (!current) {
        throw new ApplicationError("NOT_FOUND", "The recurring task was not found.");
      }
      if (current.status !== "active" || current.anchorKind !== "planned_date") {
        throw new ApplicationError(
          "CONFLICT",
          "The planned repeat is no longer available for this date."
        );
      }
      if (input.visible) {
        if (!current.exceptionDates.includes(input.date)) {
          throw new ApplicationError("CONFLICT", "The planned repeat date is already visible.");
        }
      } else {
        const futureDates = taskAdvancedRecurrence.recurrencePreviewDates(
          {
            ...canonicalRecurrence(current),
            exceptionDates: current.exceptionDates
          },
          input.localToday
        );
        if (!futureDates.includes(input.date)) {
          throw new ApplicationError(
            "CONFLICT",
            "The planned repeat is no longer available for this date."
          );
        }
      }

      const persisted = await repositories().recurrence.setPreviewVisibility(ownerId, {
        seriesId: current.id,
        taskId: input.taskId,
        date: input.date,
        visible: input.visible,
        expectedVersion: current.version
      });
      return canonicalRecurrence(persisted);
    },

    async getReminder(ownerId, taskId) {
      const reminder = await repositories().reminders.getForTask(ownerId, taskId);
      return reminder ? canonicalReminder(reminder) : null;
    },

    async setReminder(ownerId, input, observeTaskVersions) {
      const repositorySet = repositories();
      const { now, timezone, schedule, ...identity } = input;
      function prepare(current: TaskReminder | null, task: TaskView) {
        const effective =
          schedule.kind === "exact"
            ? { localDate: schedule.localDate, localTime: schedule.localTime }
            : schedule.kind === "relative_to_due" && task.dueDate && task.dueTime
              ? localDateTimeMinusMinutes(task.dueDate, task.dueTime, schedule.minutesBeforeDue)
              : schedule.kind === "relative_to_planned_start" &&
                  task.plannedDate &&
                  task.plannedStartMinutes !== null
                ? localDateTimeMinusMinutes(
                    task.plannedDate,
                    localTimeFromPlannedStart(task.plannedStartMinutes),
                    schedule.minutesBeforeStart
                  )
                : null;
        if (!effective) {
          throw new ApplicationError(
            "INVALID_INPUT",
            schedule.kind === "relative_to_planned_start"
              ? "A planned-start reminder requires a planned date and scheduled time."
              : "A due-relative reminder requires a due date and due time."
          );
        }
        const command = {
          ...identity,
          ...effective,
          timezone,
          schedule:
            schedule.kind === "exact"
              ? ({ kind: "exact" } as const)
              : schedule.kind === "relative_to_due"
                ? ({
                    kind: "relative_to_due",
                    minutesBeforeDue: schedule.minutesBeforeDue
                  } as const)
                : ({
                    kind: "relative_to_planned_start",
                    minutesBeforeStart: schedule.minutesBeforeStart
                  } as const)
        };
        return {
          command,
          transition: requireDomainResult(
            taskAdvancedReminders.setReminder(
              current ? canonicalReminder(current) : null,
              command,
              reminderTimeZonePort,
              now
            )
          )
        };
      }

      const recurrence = await repositorySet.recurrence?.getByTask(ownerId, input.taskId);
      if (recurrence && recurrence.status !== "stopped") {
        let saved: TaskReminder | null = null;
        let prepared: ReturnType<typeof prepare> | null = null;
        await repositorySet.recurrence.persistTransition(
          ownerId,
          recurrence.id,
          async (database, lockedSeries) => {
            if (lockedSeries.currentOccurrence?.taskId !== input.taskId) {
              throw new AdvancedEntityConflictError("The recurring task occurrence changed.");
            }
            const scoped = repositoriesFor(database);
            const [current, task] = await Promise.all([
              scoped.reminders.getForTask(ownerId, input.taskId, { forUpdate: true }),
              scoped.tasks.getById(ownerId, input.taskId)
            ]);
            if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
            prepared = prepare(current, task);
            return {
              expectedVersion: lockedSeries.version,
              status: lockedSeries.status,
              timezone: lockedSeries.timezone,
              anchorKind: lockedSeries.anchorKind,
              rule: lockedSeries.rule,
              template: {
                ...lockedSeries.template,
                reminder: recurringReminderTemplate(
                  prepared.transition.reminder,
                  lockedSeries.currentOccurrence.anchorDate
                )
              },
              occurrence: { kind: "preserve" as const }
            };
          },
          async (database) => {
            if (!prepared) throw new AdvancedEntityConflictError("The reminder was not prepared.");
            saved = await repositoriesFor(database).reminders.save(
              ownerId,
              persistedReminder(prepared.transition.reminder),
              prepared.command.expectedVersion
            );
          },
          ...reportTaskVersions(observeTaskVersions)
        );
        if (!saved) throw new AdvancedEntityConflictError("The reminder was not saved.");
        return canonicalReminder(saved);
      }

      const [current, task] = await Promise.all([
        repositorySet.reminders.getForTask(ownerId, input.taskId),
        repositorySet.tasks.getById(ownerId, input.taskId)
      ]);
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      const prepared = prepare(current, task);
      return canonicalReminder(
        await repositorySet.reminders.save(
          ownerId,
          persistedReminder(prepared.transition.reminder),
          prepared.command.expectedVersion,
          ...reportTaskVersion(input.taskId, observeTaskVersions)
        )
      );
    },

    async cancelReminder(ownerId, input, observeTaskVersions) {
      const command = {
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
        reason: input.reason
      };
      const repositorySet = repositories();
      const recurrence = await repositorySet.recurrence?.getByTask(ownerId, input.taskId);
      if (recurrence && recurrence.status !== "stopped") {
        let saved: TaskReminder | null = null;
        let transition: taskAdvancedReminders.ReminderTransition | null = null;
        await repositorySet.recurrence.persistTransition(
          ownerId,
          recurrence.id,
          async (database, lockedSeries) => {
            if (lockedSeries.currentOccurrence?.taskId !== input.taskId) {
              throw new AdvancedEntityConflictError("The recurring task occurrence changed.");
            }
            const current = await repositoriesFor(database).reminders.getForTask(
              ownerId,
              input.taskId,
              { forUpdate: true }
            );
            if (!current || current.id !== input.reminderId) {
              throw new ApplicationError("NOT_FOUND", "The reminder was not found.");
            }
            transition = requireDomainResult(
              taskAdvancedReminders.cancelReminder(canonicalReminder(current), command)
            );
            return {
              expectedVersion: lockedSeries.version,
              status: lockedSeries.status,
              timezone: lockedSeries.timezone,
              anchorKind: lockedSeries.anchorKind,
              rule: lockedSeries.rule,
              template: { ...lockedSeries.template, reminder: null },
              occurrence: { kind: "preserve" as const }
            };
          },
          async (database) => {
            if (!transition) {
              throw new AdvancedEntityConflictError("The reminder cancellation was not prepared.");
            }
            saved = await repositoriesFor(database).reminders.save(
              ownerId,
              persistedReminder(transition.reminder),
              input.expectedVersion
            );
          },
          ...reportTaskVersions(observeTaskVersions)
        );
        if (!saved) throw new AdvancedEntityConflictError("The reminder was not cancelled.");
        return canonicalReminder(saved);
      }

      const current = await repositorySet.reminders.getForTask(ownerId, input.taskId);
      if (!current || current.id !== input.reminderId) {
        throw new ApplicationError("NOT_FOUND", "The reminder was not found.");
      }
      const transition = requireDomainResult(
        taskAdvancedReminders.cancelReminder(canonicalReminder(current), command)
      );
      return canonicalReminder(
        await repositorySet.reminders.save(
          ownerId,
          persistedReminder(transition.reminder),
          input.expectedVersion,
          ...reportTaskVersion(input.taskId, observeTaskVersions)
        )
      );
    },

    async snoozeReminder(ownerId, input, observeTaskVersions) {
      const current = await repositories().reminders.getForTask(ownerId, input.taskId);
      if (!current || current.id !== input.reminderId) {
        throw new ApplicationError("NOT_FOUND", "The reminder was not found.");
      }
      const command = {
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey,
        localDate: input.localDate,
        localTime: input.localTime,
        timezone: input.timezone
      };
      const transition = requireDomainResult(
        taskAdvancedReminders.snoozeReminder(
          canonicalReminder(current),
          command,
          reminderTimeZonePort,
          input.now
        )
      );
      return canonicalReminder(
        await repositories().reminders.save(
          ownerId,
          persistedReminder(transition.reminder),
          input.expectedVersion,
          ...reportTaskVersion(input.taskId, observeTaskVersions)
        )
      );
    },

    async dismissReminder(ownerId, input, observeTaskVersions) {
      const current = await repositories().reminders.getForTask(ownerId, input.taskId);
      if (!current || current.id !== input.reminderId) {
        throw new ApplicationError("NOT_FOUND", "The reminder was not found.");
      }
      const command = {
        expectedVersion: input.expectedVersion,
        idempotencyKey: input.idempotencyKey
      };
      const transition = requireDomainResult(
        taskAdvancedReminders.dismissReminder(canonicalReminder(current), command)
      );
      return canonicalReminder(
        await repositories().reminders.save(
          ownerId,
          persistedReminder(transition.reminder),
          input.expectedVersion,
          ...reportTaskVersion(input.taskId, observeTaskVersions)
        )
      );
    },

    async getChecklist(ownerId, taskId) {
      const [task, items] = await Promise.all([
        repositories().tasks.getById(ownerId, taskId),
        repositories().checklists.listForTask(ownerId, taskId)
      ]);
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      return {
        taskId,
        taskVersion: task.version,
        items: canonicalChecklist(items)
      };
    },

    async getChecklistTasks(ownerId, taskId) {
      const [task, items] = await Promise.all([
        repositories().tasks.getById(ownerId, taskId),
        repositories().checklists.listForTask(ownerId, taskId)
      ]);
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      return {
        taskId,
        taskVersion: task.version,
        items: canonicalChecklistTasks(items)
      };
    },

    async applyChecklist(ownerId, input) {
      const current = canonicalChecklist(
        await repositories().checklists.listForTask(ownerId, input.taskId)
      );
      const transition = requireDomainResult(
        taskAdvancedChecklists.applyChecklistCommand(current, input.command)
      );
      const persisted = await repositories().checklists.replace(ownerId, input.taskId, {
        expectedTaskVersion: input.expectedTaskVersion,
        expectedItemVersions: Object.fromEntries(current.map(({ id, version }) => [id, version])),
        items: [...transition.items]
      });
      return {
        taskId: input.taskId,
        taskVersion: persisted.taskVersion,
        items: canonicalChecklist(persisted.items),
        undo: transition.undo
      };
    },

    async applyChecklistTasks(ownerId, input) {
      const repositorySet = repositories();
      const [parent, currentRows] = await Promise.all([
        repositorySet.tasks.getById(ownerId, input.taskId),
        repositorySet.checklists.listForTask(ownerId, input.taskId)
      ]);
      if (!parent) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      if (await repositorySet.checklists.getParentForLinkedTask(ownerId, parent.id)) {
        throw new ApplicationError(
          "CONFLICT",
          "A checklist task cannot contain another checklist."
        );
      }

      const current = canonicalChecklist(currentRows);
      const transition = requireDomainResult(
        taskAdvancedChecklists.applyChecklistCommand(current, input.command)
      );
      const currentRowsById = new Map(currentRows.map((item) => [item.id, item]));
      let restoredLinkedTaskId: string | null = null;

      if (input.command.kind === "add_many") {
        for (const item of input.command.items) {
          await repositorySet.tasks.createWithTaskSystemMetadata(ownerId, {
            id: item.id,
            title: item.title,
            notes: null,
            plannedMinutes: null,
            plannedStartMinutes: null,
            priority: "none",
            plannedDate: null,
            backlogWeekStart: null,
            listId: parent.listId,
            dueDate: null,
            dueTime: null
          });
        }
      } else if (input.command.kind === "rename" || input.command.kind === "set_completed") {
        const row = currentRowsById.get(input.command.itemId);
        if (row?.linkedTaskId) {
          const child = await repositorySet.tasks.getById(ownerId, row.linkedTaskId);
          if (!child) {
            throw new ApplicationError("CONFLICT", "The checklist task is unavailable.");
          }
          if (input.command.kind === "rename") {
            await repositorySet.tasks.update(
              ownerId,
              child.id,
              { title: input.command.title },
              { expectedVersion: child.version }
            );
          } else {
            await repositorySet.tasks.setCompletion(
              ownerId,
              child.id,
              input.command.completed,
              new Date(),
              { expectedVersion: child.version },
              input.command.completed
                ? async (database) => {
                    await cancelTaskLifecycleReminder(
                      repositoriesFor(database).reminders,
                      ownerId,
                      child.id,
                      "task_completed"
                    );
                  }
                : undefined
            );
          }
        }
      } else if (input.command.kind === "delete") {
        const row = currentRowsById.get(input.command.itemId);
        if (row?.linkedTaskId) {
          const child = await repositorySet.tasks.getById(ownerId, row.linkedTaskId);
          if (!child) {
            throw new ApplicationError("CONFLICT", "The checklist task is unavailable.");
          }
          await repositorySet.tasks.trash(
            ownerId,
            child.id,
            { expectedVersion: child.version },
            async (database) => {
              await cancelTaskLifecycleReminder(
                repositoriesFor(database).reminders,
                ownerId,
                child.id,
                "task_trashed"
              );
            }
          );
        }
      } else if (input.command.kind === "restore") {
        const child = await repositorySet.tasks.getByIdIncludingTrash(
          ownerId,
          input.command.undo.item.id
        );
        if (child && "deletedAt" in child) {
          await repositorySet.tasks.restore(ownerId, child.id, { expectedVersion: child.version });
          restoredLinkedTaskId = child.id;
        }
      }

      const persisted = await repositorySet.checklists.replace(ownerId, input.taskId, {
        expectedTaskVersion: input.expectedTaskVersion,
        expectedItemVersions: Object.fromEntries(current.map(({ id, version }) => [id, version])),
        items: transition.items.map((item) => ({
          ...item,
          linkedTaskId:
            currentRowsById.get(item.id)?.linkedTaskId ??
            (input.command.kind === "add_many" &&
            input.command.items.some(({ id }) => id === item.id)
              ? item.id
              : input.command.kind === "restore" && item.id === input.command.undo.item.id
                ? restoredLinkedTaskId
                : null)
        }))
      });
      return {
        taskId: input.taskId,
        taskVersion: persisted.taskVersion,
        items: canonicalChecklistTasks(persisted.items),
        undo: transition.undo
      };
    },

    async promoteLegacyChecklistItems(ownerId, input) {
      const promoted = await repositories().tasks.promoteLegacyChecklistItems(
        ownerId,
        input.taskId,
        {
          expectedTaskVersion: input.expectedTaskVersion,
          expectedLegacyItemCount: input.expectedLegacyItemCount,
          items: input.items
        }
      );
      return {
        taskId: input.taskId,
        taskVersion: promoted.taskVersion,
        items: canonicalChecklistTasks(promoted.items),
        undo: null
      };
    },

    async convertChecklistItemToTask(ownerId, input) {
      const [parent, currentRows] = await Promise.all([
        repositories().tasks.getById(ownerId, input.taskId),
        repositories().checklists.listForTask(ownerId, input.taskId)
      ]);
      if (!parent) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      if (parent.version !== input.expectedTaskVersion) {
        throw new ApplicationError(
          "CONFLICT",
          "The task changed before the checklist item was converted."
        );
      }

      const current = canonicalChecklist(currentRows);
      const item = current.find(({ id }) => id === input.itemId);
      if (!item) {
        throw new ApplicationError("NOT_FOUND", "The checklist item was not found.");
      }
      if (item.version !== input.expectedItemVersion) {
        throw new ApplicationError(
          "CONFLICT",
          "The checklist item changed before it was converted."
        );
      }

      const created = await repositories().tasks.createWithTaskSystemMetadata(ownerId, {
        id: input.createdTaskId,
        title: item.title,
        notes: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        plannedDate: parent.plannedDate,
        backlogWeekStart: parent.backlogWeekStart,
        sortKey: parent.sortKey,
        listId: parent.listId,
        organizationSortKey: parent.organizationSortKey,
        dueDate: null,
        dueTime: null
      });
      const transition = requireDomainResult(
        taskAdvancedChecklists.applyChecklistCommand(current, {
          kind: "delete",
          itemId: item.id,
          expectedVersion: item.version,
          idempotencyKey: input.idempotencyKey
        })
      );
      const persisted = await repositories().checklists.replace(ownerId, parent.id, {
        expectedTaskVersion: parent.version,
        expectedItemVersions: Object.fromEntries(current.map(({ id, version }) => [id, version])),
        items: [...transition.items]
      });
      return {
        taskId: parent.id,
        taskVersion: persisted.taskVersion,
        items: canonicalChecklist(persisted.items),
        createdTaskId: created.id
      };
    },

    async groupTasksAsChecklist(ownerId, input) {
      const sourceTasks = await Promise.all(
        input.sourceTaskIds.map((taskId) => repositories().tasks.getById(ownerId, taskId))
      );
      if (sourceTasks.some((task) => task === null)) {
        throw new ApplicationError("NOT_FOUND", "A selected task was not found.");
      }
      const tasksToGroup = sourceTasks as TaskView[];
      for (const task of tasksToGroup) {
        if (task.version !== input.expectedVersions[task.id]) {
          throw new ApplicationError(
            "CONFLICT",
            "A selected task changed before the group was created."
          );
        }
        if (await repositories().recurrence.getByTask(ownerId, task.id)) {
          throw new ApplicationError(
            "CONFLICT",
            "Recurring tasks cannot be converted into checklist items."
          );
        }
      }

      const first = tasksToGroup[0]!;
      const sharesPlacement = tasksToGroup.every(
        (task) =>
          task.plannedDate === first.plannedDate && task.backlogWeekStart === first.backlogWeekStart
      );
      const sharesOrganization = tasksToGroup.every((task) => task.listId === first.listId);
      const parent = await repositories().tasks.createWithTaskSystemMetadata(ownerId, {
        id: input.parentTaskId,
        title: input.title,
        notes: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        plannedDate: sharesPlacement ? first.plannedDate : null,
        backlogWeekStart: sharesPlacement ? first.backlogWeekStart : null,
        ...(sharesPlacement ? { sortKey: first.sortKey } : {}),
        listId: sharesOrganization ? first.listId : null,
        ...(sharesOrganization ? { organizationSortKey: first.organizationSortKey } : {}),
        dueDate: null,
        dueTime: null
      });
      const checklistItems = tasksToGroup.map((task) => ({
        id: randomUUID(),
        title: task.title,
        completed: task.completedAt !== null,
        version: 1
      }));
      const checklist = await repositories().checklists.replace(ownerId, parent.id, {
        expectedTaskVersion: parent.version,
        expectedItemVersions: {},
        items: checklistItems
      });

      for (const task of tasksToGroup) {
        await repositories().tasks.trash(
          ownerId,
          task.id,
          { expectedVersion: input.expectedVersions[task.id] },
          async (database) => {
            await cancelTaskLifecycleReminder(
              repositoriesFor(database).reminders,
              ownerId,
              task.id,
              "task_trashed"
            );
          }
        );
      }

      return {
        parentTaskId: parent.id,
        parentTaskVersion: checklist.taskVersion,
        items: canonicalChecklist(checklist.items),
        trashedTaskIds: [...input.sourceTaskIds]
      };
    },

    async groupTasksAsChecklistTasks(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const sourceTasks = await Promise.all(
          input.sourceTaskIds.map((taskId) => scoped.tasks.getById(ownerId, taskId))
        );
        if (sourceTasks.some((task) => task === null)) {
          throw new ApplicationError("NOT_FOUND", "A selected task was not found.");
        }
        const tasksToGroup = sourceTasks as TaskView[];
        for (const task of tasksToGroup) {
          if (task.version !== input.expectedVersions[task.id]) {
            throw new ApplicationError(
              "CONFLICT",
              "A selected task changed before the group was created."
            );
          }
          const [parentLink, recurrence, childRows] = await Promise.all([
            scoped.checklists.getParentForLinkedTask(ownerId, task.id),
            scoped.recurrence.getByTask(ownerId, task.id),
            scoped.checklists.listForTask(ownerId, task.id)
          ]);
          if (parentLink) {
            throw new ApplicationError(
              "CONFLICT",
              "A checklist task cannot be grouped into another checklist."
            );
          }
          if (childRows.length > 0) {
            throw new ApplicationError(
              "CONFLICT",
              "A task with checklist items cannot become a checklist task."
            );
          }
          if (recurrence) {
            throw new ApplicationError(
              "CONFLICT",
              "Recurring tasks cannot be converted into checklist tasks."
            );
          }
        }

        const first = tasksToGroup[0]!;
        const sharesPlacement = tasksToGroup.every(
          (task) =>
            task.plannedDate === first.plannedDate &&
            task.backlogWeekStart === first.backlogWeekStart
        );
        const sharesOrganization = tasksToGroup.every((task) => task.listId === first.listId);
        const parentListId = sharesOrganization ? first.listId : null;
        const parent = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
          id: input.parentTaskId,
          title: input.title,
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          plannedDate: sharesPlacement ? first.plannedDate : null,
          backlogWeekStart: sharesPlacement ? first.backlogWeekStart : null,
          ...(sharesPlacement ? { sortKey: first.sortKey } : {}),
          listId: parentListId,
          ...(sharesOrganization ? { organizationSortKey: first.organizationSortKey } : {}),
          dueDate: null,
          dueTime: null
        });

        let linkedTasks = tasksToGroup;
        if (!sharesOrganization) {
          linkedTasks = await scoped.lists.assignTasks(
            ownerId,
            { taskIds: input.sourceTaskIds, listId: null },
            { expectedVersions: input.expectedVersions }
          );
        }

        const checklist = await scoped.checklists.replace(ownerId, parent.id, {
          expectedTaskVersion: parent.version,
          expectedItemVersions: {},
          items: linkedTasks.map((task) => ({
            id: randomUUID(),
            linkedTaskId: task.id,
            title: task.title,
            completed: task.completedAt !== null,
            version: 1
          }))
        });

        if (sharesOrganization) {
          linkedTasks = await scoped.tasks.touchRelationshipMetadata(ownerId, {
            taskIds: input.sourceTaskIds,
            expectedVersions: input.expectedVersions
          });
        }

        return {
          parentTaskId: parent.id,
          parentTaskVersion: checklist.taskVersion,
          parentListId,
          items: canonicalChecklistTasks(checklist.items),
          sourceTaskVersions: Object.fromEntries(
            linkedTasks.map(({ id, version }) => [id, version])
          )
        };
      });
    },

    async groupTasksAsChecklistTasksV3(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const sourceTasks = await Promise.all(
          input.sourceTaskIds.map((taskId) => scoped.tasks.getById(ownerId, taskId))
        );
        if (sourceTasks.some((task) => task === null)) {
          throw new ApplicationError("NOT_FOUND", "A selected task was not found.");
        }
        const tasksToGroup = sourceTasks as TaskView[];
        for (const task of tasksToGroup) {
          if (task.version !== input.expectedVersions[task.id]) {
            throw new ApplicationError(
              "CONFLICT",
              "A selected task changed before the group was created."
            );
          }
          const [parentLink, recurrence, childRows] = await Promise.all([
            scoped.checklists.getParentForLinkedTask(ownerId, task.id),
            scoped.recurrence.getByTask(ownerId, task.id),
            scoped.checklists.listForTask(ownerId, task.id)
          ]);
          if (parentLink) {
            throw new ApplicationError(
              "CONFLICT",
              "A checklist task cannot be grouped into another checklist."
            );
          }
          if (childRows.length > 0) {
            throw new ApplicationError(
              "CONFLICT",
              "A task with checklist items cannot become a checklist task."
            );
          }
          if (recurrence) {
            throw new ApplicationError(
              "CONFLICT",
              "Recurring tasks cannot be converted into checklist tasks."
            );
          }
        }

        const first = tasksToGroup[0]!;
        const sharesPlacement = tasksToGroup.every(
          (task) =>
            task.plannedDate === first.plannedDate &&
            task.backlogWeekStart === first.backlogWeekStart
        );
        const sharesOrganization = tasksToGroup.every((task) => task.listId === first.listId);
        const parentListId = sharesOrganization ? first.listId : null;
        const parent = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
          id: input.parentTaskId,
          title: input.title,
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          plannedDate: sharesPlacement ? first.plannedDate : null,
          backlogWeekStart: sharesPlacement ? first.backlogWeekStart : null,
          ...(sharesPlacement ? { sortKey: first.sortKey } : {}),
          listId: parentListId,
          ...(sharesOrganization ? { organizationSortKey: first.organizationSortKey } : {}),
          dueDate: null,
          dueTime: null
        });

        let linkedTasks = tasksToGroup;
        if (!sharesOrganization) {
          linkedTasks = await scoped.lists.assignTasks(
            ownerId,
            { taskIds: input.sourceTaskIds, listId: null },
            { expectedVersions: input.expectedVersions }
          );
        }

        const checklist = await scoped.checklists.replace(ownerId, parent.id, {
          expectedTaskVersion: parent.version,
          expectedItemVersions: {},
          items: linkedTasks.map((task) => ({
            id: randomUUID(),
            linkedTaskId: task.id,
            title: task.title,
            completed: task.completedAt !== null,
            version: 1
          }))
        });

        linkedTasks = await scoped.tasks.touchRelationshipMetadata(ownerId, {
          taskIds: input.sourceTaskIds,
          expectedVersions: Object.fromEntries(linkedTasks.map(({ id, version }) => [id, version])),
          clearPlacement: true
        });

        return {
          parentTaskId: parent.id,
          parentTaskVersion: checklist.taskVersion,
          parentListId,
          items: canonicalChecklistTasks(checklist.items),
          sourceTaskVersions: Object.fromEntries(
            linkedTasks.map(({ id, version }) => [id, version])
          )
        };
      });
    },

    async splitTaskDuration(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const source = await scoped.tasks.getById(ownerId, input.sourceTaskId);
        if (!source) throw new ApplicationError("NOT_FOUND", "The task was not found.");
        if (source.version !== input.expectedVersion) {
          throw new ApplicationError("CONFLICT", "The task changed before it was split.");
        }
        if (source.completedAt !== null) {
          throw new ApplicationError("CONFLICT", "A completed task cannot be split.");
        }
        if (source.plannedMinutes === null) {
          throw new ApplicationError("CONFLICT", "Set a duration before splitting this task.");
        }
        if (source.originKind !== null) {
          throw new ApplicationError("CONFLICT", "Calendar events cannot be split into tasks.");
        }
        if (await scoped.recurrence.getByTask(ownerId, source.id)) {
          throw new ApplicationError("CONFLICT", "Recurring tasks cannot be split.");
        }
        if (await scoped.checklists.getParentForLinkedTask(ownerId, source.id)) {
          throw new ApplicationError("CONFLICT", "Checklist tasks cannot be split.");
        }

        const [globalLabels, listLabels] = await Promise.all([
          scoped.labels.getForTask(ownerId, source.id),
          source.listId
            ? scoped.labels.getForTask(ownerId, source.id, { listId: source.listId })
            : Promise.resolve([])
        ]);
        const updatedSource = await scoped.tasks.update(
          ownerId,
          source.id,
          { plannedMinutes: input.originalPlannedMinutes },
          { expectedVersion: source.version }
        );
        const nextStart =
          source.plannedStartMinutes === null
            ? null
            : source.plannedStartMinutes + input.originalPlannedMinutes < 1440
              ? source.plannedStartMinutes + input.originalPlannedMinutes
              : null;
        let created = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
          id: input.createdTaskId,
          title: source.title,
          notes: source.notes,
          plannedMinutes: input.createdPlannedMinutes,
          plannedStartMinutes: nextStart,
          priority: source.priority,
          plannedDate: source.plannedDate,
          backlogWeekStart: source.backlogWeekStart,
          sortKey: source.sortKey + 0.5,
          listId: source.listId,
          organizationSortKey:
            source.organizationSortKey === null ? undefined : source.organizationSortKey + 0.5,
          dueDate: source.dueDate,
          dueTime: source.dueTime
        });
        if (globalLabels.length > 0) {
          const assigned = await scoped.labels.setTaskLabels(ownerId, created.id, {
            expectedTaskVersion: created.version,
            labelIds: globalLabels.map(({ id }) => id)
          });
          created = { ...created, version: assigned.taskVersion };
        }
        if (source.listId && listLabels.length > 0) {
          const assigned = await scoped.labels.setTaskLabels(
            ownerId,
            created.id,
            {
              expectedTaskVersion: created.version,
              labelIds: listLabels.map(({ id }) => id)
            },
            { listId: source.listId }
          );
          created = { ...created, version: assigned.taskVersion };
        }
        return {
          sourceTaskId: updatedSource.id,
          sourceTaskVersion: updatedSource.version,
          originalPlannedMinutes: input.originalPlannedMinutes,
          createdTaskId: created.id,
          createdTaskVersion: created.version,
          createdPlannedMinutes: input.createdPlannedMinutes
        };
      });
    },

    async applyChecklistTasksV3(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const parent = await scoped.tasks.getById(ownerId, input.taskId);
        if (!parent) throw new ApplicationError("NOT_FOUND", "The task was not found.");
        const [parentLink, recurrence, currentRows] = await Promise.all([
          scoped.checklists.getParentForLinkedTask(ownerId, parent.id),
          scoped.recurrence.getByTask(ownerId, parent.id),
          scoped.checklists.listForTask(ownerId, parent.id)
        ]);
        const parentFacts = {
          parentTaskId: parentLink?.parentTaskId ?? null,
          recurring: recurrence !== null
        };
        const current = canonicalChecklistTasks(currentRows);
        const unchanged = () => ({
          taskId: parent.id,
          taskVersion: parent.version,
          items: current,
          undo: null
        });
        const command = input.command;
        let next: ChecklistRuleItem[];
        let undo: taskAdvancedChecklists.ChecklistUndoTokenV3 | null = null;

        if (command.kind === "add") {
          requireChecklistRule(checklistAddViolation(parentFacts, current, command.items));
          const pending = newChecklistAdditions(current, command.items);
          // An add that already happened changes nothing.
          if (pending.length === 0) return unchanged();
          const fields = checklistChildFields(parent);
          for (const item of pending) {
            await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
              id: item.taskId,
              title: checklistItemTitle(item.title),
              ...fields
            });
          }
          next = addChecklistItems(current, command.items, command);
        } else if (command.kind === "reorder") {
          const moved = reorderChecklistItem(current, command.childTaskId, command);
          if (!moved) throw new ApplicationError("NOT_FOUND", "The checklist task was not found.");
          next = moved;
        } else if (command.kind === "remove") {
          const removal = removeChecklistItem(current, command.childTaskId);
          // Removing a child that is no longer linked here already happened.
          if (!removal) return unchanged();
          const child = await scoped.tasks.getById(ownerId, command.childTaskId);
          if (child) {
            await scoped.tasks.trash(
              ownerId,
              child.id,
              { expectedVersion: child.version },
              async (taskDatabase) => {
                await cancelTaskLifecycleReminder(
                  repositoriesFor(taskDatabase).reminders,
                  ownerId,
                  child.id,
                  "task_trashed"
                );
              }
            );
          }
          next = removal.items;
          undo = {
            childTaskId: command.childTaskId,
            itemId: removal.removed.id,
            itemVersion: removal.removed.version,
            ...removal.anchor
          };
        } else {
          // A restore that already happened changes nothing.
          if (
            checklistRestoreApplied(current, { id: command.itemId, taskId: command.childTaskId })
          ) {
            return unchanged();
          }
          requireChecklistRule(checklistRestoreViolation(parentFacts, current));
          const child = await scoped.tasks.getByIdIncludingTrash(ownerId, command.childTaskId);
          if (!child) {
            throw new ApplicationError("NOT_FOUND", "The checklist task was not found.");
          }
          const [childLink, childRows] = await Promise.all([
            scoped.checklists.getParentForLinkedTask(ownerId, child.id),
            "deletedAt" in child
              ? Promise.resolve([])
              : scoped.checklists.listForTask(ownerId, child.id)
          ]);
          if (
            checklistRestoreChildChanged({
              parentTaskId: childLink?.parentTaskId ?? null,
              hasChecklist: childRows.length > 0
            })
          ) {
            throw new ApplicationError("CONFLICT", CHECKLIST_RULE_MESSAGES["nested-parent"]);
          }
          let childVersion = child.version;
          if ("deletedAt" in child) {
            childVersion = (
              await scoped.tasks.restore(ownerId, child.id, { expectedVersion: child.version })
            ).version;
          }
          // The child rejoins its parent's current List.
          const listId = checklistChildListId(parent);
          if (child.listId !== listId) {
            await scoped.lists.assignTasks(
              ownerId,
              { taskIds: [child.id], listId },
              { expectedVersions: { [child.id]: childVersion } }
            );
          }
          next = restoreChecklistItem(
            current,
            {
              id: command.itemId,
              taskId: child.id,
              title: child.title,
              completed: child.completedAt !== null,
              version: command.itemVersion
            },
            command
          );
        }

        const persisted = await scoped.checklists.replace(ownerId, parent.id, {
          expectedTaskVersion: parent.version,
          expectedItemVersions: Object.fromEntries(
            currentRows.map(({ id, version }) => [id, version])
          ),
          items: next.map(checklistItemRecord)
        });
        return {
          taskId: parent.id,
          taskVersion: persisted.taskVersion,
          items: canonicalChecklistTasks(persisted.items),
          undo
        };
      });
    },

    async splitTaskDurationV2(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const source = await scoped.tasks.getById(ownerId, input.sourceTaskId);
        if (!source) throw new ApplicationError("NOT_FOUND", "The task was not found.");
        if (input.expected && source.plannedMinutes !== input.expected.plannedMinutes) {
          throw new ApplicationError("CONFLICT", "The task estimate changed before it was split.", {
            details: { fields: ["plannedMinutes"] }
          });
        }
        if (source.version !== input.expectedVersion) {
          throw new ApplicationError("CONFLICT", "The task changed before it was split.");
        }
        const [recurrence, parentLink] = await Promise.all([
          scoped.recurrence.getByTask(ownerId, source.id),
          scoped.checklists.getParentForLinkedTask(ownerId, source.id)
        ]);
        requireChecklistRule(
          splitSourceViolation({
            completed: source.completedAt !== null,
            plannedMinutes: source.plannedMinutes,
            calendarEvent: source.originKind !== null,
            recurring: recurrence !== null,
            parentTaskId: parentLink?.parentTaskId ?? null
          })
        );

        const [globalLabels, listLabels, placementTasks, listTasks] = await Promise.all([
          scoped.labels.getForTask(ownerId, source.id),
          source.listId
            ? scoped.labels.getForTask(ownerId, source.id, { listId: source.listId })
            : Promise.resolve([]),
          scoped.tasks.getPlacement(ownerId, {
            plannedDate: source.plannedDate,
            backlogWeekStart: source.backlogWeekStart
          }),
          scoped.lists.getTasks(ownerId, source.listId)
        ]);
        const position = splitCreatedPosition(
          checklistPositionOf(source),
          placementTasks.map(checklistPositionOf),
          listTasks.map(checklistPositionOf)
        );
        const updatedSource = await scoped.tasks.update(
          ownerId,
          source.id,
          { plannedMinutes: input.originalPlannedMinutes },
          { expectedVersion: source.version }
        );
        let created = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
          id: input.createdTaskId,
          title: source.title,
          notes: source.notes,
          plannedMinutes: input.createdPlannedMinutes,
          plannedStartMinutes: splitCreatedStartMinutes(
            source.plannedStartMinutes,
            input.originalPlannedMinutes
          ),
          priority: source.priority,
          plannedDate: source.plannedDate,
          backlogWeekStart: source.backlogWeekStart,
          sortKey: legacySortKeyOf(position.positionKey),
          listId: source.listId,
          organizationSortKey: position.organizationSortKey,
          dueDate: source.dueDate,
          dueTime: source.dueTime
        });
        await storeExactPositionKey(database, ownerId, created, position.positionKey);
        if (globalLabels.length > 0) {
          const assigned = await scoped.labels.setTaskLabels(ownerId, created.id, {
            expectedTaskVersion: created.version,
            labelIds: globalLabels.map(({ id }) => id)
          });
          created = { ...created, version: assigned.taskVersion };
        }
        if (source.listId && listLabels.length > 0) {
          const assigned = await scoped.labels.setTaskLabels(
            ownerId,
            created.id,
            {
              expectedTaskVersion: created.version,
              labelIds: listLabels.map(({ id }) => id)
            },
            { listId: source.listId }
          );
          created = { ...created, version: assigned.taskVersion };
        }
        return {
          sourceTaskId: updatedSource.id,
          sourceTaskVersion: updatedSource.version,
          originalPlannedMinutes: input.originalPlannedMinutes,
          createdTaskId: created.id,
          createdTaskVersion: created.version,
          createdPlannedMinutes: input.createdPlannedMinutes
        };
      });
    },

    async groupTasksAsChecklistTasksV4(ownerId, input) {
      return repositories().tasks.runOwnerTransaction(ownerId, async (database) => {
        const scoped = repositoriesFor(database);
        const sourceTasks = await Promise.all(
          input.sourceTaskIds.map((taskId) => scoped.tasks.getById(ownerId, taskId))
        );
        const facts = await Promise.all(
          sourceTasks.map(async (task) => {
            if (!task) return null;
            const [parentLink, recurrence, childRows] = await Promise.all([
              scoped.checklists.getParentForLinkedTask(ownerId, task.id),
              scoped.recurrence.getByTask(ownerId, task.id),
              scoped.checklists.listForTask(ownerId, task.id)
            ]);
            return {
              task,
              parentTaskId: parentLink?.parentTaskId ?? null,
              hasChecklist: childRows.length > 0,
              recurring: recurrence !== null
            };
          })
        );
        // With expectations, any difference refuses the whole group as one conflict.
        if (input.expected) {
          const changed = new Set<string>();
          for (const [index, fact] of facts.entries()) {
            if (!fact) {
              changed.add("task");
              continue;
            }
            const expected = input.expected[input.sourceTaskIds[index]!]!;
            for (const field of groupSourceChanges(
              { ...fact, ...placementOf(fact.task) },
              expected
            )) {
              changed.add(field);
            }
          }
          if (changed.size > 0) {
            throw new ApplicationError(
              "CONFLICT",
              "A selected task changed before the group was created.",
              { details: { fields: [...changed] } }
            );
          }
        }
        if (facts.some((fact) => fact === null)) {
          throw new ApplicationError("NOT_FOUND", "A selected task was not found.");
        }
        const sources = facts as NonNullable<(typeof facts)[number]>[];
        for (const fact of sources) {
          if (fact.task.version !== input.expectedVersions[fact.task.id]) {
            throw new ApplicationError(
              "CONFLICT",
              "A selected task changed before the group was created."
            );
          }
          requireChecklistRule(groupSourceViolation(fact));
        }

        const tasksToGroup = sources.map(({ task }) => task);
        const plan = planChecklistGroup(tasksToGroup);
        const [unplacedTasks, braindumpTasks] = await Promise.all([
          plan.placement
            ? Promise.resolve([])
            : scoped.tasks.getPlacement(ownerId, { plannedDate: null, backlogWeekStart: null }),
          plan.sharesList ? Promise.resolve([]) : scoped.lists.getTasks(ownerId, null)
        ]);
        const position = groupParentPosition(
          checklistPositionOf(tasksToGroup[0]!),
          plan,
          unplacedTasks.map(checklistPositionOf),
          braindumpTasks.map(checklistPositionOf)
        );
        const parent = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
          id: input.parentTaskId,
          title: input.title,
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          plannedDate: plan.placement?.plannedDate ?? null,
          backlogWeekStart: plan.placement?.backlogWeekStart ?? null,
          sortKey: legacySortKeyOf(position.positionKey),
          listId: plan.listId,
          organizationSortKey: position.organizationSortKey,
          dueDate: null,
          dueTime: null
        });
        await storeExactPositionKey(database, ownerId, parent, position.positionKey);

        let linkedTasks = tasksToGroup;
        if (!plan.sharesList) {
          linkedTasks = await scoped.lists.assignTasks(
            ownerId,
            { taskIds: input.sourceTaskIds, listId: null },
            { expectedVersions: input.expectedVersions }
          );
        }
        const linkedById = new Map(linkedTasks.map((task) => [task.id, task]));
        const items = groupChecklistItems(
          input.sourceTaskIds.map((taskId) => {
            const task = linkedById.get(taskId)!;
            return { id: task.id, title: task.title, completed: task.completedAt !== null };
          }),
          input.sourceTaskIds.map((_, index) => input.itemIds?.[index] ?? randomUUID())
        );

        const checklist = await scoped.checklists.replace(ownerId, parent.id, {
          expectedTaskVersion: parent.version,
          expectedItemVersions: {},
          items: items.map(checklistItemRecord)
        });

        linkedTasks = await scoped.tasks.touchRelationshipMetadata(ownerId, {
          taskIds: input.sourceTaskIds,
          expectedVersions: Object.fromEntries(linkedTasks.map(({ id, version }) => [id, version])),
          clearPlacement: true
        });

        return {
          parentTaskId: parent.id,
          parentTaskVersion: checklist.taskVersion,
          parentListId: plan.listId,
          items: canonicalChecklistTasks(checklist.items),
          sourceTaskVersions: Object.fromEntries(
            linkedTasks.map(({ id, version }) => [id, version])
          )
        };
      });
    },

    async reorderListTasks(ownerId, input) {
      const reordered = await repositories().lists.reorderTasksWithPlannerDays(
        ownerId,
        { listId: input.listId, taskIds: input.taskIds },
        { expectedVersions: input.expectedVersions }
      );
      return {
        tasks: reordered.map((task) => ({
          id: task.id,
          version: task.version,
          sortKey: task.sortKey,
          organizationSortKey: task.organizationSortKey ?? task.sortKey
        }))
      };
    },

    async moveTaskInList(ownerId, input) {
      const moved = await moveInListErrors(() =>
        repositories().lists.moveTaskInList(
          ownerId,
          {
            taskId: input.taskId,
            listId: input.listId,
            beforeId: input.beforeId,
            afterId: input.afterId
          },
          { expectedVersion: input.expectedVersion }
        )
      );
      return {
        tasks: moved.map((task) => ({
          id: task.id,
          version: task.version,
          sortKey: task.sortKey,
          organizationSortKey: task.organizationSortKey ?? task.sortKey
        }))
      };
    },

    async getCustomListIcon(ownerId, input) {
      const [list, icon] = await Promise.all([
        repositories().lists.getById(ownerId, input.listId),
        repositories().lists.getCustomIcon(ownerId, input.listId)
      ]);
      if (!list) throw new ApplicationError("NOT_FOUND", "The List was not found.");
      return {
        listId: list.id,
        listVersion: list.version,
        icon: icon ? serializeCustomIcon(icon) : null
      };
    },

    async setCustomListIcon(ownerId, input) {
      if (input.icon) await assertValidCustomIcon(input.icon);
      const persisted = await repositories().lists.setCustomIcon(
        ownerId,
        input.listId,
        input.icon,
        input.expectedVersion
      );
      return {
        listId: input.listId,
        listVersion: persisted.listVersion,
        icon: persisted.icon ? serializeCustomIcon(persisted.icon) : null
      };
    },

    async getCustomLabelIcon(ownerId, input) {
      const [label, icon] = await Promise.all([
        repositories().labels.getById(ownerId, input.labelId),
        repositories().labels.getCustomIcon(ownerId, input.labelId)
      ]);
      if (!label) throw new ApplicationError("NOT_FOUND", "The label was not found.");
      return {
        labelId: label.id,
        labelVersion: label.version,
        icon: icon ? serializeCustomIcon(icon) : null
      };
    },

    async setCustomLabelIcon(ownerId, input) {
      if (input.icon) await assertValidCustomIcon(input.icon);
      const persisted = await repositories().labels.setCustomIcon(
        ownerId,
        input.labelId,
        input.icon,
        input.expectedVersion
      );
      return {
        labelId: input.labelId,
        labelVersion: persisted.labelVersion,
        icon: persisted.icon ? serializeCustomIcon(persisted.icon) : null
      };
    },

    async listLabels(ownerId, input) {
      const [labels, customIconLabelIds] = await Promise.all([
        repositories().labels.list(ownerId, input),
        repositories().labels.listCustomIconLabelIds(ownerId)
      ]);
      const withCustomIcon = new Set(customIconLabelIds);
      return labels.map((label) => canonicalLabel(label, withCustomIcon.has(label.id)));
    },

    async reorderLabels(ownerId, input) {
      const reordered = await repositories().labels.reorder(ownerId, input);
      const withCustomIcon = new Set(await repositories().labels.listCustomIconLabelIds(ownerId));
      return reordered.map((label) => canonicalLabel(label, withCustomIcon.has(label.id)));
    },

    async getTaskLabels(ownerId, taskId) {
      const [task, labels, customIconLabelIds] = await Promise.all([
        repositories().tasks.getById(ownerId, taskId),
        repositories().labels.getForTask(ownerId, taskId),
        repositories().labels.listCustomIconLabelIds(ownerId)
      ]);
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      const withCustomIcon = new Set(customIconLabelIds);
      return {
        taskId,
        taskVersion: task.version,
        labels: labels.map((label) => canonicalLabel(label, withCustomIcon.has(label.id)))
      };
    },

    async applyLabel(ownerId, command) {
      const current = (await repositories().labels.list(ownerId, { archived: "all" })).map(
        (label) => canonicalLabel(label)
      );
      requireDomainResult(taskAdvancedLabelsAndSavedViews.applyLabelCommand(current, command));
      const persisted =
        command.kind === "create"
          ? await repositories().labels.create(ownerId, {
              id: command.id,
              name: command.name,
              colorToken: command.colorToken,
              icon: command.icon,
              expectedCount: command.expectedCount
            })
          : command.kind === "rename"
            ? await repositories().labels.rename(
                ownerId,
                command.labelId,
                command.name,
                command.expectedVersion
              )
            : command.kind === "set_color"
              ? await repositories().labels.setColor(
                  ownerId,
                  command.labelId,
                  command.colorToken,
                  command.expectedVersion
                )
              : command.kind === "set_icon"
                ? await repositories().labels.setIcon(
                    ownerId,
                    command.labelId,
                    command.icon,
                    command.expectedVersion
                  )
                : await repositories().labels.setArchived(
                    ownerId,
                    command.labelId,
                    command.kind === "archive",
                    command.expectedVersion
                  );
      return canonicalLabel(
        persisted,
        command.kind === "create"
          ? false
          : (await repositories().labels.getCustomIcon(ownerId, command.labelId)) !== null
      );
    },

    async applyLabelV2(ownerId, command) {
      const persisted = await applyLabelCommandV2(repositories().labels, ownerId, null, command);
      return canonicalLabel(
        persisted,
        command.kind === "create"
          ? false
          : (await repositories().labels.getCustomIcon(ownerId, persisted.id)) !== null
      );
    },

    async assignLabels(ownerId, input) {
      const persisted = await repositories().labels.setTaskLabels(ownerId, input.taskId, {
        expectedTaskVersion: input.expectedTaskVersion,
        labelIds: input.labelIds
      });
      const withCustomIcon = new Set(await repositories().labels.listCustomIconLabelIds(ownerId));
      return {
        taskId: input.taskId,
        taskVersion: persisted.taskVersion,
        labels: persisted.labels.map((label) => canonicalLabel(label, withCustomIcon.has(label.id)))
      };
    },

    async removeLabel(ownerId, input) {
      const current = (await repositories().labels.list(ownerId, { archived: "all" })).map(
        (label) => canonicalLabel(label)
      );
      requireDomainResult(taskAdvancedLabelsAndSavedViews.validateLabelRemoval(current, input));
      const removed = await repositories().labels.remove(ownerId, input.labelId, {
        expectedVersion: input.expectedVersion
      });
      return {
        labelId: removed.labelId,
        removed: true,
        version: removed.version
      };
    },

    async listListLabels(ownerId, input) {
      const list = await repositories().lists.getById(ownerId, input.listId);
      if (!list) throw new ApplicationError("NOT_FOUND", "The List was not found.");
      const [labels, customIconLabelIds] = await Promise.all([
        repositories().labels.list(ownerId, {
          archived: input.archived,
          listId: input.listId
        }),
        repositories().labels.listCustomIconLabelIds(ownerId)
      ]);
      const withCustomIcon = new Set(customIconLabelIds);
      return labels.map((label) => canonicalListLabel(label, withCustomIcon.has(label.id)));
    },

    async getTaskListLabels(ownerId, input) {
      const [task, list] = await Promise.all([
        repositories().tasks.getById(ownerId, input.taskId),
        repositories().lists.getById(ownerId, input.listId)
      ]);
      if (!task || !list) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      if (task.listId !== input.listId) {
        throw new ApplicationError("CONFLICT", "The task belongs to another List.");
      }
      const [labels, customIconLabelIds] = await Promise.all([
        repositories().labels.getForTask(ownerId, input.taskId, { listId: input.listId }),
        repositories().labels.listCustomIconLabelIds(ownerId)
      ]);
      const withCustomIcon = new Set(customIconLabelIds);
      return {
        taskId: input.taskId,
        taskVersion: task.version,
        labels: labels.map((label) => canonicalListLabel(label, withCustomIcon.has(label.id)))
      };
    },

    async applyListLabel(ownerId, listId, command) {
      const list = await repositories().lists.getById(ownerId, listId);
      if (!list) throw new ApplicationError("NOT_FOUND", "The List was not found.");
      if (list.archivedAt !== null) {
        throw new ApplicationError("CONFLICT", "Restore the List before changing its labels.");
      }
      const current = (await repositories().labels.list(ownerId, { archived: "all", listId })).map(
        (label) => canonicalListLabel(label)
      );
      requireDomainResult(
        taskAdvancedLabelsAndSavedViews.applyListLabelCommand(listId, current, command)
      );
      const persisted =
        command.kind === "create"
          ? await repositories().labels.create(ownerId, {
              id: command.id,
              listId,
              name: command.name,
              colorToken: command.colorToken,
              icon: command.icon,
              expectedCount: command.expectedCount
            })
          : command.kind === "rename"
            ? await repositories().labels.rename(
                ownerId,
                command.labelId,
                command.name,
                command.expectedVersion
              )
            : command.kind === "set_color"
              ? await repositories().labels.setColor(
                  ownerId,
                  command.labelId,
                  command.colorToken,
                  command.expectedVersion
                )
              : command.kind === "set_icon"
                ? await repositories().labels.setIcon(
                    ownerId,
                    command.labelId,
                    command.icon,
                    command.expectedVersion
                  )
                : await repositories().labels.setArchived(
                    ownerId,
                    command.labelId,
                    command.kind === "archive",
                    command.expectedVersion
                  );
      if (persisted.listId !== listId) {
        throw new ApplicationError("NOT_FOUND", "The List label was not found.");
      }
      return canonicalListLabel(
        persisted,
        command.kind === "create"
          ? false
          : (await repositories().labels.getCustomIcon(ownerId, command.labelId)) !== null
      );
    },

    async applyListLabelV2(ownerId, listId, command) {
      const persisted = await applyLabelCommandV2(repositories().labels, ownerId, listId, command);
      return canonicalListLabel(
        persisted,
        command.kind === "create"
          ? false
          : (await repositories().labels.getCustomIcon(ownerId, persisted.id)) !== null
      );
    },

    async assignListLabels(ownerId, input) {
      const persisted = await repositories().labels.setTaskLabels(
        ownerId,
        input.taskId,
        {
          expectedTaskVersion: input.expectedTaskVersion,
          labelIds: input.labelIds
        },
        { listId: input.listId }
      );
      const withCustomIcon = new Set(await repositories().labels.listCustomIconLabelIds(ownerId));
      return {
        taskId: input.taskId,
        taskVersion: persisted.taskVersion,
        labels: persisted.labels.map((label) =>
          canonicalListLabel(label, withCustomIcon.has(label.id))
        )
      };
    },

    /**
     * v1 with an optional compare-and-set base, checked in ADR 0026's order
     * (2026-11-08 amendment) before anything is written:
     * 1. the task must still belong to `listId`, whose List is not archived;
     * 2. every target label must exist in that List, so a removed label
     *    conflicts; a newly added archived label conflicts, while one the task
     *    already has may stay, as in v1 (ADR 0026 step 2, owner decision of
     *    2026-12-10);
     * 3. an assignment set equal to the target writes nothing, whatever the
     *    task version;
     * 4. a set that differs from `previousLabelIds` conflicts.
     * Every failure is a `CONFLICT` with a `details.reason` for the sync adapter.
     */
    async assignListLabelsV2(ownerId, input) {
      const task = await repositories().tasks.getById(ownerId, input.taskId);
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      if (task.listId !== input.listId) {
        throw new ApplicationError("CONFLICT", "The task belongs to another List.", {
          details: { reason: "list_changed" }
        });
      }
      const [list, assigned, catalog] = await Promise.all([
        repositories().lists.getById(ownerId, input.listId),
        repositories().labels.getForTask(ownerId, input.taskId, { listId: input.listId }),
        repositories().labels.list(ownerId, { archived: "all", listId: input.listId })
      ]);
      if (!list) throw new ApplicationError("NOT_FOUND", "The List was not found.");
      if (list.archivedAt !== null) {
        throw new ApplicationError("CONFLICT", "Restore the List before changing its labels.", {
          details: { reason: "list_archived" }
        });
      }
      const catalogById = new Map(catalog.map((label) => [label.id, label]));
      if (input.labelIds.some((labelId) => !catalogById.has(labelId))) {
        throw new ApplicationError("CONFLICT", "A label was removed from the List.", {
          details: { reason: "label_missing" }
        });
      }
      const assignedIds = assigned.map(({ id }) => id);
      const assignedSet = new Set(assignedIds);
      if (
        input.labelIds.some(
          (labelId) => !assignedSet.has(labelId) && catalogById.get(labelId)!.archivedAt !== null
        )
      ) {
        throw new ApplicationError("CONFLICT", "Restore the archived label before assigning it.", {
          details: { reason: "label_archived" }
        });
      }
      const sameIds = (left: readonly string[], right: readonly string[]) =>
        left.length === right.length && [...left].sort().join() === [...right].sort().join();
      if (sameIds(assignedIds, input.labelIds)) {
        const withCustomIcon = new Set(await repositories().labels.listCustomIconLabelIds(ownerId));
        const assignedById = new Map(assigned.map((label) => [label.id, label]));
        return {
          taskId: input.taskId,
          taskVersion: task.version,
          labels: input.labelIds.map((labelId) =>
            canonicalListLabel(assignedById.get(labelId)!, withCustomIcon.has(labelId))
          )
        };
      }
      if (input.previousLabelIds !== undefined && !sameIds(assignedIds, input.previousLabelIds)) {
        throw new ApplicationError("CONFLICT", "The task's List labels changed.", {
          details: { reason: "list_labels_changed" }
        });
      }
      const persisted = await repositories().labels.setTaskLabels(
        ownerId,
        input.taskId,
        { expectedTaskVersion: input.expectedTaskVersion, labelIds: input.labelIds },
        { listId: input.listId }
      );
      const withCustomIcon = new Set(await repositories().labels.listCustomIconLabelIds(ownerId));
      return {
        taskId: input.taskId,
        taskVersion: persisted.taskVersion,
        labels: persisted.labels.map((label) =>
          canonicalListLabel(label, withCustomIcon.has(label.id))
        )
      };
    },

    async removeListLabel(ownerId, input) {
      const current = (
        await repositories().labels.list(ownerId, {
          archived: "all",
          listId: input.listId
        })
      ).map((label) => canonicalListLabel(label));
      requireDomainResult(
        taskAdvancedLabelsAndSavedViews.validateListLabelRemoval(input.listId, current, input)
      );
      const removed = await repositories().labels.remove(ownerId, input.labelId, {
        expectedVersion: input.expectedVersion
      });
      return {
        labelId: removed.labelId,
        removed: true,
        version: removed.version
      };
    },

    async listStatuses(ownerId, input) {
      return canonicalStatusCatalog(
        await repositories().statuses.listCatalog(ownerId, input.listId)
      );
    },

    async updateStatusCatalog(ownerId, command) {
      return canonicalStatusCatalog(
        command.kind === "replace"
          ? await repositories().statuses.replaceCatalog(
              ownerId,
              command.listId,
              command.expectedVersion,
              command.statuses
            )
          : await repositories().statuses.setListMode(
              ownerId,
              command.listId,
              command.inherited,
              command.expectedVersion
            )
      );
    },

    async getTaskStatuses(ownerId, input) {
      return (await repositories().statuses.getForTasks(ownerId, input.taskIds))
        .filter((selection) => selection.catalog.listId !== null && selection.status !== null)
        .map(canonicalStatusSelection);
    },

    async assignTaskStatus(ownerId, input) {
      return canonicalStatusSelection(await assignStatus(ownerId, input));
    },

    async listStatusesV2(ownerId, input) {
      return canonicalStatusCatalogV2(
        await repositories().statuses.listCatalog(ownerId, input.listId)
      );
    },

    async updateStatusCatalogV2(ownerId, command) {
      const catalog =
        command.kind === "replace"
          ? await repositories().statuses.replaceCatalog(
              ownerId,
              command.listId,
              command.expectedVersion,
              command.statuses
            )
          : command.kind === "set_list_mode"
            ? await repositories().statuses.setListMode(
                ownerId,
                command.listId,
                command.inherited,
                command.expectedVersion
              )
            : await repositories().statuses.setListSettings(
                ownerId,
                command.listId,
                { enabled: command.enabled, assignByDefault: command.assignByDefault },
                command.expectedVersion
              );
      return canonicalStatusCatalogV2(catalog);
    },

    async getTaskStatusesV2(ownerId, input) {
      return (await repositories().statuses.getForTasks(ownerId, input.taskIds))
        .filter((selection) => selection.catalog.listId !== null)
        .map(canonicalStatusSelectionV2);
    },

    async assignTaskStatusV2(ownerId, input) {
      return canonicalStatusSelectionV2(await assignStatus(ownerId, input));
    },

    async listStatusesV3(ownerId, input) {
      return canonicalStatusCatalogV3(
        await repositories().statuses.listCatalog(ownerId, input.listId)
      );
    },

    async updateStatusCatalogV3(ownerId, command) {
      const catalog =
        command.kind === "replace"
          ? await repositories().statuses.replaceCatalog(
              ownerId,
              command.listId,
              command.expectedVersion,
              command.statuses
            )
          : command.kind === "set_list_mode"
            ? await repositories().statuses.setListMode(
                ownerId,
                command.listId,
                command.inherited,
                command.expectedVersion
              )
            : await repositories().statuses.setListSettings(
                ownerId,
                command.listId,
                { enabled: command.enabled, assignByDefault: command.assignByDefault },
                command.expectedVersion
              );
      return canonicalStatusCatalogV3(catalog);
    },

    async getTaskStatusesV3(ownerId, input) {
      return (await repositories().statuses.getForTasks(ownerId, input.taskIds)).map(
        canonicalStatusSelectionV3
      );
    },

    async assignTaskStatusV3(ownerId, input) {
      return canonicalStatusSelectionV3(await assignStatus(ownerId, input, true));
    },

    /**
     * v3 with optional expected values, checked in ADR 0032's order before
     * anything is written (2026-11-08 amendment). Identity is the definition:
     * a rename, colour, order, or default change applies, while a different
     * catalog, a disabled scope, a missing definition, or a changed category
     * is a `CONFLICT` with a `details.reason` for the sync adapter.
     *
     * The no-op needs the owner's stored choice to equal `statusId`, and the
     * task to show it. Choosing a status the task shows only as a default
     * still stores the choice, as v3 does, so a later default change leaves
     * it alone. `previousStatusId` is compared with the status the task shows,
     * which is what a caller reads.
     */
    async assignTaskStatusV4(ownerId, input) {
      const preloaded = await readTaskStatus(ownerId, input.taskId);
      const [current, task] = preloaded;
      if (!task) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      if (!current) {
        throw new ApplicationError("CONFLICT", "Statuses are not enabled for this task.", {
          details: { reason: "status_scope_disabled" }
        });
      }
      if (input.expectedCatalogId !== undefined && current.catalog.id !== input.expectedCatalogId) {
        throw new ApplicationError("CONFLICT", "The task's status workflow changed.", {
          details: { reason: "status_catalog_changed" }
        });
      }
      const shownStatusId = current.status?.id ?? null;
      if (current.selectedStatusId === input.statusId && shownStatusId === input.statusId) {
        return canonicalStatusSelectionV3(current);
      }
      if (input.previousStatusId !== undefined && shownStatusId !== input.previousStatusId) {
        throw new ApplicationError("CONFLICT", "The task's status changed.", {
          details: { reason: "status_changed" }
        });
      }
      const next = current.catalog.statuses.find(({ id }) => id === input.statusId);
      if (!next) {
        throw new ApplicationError("CONFLICT", "The status was removed from the workflow.", {
          details: { reason: "status_missing" }
        });
      }
      if (input.expectedCategory !== undefined && next.category !== input.expectedCategory) {
        throw new ApplicationError("CONFLICT", "The status's progress category changed.", {
          details: { reason: "status_category_changed" }
        });
      }
      return canonicalStatusSelectionV3(await assignStatus(ownerId, input, true, preloaded));
    },

    async listWorkSessions(ownerId, taskId) {
      return (await repositories().workSessions.listForTask(ownerId, taskId)).map(
        canonicalWorkSession
      );
    },

    async getWorkSession(ownerId, sessionId, actor) {
      const result = await repositories().workSessions.getById(ownerId, sessionId, actor);
      return result
        ? { session: canonicalWorkSession(result.session), taskVersion: result.taskVersion }
        : null;
    },

    async startWorkSession(ownerId, input) {
      const { idempotencyKey: _idempotencyKey, ...command } = input;
      const result = await repositories().workSessions.start(ownerId, command);
      return { session: canonicalWorkSession(result.session), taskVersion: result.taskVersion };
    },

    async updateWorkSession(ownerId, input) {
      const { idempotencyKey: _idempotencyKey, ...command } = input;
      const result = await repositories().workSessions.update(ownerId, command);
      return { session: canonicalWorkSession(result.session), taskVersion: result.taskVersion };
    },

    async listSavedViews(ownerId, input) {
      return (await repositories().savedViews.list(ownerId, input)).map(canonicalSavedView);
    },

    async getSavedView(ownerId, viewId) {
      const view = await repositories().savedViews.getById(ownerId, viewId);
      return view ? canonicalSavedView(view) : null;
    },

    async applySavedView(ownerId, command) {
      const current = (await repositories().savedViews.list(ownerId, { archived: "all" })).map(
        canonicalSavedView
      );
      requireDomainResult(
        taskAdvancedLabelsAndSavedViews.applySavedTaskViewCommand(current, command)
      );
      if (command.kind === "create") {
        return canonicalSavedView(
          await repositories().savedViews.create(ownerId, {
            id: command.id,
            name: command.name,
            definition: command.definition,
            expectedCount: command.expectedCount
          })
        );
      }
      if (command.kind === "rename") {
        return canonicalSavedView(
          await repositories().savedViews.update(
            ownerId,
            command.viewId,
            { name: command.name },
            command.expectedVersion
          )
        );
      }
      if (command.kind === "update_definition") {
        return canonicalSavedView(
          await repositories().savedViews.update(
            ownerId,
            command.viewId,
            { definition: command.definition },
            command.expectedVersion
          )
        );
      }
      if (command.kind === "reorder") {
        const moved = await repositories().savedViews.move(
          ownerId,
          command.viewId,
          command.targetIndex,
          command.expectedVersion
        );
        const view = moved.find(({ id }) => id === command.viewId);
        if (!view) throw new AdvancedEntityNotFoundError("saved view");
        return canonicalSavedView(view);
      }
      return canonicalSavedView(
        await repositories().savedViews.setArchived(
          ownerId,
          command.viewId,
          command.kind === "archive",
          command.expectedVersion
        )
      );
    },

    async applySavedViewV2(ownerId, command) {
      const savedViews = repositories().savedViews;
      return canonicalSavedView(
        await withSavedViewCatalogConflicts(() => {
          switch (command.kind) {
            case "create":
              return savedViews.createWithId(ownerId, {
                id: command.id,
                name: command.name,
                definition: command.definition
              });
            case "update":
              return savedViews.updateFields(ownerId, command.viewId, {
                values: command.values,
                ...(command.expected ? { expected: command.expected } : {})
              });
            case "move":
              return savedViews.moveAnchored(ownerId, command.viewId, {
                afterId: command.afterId,
                beforeId: command.beforeId
              });
          }
        })
      );
    },

    async previewImport(ownerId, input) {
      const activeRepositories = repositories();
      const now = new Date();
      await activeRepositories.imports.purgeExpiredPreviewsForOwner(ownerId, {
        limit: 25,
        now
      });
      const [lists, labels] = await Promise.all([
        Promise.all([
          activeRepositories.lists.list(ownerId),
          activeRepositories.lists.list(ownerId, { archived: true })
        ]).then((values) => values.flat()),
        activeRepositories.labels.list(ownerId, { archived: "all" })
      ]);
      const preview = taskAdvancedImports.buildImportPreview(
        {
          batchId: input.batchId,
          source: input.source,
          sourceFingerprint: input.sourceFingerprint,
          mappingVersion: input.mappingVersion,
          timezone: input.timezone,
          fileSizeBytes: input.fileSizeBytes,
          rows: input.rows,
          existingLists: lists.map(({ id, name }) => ({ id, name })),
          existingLabels: labels.map(({ id, name }) => ({ id, name }))
        },
        digestPort
      );
      const staged = await activeRepositories.imports.stagePreview(ownerId, {
        id: preview.batchId,
        source: preview.source,
        sourceFingerprint: preview.sourceFingerprint,
        mappingVersion: preview.mappingVersion,
        timezone: preview.timezone,
        previewVersion: 1,
        previewFingerprint: preview.previewFingerprint,
        taskCount: preview.totals.tasks,
        blockingErrorCount: preview.totals.invalidRows,
        expiresAt: new Date(now.getTime() + 23 * 60 * 60 * 1000),
        rows: preview.rows.map((row) => ({
          sourceRow: row.sourceRow,
          sourceId: row.status === "valid" ? row.row.sourceId : null,
          status: row.status,
          payload: row
        }))
      });
      if (
        staged.replayed &&
        (staged.batch.batch.status !== "preview_ready" || staged.batch.rows.length === 0)
      ) {
        throw new ApplicationError(
          "CONFLICT",
          "The staged import preview is no longer available. Create a new preview."
        );
      }
      return {
        preview: staged.replayed ? importPreviewFromView(staged.batch) : preview,
        batch: canonicalImportBatch(staged.batch)
      };
    },

    async commitImport(ownerId, input) {
      const current = await repositories().imports.getById(ownerId, input.batchId);
      if (!current) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      const state = canonicalImportBatch(current);
      const prepared = requireDomainResult(
        taskAdvancedImports.prepareImportCommit(
          state,
          {
            expectedPreviewVersion: input.expectedPreviewVersion,
            idempotencyKey: input.idempotencyKey
          },
          digestPort
        )
      );
      if (state.status === "committed") return state;
      const beginning = await repositories().imports.beginCommit(ownerId, input.batchId, {
        expectedVersion: current.batch.version,
        idempotencyKey: input.idempotencyKey,
        fingerprint: prepared.batch.commitAttempt!.fingerprint
      });
      if (beginning.batch.batch.status === "committed") {
        return canonicalImportBatch(beginning.batch);
      }

      const committed = await repositories().imports.completeCommit(
        ownerId,
        input.batchId,
        {
          expectedVersion: beginning.batch.batch.version,
          idempotencyKey: input.idempotencyKey
        },
        async (database) => {
          const scoped = repositoriesFor(database);
          const previewRows = beginning.batch.rows
            .map(({ payload }) => taskAdvancedImports.importPreviewRowSchema.parse(payload))
            .filter(
              (
                row
              ): row is Extract<
                ReturnType<typeof taskAdvancedImports.importPreviewRowSchema.parse>,
                { status: "valid" }
              > => row.status === "valid"
            );
          const listsByName = new Map<string, string>();
          const labelsByName = new Map<string, string>();
          const createdEntities: Array<{ kind: "list" | "label"; id: string }> = [];
          const allLabels = await scoped.labels.list(ownerId, { archived: "all" });
          let labelCount = allLabels.length;
          for (const row of previewRows) {
            if (row.list?.kind === "matched") {
              listsByName.set(
                row.list.name.trim().normalize("NFKC").toLocaleLowerCase("en-US"),
                row.list.id
              );
            } else if (row.list) {
              const key = row.list.name.trim().normalize("NFKC").toLocaleLowerCase("en-US");
              if (!listsByName.has(key)) {
                const list = await scoped.lists.create(ownerId, { name: row.list.name });
                listsByName.set(key, list.id);
                createdEntities.push({ kind: "list", id: list.id });
              }
            }
            for (const label of row.labels) {
              const key = label.name.trim().normalize("NFKC").toLocaleLowerCase("en-US");
              if (label.kind === "matched") {
                labelsByName.set(key, label.id);
              } else if (!labelsByName.has(key)) {
                const id = randomUUID();
                const created = await scoped.labels.create(ownerId, {
                  id,
                  name: label.name,
                  expectedCount: labelCount
                });
                labelCount += 1;
                labelsByName.set(key, created.id);
                createdEntities.push({ kind: "label", id: created.id });
              }
            }
          }

          const provenance: Array<{
            taskId: string;
            sourceRow: number;
            initialVersion: number;
          }> = [];
          for (const previewRow of previewRows) {
            const row = previewRow.row;
            const listId = previewRow.list
              ? (listsByName.get(
                  previewRow.list.name.trim().normalize("NFKC").toLocaleLowerCase("en-US")
                ) ?? null)
              : null;
            const placement =
              row.placement.kind === "planned_day"
                ? {
                    plannedDate: row.placement.date,
                    backlogWeekStart: null
                  }
                : row.placement.kind === "weekly_backlog"
                  ? {
                      plannedDate: null,
                      backlogWeekStart: row.placement.weekStart
                    }
                  : { plannedDate: null, backlogWeekStart: null };
            let task = await scoped.tasks.createWithTaskSystemMetadata(ownerId, {
              title: row.title,
              notes: row.notes,
              plannedMinutes: null,
              priority: row.priority,
              ...placement,
              listId,
              dueDate: row.dueDate,
              dueTime: row.dueTime
            });
            if (row.checklistTitles.length > 0) {
              const checklist = await scoped.checklists.replace(ownerId, task.id, {
                expectedTaskVersion: task.version,
                expectedItemVersions: {},
                items: row.checklistTitles.map((title) => ({
                  id: randomUUID(),
                  title,
                  completed: false,
                  version: 1
                }))
              });
              task = (await scoped.tasks.getById(ownerId, task.id))!;
              if (task.version !== checklist.taskVersion) {
                throw new AdvancedEntityConflictError("The imported checklist changed.");
              }
            }
            const labelIds = previewRow.labels.map((label) => {
              const id = labelsByName.get(
                label.name.trim().normalize("NFKC").toLocaleLowerCase("en-US")
              );
              if (!id) throw new AdvancedEntityNotFoundError("label");
              return id;
            });
            if (labelIds.length > 0) {
              const assignment = await scoped.labels.setTaskLabels(ownerId, task.id, {
                expectedTaskVersion: task.version,
                labelIds
              });
              task = (await scoped.tasks.getById(ownerId, task.id))!;
              if (task.version !== assignment.taskVersion) {
                throw new AdvancedEntityConflictError("The imported labels changed.");
              }
            }
            if (row.completed) {
              task = await scoped.tasks.setCompletion(ownerId, task.id, true, new Date(), {
                expectedVersion: task.version
              });
            }
            if (row.recurrence) {
              const anchorDate =
                row.placement.kind === "planned_day" ? row.placement.date : row.dueDate;
              if (!anchorDate) {
                throw new AdvancedEntityConflictError(
                  "An imported recurring task requires a planned or due date."
                );
              }
              await scoped.recurrence.create(ownerId, {
                id: randomUUID(),
                status: "active",
                timezone: beginning.batch.batch.timezone,
                anchorKind: row.placement.kind === "planned_day" ? "planned_date" : "due_date",
                rule: row.recurrence,
                template: {
                  title: row.title,
                  notes: row.notes,
                  plannedMinutes: null,
                  plannedStartMinutes: null,
                  priority: row.priority,
                  organization: listId ? { kind: "list", listId } : { kind: "braindump" },
                  labelIds,
                  checklistTitles: row.checklistTitles,
                  reminder: null
                },
                occurrence: {
                  taskId: task.id,
                  sequence: 1,
                  anchorDate
                }
              });
              task = (await scoped.tasks.getById(ownerId, task.id))!;
            }
            provenance.push({
              taskId: task.id,
              sourceRow: previewRow.sourceRow,
              initialVersion: task.version
            });
          }
          return { tasks: provenance, createdEntities };
        }
      );
      return canonicalImportBatch(committed.batch);
    },

    async getImportStatus(ownerId, batchId) {
      const imports = repositories().imports;
      await imports.purgeExpiredPreviewsForOwner(ownerId, {
        batchId,
        limit: 1
      });
      const value = await imports.getById(ownerId, batchId);
      return value ? canonicalImportBatch(value) : null;
    },

    async cancelImport(ownerId, input) {
      const current = await repositories().imports.getById(ownerId, input.batchId);
      if (!current) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      if (current.batch.previewVersion !== input.expectedPreviewVersion) {
        throw new ApplicationError("CONFLICT", "The import preview has changed.");
      }
      requireDomainResult(taskAdvancedImports.cancelImportBatch(canonicalImportBatch(current)));
      return canonicalImportBatch(
        await repositories().imports.cancelPreview(ownerId, input.batchId, current.batch.version)
      );
    },

    async rollbackImport(ownerId, input) {
      const current = await repositories().imports.getById(ownerId, input.batchId);
      if (!current) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      const activeTasks = await Promise.all(
        current.importedTasks.map(({ taskId }) =>
          repositories().tasks.getByIdIncludingTrash(ownerId, taskId)
        )
      );
      const currentVersions = current.importedTasks.flatMap(({ taskId }) => {
        const task = activeTasks.find((candidate) => candidate?.id === taskId);
        return task ? [{ taskId, initialVersion: task.version }] : [];
      });
      const preparation = requireDomainResult(
        taskAdvancedImports.prepareImportRollback(
          canonicalImportBatch(current),
          {
            idempotencyKey: input.idempotencyKey,
            confirmEditedTasks: input.confirmEditedTasks,
            currentTaskVersions: currentVersions
          },
          digestPort
        )
      );
      if (preparation.kind === "needs_confirmation") {
        return {
          ...preparation,
          editedTaskIds: [...preparation.editedTaskIds]
        };
      }
      const beginning = await repositories().imports.beginRollback(ownerId, input.batchId, {
        expectedVersion: current.batch.version,
        idempotencyKey: input.idempotencyKey,
        fingerprint: preparation.batch.rollbackAttempt!.fingerprint
      });
      if (beginning.batch.batch.status === "rolled_back") {
        return {
          kind: "rolled_back",
          batch: canonicalImportBatch(beginning.batch),
          replayed: true
        };
      }
      const rolledBack = await repositories().imports.completeRollback(
        ownerId,
        input.batchId,
        {
          expectedVersion: beginning.batch.batch.version,
          idempotencyKey: input.idempotencyKey
        },
        async (database) => {
          const scoped = repositoriesFor(database);
          const taskDispositions = [];
          for (const imported of beginning.batch.importedTasks) {
            const { detachedOccurrenceTaskId } = await stopImportedRecurrenceForRollback(
              scoped,
              ownerId,
              imported.taskId
            );
            if (detachedOccurrenceTaskId && detachedOccurrenceTaskId !== imported.taskId) {
              await cancelOccurrenceReminder(
                scoped,
                ownerId,
                detachedOccurrenceTaskId,
                "series_stopped"
              );
            }
            await cancelOccurrenceReminder(scoped, ownerId, imported.taskId, "task_trashed");
            const currentTask = await scoped.tasks.getByIdIncludingTrash(ownerId, imported.taskId);
            if (currentTask && !("deletedAt" in currentTask)) {
              const trashed = await scoped.tasks.trash(ownerId, imported.taskId, {
                expectedVersion: currentTask.version
              });
              taskDispositions.push({
                taskId: imported.taskId,
                disposition: "trashed" as const,
                taskVersion: trashed.version
              });
            } else if (currentTask) {
              taskDispositions.push({
                taskId: imported.taskId,
                disposition: "trashed" as const,
                taskVersion: currentTask.version
              });
            } else {
              taskDispositions.push({
                taskId: imported.taskId,
                disposition: "missing" as const,
                taskVersion: null
              });
            }
          }

          const entityDispositions = [];
          for (const entity of beginning.batch.createdEntities) {
            if (entity.entityKind === "list") {
              const list = await scoped.lists.getById(ownerId, entity.entityId);
              if (!list) {
                entityDispositions.push({
                  kind: "list" as const,
                  id: entity.entityId,
                  disposition: "missing" as const
                });
                continue;
              }
              const remaining = await scoped.lists.getTasks(ownerId, entity.entityId);
              if (remaining.length > 0) {
                entityDispositions.push({
                  kind: "list" as const,
                  id: entity.entityId,
                  disposition: "retained_in_use" as const
                });
              } else if (list.archivedAt) {
                entityDispositions.push({
                  kind: "list" as const,
                  id: entity.entityId,
                  disposition: "archived" as const
                });
              } else {
                await scoped.lists.archive(ownerId, entity.entityId, {
                  expectedVersion: list.version
                });
                entityDispositions.push({
                  kind: "list" as const,
                  id: entity.entityId,
                  disposition: "archived" as const
                });
              }
            } else {
              const label = await scoped.labels.getById(ownerId, entity.entityId);
              if (!label) {
                entityDispositions.push({
                  kind: "label" as const,
                  id: entity.entityId,
                  disposition: "missing" as const
                });
                continue;
              }
              if (label.archivedAt) {
                entityDispositions.push({
                  kind: "label" as const,
                  id: entity.entityId,
                  disposition: "archived" as const
                });
                continue;
              }
              const activeAssignmentCount = await scoped.labels.countActiveTaskAssignments(
                ownerId,
                entity.entityId
              );
              if (activeAssignmentCount > 0) {
                entityDispositions.push({
                  kind: "label" as const,
                  id: entity.entityId,
                  disposition: "retained_in_use" as const
                });
                continue;
              }
              await scoped.labels.setArchived(ownerId, entity.entityId, true, label.version);
              entityDispositions.push({
                kind: "label" as const,
                id: entity.entityId,
                disposition: "archived" as const
              });
            }
          }
          return { taskDispositions, entityDispositions };
        }
      );
      return {
        kind: "rolled_back",
        batch: canonicalImportBatch(rolledBack.batch),
        replayed: rolledBack.replayed
      };
    }
  };
}

function recordValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return value as Record<string, unknown>;
}

export function advancedMutationResources(
  operation: AdvancedTaskMutationCapabilityId,
  value: unknown
): AdvancedMutationResult["resources"] {
  const output = recordValue(value);
  if (
    (operation === "work_sessions.start" || operation === "work_sessions.update") &&
    "session" in output &&
    "taskVersion" in output
  ) {
    const session = recordValue(output.session);
    return [
      {
        kind: "task_work_session",
        id: String(session.id),
        version: Number(session.version)
      },
      {
        kind: "task_work_sessions_projection",
        id: String(session.taskId),
        version: Number(output.taskVersion)
      }
    ];
  }
  if (
    (operation === "tasks.reorder_in_list" || operation === "tasks.move_in_list") &&
    Array.isArray(output.tasks)
  ) {
    return output.tasks.map((value) => {
      const task = recordValue(value);
      return {
        kind: "task_list_order",
        id: String(task.id),
        version: Number(task.version)
      };
    });
  }
  if (operation === "lists.set_custom_icon" && "listId" in output && "listVersion" in output) {
    return [
      {
        kind: "list_custom_icon",
        id: String(output.listId),
        version: Number(output.listVersion)
      }
    ];
  }
  if ("series" in output) {
    const series = recordValue(output.series);
    return [
      {
        kind: "recurrence_series",
        id: String(series.id),
        version: Number(series.version)
      }
    ];
  }
  if ("reminder" in output) {
    const reminder = recordValue(output.reminder);
    return [
      {
        kind: "reminder",
        id: String(reminder.id),
        version: Number(reminder.version)
      }
    ];
  }
  if ("taskId" in output && "taskVersion" in output) {
    return [
      {
        kind:
          operation === "labels.assign" ||
          operation === "list_labels.assign" ||
          operation === "list_labels.assign_v2"
            ? "task_labels"
            : "task_checklist",
        id: String(output.taskId),
        version: Number(output.taskVersion)
      }
    ];
  }
  if ("parentTaskId" in output && "parentTaskVersion" in output) {
    return [
      {
        kind: "task_checklist",
        id: String(output.parentTaskId),
        version: Number(output.parentTaskVersion)
      }
    ];
  }
  if (
    "sourceTaskId" in output &&
    "sourceTaskVersion" in output &&
    "createdTaskId" in output &&
    "createdTaskVersion" in output
  ) {
    return [
      {
        kind: "task_split",
        id: String(output.sourceTaskId),
        version: Number(output.sourceTaskVersion)
      },
      {
        kind: "task_split",
        id: String(output.createdTaskId),
        version: Number(output.createdTaskVersion)
      }
    ];
  }
  if (output.removed === true && "labelId" in output && "version" in output) {
    return [
      {
        kind: "label_removed",
        id: String(output.labelId),
        version: Number(output.version)
      }
    ];
  }
  if ("label" in output) {
    const label = recordValue(output.label);
    return [
      {
        kind: "label",
        id: String(label.id),
        version: Number(label.version)
      }
    ];
  }
  if ("selection" in output) {
    const selection = recordValue(output.selection);
    return [
      {
        kind: "task_status",
        id: String(selection.taskId),
        version: Number(selection.taskVersion)
      }
    ];
  }
  if ("catalog" in output) {
    const catalog = recordValue(output.catalog);
    return [
      {
        kind: "status_catalog",
        id: String(catalog.id),
        version: Number(catalog.version)
      }
    ];
  }
  if ("labels" in output && Array.isArray(output.labels)) {
    return output.labels.map((value) => {
      const label = recordValue(value);
      return {
        kind: "label_order",
        id: String(label.id),
        version: Number(label.version)
      };
    });
  }
  if ("view" in output) {
    const view = recordValue(output.view);
    return [
      {
        kind: "saved_view",
        id: String(view.id),
        version: Number(view.version)
      }
    ];
  }
  if ("batch" in output) {
    const batch = recordValue(output.batch);
    return [
      {
        kind: "import_batch",
        id: String(batch.id),
        version: Number(batch.previewVersion)
      }
    ];
  }
  if ("result" in output) {
    const result = recordValue(output.result);
    const batch = recordValue(result.batch);
    const resources: AdvancedMutationResult["resources"] = [
      {
        kind: "import_batch",
        id: String(batch.id),
        version: Number(batch.previewVersion)
      }
    ];
    if (result.kind === "needs_confirmation" && Array.isArray(result.editedTaskIds)) {
      resources.push(
        ...result.editedTaskIds.map((id) => ({
          kind: "edited_import_task",
          id: String(id),
          version: 0
        }))
      );
    }
    return resources;
  }
  throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
}

export async function replayAdvancedTaskMutation(input: {
  operation: AdvancedTaskMutationCapabilityId;
  ownerId: string;
  payload: unknown;
  localToday?: string;
  repositories: AdvancedRepositories;
  port: AdvancedTaskApplicationPort;
  workSessionActor?: TaskWorkSessionActor;
}): Promise<unknown> {
  const payload = recordValue(input.payload);
  switch (input.operation) {
    case "work_sessions.start":
    case "work_sessions.update": {
      const result = await input.port.getWorkSession(
        input.ownerId,
        String(payload.sessionId),
        input.workSessionActor ?? { source: "browser", clientId: null }
      );
      if (!result) throw new ApplicationError("NOT_FOUND", "The work session was not found.");
      return result;
    }
    // A replay answers with the stored state, as each strict result requires. The versioned
    // results leave out `taskVersions` and `taskVersion`: a task may have changed since the
    // write, and its newer version would hide that change from the client's own-echo check
    // (ADR 0057 A.3).
    case "recurrence.create":
    case "recurrence.create_v2":
    case "recurrence.apply":
    case "recurrence.apply_v2": {
      const series = await input.port.getRecurrence(input.ownerId, {
        seriesId: String(payload.seriesId)
      });
      if (!series) {
        throw new ApplicationError("NOT_FOUND", "The repeating task was not found.");
      }
      if (!input.localToday) {
        throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
      }
      const exceptionDates = await input.port.listRecurrenceExceptionDates(
        input.ownerId,
        series.id
      );
      return {
        series,
        futureDates: taskAdvancedRecurrence.recurrencePreviewDates(
          { ...series, exceptionDates },
          input.localToday
        )
      };
    }
    case "recurrence.set_preview_visibility": {
      const series = await input.port.getRecurrence(input.ownerId, {
        taskId: String(payload.taskId)
      });
      if (!series) {
        throw new ApplicationError("NOT_FOUND", "The repeating task was not found.");
      }
      const exceptionDates = await input.port.listRecurrenceExceptionDates(
        input.ownerId,
        series.id
      );
      return {
        series,
        futureDates: taskAdvancedRecurrence.recurrencePreviewDates(
          { ...series, exceptionDates },
          input.localToday ?? String(payload.date)
        )
      };
    }
    case "reminders.set":
    case "reminders.set_v2":
    case "reminders.set_v3":
    case "reminders.cancel":
    case "reminders.cancel_v2":
    case "reminders.snooze":
    case "reminders.snooze_v2":
    case "reminders.dismiss":
    case "reminders.dismiss_v2": {
      return {
        reminder: await input.port.getReminder(input.ownerId, String(payload.taskId))
      };
    }
    case "checklists.apply": {
      return {
        ...(await input.port.getChecklist(input.ownerId, String(payload.taskId))),
        undo: null
      };
    }
    case "checklists.apply_v2":
    // A replayed v3 command returns the checklist as it is now. Like v2, it carries no Undo
    // token: the removed item's former neighbours cannot be read back after the removal.
    case "checklists.apply_v3": {
      return {
        ...(await input.port.getChecklistTasks(input.ownerId, String(payload.taskId))),
        undo: null
      };
    }
    case "checklists.promote_legacy": {
      return {
        ...(await input.port.getChecklistTasks(input.ownerId, String(payload.taskId))),
        undo: null
      };
    }
    case "checklists.convert_to_task": {
      return {
        ...(await input.port.getChecklist(input.ownerId, String(payload.taskId))),
        createdTaskId: String(payload.createdTaskId)
      };
    }
    case "tasks.group_as_checklist": {
      const parentTaskId = String(payload.parentTaskId);
      const checklist = await input.port.getChecklist(input.ownerId, parentTaskId);
      return {
        parentTaskId,
        parentTaskVersion: checklist.taskVersion,
        items: checklist.items,
        trashedTaskIds: Array.isArray(payload.sourceTaskIds)
          ? payload.sourceTaskIds.map(String)
          : []
      };
    }
    case "tasks.group_as_checklist_v2":
    case "tasks.group_as_checklist_v3":
    case "tasks.group_as_checklist_v4": {
      const parentTaskId = String(payload.parentTaskId);
      const sourceTaskIds = Array.isArray(payload.sourceTaskIds)
        ? payload.sourceTaskIds.map(String)
        : [];
      const [parent, checklist, sourceTasks] = await Promise.all([
        input.repositories.tasks.getById(input.ownerId, parentTaskId),
        input.port.getChecklistTasks(input.ownerId, parentTaskId),
        Promise.all(
          sourceTaskIds.map((taskId) => input.repositories.tasks.getById(input.ownerId, taskId))
        )
      ]);
      if (!parent || sourceTasks.some((task) => task === null)) {
        throw new ApplicationError("NOT_FOUND", "The grouped checklist tasks were not found.");
      }
      return {
        parentTaskId,
        parentTaskVersion: checklist.taskVersion,
        parentListId: parent.listId,
        items: checklist.items,
        sourceTaskVersions: Object.fromEntries(sourceTasks.map((task) => [task!.id, task!.version]))
      };
    }
    case "tasks.split_duration":
    case "tasks.split_duration_v2": {
      const sourceTaskId = String(payload.sourceTaskId);
      const createdTaskId = String(payload.createdTaskId);
      const [source, created] = await Promise.all([
        input.repositories.tasks.getById(input.ownerId, sourceTaskId),
        input.repositories.tasks.getById(input.ownerId, createdTaskId)
      ]);
      if (!source || !created) {
        throw new ApplicationError("NOT_FOUND", "The split tasks were not found.");
      }
      return {
        sourceTaskId,
        sourceTaskVersion: source.version,
        originalPlannedMinutes: Number(payload.originalPlannedMinutes),
        createdTaskId,
        createdTaskVersion: created.version,
        createdPlannedMinutes: Number(payload.createdPlannedMinutes)
      };
    }
    // A move names only the moved task; the neighbours it renumbered or re-slotted are not in
    // the request, so a replay answers with the moved task's stored keys.
    case "tasks.move_in_list": {
      const task = await input.repositories.tasks.getById(input.ownerId, String(payload.taskId));
      if (!task) throw new ApplicationError("NOT_FOUND", "The moved task was not found.");
      return {
        tasks: [
          {
            id: task.id,
            version: task.version,
            sortKey: task.sortKey,
            organizationSortKey: task.organizationSortKey ?? task.sortKey
          }
        ]
      };
    }
    case "tasks.reorder_in_list": {
      const taskIds = Array.isArray(payload.taskIds) ? payload.taskIds.map(String) : [];
      const tasks = await Promise.all(
        taskIds.map((taskId) => input.repositories.tasks.getById(input.ownerId, taskId))
      );
      if (tasks.some((task) => task === null)) {
        throw new ApplicationError("NOT_FOUND", "The reordered tasks were not found.");
      }
      return {
        tasks: tasks.map((task) => ({
          id: task!.id,
          version: task!.version,
          sortKey: task!.sortKey,
          organizationSortKey: task!.organizationSortKey ?? task!.sortKey
        }))
      };
    }
    case "lists.set_custom_icon":
      return input.port.getCustomListIcon(input.ownerId, {
        listId: String(payload.listId)
      });
    case "labels.set_custom_icon":
      return input.port.getCustomLabelIcon(input.ownerId, {
        labelId: String(payload.labelId)
      });
    case "labels.apply": {
      const command = recordValue(payload.command);
      const labelId = String(command.kind === "create" ? command.id : command.labelId);
      const label = (await input.port.listLabels(input.ownerId, { archived: "all" })).find(
        ({ id }) => id === labelId
      );
      if (!label) throw new ApplicationError("NOT_FOUND", "The label was not found.");
      return { label };
    }
    case "labels.apply_v2": {
      const command = recordValue(payload.command);
      const labelId = String(command.kind === "create" ? command.id : command.labelId);
      const label = (await input.port.listLabels(input.ownerId, { archived: "all" })).find(
        ({ id }) => id === labelId
      );
      if (!label) throw new ApplicationError("NOT_FOUND", "The label was not found.");
      return { label };
    }
    case "labels.assign":
      return input.port.getTaskLabels(input.ownerId, String(payload.taskId));
    case "labels.reorder":
      return {
        labels: await input.port.listLabels(input.ownerId, { archived: false })
      };
    case "labels.remove":
      return {
        labelId: String(payload.labelId),
        removed: true,
        version: Number(payload.expectedVersion)
      };
    case "list_labels.apply": {
      const command = recordValue(payload.command);
      const labelId = String(command.kind === "create" ? command.id : command.labelId);
      const label = (
        await input.port.listListLabels(input.ownerId, {
          listId: String(payload.listId),
          archived: "all"
        })
      ).find(({ id }) => id === labelId);
      if (!label) throw new ApplicationError("NOT_FOUND", "The List label was not found.");
      return { label };
    }
    case "list_labels.apply_v2": {
      const command = recordValue(payload.command);
      const labelId = String(command.kind === "create" ? command.id : command.labelId);
      const label = (
        await input.port.listListLabels(input.ownerId, {
          listId: String(payload.listId),
          archived: "all"
        })
      ).find(({ id }) => id === labelId);
      if (!label) throw new ApplicationError("NOT_FOUND", "The List label was not found.");
      return { label };
    }
    case "list_labels.assign":
    case "list_labels.assign_v2":
      return input.port.getTaskListLabels(input.ownerId, {
        taskId: String(payload.taskId),
        listId: String(payload.listId)
      });
    case "list_labels.remove":
      return {
        labelId: String(payload.labelId),
        removed: true,
        version: Number(payload.expectedVersion)
      };
    case "statuses.update":
    case "statuses.update_v2":
    case "statuses.update_v3": {
      const command = recordValue(payload.command);
      const listStatuses =
        input.operation === "statuses.update_v3"
          ? input.port.listStatusesV3
          : input.operation === "statuses.update_v2"
            ? input.port.listStatusesV2
            : input.port.listStatuses;
      return {
        catalog: await listStatuses(input.ownerId, {
          listId: command.listId === null ? null : String(command.listId)
        })
      };
    }
    case "statuses.assign":
    case "statuses.assign_v2":
    case "statuses.assign_v3":
    case "statuses.assign_v4": {
      const getTaskStatuses =
        input.operation === "statuses.assign_v3" || input.operation === "statuses.assign_v4"
          ? input.port.getTaskStatusesV3
          : input.operation === "statuses.assign_v2"
            ? input.port.getTaskStatusesV2
            : input.port.getTaskStatuses;
      const [selection] = await getTaskStatuses(input.ownerId, {
        taskIds: [String(payload.taskId)]
      });
      if (!selection) throw new ApplicationError("NOT_FOUND", "The task was not found.");
      return { selection };
    }
    case "saved_views.apply":
    case "saved_views.apply_v2": {
      const command = recordValue(payload.command);
      const viewId = String(command.kind === "create" ? command.id : command.viewId);
      const view = (await input.port.listSavedViews(input.ownerId, { archived: "all" })).find(
        ({ id }) => id === viewId
      );
      if (!view) throw new ApplicationError("NOT_FOUND", "The saved view was not found.");
      return { view };
    }
    case "imports.preview": {
      const view = await input.repositories.imports.getById(input.ownerId, String(payload.batchId));
      if (!view) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      return {
        preview: importPreviewFromView(view),
        batch: canonicalImportBatch(view)
      };
    }
    case "imports.commit":
    case "imports.cancel": {
      const batch = await input.port.getImportStatus(input.ownerId, String(payload.batchId));
      if (!batch) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      return { batch };
    }
    case "imports.rollback": {
      const batch = await input.port.getImportStatus(input.ownerId, String(payload.batchId));
      if (!batch) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
      if (batch.status === "rolled_back") {
        return {
          result: {
            kind: "rolled_back",
            batch,
            replayed: true
          }
        };
      }
      return {
        result: await input.port.rollbackImport(input.ownerId, {
          batchId: String(payload.batchId),
          idempotencyKey: String(payload.idempotencyKey),
          confirmEditedTasks: Boolean(payload.confirmEditedTasks)
        })
      };
    }
    default: {
      // Every mutation needs a replay: without one, a retried write that already committed
      // would fail. A new capability that misses this switch fails to compile here.
      const unhandled: never = input.operation;
      throw new UnreplayableAdvancedTaskMutationError(String(unhandled));
    }
  }
}

/** A replay for an operation `replayAdvancedTaskMutation` does not know. */
export class UnreplayableAdvancedTaskMutationError extends ApplicationError {
  readonly operation: string;

  constructor(operation: string) {
    super("UNAVAILABLE", "The task service is temporarily unavailable.");
    this.name = "UnreplayableAdvancedTaskMutationError";
    this.operation = operation;
  }
}

export { canonicalImportBatch, canonicalLabel, canonicalRecurrence };
