import { randomUUID } from "node:crypto";

import {
  accountExportCapabilityRegistry,
  ApplicationError,
  calendarCapabilityIds,
  calendarCapabilityRegistry,
  createTrustedApplicationPrincipal,
  issueReviewCapabilityRegistry,
  externalIssueCapabilityIds,
  externalIssueCapabilityRegistry,
  externalDraftCapabilityIds,
  externalDraftCapabilityRegistry,
  mcpCapabilityRegistrations,
  normalizeApplicationError,
  readCatalogConflict,
  taskCapabilityIds,
  taskCapabilityRegistry,
  workSourceCapabilityIds,
  workSourceCapabilityRegistry,
  type AccountExportApplication,
  type ApplicationPrincipal,
  type ApplicationErrorCode,
  type CalendarApplication,
  type CalendarCapabilityId,
  type CapabilityId,
  type IssueReviewApplication,
  type IssueReviewApplicationV2,
  type ExternalIssueApplication,
  type ExternalIssueApplicationV2,
  type ExternalDraftApplication,
  type ExternalDraftManifestCapabilityId,
  type UredanApplicationService,
  type TaskApplication,
  type TaskCapabilityId,
  type WorkSourceApplication,
  type WorkSourceCapabilityId
} from "@uredan/application";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  McpError,
  type CallToolResult,
  type ToolAnnotations
} from "@modelcontextprotocol/sdk/types.js";

import { mcpPrincipalFromAuthInfo } from "./auth";
import { uredanMcpToolOAuthScopes } from "./metadata";

export type McpToolCategory = "read" | "write" | "delete";
export type McpAuditOutcome = "succeeded" | "denied" | "failed";

export interface McpToolRateLimiter {
  consume(input: {
    readonly category: McpToolCategory;
    readonly clientId: string;
    readonly ownerId: string;
  }): Promise<{ readonly retryAfterSeconds?: number } | void>;
}

export interface McpToolAuditSink {
  finish(input: {
    readonly outcome: McpAuditOutcome;
    readonly ownerId: string;
    readonly reason?: string;
    readonly requestId: string;
  }): Promise<void>;
  start(input: {
    readonly category: McpToolCategory;
    readonly clientId: string;
    readonly ownerId: string;
    readonly requestId: string;
    readonly tool: string;
  }): Promise<void>;
}

export interface UredanMcpToolDependencies {
  readonly accountExportApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<AccountExportApplication>;
  /** Owner-scoped export budget shared with the browser export route. */
  readonly accountExportLimiter?: (principal: ApplicationPrincipal) => Promise<void>;
  readonly application: UredanApplicationService;
  readonly audit: McpToolAuditSink;
  readonly calendarApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<CalendarApplication>;
  readonly externalDraftApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<ExternalDraftApplication>;
  readonly issueReviewApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<IssueReviewApplication>;
  readonly issueReviewApplicationV2For?: (
    principal: ApplicationPrincipal
  ) => Promise<IssueReviewApplicationV2>;
  readonly externalIssueApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<ExternalIssueApplication>;
  readonly externalIssueApplicationV2For?: (
    principal: ApplicationPrincipal
  ) => Promise<ExternalIssueApplicationV2>;
  readonly externalIssueMutationLimiter?: (principal: ApplicationPrincipal) => Promise<void>;
  readonly externalDraftMutationLimiter?: (principal: ApplicationPrincipal) => Promise<void>;
  readonly rateLimiter: McpToolRateLimiter;
  readonly taskApplicationFor?: (principal: ApplicationPrincipal) => Promise<TaskApplication>;
  readonly workSourceApplicationFor?: (
    principal: ApplicationPrincipal
  ) => Promise<WorkSourceApplication>;
  readonly workSourceCapabilities?: readonly WorkSourceCapabilityId[];
  readonly taskMutationLimiter?: (
    principal: ApplicationPrincipal,
    capabilityId: TaskCapabilityId
  ) => Promise<void>;
  readonly resourceMetadataUrl?: string;
}

const toolDescriptions = {
  "tasks.list":
    "List owned Uredan tasks in canonical order. The default is saved-local Today through six days ahead plus Braindump; reads may perform automatic rollover. Results are capped at 100 and use an opaque cursor.",
  "tasks.get":
    "Get one owned Uredan task. Missing and foreign task IDs both return NOT_FOUND. Reads may perform saved-timezone automatic rollover.",
  "tasks.create":
    "Create an owned Uredan task in Braindump, on an explicit YYYY-MM-DD date, or in a Monday-scoped Weekly Backlog. The task is created first in its destination; use a later semantic move or reorder for another position.",
  "tasks.update":
    "Update only title, notes, planned minutes, or priority on an owned task. This never changes placement or toggles completion.",
  "tasks.set_completion":
    "Set an owned task's completion to an explicit boolean. This is retry-safe and never infers a toggle.",
  "tasks.move":
    "Move an owned task to Braindump, an explicit YYYY-MM-DD date, or a Monday Weekly Backlog, optionally before or after owned destination anchors. Raw positions and sort keys are never accepted.",
  "tasks.reorder":
    "Reorder an owned task inside its current list using owned before/after anchors. The server applies the complete affected list atomically.",
  "tasks.delete":
    "Permanently delete one owned task and emit its synchronization tombstone. This cannot be undone and requires the separate tasks:delete scope.",
  "preferences.read":
    "Read the owner's saved IANA timezone, color mode, and visual theme. The saved timezone defines Today and automatic rollover.",
  "preferences.update":
    "Update one or more saved timezone, color mode, or visual-theme preferences. Preference changes remain available when task mutations are read-only.",
  "weeklyreview.status":
    "Read whether the browser-only weekly-review presentation has been completed for the current account week.",
  "weeklyreview.complete":
    "Complete the browser-only weekly-review presentation for the current account week."
} as const satisfies Record<CapabilityId, string>;

const MAX_TEXT_FALLBACK_CHARACTERS = 8 * 1_024 * 1_024;

type OAuthSecurityScheme = {
  readonly scopes: readonly string[];
  readonly type: "oauth2";
};

function oauthSecuritySchemes(scopes: readonly string[]): readonly OAuthSecurityScheme[] {
  return [{ type: "oauth2", scopes: [...scopes] }];
}

function authMeta(): Record<string, unknown> {
  // The MCP SDK currently exposes the ChatGPT-compatible back-compat mirror
  // through `_meta`; OpenAI clients use it when the top-level extension field
  // is unavailable from the SDK's registered-tool shape.
  return { securitySchemes: oauthSecuritySchemes(uredanMcpToolOAuthScopes) };
}

const safeErrorMessages: Record<ApplicationErrorCode, string> = {
  AUTHENTICATION_REQUIRED: "A valid OAuth bearer token is required.",
  PERMISSION_DENIED: "This connection does not grant the required task permission.",
  INVALID_INPUT: "The task request was not valid.",
  NOT_FOUND: "The requested item was not found.",
  READ_ONLY: "The planner is read-only.",
  CONFLICT: "The requested item changed while the request was being applied.",
  RATE_LIMITED: "Too many requests. Try again later.",
  UNAVAILABLE: "The task service is temporarily unavailable.",
  INTERNAL: "The operation could not be completed."
};

const safeCalendarErrorMessages: Record<ApplicationErrorCode, string> = {
  ...safeErrorMessages,
  PERMISSION_DENIED: "This connection does not grant the required calendar permission.",
  INVALID_INPUT: "The calendar request was not valid.",
  UNAVAILABLE: "Calendar events are temporarily unavailable."
};

const safeWorkSourceErrorMessages: Record<ApplicationErrorCode, string> = {
  ...safeErrorMessages,
  PERMISSION_DENIED: "This connection does not grant the required work-source permission.",
  INVALID_INPUT: "The work-source request was not valid.",
  UNAVAILABLE: "External work items are temporarily unavailable."
};

const safeExternalDraftErrorMessages: Record<ApplicationErrorCode, string> = {
  ...safeErrorMessages,
  PERMISSION_DENIED: "This connection does not grant the required draft permissions.",
  INVALID_INPUT: "The external draft request was not valid.",
  UNAVAILABLE: "External draft preparation is temporarily unavailable."
};

