import { and, asc, eq } from "drizzle-orm";

import { getDb, type Database } from "../client";
import {
  dailyPlanningSessions,
  integrationSourceResources,
  profiles,
  subscriptions,
  taskAttachments,
  taskChecklistItems,
  taskDue,
  taskExternalWorkLinks,
  taskIntegrationSourceLinks,
  taskLabelAssignments,
  taskLabelCustomIcons,
  taskLabels,
  taskListCustomIcons,
  taskLists,
  taskOrganization,
  taskRecurrenceExceptions,
  taskRecurrenceOccurrences,
  taskRecurrenceSeries,
  taskReminders,
  taskSavedViews,
  taskStatusCatalogs,
  taskStatusDefinitions,
  taskStatusSelections,
  tasks,
  taskTrash,
  taskWorkSessions
} from "../schema";

/**
 * Owner data selected for a portable account export. Every query selects an
 * explicit column allowlist under an owner predicate, so credentials, payment
 * identifiers, push keys, blob paths, sync revisions, and provider tokens are
 * never read from the database for this purpose.
 */
export type OwnerDataExportJson =
  string | number | boolean | null | OwnerDataExportJson[] | { [key: string]: OwnerDataExportJson };

export interface OwnerDataExportCustomIcon {
  contentType: string;
  contentBase64: string;
}

export type OwnerDataExportPlacement =
  | { kind: "braindump" }
  | { kind: "date"; plannedDate: string }
  | { kind: "backlog"; backlogWeekStart: string };

export type OwnerDataExportTaskSource =
  | { kind: "calendar_event"; externalUrl: string | null }
  | {
      kind: "external_work";
      provider: string;
      resourceType: string | null;
      itemKind: string;
      repositoryOwner: string;
      repositoryName: string;
      itemNumber: number;
      title: string;
      externalUrl: string;
      state: string | null;
      linkedAt: string;
      detachedAt: string | null;
    }
  | {
      kind: "integration_source";
      provider: string;
      resourceType: string;
      state: string;
      linkedAt: string;
      detachedAt: string | null;
    };

export interface OwnerDataExportTask {
  id: string;
  title: string;
  notes: string | null;
  priority: "none" | "low" | "medium" | "high";
  placement: OwnerDataExportPlacement;
  placementPosition: number | null;
  listId: string | null;
  listPosition: number | null;
  plannedMinutes: number | null;
  plannedStartMinutes: number | null;
  due: { date: string; time: string | null } | null;
  statusId: string | null;
  labelIds: string[];
  completedAt: string | null;
  rolloverCount: number;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
  recurrence: { seriesId: string; anchorDate: string } | null;
  checklist: {
    id: string;
    title: string;
    completed: boolean;
    position: number;
    linkedTaskId: string | null;
  }[];
  reminders: {
    localDate: string;
    localTime: string;
    timezone: string;
    scheduleKind: string | null;
    dueOffsetMinutes: number | null;
    plannedStartOffsetMinutes: number | null;
    status: string;
    resolution: string | null;
    resolvedAt: string | null;
    deliveredAt: string | null;
    createdAt: string;
  }[];
  attachments: {
    id: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    createdAt: string;
  }[];
  workSessions: {
    provider: string;
    clientName: string;
    role: string;
    status: string;
    referenceUrl: string | null;
    startedAt: string;
    finishedAt: string | null;
  }[];
  sources: OwnerDataExportTaskSource[];
}

