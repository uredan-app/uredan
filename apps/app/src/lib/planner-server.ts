import { randomUUID } from "node:crypto";

import { taskAdvancedRecurrence, taskAdvancedReminders } from "@uredan/application";
import { evaluateEntitlement, type Entitlement } from "@uredan/billing";
import { normalizeAppearancePreferences, type AppearancePreferences } from "@uredan/brand";
import {
  createProfileRepository,
  createSubscriptionRepository,
  createTaskAttachmentRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskReminderRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  createTaskStatusRepository,
  createTaskWorkSessionRepository,
  positionKeyFromLegacySortKey,
  type Profile,
  type ReconcileReadOnlyReminder,
  type Subscription,
  type Task,
  type TaskView
} from "@uredan/db";

import { canonicalReminder, persistedReminder } from "./advanced-task-persistence";
import { requestNow } from "./clock";
import {
  createDemoTasks,
  getPlannerWeekStart,
  PLANNER_WINDOW_DAYS,
  type EntitlementView,
  type PlannerTask
} from "./planner";
import { decodePlannerListCursor, encodePlannerListCursor } from "./planner-list-cursor";
import type { PlannerSyncResponse, SyncTask } from "./planner-sync-protocol";
import { getBillingMode, getViewerSession, isMockAuthMode } from "./runtime";
import { dateInTimeZone } from "./zoned-date";
import { readPreferenceCookieHeader } from "./preference-cookies";

const MAX_OFFLINE_ACCESS_MS = 30 * 24 * 60 * 60 * 1000;

export type PlannerViewer = {
  id: string;
  email: string;
  name: string;
  image: string | null;
};

export type PlannerPayload = {
  mode: "mock" | "live";
  sessionId: string;
  user: PlannerViewer;
  tasks: PlannerTask[];
  nextCursor: string | null;
  entitlement: EntitlementView;
  appearance: AppearancePreferences;
  /** Owner preference that decides whether new tasks receive a generated duration. */
  automaticDurationEnabled: boolean;
  timezone: string;
  startDate: string;
  today: string;
  offlineAccessEndsAt: string;
};

export type ActivePlannerRangePage = {
  tasks: PlannerTask[];
  nextCursor: string | null;
};

export type SyncEntitlementView = PlannerSyncResponse["entitlement"];

export class PlannerAuthenticationError extends Error {
  constructor() {
    super("Authentication is required.");
    this.name = "PlannerAuthenticationError";
  }
}

const reconcileReadOnlyReminder: ReconcileReadOnlyReminder = (reminder, now) => {
  const transition = taskAdvancedReminders.resumeReminder(canonicalReminder(reminder), {
    expectedVersion: reminder.version,
    idempotencyKey: randomUUID(),
    now: now.toISOString()
  });
  if (!transition.ok) throw new Error(transition.error.message);
  return persistedReminder(transition.value.reminder);
};

export class PlannerReadOnlyError extends Error {
  constructor() {
    super("Your planner is read-only. Choose a plan to continue making changes.");
    this.name = "PlannerReadOnlyError";
  }
}

function localDate(now: Date, timezone: string): string {
  return dateInTimeZone(now, timezone);
}

function offlineAccessEndsAt(sessionExpiresAt: Date | null, now: Date): string {
  const leaseEnd = now.getTime() + MAX_OFFLINE_ACCESS_MS;
  return new Date(Math.min(sessionExpiresAt?.getTime() ?? leaseEnd, leaseEnd)).toISOString();
}

function requestedTimezone(requestHeaders: Headers): string | undefined {
  const value = readPreferenceCookieHeader(requestHeaders.get("cookie"), "timezone");
  if (!value) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return undefined;
  }
}

function requestedAppearance(requestHeaders: Headers): AppearancePreferences {
  const cookie = requestHeaders.get("cookie");
  return normalizeAppearancePreferences({
    colorMode: readPreferenceCookieHeader(cookie, "colorMode"),
    visualTheme: readPreferenceCookieHeader(cookie, "visualTheme")
  });
}

type TaskCardMetadata = {
  parentTaskId: string | null;
  checklistProgress: PlannerTask["checklistProgress"];
  checklistPlannedMinutes: number | null;
  checklistItems: NonNullable<PlannerTask["checklistItems"]>;
  labels: { id: string; name: string }[];
  recurrenceStatus: PlannerTask["recurrenceStatus"];
  recurrenceFutureDates?: string[];
  recurrencePreviewTemplate?: PlannerTask["recurrencePreviewTemplate"];
  reminder: PlannerTask["reminder"];
  attachmentPreview: PlannerTask["attachmentPreview"];
  status?: PlannerTask["status"];
  statusOptions?: PlannerTask["statusOptions"];
  workSessions: NonNullable<PlannerTask["workSessions"]>;
};