const workSourceTitles: Record<WorkSourceCapabilityId, string> = {
  "work_sources.available.list": "List available work",
  "work_sources.available.list_v2": "List and refine available work",
  "work_sources.available.list_v3": "Browse GitHub or Linear work",
  "work_sources.available.list_v4": "Browse GitHub, Linear or Azure DevOps work",
  "work_sources.items.create_task": "Create task from work item",
  "work_sources.items.create_task_v2": "Capture task from GitHub or Linear work",
  "work_sources.items.create_task_v3": "Capture task from GitHub, Linear or Azure DevOps work",
  "tasks.external_source.unlink": "Unlink external task source",
  "tasks.integration_sources.list_v1": "List task integration sources",
  "tasks.integration_sources.list_v2": "List Gmail and Linear task sources",
  "tasks.integration_sources.list_v3": "List Gmail, Linear and Azure DevOps task sources",
  "tasks.integration_sources.detach_v1": "Detach task integration source",
  "tasks.integration_sources.detach_v2": "Detach Gmail or Linear task source",
  "tasks.integration_sources.detach_v3": "Detach Gmail, Linear or Azure DevOps task source"
};

const externalDraftTitles: Record<ExternalDraftManifestCapabilityId, string> = {
  "external_drafts.preview_v1": "Preview external draft",
  "external_drafts.create_v1": "Create external draft"
};

async function executeExternalDraftCapability(
  id: ExternalDraftManifestCapabilityId,
  application: ExternalDraftApplication,
  principal: ApplicationPrincipal,
  input: unknown
): Promise<unknown> {
  if (id === "external_drafts.preview_v1") {
    return application.preview(principal, input as never);
  }
  return application.create(principal, input as never);
}

async function executeWorkSourceCapability(
  id: WorkSourceCapabilityId,
  application: WorkSourceApplication,
  principal: ApplicationPrincipal,
  input: unknown
): Promise<unknown> {
  if (id === "work_sources.available.list")
    return application.listAvailable(principal, input as never);
  if (id === "work_sources.available.list_v2")
    return application.listAvailableV2(principal, input as never);
  if (id === "work_sources.available.list_v3")
    return application.listAvailableV3(principal, input as never);
  if (id === "work_sources.available.list_v4")
    return application.listAvailableV4(principal, input as never);
  if (id === "work_sources.items.create_task_v2")
    return application.createTaskV2(principal, input as never);
  if (id === "work_sources.items.create_task_v3")
    return application.createTaskV3(principal, input as never);
  if (id === "tasks.integration_sources.list_v3")
    return application.listTaskSourcesV3(principal, input as never);
  if (id === "tasks.integration_sources.detach_v3")
    return application.detachTaskSourceV3(principal, input as never);
  if (id === "work_sources.items.create_task")
    return application.createTask(principal, input as never);
  if (id === "tasks.integration_sources.list_v1")
    return application.listTaskSources(principal, input as never);
  if (id === "tasks.integration_sources.list_v2")
    return application.listTaskSourcesV2(principal, input as never);
  if (id === "tasks.integration_sources.detach_v1")
    return application.detachTaskSource(principal, input as never);
  if (id === "tasks.integration_sources.detach_v2")
    return application.detachTaskSourceV2(principal, input as never);
  return application.unlink(principal, input as never);
}

const taskApplicationDispatch: Record<
  TaskCapabilityId,
  (
    application: TaskApplication,
    principal: ApplicationPrincipal,
    input: unknown
  ) => Promise<unknown>