export interface OwnerDataExportSnapshot {
  profile: {
    timezone: string;
    locale: string;
    colorMode: string | null;
    visualTheme: string | null;
    workingHoursStartMinutes: number | null;
    workingHoursEndMinutes: number | null;
    planningIncrementMinutes: number | null;
    dailyCapacityMinutes: number | null;
    automaticDurationEnabled: boolean | null;
    weeklyReviewCompletedWeekStart: string | null;
    trialStartedAt: string | null;
    trialEndsAt: string | null;
    createdAt: string;
  } | null;
  subscription: {
    plan: "weekly_eur" | "annual_eur" | null;
    status: string;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    pastDueSince: string | null;
  } | null;
  dailyPlanningSessions: {
    localDate: string;
    currentStep: string;
    completedAt: string | null;
  }[];
  lists: {
    id: string;
    name: string;
    icon: string | null;
    colorToken: string | null;
    parentListId: string | null;
    position: number;
    archivedAt: string | null;
    createdAt: string;
    updatedAt: string;
    customIcon: OwnerDataExportCustomIcon | null;
  }[];
  labels: {
    id: string;
    listId: string | null;
    name: string;
    colorToken: string | null;
    icon: string | null;
    position: number;
    archivedAt: string | null;
    createdAt: string;
    updatedAt: string;
    customIcon: OwnerDataExportCustomIcon | null;
  }[];
  statusCatalogs: {
    id: string;
    listId: string | null;
    inherited: boolean;
    enabled: boolean | null;
    assignByDefault: boolean | null;
    statuses: {
      id: string;
      name: string;
      colorToken: string | null;
      category: string;
      isDefault: boolean;
      position: number;
    }[];
  }[];
  savedViews: {
    id: string;
    name: string;
    definition: OwnerDataExportJson;
    position: number;
    archivedAt: string | null;
    createdAt: string;
    updatedAt: string;
  }[];
  recurrenceSeries: {
    id: string;
    status: string;
    timezone: string;
    anchorKind: string;
    rule: OwnerDataExportJson;
    template: OwnerDataExportJson;
    exceptionDates: string[];
    createdAt: string;
    updatedAt: string;
  }[];
  tasks: OwnerDataExportTask[];
}

function iso(value: Date): string;
function iso(value: Date | null): string | null;
function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

/** Postgres `time(0)` values arrive as `HH:MM:SS`; the export uses `HH:MM`. */
function localTime(value: string): string {
  return value.slice(0, 5);
}

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const value = key(row);
    const group = groups.get(value);
    if (group) group.push(row);
    else groups.set(value, [row]);
  }
  return groups;
}

function compareText(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -1 : 1;
}

/**
 * Assigns one-based positions inside each group after a stable sort, so the
 * export carries canonical order without exposing raw fractional sort keys.
 */
function positions<T>(
  rows: readonly T[],
  group: (row: T) => string,
  compare: (left: T, right: T) => number
): Map<T, number> {
  const result = new Map<T, number>();
  for (const members of groupBy(rows, group).values()) {
    [...members].sort(compare).forEach((row, index) => result.set(row, index + 1));
  }
  return result;
}

function placementOf(row: {
  plannedDate: string | null;
  backlogWeekStart: string | null;
}): OwnerDataExportPlacement {
  if (row.plannedDate) return { kind: "date", plannedDate: row.plannedDate };
  if (row.backlogWeekStart) return { kind: "backlog", backlogWeekStart: row.backlogWeekStart };
  return { kind: "braindump" };
}

function placementKey(placement: OwnerDataExportPlacement): string {
  if (placement.kind === "date") return `date:${placement.plannedDate}`;
  if (placement.kind === "backlog") return `backlog:${placement.backlogWeekStart}`;
  return "braindump";
}