type TaskMetadataRepositories = {
  checklist: Pick<
    ReturnType<typeof createTaskChecklistRepository>,
    "getParentsForLinkedTasks" | "listForTasks" | "listProgressForTasks"
  >;
  labels: Pick<ReturnType<typeof createTaskLabelRepository>, "listForTasks">;
  recurrence: Pick<
    ReturnType<typeof createTaskRecurrenceRepository>,
    "getPreviewSourcesByTasks" | "getStatusesByTasks"
  >;
  reminders: Pick<ReturnType<typeof createTaskReminderRepository>, "listForTasks">;
  attachments: Pick<ReturnType<typeof createTaskAttachmentRepository>, "listPreviewsForTasks">;
  statuses?: Pick<ReturnType<typeof createTaskStatusRepository>, "getForTasks">;
  workSessions?: Pick<ReturnType<typeof createTaskWorkSessionRepository>, "listForTasks">;
};

const emptyTaskCardMetadata = (): TaskCardMetadata => ({
  parentTaskId: null,
  checklistProgress: null,
  checklistPlannedMinutes: null,
  checklistItems: [],
  labels: [],
  recurrenceStatus: null,
  recurrenceFutureDates: undefined,
  recurrencePreviewTemplate: undefined,
  reminder: null,
  attachmentPreview: null,
  status: undefined,
  statusOptions: undefined,
  workSessions: []
});

function isTaskView(task: Task | TaskView): task is TaskView {
  return "listId" in task;
}

function serializedTaskOrigin(task: Task | TaskView): PlannerTask["origin"] {
  if (isTaskView(task) && task.integrationSourceOrigin) return task.integrationSourceOrigin;
  if (isTaskView(task) && task.externalWorkOrigin) return task.externalWorkOrigin;
  return task.originKind === "google_calendar"
    ? { kind: "google_calendar", externalHref: task.originUrl }
    : null;
}

function serializeTask(
  task: TaskView,
  metadata: TaskCardMetadata = emptyTaskCardMetadata()
): PlannerTask {
  return {
    id: task.id,
    ...(metadata.parentTaskId ? { parentTaskId: metadata.parentTaskId } : {}),
    title: task.title,
    notes: task.notes ?? undefined,
    plannedMinutes: task.plannedMinutes ?? undefined,
    plannedStartMinutes: task.plannedStartMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    completed: task.completedAt !== null,
    completedAt: task.completedAt?.toISOString() ?? null,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey,
    createdAt: task.createdAt.toISOString(),
    version: task.version,
    listId: task.listId,
    organizationSortKey: task.organizationSortKey,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    checklistProgress: metadata.checklistProgress,
    checklistPlannedMinutes: metadata.checklistPlannedMinutes,
    checklistItems: metadata.checklistItems.map((item) => ({
      ...item,
      taskId: item.taskId ?? null
    })),
    labels: metadata.labels.map(({ name }) => name),
    labelIds: metadata.labels.map(({ id }) => id),
    recurrenceStatus: metadata.recurrenceStatus,
    ...(metadata.recurrenceFutureDates === undefined
      ? {}
      : { recurrenceFutureDates: metadata.recurrenceFutureDates }),
    ...(metadata.recurrencePreviewTemplate === undefined
      ? {}
      : { recurrencePreviewTemplate: metadata.recurrencePreviewTemplate }),
    reminder: metadata.reminder,
    attachmentPreview: metadata.attachmentPreview,
    ...(metadata.statusOptions
      ? { status: metadata.status, statusOptions: metadata.statusOptions }
      : {}),
    workSessions: metadata.workSessions,
    origin: serializedTaskOrigin(task)
  };
}