> = {
  "attachments.list": (application, principal, input) =>
    application.listAttachments(principal, input),
  "attachments.add": (application, principal, input) => application.addAttachment(principal, input),
  "attachments.remove": (application, principal, input) =>
    application.removeAttachment(principal, input),
  "attachments.add_v2": (application, principal, input) =>
    application.addAttachmentV2(principal, input),
  "attachments.remove_v2": (application, principal, input) =>
    application.removeAttachmentV2(principal, input),
  "tasks.list_v2": (application, principal, input) => application.list(principal, input),
  "tasks.query": (application, principal, input) => application.query(principal, input),
  "tasks.get_v2": (application, principal, input) => application.get(principal, input),
  "tasks.suggest": (application, principal, input) => application.suggest(principal, input),
  "tasks.create_v2": (application, principal, input) => application.createV2(principal, input),
  "tasks.create_v3": (application, principal, input) => application.create(principal, input),
  "tasks.update_v2": (application, principal, input) => application.update(principal, input),
  "tasks.unlink_calendar_origin": (application, principal, input) =>
    application.unlinkCalendarOrigin(principal, input),
  "tasks.set_completion_v2": (application, principal, input) =>
    application.setCompleted(principal, input),
  "tasks.move_v2": (application, principal, input) => application.move(principal, input),
  "tasks.reorder_v2": (application, principal, input) => application.reorder(principal, input),
  "tasks.assign_organization": (application, principal, input) =>
    application.assignOrganization(principal, input),
  "tasks.reorder_organization": (application, principal, input) =>
    application.reorderOrganization(principal, input),
  "tasks.set_due": (application, principal, input) => application.setDue(principal, input),
  "planning.timeline_read": (application, principal, input) =>
    application.getTimeline(principal, input),
  "planning.timeline_update": (application, principal, input) =>
    application.setTimeline(principal, input),
  "planning.completed_timeline_update": (application, principal, input) =>
    application.correctCompletedTimeline(principal, input),
  "planning.working_hours_read": (application, principal, input) =>
    application.getWorkingHours(principal, input),
  "planning.working_hours_update": (application, principal, input) =>
    application.updateWorkingHours(principal, input),
  "planning.increment_read": (application, principal, input) =>
    application.getPlanningIncrement(principal, input),
  "planning.increment_update": (application, principal, input) =>
    application.updatePlanningIncrement(principal, input),
  "planning.auto_duration_read": (application, principal, input) =>
    application.getAutomaticDuration(principal, input),
  "planning.auto_duration_update": (application, principal, input) =>
    application.updateAutomaticDuration(principal, input),
  "planning.daily_capacity_read": (application, principal, input) =>
    application.getDailyCapacity(principal, input),
  "planning.daily_capacity_update": (application, principal, input) =>
    application.updateDailyCapacity(principal, input),
  "planner.quick_links.read": (application, principal, input) =>
    application.getPlannerQuickLinks(principal, input),
  "planner.quick_links.update": (application, principal, input) =>
    application.updatePlannerQuickLinks(principal, input),
  "planning.daily_ritual_read": (application, principal, input) =>
    application.getDailyPlanning(principal, input),
  "planning.daily_ritual_update": (application, principal, input) =>
    application.updateDailyPlanning(principal, input),
  "tasks.clear_due": (application, principal, input) => application.clearDue(principal, input),
  "tasks.trash": (application, principal, input) => application.trash(principal, input),
  "tasks.restore": (application, principal, input) => application.restore(principal, input),
  "tasks.delete_v2": (application, principal, input) => application.delete(principal, input),
  "lists.list": (application, principal, input) => application.listLists(principal, input),
  "lists.list_v2": (application, principal, input) => application.listListsV2(principal, input),
  "lists.list_v3": (application, principal, input) => application.listListsV3(principal, input),
  "lists.list_v4": (application, principal, input) => application.listListsV4(principal, input),
  "lists.create": (application, principal, input) => application.createList(principal, input),
  "lists.create_v2": (application, principal, input) => application.createListV2(principal, input),
  "lists.create_v3": (application, principal, input) => application.createListV3(principal, input),
  "lists.create_v4": (application, principal, input) => application.createListV4(principal, input),
  "lists.update": (application, principal, input) => application.updateList(principal, input),
  "lists.update_v2": (application, principal, input) => application.updateListV2(principal, input),
  "lists.update_v3": (application, principal, input) => application.updateListV3(principal, input),
  "lists.update_v4": (application, principal, input) => application.updateListV4(principal, input),
  "lists.archive": (application, principal, input) => application.archiveList(principal, input),
  "lists.archive_v2": (application, principal, input) =>
    application.archiveListV2(principal, input),
  "lists.archive_v3": (application, principal, input) =>
    application.archiveListV3(principal, input),
  "lists.archive_v4": (application, principal, input) =>
    application.archiveListV4(principal, input),
  "lists.restore": (application, principal, input) => application.restoreList(principal, input),
  "lists.restore_v2": (application, principal, input) =>
    application.restoreListV2(principal, input),
  "lists.restore_v3": (application, principal, input) =>
    application.restoreListV3(principal, input),
  "lists.restore_v4": (application, principal, input) =>
    application.restoreListV4(principal, input),
  "lists.reorder": (application, principal, input) => application.reorderLists(principal, input),
  "lists.reorder_v2": (application, principal, input) =>
    application.reorderListsV2(principal, input),
  "lists.reorder_v3": (application, principal, input) =>
    application.reorderListsV3(principal, input),
  "lists.reorder_v4": (application, principal, input) =>
    application.reorderListsV4(principal, input),
  "lists.remove": (application, principal, input) => application.removeList(principal, input),
  "lists.create_v5": (application, principal, input) => application.createListV5(principal, input),
  "lists.update_v5": (application, principal, input) => application.updateListV5(principal, input),
  "lists.move": (application, principal, input) => application.moveList(principal, input),
  "recurrence.get": (application, principal, input) => application.getRecurrence(principal, input),
  "recurrence.create": (application, principal, input) =>
    application.createRecurrence(principal, input),
  "recurrence.create_v2": (application, principal, input) =>
    application.createRecurrenceV2(principal, input),
  "recurrence.apply": (application, principal, input) =>
    application.applyRecurrence(principal, input),
  "recurrence.apply_v2": (application, principal, input) =>
    application.applyRecurrenceV2(principal, input),
  "recurrence.set_preview_visibility": (application, principal, input) =>
    application.setRecurrencePreviewVisibility(principal, input),
  "reminders.get": (application, principal, input) => application.getReminder(principal, input),
  "reminders.set": (application, principal, input) => application.setReminder(principal, input),
  "reminders.set_v2": (application, principal, input) =>
    application.setReminderV2(principal, input),
  "reminders.set_v3": (application, principal, input) =>
    application.setReminderV3(principal, input),
  "reminders.cancel": (application, principal, input) =>
    application.cancelReminder(principal, input),
  "reminders.cancel_v2": (application, principal, input) =>
    application.cancelReminderV2(principal, input),
  "reminders.snooze": (application, principal, input) =>
    application.snoozeReminder(principal, input),
  "reminders.snooze_v2": (application, principal, input) =>
    application.snoozeReminderV2(principal, input),
  "reminders.dismiss": (application, principal, input) =>
    application.dismissReminder(principal, input),
  "reminders.dismiss_v2": (application, principal, input) =>
    application.dismissReminderV2(principal, input),
  "checklists.get": (application, principal, input) => application.getChecklist(principal, input),
  "checklists.get_v2": (application, principal, input) =>
    application.getChecklistTasks(principal, input),
  "checklists.apply": (application, principal, input) =>
    application.applyChecklist(principal, input),
  "checklists.apply_v2": (application, principal, input) =>
    application.applyChecklistTasks(principal, input),
  "checklists.promote_legacy": (application, principal, input) =>
    application.promoteLegacyChecklistItems(principal, input),
  "checklists.convert_to_task": (application, principal, input) =>
    application.convertChecklistItemToTask(principal, input),
  "tasks.group_as_checklist": (application, principal, input) =>
    application.groupTasksAsChecklist(principal, input),
  "tasks.group_as_checklist_v2": (application, principal, input) =>
    application.groupTasksAsChecklistTasks(principal, input),
  "tasks.group_as_checklist_v3": (application, principal, input) =>
    application.groupTasksAsChecklistTasksV3(principal, input),
  "tasks.split_duration": (application, principal, input) =>
    application.splitTaskDuration(principal, input),
  "checklists.apply_v3": (application, principal, input) =>
    application.applyChecklistTasksV3(principal, input),
  "tasks.split_duration_v2": (application, principal, input) =>
    application.splitTaskDurationV2(principal, input),
  "tasks.group_as_checklist_v4": (application, principal, input) =>
    application.groupTasksAsChecklistTasksV4(principal, input),
  "tasks.reorder_in_list": (application, principal, input) =>
    application.reorderListTasks(principal, input),
  "tasks.move_in_list": (application, principal, input) =>
    application.moveTaskInList(principal, input),
  "lists.get_custom_icon": (application, principal, input) =>
    application.getCustomListIcon(principal, input),
  "lists.set_custom_icon": (application, principal, input) =>
    application.setCustomListIcon(principal, input),
  "labels.get_custom_icon": (application, principal, input) =>
    application.getCustomLabelIcon(principal, input),
  "labels.set_custom_icon": (application, principal, input) =>
    application.setCustomLabelIcon(principal, input),
  "labels.list": (application, principal, input) => application.listLabels(principal, input),
  "labels.reorder": (application, principal, input) => application.reorderLabels(principal, input),
  "labels.get_for_task": (application, principal, input) =>
    application.getTaskLabels(principal, input),
  "labels.apply": (application, principal, input) => application.applyLabel(principal, input),
  "labels.apply_v2": (application, principal, input) => application.applyLabelV2(principal, input),
  "labels.assign": (application, principal, input) => application.assignLabels(principal, input),
  "labels.remove": (application, principal, input) => application.removeLabel(principal, input),
  "list_labels.list": (application, principal, input) =>
    application.listListLabels(principal, input),
  "list_labels.get_for_task": (application, principal, input) =>
    application.getTaskListLabels(principal, input),
  "list_labels.apply": (application, principal, input) =>
    application.applyListLabel(principal, input),
  "list_labels.apply_v2": (application, principal, input) =>
    application.applyListLabelV2(principal, input),
  "list_labels.assign": (application, principal, input) =>
    application.assignListLabels(principal, input),
  "list_labels.assign_v2": (application, principal, input) =>
    application.assignListLabelsV2(principal, input),
  "list_labels.remove": (application, principal, input) =>
    application.removeListLabel(principal, input),
  "statuses.list": (application, principal, input) => application.listStatuses(principal, input),
  "statuses.update": (application, principal, input) =>
    application.updateStatusCatalog(principal, input),
  "statuses.get_for_tasks": (application, principal, input) =>
    application.getTaskStatuses(principal, input),
  "statuses.assign": (application, principal, input) =>
    application.assignTaskStatus(principal, input),
  "statuses.list_v2": (application, principal, input) =>
    application.listStatusesV2(principal, input),
  "statuses.update_v2": (application, principal, input) =>
    application.updateStatusCatalogV2(principal, input),
  "statuses.get_for_tasks_v2": (application, principal, input) =>
    application.getTaskStatusesV2(principal, input),
  "statuses.assign_v2": (application, principal, input) =>
    application.assignTaskStatusV2(principal, input),
  "statuses.list_v3": (application, principal, input) =>
    application.listStatusesV3(principal, input),
  "statuses.update_v3": (application, principal, input) =>
    application.updateStatusCatalogV3(principal, input),
  "statuses.get_for_tasks_v3": (application, principal, input) =>
    application.getTaskStatusesV3(principal, input),
  "statuses.assign_v3": (application, principal, input) =>
    application.assignTaskStatusV3(principal, input),
  "statuses.assign_v4": (application, principal, input) =>
    application.assignTaskStatusV4(principal, input),
  "work_sessions.list": (application, principal, input) =>
    application.listWorkSessions(principal, input),
  "work_sessions.start": (application, principal, input) =>
    application.startWorkSession(principal, input),
  "work_sessions.update": (application, principal, input) =>
    application.updateWorkSession(principal, input),
  "saved_views.list": (application, principal, input) =>
    application.listSavedViews(principal, input),
  "saved_views.apply": (application, principal, input) =>
    application.applySavedView(principal, input),
  "saved_views.apply_v2": (application, principal, input) =>
    application.applySavedViewV2(principal, input),
  "imports.preview": (application, principal, input) => application.previewImport(principal, input),
  "imports.commit": (application, principal, input) => application.commitImport(principal, input),
  "imports.status": (application, principal, input) =>
    application.getImportStatus(principal, input),
  "imports.cancel": (application, principal, input) => application.cancelImport(principal, input),
  "imports.rollback": (application, principal, input) =>
    application.rollbackImport(principal, input)
};