export function createAccountExportRepository(database: Database = getDb()) {
  return {
    /**
     * Reads every exportable owner record in one read-only repeatable-read
     * snapshot. The owner comes only from a trusted principal.
     */
    async readOwnerSnapshot(ownerId: string): Promise<OwnerDataExportSnapshot> {
      return database.transaction(
        async (transaction) => {
          const [profileRow] = await transaction
            .select({
              timezone: profiles.timezone,
              locale: profiles.locale,
              colorMode: profiles.colorMode,
              visualTheme: profiles.visualTheme,
              workingHoursStartMinutes: profiles.workingHoursStartMinutes,
              workingHoursEndMinutes: profiles.workingHoursEndMinutes,
              planningIncrementMinutes: profiles.planningIncrementMinutes,
              dailyCapacityMinutes: profiles.dailyCapacityMinutes,
              automaticDurationEnabled: profiles.automaticDurationEnabled,
              weeklyReviewCompletedWeekStart: profiles.weeklyReviewCompletedWeekStart,
              trialStartedAt: profiles.trialStartedAt,
              trialEndsAt: profiles.trialEndsAt,
              createdAt: profiles.createdAt
            })
            .from(profiles)
            .where(eq(profiles.userId, ownerId))
            .limit(1);

          const [subscriptionRow] = await transaction
            .select({
              plan: subscriptions.plan,
              status: subscriptions.providerStatus,
              currentPeriodEnd: subscriptions.currentPeriodEnd,
              cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
              pastDueSince: subscriptions.pastDueSince
            })
            .from(subscriptions)
            .where(eq(subscriptions.ownerId, ownerId))
            .limit(1);

          const planningRows = await transaction
            .select({
              localDate: dailyPlanningSessions.localDate,
              currentStep: dailyPlanningSessions.currentStep,
              completedAt: dailyPlanningSessions.completedAt
            })
            .from(dailyPlanningSessions)
            .where(eq(dailyPlanningSessions.ownerId, ownerId))
            .orderBy(asc(dailyPlanningSessions.localDate));

          const listRows = await transaction
            .select({
              id: taskLists.id,
              name: taskLists.name,
              icon: taskLists.icon,
              colorToken: taskLists.colorToken,
              parentListId: taskLists.parentListId,
              sortKey: taskLists.sortKey,
              archivedAt: taskLists.archivedAt,
              createdAt: taskLists.createdAt,
              updatedAt: taskLists.updatedAt
            })
            .from(taskLists)
            .where(eq(taskLists.ownerId, ownerId))
            .orderBy(asc(taskLists.sortKey), asc(taskLists.createdAt), asc(taskLists.id));

          const listIconRows = await transaction
            .select({
              listId: taskListCustomIcons.listId,
              contentType: taskListCustomIcons.contentType,
              contentBase64: taskListCustomIcons.contentBase64
            })
            .from(taskListCustomIcons)
            .where(eq(taskListCustomIcons.ownerId, ownerId));

          const labelRows = await transaction
            .select({
              id: taskLabels.id,
              listId: taskLabels.listId,
              name: taskLabels.name,
              colorToken: taskLabels.colorToken,
              icon: taskLabels.icon,
              sortKey: taskLabels.sortKey,
              archivedAt: taskLabels.archivedAt,
              createdAt: taskLabels.createdAt,
              updatedAt: taskLabels.updatedAt
            })
            .from(taskLabels)
            .where(eq(taskLabels.ownerId, ownerId))
            .orderBy(asc(taskLabels.sortKey), asc(taskLabels.createdAt), asc(taskLabels.id));

          const labelIconRows = await transaction
            .select({
              labelId: taskLabelCustomIcons.labelId,
              contentType: taskLabelCustomIcons.contentType,
              contentBase64: taskLabelCustomIcons.contentBase64
            })
            .from(taskLabelCustomIcons)
            .where(eq(taskLabelCustomIcons.ownerId, ownerId));

          const catalogRows = await transaction
            .select({
              id: taskStatusCatalogs.id,
              listId: taskStatusCatalogs.listId,
              inherited: taskStatusCatalogs.inherited,
              enabled: taskStatusCatalogs.enabled,
              assignByDefault: taskStatusCatalogs.assignByDefault
            })
            .from(taskStatusCatalogs)
            .where(eq(taskStatusCatalogs.ownerId, ownerId))
            .orderBy(asc(taskStatusCatalogs.createdAt), asc(taskStatusCatalogs.id));

          const statusRows = await transaction
            .select({
              id: taskStatusDefinitions.id,
              catalogId: taskStatusDefinitions.catalogId,
              name: taskStatusDefinitions.name,
              colorToken: taskStatusDefinitions.colorToken,
              category: taskStatusDefinitions.category,
              isDefault: taskStatusDefinitions.isDefault,
              position: taskStatusDefinitions.position
            })
            .from(taskStatusDefinitions)
            .where(eq(taskStatusDefinitions.ownerId, ownerId))
            .orderBy(asc(taskStatusDefinitions.position), asc(taskStatusDefinitions.id));

          const savedViewRows = await transaction
            .select({
              id: taskSavedViews.id,
              name: taskSavedViews.name,
              definition: taskSavedViews.definition,
              archivedAt: taskSavedViews.archivedAt,
              createdAt: taskSavedViews.createdAt,
              updatedAt: taskSavedViews.updatedAt
            })
            .from(taskSavedViews)
            .where(eq(taskSavedViews.ownerId, ownerId))
            .orderBy(
              asc(taskSavedViews.sortKey),
              asc(taskSavedViews.createdAt),
              asc(taskSavedViews.id)
            );

          const seriesRows = await transaction
            .select({
              id: taskRecurrenceSeries.id,
              status: taskRecurrenceSeries.status,
              timezone: taskRecurrenceSeries.timezone,
              anchorKind: taskRecurrenceSeries.anchorKind,
              rule: taskRecurrenceSeries.rule,
              template: taskRecurrenceSeries.template,
              createdAt: taskRecurrenceSeries.createdAt,
              updatedAt: taskRecurrenceSeries.updatedAt
            })
            .from(taskRecurrenceSeries)
            .where(eq(taskRecurrenceSeries.ownerId, ownerId))
            .orderBy(asc(taskRecurrenceSeries.createdAt), asc(taskRecurrenceSeries.id));

          const exceptionRows = await transaction
            .select({
              seriesId: taskRecurrenceExceptions.seriesId,
              exceptionDate: taskRecurrenceExceptions.exceptionDate
            })
            .from(taskRecurrenceExceptions)
            .where(eq(taskRecurrenceExceptions.ownerId, ownerId))
            .orderBy(asc(taskRecurrenceExceptions.exceptionDate));

          const taskRows = await transaction
            .select({
              id: tasks.id,
              title: tasks.title,
              notes: tasks.notes,
              originKind: tasks.originKind,
              originUrl: tasks.originUrl,
              priority: tasks.priority,
              plannedDate: tasks.plannedDate,
              backlogWeekStart: tasks.backlogWeekStart,
              plannedMinutes: tasks.plannedMinutes,
              plannedStartMinutes: tasks.plannedStartMinutes,
              sortKey: tasks.sortKey,
              positionKey: tasks.positionKey,
              completedAt: tasks.completedAt,
              rolloverCount: tasks.rolloverCount,
              createdAt: tasks.createdAt,
              updatedAt: tasks.updatedAt
            })
            .from(tasks)
            .where(eq(tasks.ownerId, ownerId))
            .orderBy(asc(tasks.createdAt), asc(tasks.id));

          const trashRows = await transaction
            .select({ taskId: taskTrash.taskId, deletedAt: taskTrash.deletedAt })
            .from(taskTrash)
            .where(eq(taskTrash.ownerId, ownerId));

          const organizationRows = await transaction
            .select({
              taskId: taskOrganization.taskId,
              listId: taskOrganization.listId,
              sortKey: taskOrganization.sortKey
            })
            .from(taskOrganization)
            .where(eq(taskOrganization.ownerId, ownerId));

          const dueRows = await transaction
            .select({ taskId: taskDue.taskId, dueDate: taskDue.dueDate, dueTime: taskDue.dueTime })
            .from(taskDue)
            .where(eq(taskDue.ownerId, ownerId));

          const statusSelectionRows = await transaction
            .select({
              taskId: taskStatusSelections.taskId,
              statusId: taskStatusSelections.statusId
            })
            .from(taskStatusSelections)
            .where(eq(taskStatusSelections.ownerId, ownerId));

          const labelAssignmentRows = await transaction
            .select({
              taskId: taskLabelAssignments.taskId,
              labelId: taskLabelAssignments.labelId
            })
            .from(taskLabelAssignments)
            .where(eq(taskLabelAssignments.ownerId, ownerId))
            .orderBy(asc(taskLabelAssignments.createdAt), asc(taskLabelAssignments.labelId));

          const occurrenceRows = await transaction
            .select({
              taskId: taskRecurrenceOccurrences.taskId,
              seriesId: taskRecurrenceOccurrences.seriesId,
              anchorDate: taskRecurrenceOccurrences.anchorDate
            })
            .from(taskRecurrenceOccurrences)
            .where(eq(taskRecurrenceOccurrences.ownerId, ownerId));

          const checklistRows = await transaction
            .select({
              id: taskChecklistItems.id,
              taskId: taskChecklistItems.taskId,
              linkedTaskId: taskChecklistItems.linkedTaskId,
              title: taskChecklistItems.title,
              completed: taskChecklistItems.completed
            })
            .from(taskChecklistItems)
            .where(eq(taskChecklistItems.ownerId, ownerId))
            .orderBy(asc(taskChecklistItems.sortKey), asc(taskChecklistItems.id));

          const reminderRows = await transaction
            .select({
              taskId: taskReminders.taskId,
              localDate: taskReminders.localDate,
              localTime: taskReminders.localTime,
              timezone: taskReminders.timezone,
              scheduleKind: taskReminders.scheduleKind,
              dueOffsetMinutes: taskReminders.dueOffsetMinutes,
              plannedStartOffsetMinutes: taskReminders.plannedStartOffsetMinutes,
              status: taskReminders.status,
              resolution: taskReminders.resolution,
              resolvedAt: taskReminders.resolvedAt,
              deliveredAt: taskReminders.deliveredAt,
              createdAt: taskReminders.createdAt
            })
            .from(taskReminders)
            .where(eq(taskReminders.ownerId, ownerId))
            .orderBy(asc(taskReminders.createdAt), asc(taskReminders.id));

          const attachmentRows = await transaction
            .select({
              id: taskAttachments.id,
              taskId: taskAttachments.taskId,
              filename: taskAttachments.filename,
              contentType: taskAttachments.contentType,
              sizeBytes: taskAttachments.sizeBytes,
              createdAt: taskAttachments.createdAt
            })
            .from(taskAttachments)
            .where(eq(taskAttachments.ownerId, ownerId))
            .orderBy(asc(taskAttachments.createdAt), asc(taskAttachments.id));

          const workSessionRows = await transaction
            .select({
              taskId: taskWorkSessions.taskId,
              provider: taskWorkSessions.provider,
              clientName: taskWorkSessions.clientName,
              role: taskWorkSessions.role,
              status: taskWorkSessions.status,
              referenceUrl: taskWorkSessions.referenceUrl,
              startedAt: taskWorkSessions.startedAt,
              finishedAt: taskWorkSessions.finishedAt
            })
            .from(taskWorkSessions)
            .where(eq(taskWorkSessions.ownerId, ownerId))
            .orderBy(asc(taskWorkSessions.startedAt), asc(taskWorkSessions.id));

          const externalWorkRows = await transaction
            .select({
              taskId: taskExternalWorkLinks.taskId,
              provider: taskExternalWorkLinks.provider,
              resourceType: taskExternalWorkLinks.resourceType,
              itemKind: taskExternalWorkLinks.itemKind,
              repositoryOwner: taskExternalWorkLinks.repositoryOwner,
              repositoryName: taskExternalWorkLinks.repositoryName,
              itemNumber: taskExternalWorkLinks.itemNumber,
              title: taskExternalWorkLinks.title,
              externalUrl: taskExternalWorkLinks.externalUrl,
              state: taskExternalWorkLinks.state,
              createdAt: taskExternalWorkLinks.createdAt,
              detachedAt: taskExternalWorkLinks.detachedAt
            })
            .from(taskExternalWorkLinks)
            .where(eq(taskExternalWorkLinks.ownerId, ownerId))
            .orderBy(asc(taskExternalWorkLinks.createdAt), asc(taskExternalWorkLinks.id));

          const integrationSourceRows = await transaction
            .select({
              taskId: taskIntegrationSourceLinks.taskId,
              provider: taskIntegrationSourceLinks.provider,
              resourceType: integrationSourceResources.resourceType,
              state: taskIntegrationSourceLinks.state,
              createdAt: taskIntegrationSourceLinks.createdAt,
              detachedAt: taskIntegrationSourceLinks.detachedAt
            })
            .from(taskIntegrationSourceLinks)
            .innerJoin(
              integrationSourceResources,
              // Both sides carry the owner predicate so the join can never cross owners.
              and(
                eq(integrationSourceResources.id, taskIntegrationSourceLinks.resourceId),
                eq(integrationSourceResources.ownerId, ownerId)
              )
            )
            .where(eq(taskIntegrationSourceLinks.ownerId, ownerId))
            .orderBy(asc(taskIntegrationSourceLinks.createdAt), asc(taskIntegrationSourceLinks.id));

          const listIcons = new Map(listIconRows.map((row) => [row.listId, row]));
          const labelIcons = new Map(labelIconRows.map((row) => [row.labelId, row]));
          const listPositions = positions(
            listRows,
            (row) => row.parentListId ?? "",
            (left, right) => left.sortKey - right.sortKey
          );
          const labelPositions = positions(
            labelRows,
            (row) => row.listId ?? "",
            (left, right) => (left.sortKey ?? 0) - (right.sortKey ?? 0)
          );
          const statusesByCatalog = groupBy(statusRows, (row) => row.catalogId);
          const exceptionsBySeries = groupBy(exceptionRows, (row) => row.seriesId);

          const trashedAt = new Map(trashRows.map((row) => [row.taskId, row.deletedAt]));
          const organization = new Map(organizationRows.map((row) => [row.taskId, row]));
          const due = new Map(dueRows.map((row) => [row.taskId, row]));
          const statusSelection = new Map(statusSelectionRows.map((row) => [row.taskId, row]));
          const occurrences = new Map(occurrenceRows.map((row) => [row.taskId, row]));
          const labelsByTask = groupBy(labelAssignmentRows, (row) => row.taskId);
          const checklistByTask = groupBy(checklistRows, (row) => row.taskId);
          const remindersByTask = groupBy(reminderRows, (row) => row.taskId);
          const attachmentsByTask = groupBy(attachmentRows, (row) => row.taskId);
          const workSessionsByTask = groupBy(workSessionRows, (row) => row.taskId);
          const externalWorkByTask = groupBy(externalWorkRows, (row) => row.taskId);
          const integrationSourcesByTask = groupBy(integrationSourceRows, (row) => row.taskId);

          // Trashed tasks keep their stored placement but have no live position.
          const activeTasks = taskRows.filter((row) => !trashedAt.has(row.id));
          const placementPositions = positions(
            activeTasks,
            (row) => placementKey(placementOf(row)),
            (left, right) =>
              left.sortKey - right.sortKey ||
              compareText(left.positionKey, right.positionKey) ||
              left.createdAt.getTime() - right.createdAt.getTime() ||
              compareText(left.id, right.id)
          );
          const organizationSortKey = (row: (typeof taskRows)[number]) =>
            organization.get(row.id)?.sortKey ?? row.sortKey;
          const listTaskPositions = positions(
            activeTasks,
            (row) => organization.get(row.id)?.listId ?? "",
            (left, right) =>
              organizationSortKey(left) - organizationSortKey(right) ||
              left.createdAt.getTime() - right.createdAt.getTime() ||
              compareText(left.id, right.id)
          );

          return {
            profile: profileRow
              ? {
                  ...profileRow,
                  trialStartedAt: iso(profileRow.trialStartedAt),
                  trialEndsAt: iso(profileRow.trialEndsAt),
                  createdAt: iso(profileRow.createdAt)
                }
              : null,
            subscription: subscriptionRow
              ? {
                  ...subscriptionRow,
                  currentPeriodEnd: iso(subscriptionRow.currentPeriodEnd),
                  pastDueSince: iso(subscriptionRow.pastDueSince)
                }
              : null,
            dailyPlanningSessions: planningRows.map((row) => ({
              localDate: row.localDate,
              currentStep: row.currentStep,
              completedAt: iso(row.completedAt)
            })),
            lists: listRows.map(({ sortKey: _sortKey, ...row }, index) => {
              const icon = listIcons.get(row.id);
              return {
                ...row,
                position: listPositions.get(listRows[index]!) ?? 1,
                archivedAt: iso(row.archivedAt),
                createdAt: iso(row.createdAt),
                updatedAt: iso(row.updatedAt),
                customIcon: icon
                  ? { contentType: icon.contentType, contentBase64: icon.contentBase64 }
                  : null
              };
            }),
            labels: labelRows.map(({ sortKey: _sortKey, ...row }, index) => {
              const icon = labelIcons.get(row.id);
              return {
                ...row,
                position: labelPositions.get(labelRows[index]!) ?? 1,
                archivedAt: iso(row.archivedAt),
                createdAt: iso(row.createdAt),
                updatedAt: iso(row.updatedAt),
                customIcon: icon
                  ? { contentType: icon.contentType, contentBase64: icon.contentBase64 }
                  : null
              };
            }),
            statusCatalogs: catalogRows.map((catalog) => ({
              ...catalog,
              statuses: (statusesByCatalog.get(catalog.id) ?? []).map(
                ({ catalogId: _catalogId, ...status }) => status
              )
            })),
            savedViews: savedViewRows.map((row, index) => ({
              ...row,
              definition: row.definition as OwnerDataExportJson,
              position: index + 1,
              archivedAt: iso(row.archivedAt),
              createdAt: iso(row.createdAt),
              updatedAt: iso(row.updatedAt)
            })),
            recurrenceSeries: seriesRows.map((row) => ({
              ...row,
              rule: row.rule as OwnerDataExportJson,
              template: row.template as OwnerDataExportJson,
              exceptionDates: (exceptionsBySeries.get(row.id) ?? []).map(
                (exception) => exception.exceptionDate
              ),
              createdAt: iso(row.createdAt),
              updatedAt: iso(row.updatedAt)
            })),
            tasks: taskRows.map((row): OwnerDataExportTask => {
              const placement = placementOf(row);
              const dueRow = due.get(row.id);
              const occurrence = occurrences.get(row.id);
              const sources: OwnerDataExportTaskSource[] = [];
              if (row.originKind === "google_calendar") {
                sources.push({ kind: "calendar_event", externalUrl: row.originUrl });
              }
              for (const link of externalWorkByTask.get(row.id) ?? []) {
                sources.push({
                  kind: "external_work",
                  provider: link.provider,
                  resourceType: link.resourceType,
                  itemKind: link.itemKind,
                  repositoryOwner: link.repositoryOwner,
                  repositoryName: link.repositoryName,
                  itemNumber: link.itemNumber,
                  title: link.title,
                  externalUrl: link.externalUrl,
                  state: link.state,
                  linkedAt: iso(link.createdAt),
                  detachedAt: iso(link.detachedAt)
                });
              }
              for (const link of integrationSourcesByTask.get(row.id) ?? []) {
                sources.push({
                  kind: "integration_source",
                  provider: link.provider,
                  resourceType: link.resourceType,
                  state: link.state,
                  linkedAt: iso(link.createdAt),
                  detachedAt: iso(link.detachedAt)
                });
              }
              return {
                id: row.id,
                title: row.title,
                notes: row.notes,
                priority: row.priority,
                placement,
                placementPosition: placementPositions.get(row) ?? null,
                listId: organization.get(row.id)?.listId ?? null,
                listPosition: listTaskPositions.get(row) ?? null,
                plannedMinutes: row.plannedMinutes,
                plannedStartMinutes: row.plannedStartMinutes,
                due: dueRow
                  ? {
                      date: dueRow.dueDate,
                      time: dueRow.dueTime ? localTime(dueRow.dueTime) : null
                    }
                  : null,
                statusId: statusSelection.get(row.id)?.statusId ?? null,
                labelIds: (labelsByTask.get(row.id) ?? []).map((label) => label.labelId),
                completedAt: iso(row.completedAt),
                rolloverCount: row.rolloverCount,
                trashedAt: iso(trashedAt.get(row.id) ?? null),
                createdAt: iso(row.createdAt),
                updatedAt: iso(row.updatedAt),
                recurrence: occurrence
                  ? { seriesId: occurrence.seriesId, anchorDate: occurrence.anchorDate }
                  : null,
                checklist: (checklistByTask.get(row.id) ?? []).map((item, index) => ({
                  id: item.id,
                  title: item.title,
                  completed: item.completed,
                  position: index + 1,
                  linkedTaskId: item.linkedTaskId
                })),
                reminders: (remindersByTask.get(row.id) ?? []).map((reminder) => ({
                  localDate: reminder.localDate,
                  localTime: localTime(reminder.localTime),
                  timezone: reminder.timezone,
                  scheduleKind: reminder.scheduleKind,
                  dueOffsetMinutes: reminder.dueOffsetMinutes,
                  plannedStartOffsetMinutes: reminder.plannedStartOffsetMinutes,
                  status: reminder.status,
                  resolution: reminder.resolution,
                  resolvedAt: iso(reminder.resolvedAt),
                  deliveredAt: iso(reminder.deliveredAt),
                  createdAt: iso(reminder.createdAt)
                })),
                attachments: (attachmentsByTask.get(row.id) ?? []).map(
                  ({ taskId: _taskId, ...attachment }) => ({
                    ...attachment,
                    createdAt: iso(attachment.createdAt)
                  })
                ),
                workSessions: (workSessionsByTask.get(row.id) ?? []).map(
                  ({ taskId: _taskId, ...session }) => ({
                    ...session,
                    startedAt: iso(session.startedAt),
                    finishedAt: iso(session.finishedAt)
                  })
                ),
                sources
              };
            })
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" }
      );
    }
  };
}

export type AccountExportRepository = ReturnType<typeof createAccountExportRepository>;