function serializeSyncTask(
  task: Task | TaskView,
  metadata: TaskCardMetadata = emptyTaskCardMetadata()
): SyncTask {
  if (task.revision === null) {
    throw new Error("Task sync metadata was not reconciled before serialization.");
  }
  const view = isTaskView(task) ? task : null;

  return {
    id: task.id,
    parentTaskId: metadata.parentTaskId,
    title: task.title,
    notes: task.notes,
    plannedMinutes: task.plannedMinutes,
    plannedStartMinutes: task.plannedStartMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    positionKey: task.positionKey ?? positionKeyFromLegacySortKey(task.sortKey),
    completedAt: task.completedAt?.toISOString() ?? null,
    rolloverCount: task.rolloverCount,
    version: task.version ?? 0,
    listId: view?.listId ?? null,
    organizationSortKey: view?.organizationSortKey ?? null,
    dueDate: view?.dueDate ?? null,
    dueTime: view?.dueTime ?? null,
    checklistProgress: metadata.checklistProgress ?? null,
    checklistPlannedMinutes: metadata.checklistPlannedMinutes ?? null,
    checklistItems: metadata.checklistItems.map((item) => ({
      ...item,
      taskId: item.taskId ?? null
    })),
    labels: metadata.labels,
    recurrenceStatus: metadata.recurrenceStatus ?? null,
    ...(metadata.recurrenceFutureDates === undefined
      ? {}
      : { recurrenceFutureDates: metadata.recurrenceFutureDates }),
    ...(metadata.recurrencePreviewTemplate === undefined
      ? {}
      : { recurrencePreviewTemplate: metadata.recurrencePreviewTemplate }),
    reminder: metadata.reminder ?? null,
    attachmentPreview: metadata.attachmentPreview ?? null,
    ...(metadata.statusOptions
      ? { status: metadata.status, statusOptions: metadata.statusOptions }
      : {}),
    workSessions: metadata.workSessions,
    origin: serializedTaskOrigin(task),
    revision: task.revision.toString(),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString()
  };
}

function serializeSyncEntitlement(entitlement: Entitlement): SyncEntitlementView {
  const state =
    entitlement.state === "past_due_grace"
      ? "past_due"
      : entitlement.state === "canceling"
        ? "active"
        : entitlement.state === "read_only" && entitlement.reason === "trial_expired"
          ? "expired"
          : entitlement.state;

  return {
    state,
    canWrite: entitlement.canWrite,
    writeEndsAt: entitlement.expiresAt?.toISOString() ?? null
  };
}