const taskTitles: Record<TaskCapabilityId, string> = {
  "attachments.list": "List task attachments",
  "attachments.add": "Attach a file to a task",
  "attachments.remove": "Remove a task attachment",
  "attachments.add_v2": "Attach a file to a task with task version",
  "attachments.remove_v2": "Remove a task attachment with task version",
  "tasks.list_v2": "List tasks",
  "tasks.query": "Query tasks",
  "tasks.get_v2": "Get task",
  "tasks.suggest": "Suggest task details",
  "tasks.create_v2": "Create task",
  "tasks.create_v3": "Create task with automatic duration",
  "tasks.update_v2": "Update task",
  "tasks.unlink_calendar_origin": "Unlink task from Google Calendar",
  "tasks.set_completion_v2": "Set task completion",
  "tasks.move_v2": "Move task",
  "tasks.reorder_v2": "Reorder planner tasks",
  "tasks.assign_organization": "Assign task organization",
  "tasks.reorder_organization": "Reorder organized tasks",
  "tasks.set_due": "Set task due date",
  "planning.timeline_read": "Read day timeline",
  "planning.timeline_update": "Update task timeline start",
  "planning.completed_timeline_update": "Correct completed task timeline",
  "planning.working_hours_read": "Read working hours",
  "planning.working_hours_update": "Update working hours",
  "planning.increment_read": "Read planning increment",
  "planning.increment_update": "Update planning increment",
  "planning.auto_duration_read": "Read automatic duration setting",
  "planning.auto_duration_update": "Update automatic duration setting",
  "planning.daily_capacity_read": "Read daily capacity",
  "planning.daily_capacity_update": "Update daily capacity",
  "planner.quick_links.read": "Read Planner quick links",
  "planner.quick_links.update": "Update Planner quick links",
  "planning.daily_ritual_read": "Read daily planning progress",
  "planning.daily_ritual_update": "Update daily planning progress",
  "tasks.clear_due": "Clear task due date",
  "tasks.trash": "Move task to Trash",
  "tasks.restore": "Restore task",
  "tasks.delete_v2": "Permanently delete task",
  "lists.list": "List Lists",
  "lists.list_v2": "List Lists with icons",
  "lists.list_v3": "List Lists with colored icons",
  "lists.list_v4": "List nested Lists",
  "lists.create": "Create List",
  "lists.create_v2": "Create List with icon",
  "lists.create_v3": "Create List with colored icon",
  "lists.create_v4": "Create nested List",
  "lists.update": "Rename List",
  "lists.update_v2": "Update List",
  "lists.update_v3": "Update List identity",
  "lists.update_v4": "Update nested List",
  "lists.archive": "Archive List",
  "lists.archive_v2": "Archive List with icon",
  "lists.archive_v3": "Archive List with colored icon",
  "lists.archive_v4": "Archive nested List",
  "lists.restore": "Restore List",
  "lists.restore_v2": "Restore List with icon",
  "lists.restore_v3": "Restore List with colored icon",
  "lists.restore_v4": "Restore nested List",
  "lists.reorder": "Reorder Lists",
  "lists.reorder_v2": "Reorder Lists with icons",
  "lists.reorder_v3": "Reorder Lists with colored icons",
  "lists.reorder_v4": "Reorder nested Lists",
  "lists.remove": "Remove List",
  "lists.create_v5": "Create List with its own ID",
  "lists.update_v5": "Update List fields with expected values",
  "lists.move": "Move List between siblings",
  "recurrence.get": "Get recurring series",
  "recurrence.create": "Create recurring series",
  "recurrence.create_v2": "Create recurring series with task versions",
  "recurrence.apply": "Apply recurrence command",
  "recurrence.apply_v2": "Apply recurrence command with task versions",
  "recurrence.set_preview_visibility": "Dismiss or restore planned repeat date",
  "reminders.get": "Get task reminder",
  "reminders.set": "Set task reminder",
  "reminders.set_v2": "Set task reminder from due or scheduled time",
  "reminders.set_v3": "Set task reminder with task version",
  "reminders.cancel": "Cancel task reminder",
  "reminders.cancel_v2": "Cancel task reminder with task version",
  "reminders.snooze": "Snooze delivered reminder",
  "reminders.snooze_v2": "Snooze delivered reminder with task version",
  "reminders.dismiss": "Dismiss delivered reminder",
  "reminders.dismiss_v2": "Dismiss delivered reminder with task version",
  "checklists.get": "Get task checklist",
  "checklists.get_v2": "Get canonical checklist tasks",
  "checklists.apply": "Apply checklist command",
  "checklists.apply_v2": "Apply canonical checklist task command",
  "checklists.promote_legacy": "Promote legacy checklist rows to task cards",
  "checklists.convert_to_task": "Convert checklist item to task",
  "tasks.group_as_checklist": "Group tasks as checklist",
  "tasks.group_as_checklist_v2": "Group canonical tasks as checklist tasks",
  "tasks.group_as_checklist_v3": "Group canonical tasks under one placed checklist parent",
  "tasks.split_duration": "Split task duration",
  "checklists.apply_v3": "Add, reorder, remove, or restore checklist tasks by anchor",
  "tasks.split_duration_v2": "Split task duration with an expected estimate",
  "tasks.group_as_checklist_v4": "Group tasks as a checklist with expected source state",
  "tasks.reorder_in_list": "Reorder tasks in List",
  "tasks.move_in_list": "Move task within List",
  "lists.get_custom_icon": "Get custom List icon",
  "lists.set_custom_icon": "Set custom List icon",
  "labels.get_custom_icon": "Get custom label icon",
  "labels.set_custom_icon": "Set custom label icon",
  "labels.list": "List labels",
  "labels.reorder": "Reorder labels",
  "labels.get_for_task": "Get task labels",
  "labels.apply": "Apply label command",
  "labels.apply_v2": "Create, update, or move label with expected values",
  "labels.assign": "Assign task labels",
  "labels.remove": "Permanently delete label",
  "list_labels.list": "List scoped labels",
  "list_labels.get_for_task": "Get task List labels",
  "list_labels.apply": "Apply List-label command",
  "list_labels.apply_v2": "Create, update, or move List label with expected values",
  "list_labels.assign": "Assign task List labels",
  "list_labels.assign_v2": "Assign task List labels if unchanged",
  "list_labels.remove": "Permanently delete List label",
  "statuses.list": "List task statuses",
  "statuses.update": "Update task statuses",
  "statuses.get_for_tasks": "Get task statuses",
  "statuses.assign": "Assign task status",
  "statuses.list_v2": "List opt-in task statuses",
  "statuses.update_v2": "Update opt-in task statuses",
  "statuses.get_for_tasks_v2": "Get opt-in task statuses",
  "statuses.assign_v2": "Assign opt-in task status",
  "statuses.list_v3": "List global and List task statuses",
  "statuses.update_v3": "Update global and List task statuses",
  "statuses.get_for_tasks_v3": "Get global and List task statuses",
  "statuses.assign_v3": "Assign global or List task status",
  "statuses.assign_v4": "Assign task status if its workflow is unchanged",
  "work_sessions.list": "List task integration work sessions",
  "work_sessions.start": "Start task integration work session",
  "work_sessions.update": "Update task integration work session",
  "saved_views.list": "List saved views",
  "saved_views.apply": "Apply saved-view command",
  "saved_views.apply_v2": "Create, update, or move saved view with expected values",
  "imports.preview": "Preview task import",
  "imports.commit": "Commit task import",
  "imports.status": "Get import status",
  "imports.cancel": "Cancel task import",
  "imports.rollback": "Undo task import"
};

const calendarTitles: Record<CalendarCapabilityId, string> = {
  "calendar.events.list": "List calendar events",
  "calendar.events.list_v2": "List calendar events with Planner state",
  "calendar.events.list_v3": "List calendar events with display colors",
  "calendar.events.set_planner_visibility": "Set calendar event Planner visibility",
  "calendar.events.create_task": "Create task from calendar event"
};

function executeCalendarCapability(
  id: CalendarCapabilityId,
  application: CalendarApplication,
  principal: ApplicationPrincipal,
  input: never
): Promise<unknown> {
  switch (id) {
    case "calendar.events.list":
      return application.listEvents(principal, input);
    case "calendar.events.list_v2":
      return application.listEventsV2(principal, input);
    case "calendar.events.list_v3":
      return application.listEventsV3(principal, input);
    case "calendar.events.set_planner_visibility":
      return application.setPlannerVisibility(principal, input);
    case "calendar.events.create_task":
      return application.createTask(principal, input);
  }
}

export function annotationsForCalendarCapability(id: CalendarCapabilityId): ToolAnnotations {
  const capability = calendarCapabilityRegistry[id];
  return {
    title: calendarTitles[id],
    readOnlyHint: capability.mode === "read",
    destructiveHint: capability.mode === "delete",
    idempotentHint: true,
    openWorldHint: false
  };
}

export function annotationsForCapability(id: TaskCapabilityId): ToolAnnotations {
  const capability = taskCapabilityRegistry[id];
  return {
    title: taskTitles[id],
    readOnlyHint: capability.mode === "read",
    destructiveHint: capability.mode === "delete",
    idempotentHint: true,
    openWorldHint: false
  };
}

async function executeTaskCapability(
  id: TaskCapabilityId,
  application: TaskApplication,
  principal: ApplicationPrincipal,
  input: unknown
): Promise<unknown> {
  const capability = taskCapabilityRegistry[id];
  const parsedInput = capability.schemas.input.safeParse(input);
  if (!parsedInput.success) {
    throw new ApplicationError("INVALID_INPUT", safeErrorMessages.INVALID_INPUT);
  }
  return executeTaskCapabilityWithCanonicalInput(id, application, principal, parsedInput.data);
}

async function executeTaskCapabilityWithCanonicalInput(
  id: TaskCapabilityId,
  application: TaskApplication,
  principal: ApplicationPrincipal,
  input: unknown
): Promise<unknown> {
  const capability = taskCapabilityRegistry[id];
  const output = await taskApplicationDispatch[id](application, principal, input);
  const parsedOutput = capability.schemas.output.safeParse(output);
  if (!parsedOutput.success) {
    throw new ApplicationError("UNAVAILABLE", safeErrorMessages.UNAVAILABLE);
  }
  return parsedOutput.data;
}

function successfulToolResult(output: unknown): CallToolResult {
  const text = JSON.stringify(output);
  if (text.length > MAX_TEXT_FALLBACK_CHARACTERS) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return {
    content: [{ type: "text", text }],
    structuredContent: output as Record<string, unknown>
  };
}

export async function invokeTaskCapability(
  id: TaskCapabilityId,
  application: TaskApplication,
  principal: ApplicationPrincipal,
  input: unknown
): Promise<CallToolResult> {
  try {
    return successfulToolResult(
      await executeTaskCapabilityWithCanonicalInput(id, application, principal, input)
    );
  } catch (caught) {
    const error =
      caught instanceof ApplicationError
        ? caught
        : new ApplicationError("UNAVAILABLE", safeErrorMessages.UNAVAILABLE);
    return safeErrorResult(error);
  }
}

type CanonicalToolHandler = (
  input: unknown,
  extra: { readonly authInfo?: AuthInfo }
) => Promise<CallToolResult>;

function canonicalToolRegistrar(server: McpServer) {
  const handlers = new Map<string, CanonicalToolHandler>();
  return {
    register(
      name: string,
      config: Parameters<McpServer["registerTool"]>[1],
      handler: CanonicalToolHandler
    ) {
      server.registerTool(name, config, handler as never);
      handlers.set(name, handler);
    },
    install() {
      // Keep the canonical schemas in discovery, but let Uredan's callbacks
      // validate input after auditing and limiting the attempt. The SDK's
      // default dispatcher validates first and returns raw validation text.
      server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
        if (request.params.task !== undefined) {
          throw new McpError(
            ErrorCode.InvalidParams,
            "Experimental task requests are unsupported."
          );
        }
        const handler = handlers.get(request.params.name);
        if (!handler) throw new McpError(ErrorCode.InvalidParams, "Unknown tool.");
        return handler(request.params.arguments ?? {}, extra);
      });
    }
  };
}

export function registerTaskTools(
  server: McpServer,
  dependencies: {
    application: TaskApplication;
    principal: ApplicationPrincipal;
  }
): void {
  const registrar = canonicalToolRegistrar(server);
  for (const id of taskCapabilityIds) {
    const capability = taskCapabilityRegistry[id];
    if (!capability.mcp) continue;
    registrar.register(
      capability.mcp.tool,
      {
        title: taskTitles[id],
        description: capability.description,
        inputSchema: capability.schemas.input,
        outputSchema: capability.schemas.output,
        annotations: annotationsForCapability(id),
        _meta: {
          ...authMeta(),
          "uredan/capability": id,
          "uredan/inputSchema": capability.inputSchema,
          "uredan/outputSchema": capability.outputSchema,
          "uredan/requiredPermission": capability.mcp.scope,
          "uredan/requiredScope": capability.mcp.scope
        }
      } as never,
      ((input: unknown) =>
        invokeTaskCapability(id, dependencies.application, dependencies.principal, input)) as never
    );
  }
  registrar.install();
}

function categoryForScope(scope: string): McpToolCategory {
  if (scope.endsWith(":delete")) return "delete";
  if (scope.endsWith(":write")) return "write";
  return "read";
}

function auditOutcome(error: ApplicationError): McpAuditOutcome {
  return ["PERMISSION_DENIED", "READ_ONLY", "RATE_LIMITED"].includes(error.code)
    ? "denied"
    : "failed";
}

function authParameter(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function authenticationChallenge(
  error: ApplicationError,
  resourceMetadataUrl: string | undefined,
  message: string
): string | null {
  if (!resourceMetadataUrl || error.code !== "AUTHENTICATION_REQUIRED") {
    return null;
  }

  const attributes = [
    `resource_metadata="${authParameter(resourceMetadataUrl)}"`,
    `error="invalid_token"`,
    `error_description="${authParameter(message)}"`
  ];
  attributes.push(`scope="${authParameter(uredanMcpToolOAuthScopes.join(" "))}"`);
  return `Bearer ${attributes.join(", ")}`;
}

function safeErrorResult(
  error: ApplicationError,
  messages: Record<ApplicationErrorCode, string> = safeErrorMessages,
  resourceMetadataUrl?: string
) {
  const message = messages[error.code];
  // A catalog conflict (ADR 0055) names its reason and fields, never values, so a client can
  // re-read and retry its compare-and-set.
  const conflict = readCatalogConflict(error);
  const payload = {
    error: {
      code: error.code,
      message,
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: error.retryAfterSeconds }),
      ...(conflict === null ? {} : { conflict })
    }
  };
  const challenge = authenticationChallenge(error, resourceMetadataUrl, message);
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    ...(challenge === null ? {} : { _meta: { "mcp/www_authenticate": [challenge] } })
  };
}

async function consumeRateLimit(
  limiter: McpToolRateLimiter,
  input: Parameters<McpToolRateLimiter["consume"]>[0]
): Promise<void> {
  const result = await limiter.consume(input);
  if (result?.retryAfterSeconds !== undefined) {
    throw new ApplicationError("RATE_LIMITED", "Too many requests. Try again later.", {
      retryAfterSeconds: result.retryAfterSeconds
    });
  }
}