async function loadTaskCardMetadata(
  ownerId: string,
  tasks: TaskView[],
  repositories: TaskMetadataRepositories,
  recurrencePreviewToday?: string
): Promise<Map<string, TaskCardMetadata>> {
  const taskIds = tasks.map(({ id }) => id);
  const [
    checklistParentRows,
    progressRows,
    checklistRows,
    labelRows,
    recurrenceRows,
    recurrencePreviewRows,
    reminderRows,
    attachmentRows,
    statusRows,
    workSessionRows
  ] = await Promise.all([
    repositories.checklist.getParentsForLinkedTasks(ownerId, taskIds),
    repositories.checklist.listProgressForTasks(ownerId, taskIds),
    repositories.checklist.listForTasks(ownerId, taskIds),
    repositories.labels.listForTasks(ownerId, taskIds),
    repositories.recurrence.getStatusesByTasks(ownerId, taskIds),
    recurrencePreviewToday
      ? repositories.recurrence.getPreviewSourcesByTasks(ownerId, taskIds)
      : Promise.resolve([]),
    repositories.reminders.listForTasks(ownerId, taskIds),
    repositories.attachments.listPreviewsForTasks(ownerId, taskIds),
    repositories.statuses && taskIds.length > 0
      ? repositories.statuses.getForTasks(ownerId, taskIds)
      : Promise.resolve([]),
    repositories.workSessions && taskIds.length > 0
      ? repositories.workSessions.listForTasks(ownerId, taskIds)
      : Promise.resolve([])
  ]);
  const checklistParentByTask = new Map(
    checklistParentRows.map(({ linkedTaskId, parentTaskId }) => [linkedTaskId, parentTaskId])
  );
  const progressByTask = new Map(
    progressRows.map(({ taskId, completed, total, plannedMinutes }) => [
      taskId,
      { completed, total, plannedMinutes }
    ])
  );
  const checklistItemsByTask = new Map<string, NonNullable<PlannerTask["checklistItems"]>>();
  for (const row of checklistRows) {
    const items = checklistItemsByTask.get(row.taskId) ?? [];
    items.push({
      id: row.id,
      taskId: row.linkedTaskId,
      title: row.title,
      completed: row.completed,
      version: row.version
    });
    checklistItemsByTask.set(row.taskId, items);
  }
  const labelsByTask = new Map<string, { id: string; name: string }[]>();
  for (const { taskId, label } of labelRows) {
    const labels = labelsByTask.get(taskId) ?? [];
    labels.push({ id: label.id, name: label.name });
    labelsByTask.set(taskId, labels);
  }
  const recurrenceByTask = new Map(recurrenceRows.map(({ taskId, status }) => [taskId, status]));
  const recurrenceFutureDatesByTask = recurrencePreviewToday
    ? new Map(
        recurrencePreviewRows.map(({ taskId, ...source }) => [
          taskId,
          taskAdvancedRecurrence.recurrencePreviewDates(source, recurrencePreviewToday)
        ])
      )
    : new Map<string, string[]>();
  const recurrencePreviewTemplateByTask = recurrencePreviewToday
    ? new Map(
        recurrencePreviewRows.map(({ taskId, template, timezone }) => [
          taskId,
          {
            title: template.title,
            notes: template.notes,
            plannedMinutes: template.plannedMinutes,
            priority: template.priority,
            listId: template.organization.kind === "list" ? template.organization.listId : null,
            labelIds: template.labelIds,
            checklistTotal: template.checklistTitles.length,
            reminder: template.reminder ? { ...template.reminder, timezone } : null
          }
        ])
      )
    : new Map<string, NonNullable<PlannerTask["recurrencePreviewTemplate"]>>();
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
  const attachmentByTask = new Map(
    attachmentRows.map(({ taskId, id, filename, contentType }) => [
      taskId,
      { id, filename, contentType }
    ])
  );
  const statusByTask = new Map(
    statusRows.map((selection) => [
      selection.taskId,
      {
        status: selection.status
          ? {
              id: selection.status.id,
              name: selection.status.name,
              colorToken: selection.status.colorToken,
              category: selection.status.category,
              isDefault: selection.status.isDefault,
              position: selection.status.position
            }
          : undefined,
        statusOptions: selection.catalog.statuses.map((status) => ({
          id: status.id,
          name: status.name,
          colorToken: status.colorToken,
          category: status.category,
          isDefault: status.isDefault,
          position: status.position
        }))
      }
    ])
  );
  const workSessionsByTask = new Map<string, NonNullable<PlannerTask["workSessions"]>>();
  for (const session of workSessionRows) {
    const sessions = workSessionsByTask.get(session.taskId) ?? [];
    sessions.push({
      ...session,
      startedAt: session.startedAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      finishedAt: session.finishedAt?.toISOString() ?? null
    });
    workSessionsByTask.set(session.taskId, sessions);
  }
  return new Map(
    tasks.map((task) => [
      task.id,
      {
        parentTaskId: checklistParentByTask.get(task.id) ?? null,
        checklistProgress: progressByTask.has(task.id)
          ? {
              completed: progressByTask.get(task.id)!.completed,
              total: progressByTask.get(task.id)!.total
            }
          : null,
        checklistPlannedMinutes: progressByTask.get(task.id)?.plannedMinutes ?? null,
        checklistItems: checklistItemsByTask.get(task.id) ?? [],
        labels: labelsByTask.get(task.id) ?? [],
        recurrenceStatus: recurrenceByTask.get(task.id) ?? null,
        ...(recurrencePreviewToday
          ? {
              recurrenceFutureDates: recurrenceFutureDatesByTask.get(task.id) ?? [],
              recurrencePreviewTemplate: recurrencePreviewTemplateByTask.get(task.id)
            }
          : {}),
        reminder: reminderByTask.get(task.id) ?? null,
        attachmentPreview: attachmentByTask.get(task.id) ?? null,
        workSessions: workSessionsByTask.get(task.id) ?? [],
        ...statusByTask.get(task.id)
      }
    ])
  );
}

async function serializeTasksWithMetadata(
  ownerId: string,
  tasks: TaskView[],
  repositories: TaskMetadataRepositories,
  options: { recurrencePreviewToday?: string } = {}
): Promise<PlannerTask[]> {
  const metadataByTask = await loadTaskCardMetadata(
    ownerId,
    tasks,
    repositories,
    options.recurrencePreviewToday
  );
  return tasks.map((task) =>
    serializeTask(task, metadataByTask.get(task.id) ?? emptyTaskCardMetadata())
  );
}