export function registerUredanMcpTools(
  server: McpServer,
  dependencies: UredanMcpToolDependencies
): void {
  const registrar = canonicalToolRegistrar(server);
  for (const registration of mcpCapabilityRegistrations) {
    const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
      const requestId = randomUUID();
      let ownerId: string | null = null;
      let auditStarted = false;
      try {
        if (!extra.authInfo) {
          throw new ApplicationError(
            "AUTHENTICATION_REQUIRED",
            "A valid OAuth bearer token is required."
          );
        }
        const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
        ownerId = verified.ownerId;
        const principal = createTrustedApplicationPrincipal({
          subject: verified.ownerId,
          transport: "mcp",
          clientId: extra.authInfo.clientId,
          scopes: verified.scopes
        });
        const category = categoryForScope(registration.scope);
        await dependencies.audit.start({
          category,
          clientId: extra.authInfo.clientId,
          ownerId,
          requestId,
          tool: registration.name
        });
        auditStarted = true;
        await consumeRateLimit(dependencies.rateLimiter, {
          category,
          clientId: extra.authInfo.clientId,
          ownerId
        });

        const parsedInput = registration.inputSchema.parse(input);
        const output = await dependencies.application.execute(
          registration.capabilityId,
          principal,
          parsedInput as never
        );
        const parsedOutput = registration.outputSchema.parse(output);
        try {
          await dependencies.audit.finish({
            outcome: "succeeded",
            ownerId,
            requestId
          });
        } catch {
          // The durable start record remains available for reconciliation.
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(parsedOutput) }],
          structuredContent: parsedOutput
        };
      } catch (caught) {
        const error = normalizeApplicationError(caught);
        if (auditStarted && ownerId) {
          try {
            await dependencies.audit.finish({
              outcome: auditOutcome(error),
              ownerId,
              reason: error.code,
              requestId
            });
          } catch {
            // Preserve the safe domain result; the durable start record remains.
          }
        }
        return safeErrorResult(error, safeErrorMessages, dependencies.resourceMetadataUrl);
      }
    };

    registrar.register(
      registration.name,
      {
        title: registration.name,
        description: toolDescriptions[registration.capabilityId],
        inputSchema: registration.inputSchema,
        outputSchema: registration.outputSchema,
        annotations: registration.annotations,
        _meta: {
          ...authMeta(),
          "uredan/capability": registration.capabilityId,
          "uredan/requiredPermission": registration.scope,
          "uredan/requiredScope": registration.scope
        }
      } as never,
      handler as never
    );
  }

  const calendarApplicationFor = dependencies.calendarApplicationFor;
  if (calendarApplicationFor) {
    for (const id of calendarCapabilityIds) {
      const capability = calendarCapabilityRegistry[id];
      const mapping = capability.mcp;
      if (!mapping) continue;

      const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
        const requestId = randomUUID();
        let ownerId: string | null = null;
        let auditStarted = false;
        try {
          if (!extra.authInfo) {
            throw new ApplicationError(
              "AUTHENTICATION_REQUIRED",
              "A valid OAuth bearer token is required."
            );
          }
          const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
          ownerId = verified.ownerId;
          const principal = createTrustedApplicationPrincipal({
            subject: verified.ownerId,
            transport: "mcp",
            clientId: extra.authInfo.clientId,
            scopes: verified.scopes
          });
          const category = categoryForScope(mapping.scope);
          await dependencies.audit.start({
            category,
            clientId: extra.authInfo.clientId,
            ownerId,
            requestId,
            tool: mapping.tool
          });
          auditStarted = true;
          await consumeRateLimit(dependencies.rateLimiter, {
            category,
            clientId: extra.authInfo.clientId,
            ownerId
          });
          principal.requireScope(mapping.scope);

          const parsedInput = capability.schemas.input.safeParse(input);
          if (!parsedInput.success) {
            throw new ApplicationError("INVALID_INPUT", "The calendar request was not valid.");
          }
          const application = await calendarApplicationFor(principal);
          const output = await executeCalendarCapability(
            id,
            application,
            principal,
            parsedInput.data as never
          );
          const parsedOutput = capability.schemas.output.safeParse(output);
          if (!parsedOutput.success) {
            throw new ApplicationError(
              "UNAVAILABLE",
              "Calendar events are temporarily unavailable."
            );
          }
          const result = successfulToolResult(parsedOutput.data);
          try {
            await dependencies.audit.finish({
              outcome: "succeeded",
              ownerId,
              requestId
            });
          } catch {
            // The durable start record remains available for reconciliation.
          }
          return result;
        } catch (caught) {
          const error = normalizeApplicationError(caught);
          if (auditStarted && ownerId) {
            try {
              await dependencies.audit.finish({
                outcome: auditOutcome(error),
                ownerId,
                reason: error.code,
                requestId
              });
            } catch {
              // Preserve the safe domain result; the durable start record remains.
            }
          }
          return safeErrorResult(
            error,
            safeCalendarErrorMessages,
            dependencies.resourceMetadataUrl
          );
        }
      };

      registrar.register(
        mapping.tool,
        {
          title: calendarTitles[id],
          description: capability.description,
          inputSchema: capability.schemas.input,
          outputSchema: capability.schemas.output,
          annotations: annotationsForCalendarCapability(id),
          _meta: {
            ...authMeta(),
            "uredan/capability": id,
            "uredan/inputSchema": capability.inputSchema,
            "uredan/outputSchema": capability.outputSchema,
            "uredan/requiredPermission": mapping.scope,
            "uredan/requiredScope": mapping.scope
          }
        } as never,
        handler as never
      );
    }
  }

  const workSourceApplicationFor = dependencies.workSourceApplicationFor;
  if (workSourceApplicationFor) {
    for (const id of workSourceCapabilityIds) {
      if (dependencies.workSourceCapabilities && !dependencies.workSourceCapabilities.includes(id))
        continue;
      const capability = workSourceCapabilityRegistry[id];
      const mapping = capability.mcp;
      if (!mapping) continue;
      const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
        const requestId = randomUUID();
        let ownerId: string | null = null;
        let auditStarted = false;
        try {
          if (!extra.authInfo) {
            throw new ApplicationError(
              "AUTHENTICATION_REQUIRED",
              "A valid OAuth bearer token is required."
            );
          }
          const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
          ownerId = verified.ownerId;
          const principal = createTrustedApplicationPrincipal({
            subject: verified.ownerId,
            transport: "mcp",
            clientId: extra.authInfo.clientId,
            scopes: verified.scopes
          });
          const category = categoryForScope(mapping.scope);
          await dependencies.audit.start({
            category,
            clientId: extra.authInfo.clientId,
            ownerId,
            requestId,
            tool: mapping.tool
          });
          auditStarted = true;
          await consumeRateLimit(dependencies.rateLimiter, {
            category,
            clientId: extra.authInfo.clientId,
            ownerId
          });
          principal.requireScope(mapping.scope);
          for (const scope of mapping.additionalScopes) principal.requireScope(scope);
          const parsedInput = capability.schemas.input.safeParse(input);
          if (!parsedInput.success) {
            throw new ApplicationError("INVALID_INPUT", "The work-source request was not valid.");
          }
          const application = await workSourceApplicationFor(principal);
          const output = await executeWorkSourceCapability(
            id,
            application,
            principal,
            parsedInput.data
          );
          const parsedOutput = capability.schemas.output.safeParse(output);
          if (!parsedOutput.success) {
            throw new ApplicationError("UNAVAILABLE", "External work items are unavailable.");
          }
          const result = successfulToolResult(parsedOutput.data);
          try {
            await dependencies.audit.finish({ outcome: "succeeded", ownerId, requestId });
          } catch {
            // The durable start record remains available for reconciliation.
          }
          return result;
        } catch (caught) {
          const error = normalizeApplicationError(caught);
          if (auditStarted && ownerId) {
            try {
              await dependencies.audit.finish({
                outcome: auditOutcome(error),
                ownerId,
                reason: error.code,
                requestId
              });
            } catch {
              // Preserve the safe domain result; the durable start record remains.
            }
          }
          return safeErrorResult(
            error,
            safeWorkSourceErrorMessages,
            dependencies.resourceMetadataUrl
          );
        }
      };
      registrar.register(
        mapping.tool,
        {
          title: workSourceTitles[id],
          description: capability.description,
          inputSchema: capability.schemas.input,
          outputSchema: capability.schemas.output,
          annotations: {
            title: workSourceTitles[id],
            readOnlyHint: capability.mode === "read",
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint:
              id !== "work_sources.available.list_v3" &&
              id !== "work_sources.available.list_v4" &&
              id !== "tasks.integration_sources.list_v2" &&
              id !== "tasks.integration_sources.detach_v2" &&
              id !== "tasks.integration_sources.list_v3" &&
              id !== "tasks.integration_sources.detach_v3"
          },
          _meta: {
            ...authMeta(),
            "uredan/capability": id,
            "uredan/inputSchema": capability.inputSchema,
            "uredan/outputSchema": capability.outputSchema,
            "uredan/requiredPermission": mapping.scope,
            "uredan/requiredPermissions": [mapping.scope, ...mapping.additionalScopes],
            "uredan/requiredScope": mapping.scope,
            "uredan/requiredScopes": [mapping.scope, ...mapping.additionalScopes]
          }
        } as never,
        handler as never
      );
    }
  }

  const externalDraftApplicationFor = dependencies.externalDraftApplicationFor;
  if (externalDraftApplicationFor) {
    for (const id of externalDraftCapabilityIds) {
      const capability = externalDraftCapabilityRegistry[id];
      const mapping = capability.mcp;
      if (!mapping) continue;

      const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
        const requestId = randomUUID();
        let ownerId: string | null = null;
        let auditStarted = false;
        try {
          if (!extra.authInfo) {
            throw new ApplicationError(
              "AUTHENTICATION_REQUIRED",
              "A valid OAuth bearer token is required."
            );
          }
          const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
          ownerId = verified.ownerId;
          const principal = createTrustedApplicationPrincipal({
            subject: verified.ownerId,
            transport: "mcp",
            clientId: extra.authInfo.clientId,
            scopes: verified.scopes
          });
          const category = categoryForScope(mapping.scope);
          await dependencies.audit.start({
            category,
            clientId: extra.authInfo.clientId,
            ownerId,
            requestId,
            tool: mapping.tool
          });
          auditStarted = true;
          await consumeRateLimit(dependencies.rateLimiter, {
            category,
            clientId: extra.authInfo.clientId,
            ownerId
          });
          principal.requireScope(mapping.scope);
          for (const scope of mapping.additionalScopes) principal.requireScope(scope);

          const parsedInput = capability.schemas.input.safeParse(input);
          if (!parsedInput.success) {
            throw new ApplicationError("INVALID_INPUT", "The external draft request was invalid.");
          }
          if (id === "external_drafts.create_v1") {
            if (!dependencies.externalDraftMutationLimiter) {
              throw new ApplicationError(
                "UNAVAILABLE",
                "External draft preparation is temporarily unavailable."
              );
            }
            await dependencies.externalDraftMutationLimiter(principal);
          }
          const application = await externalDraftApplicationFor(principal);
          const output = await executeExternalDraftCapability(
            id,
            application,
            principal,
            parsedInput.data
          );
          const parsedOutput = capability.schemas.output.safeParse(output);
          if (!parsedOutput.success) {
            throw new ApplicationError(
              "UNAVAILABLE",
              "External draft preparation is temporarily unavailable."
            );
          }
          const result = successfulToolResult(parsedOutput.data);
          try {
            await dependencies.audit.finish({ outcome: "succeeded", ownerId, requestId });
          } catch {
            // The durable start record remains available for reconciliation.
          }
          return result;
        } catch (caught) {
          const error = normalizeApplicationError(caught);
          if (auditStarted && ownerId) {
            try {
              await dependencies.audit.finish({
                outcome: auditOutcome(error),
                ownerId,
                reason: error.code,
                requestId
              });
            } catch {
              // Preserve the safe domain result; the durable start record remains.
            }
          }
          return safeErrorResult(
            error,
            safeExternalDraftErrorMessages,
            dependencies.resourceMetadataUrl
          );
        }
      };

      registrar.register(
        mapping.tool,
        {
          title: externalDraftTitles[id],
          description: capability.description,
          inputSchema: capability.schemas.input,
          outputSchema: capability.schemas.output,
          annotations: {
            title: externalDraftTitles[id],
            readOnlyHint: id === "external_drafts.preview_v1",
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: id === "external_drafts.create_v1"
          },
          _meta: {
            ...authMeta(),
            "uredan/capability": id,
            "uredan/inputSchema": capability.inputSchema,
            "uredan/outputSchema": capability.outputSchema,
            "uredan/requiredPermission": mapping.scope,
            "uredan/requiredPermissions": [mapping.scope, ...mapping.additionalScopes],
            "uredan/requiredScope": mapping.scope,
            "uredan/requiredScopes": [mapping.scope, ...mapping.additionalScopes]
          }
        } as never,
        handler as never
      );
    }
  }

  for (const id of [
    "external_issue_reviews.prepare_v1",
    "external_issue_reviews.prepare_v2"
  ] as const) {
    const issueReviewApplicationFor =
      id === "external_issue_reviews.prepare_v1"
        ? dependencies.issueReviewApplicationFor
        : dependencies.issueReviewApplicationV2For;
    if (!issueReviewApplicationFor) continue;
    const capability = issueReviewCapabilityRegistry[id];
    const mapping = capability.mcp!;
    const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
      const requestId = randomUUID();
      let ownerId: string | null = null;
      let auditStarted = false;
      try {
        if (!extra.authInfo)
          throw new ApplicationError(
            "AUTHENTICATION_REQUIRED",
            "A valid OAuth bearer token is required."
          );
        const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
        ownerId = verified.ownerId;
        const principal = createTrustedApplicationPrincipal({
          subject: ownerId,
          transport: "mcp",
          clientId: extra.authInfo.clientId,
          scopes: verified.scopes
        });
        const category = categoryForScope(mapping.scope);
        await dependencies.audit.start({
          category,
          clientId: extra.authInfo.clientId,
          ownerId,
          requestId,
          tool: mapping.tool
        });
        auditStarted = true;
        await consumeRateLimit(dependencies.rateLimiter, {
          category,
          clientId: extra.authInfo.clientId,
          ownerId
        });
        principal.requireScope(mapping.scope);
        for (const scope of mapping.additionalScopes) principal.requireScope(scope);
        const parsed = capability.schemas.input.safeParse(input);
        if (!parsed.success)
          throw new ApplicationError("INVALID_INPUT", "The issue review request was not valid.");
        const application = await issueReviewApplicationFor(principal);
        const output = capability.schemas.output.safeParse(
          await application.prepare(principal, parsed.data)
        );
        if (!output.success)
          throw new ApplicationError(
            "UNAVAILABLE",
            "Issue preparation is temporarily unavailable."
          );
        try {
          await dependencies.audit.finish({ outcome: "succeeded", ownerId, requestId });
        } catch {
          /* The durable audit start remains available. */
        }
        return successfulToolResult(output.data);
      } catch (caught) {
        const error = normalizeApplicationError(caught);
        if (auditStarted && ownerId) {
          try {
            await dependencies.audit.finish({
              outcome: auditOutcome(error),
              ownerId,
              reason: error.code,
              requestId
            });
          } catch {
            /* Preserve the safe domain result. */
          }
        }
        return safeErrorResult(
          error,
          { ...safeErrorMessages, UNAVAILABLE: "Issue preparation is temporarily unavailable." },
          dependencies.resourceMetadataUrl
        );
      }
    };
    registrar.register(
      mapping.tool,
      {
        title: "Prepare external issue review",
        description: capability.description,
        inputSchema: capability.schemas.input,
        outputSchema: capability.schemas.output,
        annotations: {
          title: "Prepare external issue review",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true
        },
        _meta: {
          ...authMeta(),
          "uredan/capability": id,
          "uredan/inputSchema": capability.inputSchema,
          "uredan/outputSchema": capability.outputSchema,
          "uredan/requiredPermission": mapping.scope,
          "uredan/requiredPermissions": [mapping.scope, ...mapping.additionalScopes],
          "uredan/requiredScope": mapping.scope,
          "uredan/requiredScopes": [mapping.scope, ...mapping.additionalScopes]
        }
      } as never,
      handler as never
    );
  }

  const accountExportApplicationFor = dependencies.accountExportApplicationFor;
  if (accountExportApplicationFor) {
    const id = "account.export_v1";
    const capability = accountExportCapabilityRegistry[id];
    const mapping = capability.mcp!;
    const unavailableMessage = "The account export is temporarily unavailable.";
    const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
      const requestId = randomUUID();
      let ownerId: string | null = null;
      let auditStarted = false;
      try {
        if (!extra.authInfo)
          throw new ApplicationError(
            "AUTHENTICATION_REQUIRED",
            "A valid OAuth bearer token is required."
          );
        const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
        ownerId = verified.ownerId;
        const principal = createTrustedApplicationPrincipal({
          subject: ownerId,
          transport: "mcp",
          clientId: extra.authInfo.clientId,
          scopes: verified.scopes
        });
        const category = categoryForScope(mapping.scope);
        await dependencies.audit.start({
          category,
          clientId: extra.authInfo.clientId,
          ownerId,
          requestId,
          tool: mapping.tool
        });
        auditStarted = true;
        await consumeRateLimit(dependencies.rateLimiter, {
          category,
          clientId: extra.authInfo.clientId,
          ownerId
        });
        principal.requireScope(mapping.scope);
        for (const scope of mapping.additionalScopes) principal.requireScope(scope);
        const parsed = capability.schemas.input.safeParse(input);
        if (!parsed.success)
          throw new ApplicationError("INVALID_INPUT", "The account export request was not valid.");
        if (!dependencies.accountExportLimiter) {
          throw new ApplicationError("UNAVAILABLE", unavailableMessage);
        }
        await dependencies.accountExportLimiter(principal);
        const application = await accountExportApplicationFor(principal);
        const output = capability.schemas.output.safeParse(
          await application.exportAccountData(principal, parsed.data)
        );
        if (!output.success) throw new ApplicationError("UNAVAILABLE", unavailableMessage);
        try {
          await dependencies.audit.finish({ outcome: "succeeded", ownerId, requestId });
        } catch {
          /* The durable audit start remains available. */
        }
        return successfulToolResult(output.data);
      } catch (caught) {
        const error = normalizeApplicationError(caught);
        if (auditStarted && ownerId) {
          try {
            await dependencies.audit.finish({
              outcome: auditOutcome(error),
              ownerId,
              reason: error.code,
              requestId
            });
          } catch {
            /* Preserve the safe domain result. */
          }
        }
        return safeErrorResult(
          error,
          {
            ...safeErrorMessages,
            PERMISSION_DENIED:
              "This connection does not grant both task and preference read permissions.",
            INVALID_INPUT: "The account export request was not valid.",
            UNAVAILABLE: unavailableMessage
          },
          dependencies.resourceMetadataUrl
        );
      }
    };
    registrar.register(
      mapping.tool,
      {
        title: "Export account data",
        description: capability.description,
        inputSchema: capability.schemas.input,
        outputSchema: capability.schemas.output,
        annotations: {
          title: "Export account data",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false
        },
        _meta: {
          ...authMeta(),
          "uredan/capability": id,
          "uredan/inputSchema": capability.inputSchema,
          "uredan/outputSchema": capability.outputSchema,
          "uredan/requiredPermission": mapping.scope,
          "uredan/requiredPermissions": [mapping.scope, ...mapping.additionalScopes],
          "uredan/requiredScope": mapping.scope,
          "uredan/requiredScopes": [mapping.scope, ...mapping.additionalScopes]
        }
      } as never,
      handler as never
    );
  }

  const externalIssueApplicationFor = dependencies.externalIssueApplicationFor;
  if (externalIssueApplicationFor || dependencies.externalIssueApplicationV2For) {
    for (const id of externalIssueCapabilityIds) {
      if (
        id === "external_issues.publish_v2"
          ? !dependencies.externalIssueApplicationV2For
          : !externalIssueApplicationFor
      )
        continue;
      const capability = externalIssueCapabilityRegistry[id];
      const reading = capability.mode === "read";
      const mapping = capability.mcp!;
      const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
        const requestId = randomUUID();
        let ownerId: string | null = null;
        let auditStarted = false;
        try {
          if (!extra.authInfo)
            throw new ApplicationError(
              "AUTHENTICATION_REQUIRED",
              "A valid OAuth bearer token is required."
            );
          const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
          ownerId = verified.ownerId;
          const principal = createTrustedApplicationPrincipal({
            subject: ownerId,
            transport: "mcp",
            clientId: extra.authInfo.clientId,
            scopes: verified.scopes
          });
          const category = categoryForScope(mapping.scope);
          await dependencies.audit.start({
            category,
            clientId: extra.authInfo.clientId,
            ownerId,
            requestId,
            tool: mapping.tool
          });
          auditStarted = true;
          await consumeRateLimit(dependencies.rateLimiter, {
            category,
            clientId: extra.authInfo.clientId,
            ownerId
          });
          principal.requireScope(mapping.scope);
          for (const scope of mapping.additionalScopes) principal.requireScope(scope);
          const parsed = capability.schemas.input.safeParse(input);
          if (!parsed.success)
            throw new ApplicationError(
              "INVALID_INPUT",
              "The issue publication request was not valid."
            );
          if (!reading) {
            if (!dependencies.externalIssueMutationLimiter)
              throw new ApplicationError(
                "UNAVAILABLE",
                "Issue publication is temporarily unavailable."
              );
            await dependencies.externalIssueMutationLimiter(principal);
          }
          const result =
            id === "external_issues.publish_v2"
              ? await (
                  await dependencies.externalIssueApplicationV2For!(principal)
                ).execute(id, principal, parsed.data)
              : await (
                  await externalIssueApplicationFor!(principal)
                ).execute(id, principal, parsed.data);
          const output = capability.schemas.output.safeParse(result);
          if (!output.success)
            throw new ApplicationError(
              "UNAVAILABLE",
              "Issue publication is temporarily unavailable."
            );
          try {
            await dependencies.audit.finish({ outcome: "succeeded", ownerId, requestId });
          } catch {
            /* The durable audit start remains available. */
          }
          return successfulToolResult(output.data);
        } catch (caught) {
          const error = normalizeApplicationError(caught);
          if (auditStarted && ownerId) {
            try {
              await dependencies.audit.finish({
                outcome: auditOutcome(error),
                ownerId,
                reason: error.code,
                requestId
              });
            } catch {
              /* Preserve the safe domain result. */
            }
          }
          return safeErrorResult(
            error,
            { ...safeErrorMessages, UNAVAILABLE: "Issue publication is temporarily unavailable." },
            dependencies.resourceMetadataUrl
          );
        }
      };
      registrar.register(
        mapping.tool,
        {
          title: reading
            ? id === "external_issues.pending_read_v1"
              ? "Read pending issue publication"
              : "Read issue publication"
            : id === "external_issues.publish_v1" || id === "external_issues.publish_v2"
              ? "Publish reviewed issue"
              : "Recover issue publication",
          description: capability.description,
          inputSchema: capability.schemas.input,
          outputSchema: capability.schemas.output,
          annotations: {
            title: reading
              ? "Read issue publication"
              : id === "external_issues.publish_v1" || id === "external_issues.publish_v2"
                ? "Publish reviewed issue"
                : "Recover issue publication",
            readOnlyHint: reading,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: true
          },
          _meta: {
            ...authMeta(),
            "uredan/capability": id,
            "uredan/inputSchema": capability.inputSchema,
            "uredan/outputSchema": capability.outputSchema,
            "uredan/requiredPermission": mapping.scope,
            "uredan/requiredPermissions": [mapping.scope, ...mapping.additionalScopes],
            "uredan/requiredScope": mapping.scope,
            "uredan/requiredScopes": [mapping.scope, ...mapping.additionalScopes]
          }
        } as never,
        handler as never
      );
    }
  }

  const taskApplicationFor = dependencies.taskApplicationFor;
  if (!taskApplicationFor) {
    registrar.install();
    return;
  }

  for (const id of taskCapabilityIds) {
    const capability = taskCapabilityRegistry[id];
    const mapping = capability.mcp;
    if (!mapping) continue;

    const handler = async (input: unknown, extra: { readonly authInfo?: AuthInfo }) => {
      const requestId = randomUUID();
      let ownerId: string | null = null;
      let auditStarted = false;
      try {
        if (!extra.authInfo) {
          throw new ApplicationError(
            "AUTHENTICATION_REQUIRED",
            "A valid OAuth bearer token is required."
          );
        }
        const verified = mcpPrincipalFromAuthInfo(extra.authInfo);
        ownerId = verified.ownerId;
        const principal = createTrustedApplicationPrincipal({
          subject: verified.ownerId,
          transport: "mcp",
          clientId: extra.authInfo.clientId,
          scopes: verified.scopes
        });
        const category = categoryForScope(mapping.scope);
        await dependencies.audit.start({
          category,
          clientId: extra.authInfo.clientId,
          ownerId,
          requestId,
          tool: mapping.tool
        });
        auditStarted = true;
        await consumeRateLimit(dependencies.rateLimiter, {
          category,
          clientId: extra.authInfo.clientId,
          ownerId
        });
        principal.requireScope(mapping.scope);
        if (capability.mode !== "read") {
          if (!dependencies.taskMutationLimiter) {
            throw new ApplicationError(
              "UNAVAILABLE",
              "The task service is temporarily unavailable."
            );
          }
          await dependencies.taskMutationLimiter(principal, id);
        }

        const application = await taskApplicationFor(principal);
        const output = await executeTaskCapability(id, application, principal, input);
        const result = successfulToolResult(output);
        try {
          await dependencies.audit.finish({
            outcome: "succeeded",
            ownerId,
            requestId
          });
        } catch {
          // The durable start record remains available for reconciliation.
        }
        return result;
      } catch (caught) {
        const error = normalizeApplicationError(caught);
        if (auditStarted && ownerId) {
          try {
            await dependencies.audit.finish({
              outcome: auditOutcome(error),
              ownerId,
              reason: error.code,
              requestId
            });
          } catch {
            // Preserve the safe domain result; the durable start record remains.
          }
        }
        return safeErrorResult(error, safeErrorMessages, dependencies.resourceMetadataUrl);
      }
    };

    registrar.register(
      mapping.tool,
      {
        title: taskTitles[id],
        description: capability.description,
        inputSchema: capability.schemas.input,
        outputSchema: capability.schemas.output,
        annotations: annotationsForCapability(id),
        _meta: {
          ...authMeta(),
          "uredan/capability": id,
          "uredan/inputSchema": capability.inputSchema,
          "uredan/outputSchema": capability.outputSchema,
          "uredan/requiredPermission": mapping.scope,
          "uredan/requiredScope": mapping.scope
        }
      } as never,
      handler as never
    );
  }
  registrar.install();
}

export { toolDescriptions };