async function serializeSyncTasksWithMetadata(
  ownerId: string,
  tasks: TaskView[],
  repositories: TaskMetadataRepositories,
  options: { recurrencePreviewToday?: string } = {}
): Promise<SyncTask[]> {
  const metadataByTask = await loadTaskCardMetadata(
    ownerId,
    tasks,
    repositories,
    options.recurrencePreviewToday
  );
  return tasks.map((task) =>
    serializeSyncTask(task, metadataByTask.get(task.id) ?? emptyTaskCardMetadata())
  );
}

function entitlementView(
  profile: Profile,
  subscription: Subscription | null,
  entitlement: Entitlement
): EntitlementView {
  const state =
    entitlement.state === "past_due_grace"
      ? "past_due"
      : entitlement.state === "canceling"
        ? "active"
        : entitlement.state === "read_only" && entitlement.reason === "trial_expired"
          ? "expired"
          : entitlement.state;

  return {
    state,
    canWrite: entitlement.canWrite,
    trialEndsAt:
      entitlement.state === "trialing"
        ? entitlement.expiresAt?.toISOString()
        : profile.trialEndsAt?.toISOString(),
    currentPeriodEnd: subscription?.currentPeriodEnd?.toISOString()
  };
}

async function getLiveContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders),
  rollover = true
) {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();

  const profileRepository = createProfileRepository();
  const subscriptionRepository = createSubscriptionRepository();
  const profile = await profileRepository.ensureWithTrial({
    userId: session.user.id,
    timezone: requestedTimezone(requestHeaders),
    now
  });
  const today = localDate(now, profile.timezone);
  const subscription = await subscriptionRepository.getForOwner(session.user.id);
  const entitlement = evaluateEntitlement({
    trialEndsAt: profile.trialEndsAt,
    subscription,
    unlimitedAlphaAccess: getBillingMode() === "disabled",
    now
  });
  if (rollover && entitlement.canWrite) {
    await profileRepository.rolloverIncompleteTasks(session.user.id, today, now);
  }
  const taskReminderRepository = createTaskReminderRepository();
  if (entitlement.canWrite) {
    await taskReminderRepository.reconcileReadOnly(session.user.id, now, reconcileReadOnlyReminder);
  }

  return {
    now,
    session,
    profile,
    subscription,
    entitlement,
    today,
    profileRepository,
    taskRepository: createTaskRepository(),
    taskChecklistRepository: createTaskChecklistRepository(),
    taskLabelRepository: createTaskLabelRepository(),
    taskRecurrenceRepository: createTaskRecurrenceRepository(),
    taskReminderRepository,
    taskAttachmentRepository: createTaskAttachmentRepository(),
    taskWorkSessionRepository: createTaskWorkSessionRepository()
  };
}

export async function loadPlanner(
  requestHeaders: Headers,
  requestedStartDate?: string,
  requestedMockToday = requestedStartDate,
  now = requestNow(requestHeaders)
): Promise<PlannerPayload> {
  if (isMockAuthMode()) {
    const session = await getViewerSession(requestHeaders);
    if (!session) throw new PlannerAuthenticationError();
    const timezone =
      requestedTimezone(requestHeaders) ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC";
    const requestDate = localDate(now, timezone);
    const today = requestedMockToday ?? requestDate;
    const startDate = getPlannerWeekStart(requestedStartDate ?? today);
    const appearance = requestedAppearance(requestHeaders);

    return {
      mode: "mock",
      sessionId: session.session.id,
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name ?? session.user.email,
        image: session.user.image
      },
      tasks: createDemoTasks(today),
      nextCursor: null,
      entitlement: {
        state: "trialing",
        canWrite: true,
        trialEndsAt: new Date(now.getTime() + 72 * 60 * 60 * 1000).toISOString()
      },
      appearance,
      automaticDurationEnabled: true,
      timezone,
      startDate,
      today,
      offlineAccessEndsAt: offlineAccessEndsAt(session.session.expiresAt, now)
    };
  }

  const context = await getLiveContext(requestHeaders, now, true);
  const startDate = getPlannerWeekStart(requestedStartDate ?? context.today);
  const page = await context.taskRepository.getPlannerRangePage(context.session.user.id, {
    startDate,
    days: PLANNER_WINDOW_DAYS,
    limit: 100,
    excludeCompletedBraindump: true
  });
  const appearance = normalizeAppearancePreferences({
    colorMode: context.profile.colorMode,
    visualTheme: context.profile.visualTheme
  });
  const serializedTasks = await serializeTasksWithMetadata(
    context.session.user.id,
    page.tasks,
    {
      checklist: context.taskChecklistRepository,
      labels: context.taskLabelRepository,
      recurrence: context.taskRecurrenceRepository,
      reminders: context.taskReminderRepository,
      attachments: context.taskAttachmentRepository,
      statuses: createTaskStatusRepository(),
      workSessions: context.taskWorkSessionRepository
    },
    { recurrencePreviewToday: context.today }
  );

  return {
    mode: "live",
    sessionId: context.session.session.id,
    user: {
      id: context.session.user.id,
      email: context.session.user.email,
      name: context.session.user.name ?? context.session.user.email,
      image: context.session.user.image
    },
    tasks: serializedTasks,
    nextCursor:
      page.nextCursor === null
        ? null
        : encodePlannerListCursor({
            startDate,
            days: PLANNER_WINDOW_DAYS,
            ...page.nextCursor
          }),
    entitlement: entitlementView(context.profile, context.subscription, context.entitlement),
    appearance,
    automaticDurationEnabled: context.profile.automaticDurationEnabled ?? true,
    timezone: context.profile.timezone,
    startDate,
    today: context.today,
    offlineAccessEndsAt: offlineAccessEndsAt(context.session.session.expiresAt, now)
  };
}

export async function loadPlannerShell(
  requestHeaders: Headers,
  requestedStartDate?: string,
  requestedMockToday = requestedStartDate,
  now = requestNow(requestHeaders)
): Promise<PlannerPayload> {
  if (isMockAuthMode()) {
    return loadPlanner(requestHeaders, requestedStartDate, requestedMockToday, now);
  }

  const context = await getLiveContext(requestHeaders, now, true);
  const startDate = getPlannerWeekStart(requestedStartDate ?? context.today);
  return {
    mode: "live",
    sessionId: context.session.session.id,
    user: {
      id: context.session.user.id,
      email: context.session.user.email,
      name: context.session.user.name ?? context.session.user.email,
      image: context.session.user.image
    },
    tasks: [],
    nextCursor: null,
    entitlement: entitlementView(context.profile, context.subscription, context.entitlement),
    appearance: normalizeAppearancePreferences({
      colorMode: context.profile.colorMode,
      visualTheme: context.profile.visualTheme
    }),
    automaticDurationEnabled: context.profile.automaticDurationEnabled ?? true,
    timezone: context.profile.timezone,
    startDate,
    today: context.today,
    offlineAccessEndsAt: offlineAccessEndsAt(context.session.session.expiresAt, now)
  };
}

export async function loadActivePlannerRangePage(
  requestHeaders: Headers,
  input: { startDate: string; days: number; limit: number; cursor?: string },
  now = requestNow(requestHeaders)
): Promise<ActivePlannerRangePage> {
  const context = await getLiveContext(requestHeaders, now, true);
  const cursor = decodePlannerListCursor(input.cursor, {
    startDate: input.startDate,
    days: input.days
  });
  const page = await context.taskRepository.getPlannerRangePage(context.session.user.id, {
    startDate: input.startDate,
    days: input.days,
    limit: input.limit,
    ...(cursor ? { cursor } : {}),
    excludeCompletedBraindump: true
  });
  const tasks = await serializeTasksWithMetadata(
    context.session.user.id,
    page.tasks,
    {
      checklist: context.taskChecklistRepository,
      labels: context.taskLabelRepository,
      recurrence: context.taskRecurrenceRepository,
      reminders: context.taskReminderRepository,
      attachments: context.taskAttachmentRepository,
      statuses: createTaskStatusRepository(),
      workSessions: context.taskWorkSessionRepository
    },
    { recurrencePreviewToday: context.today }
  );
  return {
    tasks,
    nextCursor:
      page.nextCursor === null
        ? null
        : encodePlannerListCursor({
            startDate: input.startDate,
            days: input.days,
            ...page.nextCursor
          })
  };
}

export async function getWritablePlannerContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders)
) {
  const context = await getLiveContext(requestHeaders, now, false);
  if (!context.entitlement.canWrite) throw new PlannerReadOnlyError();
  await context.profileRepository.rolloverIncompleteTasks(
    context.session.user.id,
    context.today,
    now
  );
  return context;
}

export async function getReadablePlannerContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders)
) {
  return getLiveContext(requestHeaders, now, true);
}

export {
  localDate,
  requestedAppearance,
  requestedTimezone,
  serializeSyncEntitlement,
  serializeSyncTask,
  serializeSyncTasksWithMetadata,
  serializeTask,
  serializeTasksWithMetadata
};
