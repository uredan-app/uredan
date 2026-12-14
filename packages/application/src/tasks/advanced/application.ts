import type { z } from "zod";

import { ApplicationError } from "../../errors";
import type { ApplicationPrincipal, TaskScope } from "../../principal";
import {
  advancedCapabilitySchemasById,
  type AdvancedTaskMutationCapabilityId
} from "./capability-schemas";
import type {
  ChecklistCommand,
  ChecklistItem,
  ChecklistTaskItem,
  ChecklistUndoToken
} from "./checklists";
import type { ImportBatchState, ImportPreview } from "./imports";
import type {
  Label,
  LabelCommand,
  LabelCommandV2,
  ListLabel,
  SavedTaskView,
  SavedTaskViewCommand,
  SavedTaskViewCommandV2
} from "./labels-saved-views";
import {
  recurrencePreviewDates,
  type RecurrenceCommand,
  type RecurrenceSeries
} from "./recurrence";
import type { Reminder } from "./reminders";
import type {
  TaskStatusCatalog,
  TaskStatusCatalogCommand,
  TaskStatusCatalogCommandV2,
  TaskStatusCatalogCommandV3,
  TaskStatusCatalogV2,
  TaskStatusCatalogV3,
  TaskStatusSelection,
  TaskStatusSelectionV2,
  TaskStatusSelectionV3
} from "./statuses";
import type { TaskWorkSession, TaskWorkSessionMutationOutput } from "./work-sessions";

type SchemaInput<Id extends keyof typeof advancedCapabilitySchemasById> = z.output<
  (typeof advancedCapabilitySchemasById)[Id]["input"]
>;
type SchemaOutput<Id extends keyof typeof advancedCapabilitySchemasById> = z.output<
  (typeof advancedCapabilitySchemasById)[Id]["output"]
>;

/**
 * Receives the committed version of each task a command changed, inside its transaction. A
 * port that cannot tell leaves it uncalled, and the result omits the versions.
 */
export type AdvancedTaskVersionObserver = (taskVersions: Readonly<Record<string, number>>) => void;

export type AdvancedTaskApplicationPort = {
  getRecurrence(
    ownerId: string,
    input: SchemaInput<"recurrence.get">
  ): Promise<RecurrenceSeries | null>;
  createRecurrence(
    ownerId: string,
    input: SchemaInput<"recurrence.create"> & { timezone: string },
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<RecurrenceSeries>;
  applyRecurrence(
    ownerId: string,
    input: {
      seriesId: string;
      command: RecurrenceCommand;
    },
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<RecurrenceSeries>;
  listRecurrenceExceptionDates(ownerId: string, seriesId: string): Promise<string[]>;
  setRecurrencePreviewVisibility(
    ownerId: string,
    input: SchemaInput<"recurrence.set_preview_visibility"> & { localToday: string }
  ): Promise<RecurrenceSeries>;
  getReminder(ownerId: string, taskId: string): Promise<Reminder | null>;
  setReminder(
    ownerId: string,
    input: SchemaInput<"reminders.set_v2"> & { timezone: string; now: string },
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<Reminder>;
  cancelReminder(
    ownerId: string,
    input: SchemaInput<"reminders.cancel">,
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<Reminder>;
  snoozeReminder(
    ownerId: string,
    input: SchemaInput<"reminders.snooze"> & { timezone: string; now: string },
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<Reminder>;
  dismissReminder(
    ownerId: string,
    input: SchemaInput<"reminders.dismiss">,
    observeTaskVersions?: AdvancedTaskVersionObserver
  ): Promise<Reminder>;
  getChecklist(
    ownerId: string,
    taskId: string
  ): Promise<{
    taskId: string;
    taskVersion: number;
    items: ChecklistItem[];
  }>;
  getChecklistTasks(
    ownerId: string,
    taskId: string
  ): Promise<{
    taskId: string;
    taskVersion: number;
    items: ChecklistTaskItem[];
  }>;
  applyChecklist(
    ownerId: string,
    input: {
      taskId: string;
      expectedTaskVersion: number;
      command: ChecklistCommand;
    }
  ): Promise<{
    taskId: string;
    taskVersion: number;
    items: ChecklistItem[];
    undo: ChecklistUndoToken | null;
  }>;
  applyChecklistTasks(
    ownerId: string,
    input: {
      taskId: string;
      expectedTaskVersion: number;
      command: ChecklistCommand;
    }
  ): Promise<{
    taskId: string;
    taskVersion: number;
    items: ChecklistTaskItem[];
    undo: ChecklistUndoToken | null;
  }>;
  promoteLegacyChecklistItems(
    ownerId: string,
    input: SchemaInput<"checklists.promote_legacy">
  ): Promise<SchemaOutput<"checklists.promote_legacy">>;
  convertChecklistItemToTask(
    ownerId: string,
    input: SchemaInput<"checklists.convert_to_task">
  ): Promise<SchemaOutput<"checklists.convert_to_task">>;
  groupTasksAsChecklist(
    ownerId: string,
    input: SchemaInput<"tasks.group_as_checklist">
  ): Promise<SchemaOutput<"tasks.group_as_checklist">>;
  groupTasksAsChecklistTasks(
    ownerId: string,
    input: SchemaInput<"tasks.group_as_checklist_v2">
  ): Promise<SchemaOutput<"tasks.group_as_checklist_v2">>;
  groupTasksAsChecklistTasksV3(
    ownerId: string,
    input: SchemaInput<"tasks.group_as_checklist_v3">
  ): Promise<SchemaOutput<"tasks.group_as_checklist_v3">>;
  splitTaskDuration(
    ownerId: string,
    input: SchemaInput<"tasks.split_duration">
  ): Promise<SchemaOutput<"tasks.split_duration">>;
  applyChecklistTasksV3(
    ownerId: string,
    input: SchemaInput<"checklists.apply_v3">
  ): Promise<SchemaOutput<"checklists.apply_v3">>;
  splitTaskDurationV2(
    ownerId: string,
    input: SchemaInput<"tasks.split_duration_v2">
  ): Promise<SchemaOutput<"tasks.split_duration_v2">>;
  groupTasksAsChecklistTasksV4(
    ownerId: string,
    input: SchemaInput<"tasks.group_as_checklist_v4">
  ): Promise<SchemaOutput<"tasks.group_as_checklist_v4">>;
  reorderListTasks(
    ownerId: string,
    input: SchemaInput<"tasks.reorder_in_list">
  ): Promise<SchemaOutput<"tasks.reorder_in_list">>;
  moveTaskInList(
    ownerId: string,
    input: SchemaInput<"tasks.move_in_list">
  ): Promise<SchemaOutput<"tasks.move_in_list">>;
  getCustomListIcon(
    ownerId: string,
    input: SchemaInput<"lists.get_custom_icon">
  ): Promise<SchemaOutput<"lists.get_custom_icon">>;
  setCustomListIcon(
    ownerId: string,
    input: SchemaInput<"lists.set_custom_icon">
  ): Promise<SchemaOutput<"lists.set_custom_icon">>;
  getCustomLabelIcon(
    ownerId: string,
    input: SchemaInput<"labels.get_custom_icon">
  ): Promise<SchemaOutput<"labels.get_custom_icon">>;
  setCustomLabelIcon(
    ownerId: string,
    input: SchemaInput<"labels.set_custom_icon">
  ): Promise<SchemaOutput<"labels.set_custom_icon">>;
  listLabels(ownerId: string, input: SchemaInput<"labels.list">): Promise<readonly Label[]>;
  reorderLabels(ownerId: string, input: SchemaInput<"labels.reorder">): Promise<readonly Label[]>;
  getTaskLabels(
    ownerId: string,
    taskId: string
  ): Promise<{
    taskId: string;
    taskVersion: number;
    labels: readonly Label[];
  }>;
  applyLabel(ownerId: string, command: LabelCommand): Promise<Label>;
  /**
   * ADR 0055 catalog writes. Each reports a conflict as a `catalogConflictError`, so the sync
   * adapter and MCP clients learn which fields or references conflicted.
   */
  applyLabelV2(ownerId: string, command: LabelCommandV2): Promise<Label>;
  assignLabels(
    ownerId: string,
    input: SchemaInput<"labels.assign">
  ): Promise<{
    taskId: string;
    taskVersion: number;
    labels: readonly Label[];
  }>;
  removeLabel(
    ownerId: string,
    input: SchemaInput<"labels.remove">
  ): Promise<SchemaOutput<"labels.remove">>;
  listListLabels(
    ownerId: string,
    input: SchemaInput<"list_labels.list">
  ): Promise<readonly ListLabel[]>;
  getTaskListLabels(
    ownerId: string,
    input: SchemaInput<"list_labels.get_for_task">
  ): Promise<SchemaOutput<"list_labels.get_for_task">>;
  applyListLabel(ownerId: string, listId: string, command: LabelCommand): Promise<ListLabel>;
  applyListLabelV2(ownerId: string, listId: string, command: LabelCommandV2): Promise<ListLabel>;
  assignListLabels(
    ownerId: string,
    input: SchemaInput<"list_labels.assign">
  ): Promise<SchemaOutput<"list_labels.assign">>;
  assignListLabelsV2(
    ownerId: string,
    input: SchemaInput<"list_labels.assign_v2">
  ): Promise<SchemaOutput<"list_labels.assign_v2">>;
  removeListLabel(
    ownerId: string,
    input: SchemaInput<"list_labels.remove">
  ): Promise<SchemaOutput<"list_labels.remove">>;
  listStatuses(ownerId: string, input: SchemaInput<"statuses.list">): Promise<TaskStatusCatalog>;
  updateStatusCatalog(
    ownerId: string,
    command: TaskStatusCatalogCommand
  ): Promise<TaskStatusCatalog>;
  getTaskStatuses(
    ownerId: string,
    input: SchemaInput<"statuses.get_for_tasks">
  ): Promise<readonly TaskStatusSelection[]>;
  assignTaskStatus(
    ownerId: string,
    input: SchemaInput<"statuses.assign">
  ): Promise<TaskStatusSelection>;
  listStatusesV2(
    ownerId: string,
    input: SchemaInput<"statuses.list_v2">
  ): Promise<TaskStatusCatalogV2>;
  updateStatusCatalogV2(
    ownerId: string,
    command: TaskStatusCatalogCommandV2
  ): Promise<TaskStatusCatalogV2>;
  getTaskStatusesV2(
    ownerId: string,
    input: SchemaInput<"statuses.get_for_tasks_v2">
  ): Promise<readonly TaskStatusSelectionV2[]>;
  assignTaskStatusV2(
    ownerId: string,
    input: SchemaInput<"statuses.assign_v2">
  ): Promise<TaskStatusSelectionV2>;
  listStatusesV3(
    ownerId: string,
    input: SchemaInput<"statuses.list_v3">
  ): Promise<TaskStatusCatalogV3>;
  updateStatusCatalogV3(
    ownerId: string,
    command: TaskStatusCatalogCommandV3
  ): Promise<TaskStatusCatalogV3>;
  getTaskStatusesV3(
    ownerId: string,
    input: SchemaInput<"statuses.get_for_tasks_v3">
  ): Promise<readonly TaskStatusSelectionV3[]>;
  assignTaskStatusV3(
    ownerId: string,
    input: SchemaInput<"statuses.assign_v3">
  ): Promise<TaskStatusSelectionV3>;
  assignTaskStatusV4(
    ownerId: string,
    input: SchemaInput<"statuses.assign_v4">
  ): Promise<TaskStatusSelectionV3>;
  listSavedViews(
    ownerId: string,
    input: SchemaInput<"saved_views.list">
  ): Promise<readonly SavedTaskView[]>;
  getSavedView(ownerId: string, viewId: string): Promise<SavedTaskView | null>;
  applySavedView(ownerId: string, command: SavedTaskViewCommand): Promise<SavedTaskView>;
  /** ADR 0055 saved-view writes, reporting conflicts as a `catalogConflictError`. */
  applySavedViewV2(ownerId: string, command: SavedTaskViewCommandV2): Promise<SavedTaskView>;
  previewImport(
    ownerId: string,
    input: SchemaInput<"imports.preview"> & { timezone: string }
  ): Promise<{ preview: ImportPreview; batch: ImportBatchState }>;
  commitImport(ownerId: string, input: SchemaInput<"imports.commit">): Promise<ImportBatchState>;
  getImportStatus(ownerId: string, batchId: string): Promise<ImportBatchState | null>;
  cancelImport(ownerId: string, input: SchemaInput<"imports.cancel">): Promise<ImportBatchState>;
  rollbackImport(
    ownerId: string,
    input: SchemaInput<"imports.rollback">
  ): Promise<SchemaOutput<"imports.rollback">["result"]>;
  listWorkSessions(ownerId: string, taskId: string): Promise<TaskWorkSession[]>;
  getWorkSession(
    ownerId: string,
    sessionId: string,
    actor: TaskWorkSessionActor
  ): Promise<TaskWorkSessionMutationOutput | null>;
  startWorkSession(
    ownerId: string,
    input: SchemaInput<"work_sessions.start"> & TaskWorkSessionActor
  ): Promise<TaskWorkSessionMutationOutput>;
  updateWorkSession(
    ownerId: string,
    input: SchemaInput<"work_sessions.update"> & TaskWorkSessionActor
  ): Promise<TaskWorkSessionMutationOutput>;
};

export type TaskWorkSessionActor = Readonly<{
  source: "browser" | "mcp";
  clientId: string | null;
}>;

export type AdvancedTaskApplicationDependencies = {
  port?: AdvancedTaskApplicationPort;
  prepare(
    principal: ApplicationPrincipal,
    scope: TaskScope
  ): Promise<{ localToday: string; timezone: string; now: string }>;
  executeIdempotently<TResult>(
    input: {
      ownerId: string;
      idempotencyKey: string;
      operation: AdvancedTaskMutationCapabilityId;
      payload: unknown;
    },
    mutation: () => Promise<TResult>
  ): Promise<TResult>;
};

function parseInput<Id extends keyof typeof advancedCapabilitySchemasById>(
  id: Id,
  value: unknown
): SchemaInput<Id> {
  const result = advancedCapabilitySchemasById[id].input.safeParse(value);
  if (!result.success) {
    throw new ApplicationError("INVALID_INPUT", "The task request was not valid.");
  }
  return result.data as SchemaInput<Id>;
}

function parseOutput<Id extends keyof typeof advancedCapabilitySchemasById>(
  id: Id,
  value: unknown
): SchemaOutput<Id> {
  const result = advancedCapabilitySchemasById[id].output.safeParse(value);
  if (!result.success) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return result.data as SchemaOutput<Id>;
}

/** Collects the task versions one command's port call reports (ADR 0057 A.3). */
function taskVersionCollector() {
  let collected: Record<string, number> | null = null;
  return {
    observe: (taskVersions: Readonly<Record<string, number>>) => {
      // A retried transaction reports again; its later values win.
      collected = { ...collected, ...taskVersions };
    },
    /** `{ taskVersions }` when the port reported any, otherwise nothing. */
    taskVersions: (): { taskVersions?: Record<string, number> } =>
      collected ? { taskVersions: collected } : {},
    /** `{ taskVersion }` of one task when the port reported it, otherwise nothing. */
    taskVersion: (taskId: string): { taskVersion?: number } => {
      const version = collected?.[taskId];
      return version === undefined ? {} : { taskVersion: version };
    }
  };
}

/** Completes a skip, complete, or trash command with the owner's local day. */
function recurrenceCommand(
  command: SchemaInput<"recurrence.apply">["command"],
  localToday: string
): RecurrenceCommand {
  return command.kind === "complete" || command.kind === "skip" || command.kind === "trash"
    ? { ...command, localToday, actionLocalDate: localToday }
    : (command as RecurrenceCommand);
}

function requirePort(port: AdvancedTaskApplicationPort | undefined): AdvancedTaskApplicationPort {
  if (!port) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return port;
}

export function createAdvancedTaskApplication(dependencies: AdvancedTaskApplicationDependencies) {
  async function read<Id extends keyof typeof advancedCapabilitySchemasById>(
    id: Id,
    principal: ApplicationPrincipal,
    input: unknown,
    execute: (
      port: AdvancedTaskApplicationPort,
      ownerId: string,
      input: SchemaInput<Id>,
      context: { localToday: string; timezone: string; now: string }
    ) => Promise<unknown>
  ): Promise<SchemaOutput<Id>> {
    const parsed = parseInput(id, input);
    const context = await dependencies.prepare(principal, "tasks:read");
    return parseOutput(
      id,
      await execute(requirePort(dependencies.port), principal.ownerId, parsed, context)
    );
  }

  async function mutation<Id extends AdvancedTaskMutationCapabilityId>(
    id: Id,
    principal: ApplicationPrincipal,
    input: unknown,
    idempotencyKey: (input: SchemaInput<Id>) => string,
    execute: (
      port: AdvancedTaskApplicationPort,
      ownerId: string,
      input: SchemaInput<Id>,
      context: { localToday: string; timezone: string; now: string }
    ) => Promise<unknown>,
    scope: Exclude<TaskScope, "tasks:read"> = "tasks:write"
  ): Promise<SchemaOutput<Id>> {
    const parsed = parseInput(id, input);
    const context = await dependencies.prepare(principal, scope);
    const key = idempotencyKey(parsed);
    const result = await dependencies.executeIdempotently(
      {
        ownerId: principal.ownerId,
        idempotencyKey: key,
        operation: id,
        payload: parsed
      },
      () => execute(requirePort(dependencies.port), principal.ownerId, parsed, context)
    );
    return parseOutput(id, result);
  }

  return {
    getRecurrence(principal: ApplicationPrincipal, input: unknown) {
      return read(
        "recurrence.get",
        principal,
        input,
        async (port, ownerId, parsed, { localToday }) => {
          const series = await port.getRecurrence(ownerId, parsed);
          const exceptionDates = series
            ? await port.listRecurrenceExceptionDates(ownerId, series.id)
            : [];
          return {
            series,
            futureDates: series
              ? recurrencePreviewDates({ ...series, exceptionDates }, localToday)
              : []
          };
        }
      );
    },

    createRecurrence(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "recurrence.create",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { localToday, timezone }) => {
          const series = await port.createRecurrence(ownerId, { ...parsed, timezone });
          return {
            series,
            futureDates: recurrencePreviewDates({ ...series, exceptionDates: [] }, localToday)
          };
        }
      );
    },

    /** `recurrence.create` that also reports each task's committed version (ADR 0057 A.3). */
    createRecurrenceV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "recurrence.create_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { localToday, timezone }) => {
          const versions = taskVersionCollector();
          const series = await port.createRecurrence(
            ownerId,
            { ...parsed, timezone },
            versions.observe
          );
          return {
            series,
            futureDates: recurrencePreviewDates({ ...series, exceptionDates: [] }, localToday),
            ...versions.taskVersions()
          };
        }
      );
    },

    applyRecurrence(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "recurrence.apply",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, parsed, { localToday }) => {
          const series = await port.applyRecurrence(ownerId, {
            seriesId: parsed.seriesId,
            command: recurrenceCommand(parsed.command, localToday)
          });
          const exceptionDates = await port.listRecurrenceExceptionDates(ownerId, series.id);
          return {
            series,
            futureDates: recurrencePreviewDates({ ...series, exceptionDates }, localToday)
          };
        }
      );
    },

    /** `recurrence.apply` that also reports each task's committed version (ADR 0057 A.3). */
    applyRecurrenceV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "recurrence.apply_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, parsed, { localToday }) => {
          const versions = taskVersionCollector();
          const series = await port.applyRecurrence(
            ownerId,
            { seriesId: parsed.seriesId, command: recurrenceCommand(parsed.command, localToday) },
            versions.observe
          );
          const exceptionDates = await port.listRecurrenceExceptionDates(ownerId, series.id);
          return {
            series,
            futureDates: recurrencePreviewDates({ ...series, exceptionDates }, localToday),
            ...versions.taskVersions()
          };
        }
      );
    },

    setRecurrencePreviewVisibility(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "recurrence.set_preview_visibility",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { localToday }) => {
          const series = await port.setRecurrencePreviewVisibility(ownerId, {
            ...parsed,
            localToday
          });
          const exceptionDates = await port.listRecurrenceExceptionDates(ownerId, series.id);
          return {
            series,
            futureDates: recurrencePreviewDates({ ...series, exceptionDates }, localToday)
          };
        }
      );
    },

    getReminder(principal: ApplicationPrincipal, input: unknown) {
      return read("reminders.get", principal, input, async (port, ownerId, { taskId }) => ({
        reminder: await port.getReminder(ownerId, taskId)
      }));
    },

    setReminder(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.set",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { timezone, now }) => ({
          reminder: await port.setReminder(ownerId, { ...parsed, timezone, now })
        })
      );
    },

    setReminderV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.set_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { timezone, now }) => ({
          reminder: await port.setReminder(ownerId, { ...parsed, timezone, now })
        })
      );
    },

    /** `reminders.set_v2` that also reports the task's committed version (ADR 0057 A.3). */
    setReminderV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.set_v3",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { timezone, now }) => {
          const versions = taskVersionCollector();
          const reminder = await port.setReminder(
            ownerId,
            { ...parsed, timezone, now },
            versions.observe
          );
          return { reminder, ...versions.taskVersion(parsed.taskId) };
        }
      );
    },

    cancelReminder(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.cancel",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          reminder: await port.cancelReminder(ownerId, parsed)
        })
      );
    },

    /** `reminders.cancel` that also reports the task's committed version (ADR 0057 A.3). */
    cancelReminderV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.cancel_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => {
          const versions = taskVersionCollector();
          const reminder = await port.cancelReminder(ownerId, parsed, versions.observe);
          return { reminder, ...versions.taskVersion(parsed.taskId) };
        }
      );
    },

    snoozeReminder(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.snooze",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { timezone, now }) => ({
          reminder: await port.snoozeReminder(ownerId, { ...parsed, timezone, now })
        })
      );
    },

    /** `reminders.snooze` that also reports the task's committed version (ADR 0057 A.3). */
    snoozeReminderV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.snooze_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed, { timezone, now }) => {
          const versions = taskVersionCollector();
          const reminder = await port.snoozeReminder(
            ownerId,
            { ...parsed, timezone, now },
            versions.observe
          );
          return { reminder, ...versions.taskVersion(parsed.taskId) };
        }
      );
    },

    dismissReminder(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.dismiss",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          reminder: await port.dismissReminder(ownerId, parsed)
        })
      );
    },

    /** `reminders.dismiss` that also reports the task's committed version (ADR 0057 A.3). */
    dismissReminderV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "reminders.dismiss_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => {
          const versions = taskVersionCollector();
          const reminder = await port.dismissReminder(ownerId, parsed, versions.observe);
          return { reminder, ...versions.taskVersion(parsed.taskId) };
        }
      );
    },

    getChecklist(principal: ApplicationPrincipal, input: unknown) {
      return read("checklists.get", principal, input, async (port, ownerId, { taskId }) => ({
        ...(await port.getChecklist(ownerId, taskId)),
        undo: null
      }));
    },

    getChecklistTasks(principal: ApplicationPrincipal, input: unknown) {
      return read("checklists.get_v2", principal, input, async (port, ownerId, { taskId }) => ({
        ...(await port.getChecklistTasks(ownerId, taskId)),
        undo: null
      }));
    },

    applyChecklist(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "checklists.apply",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        (port, ownerId, parsed) => port.applyChecklist(ownerId, parsed)
      );
    },

    applyChecklistTasks(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "checklists.apply_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        (port, ownerId, parsed) => port.applyChecklistTasks(ownerId, parsed)
      );
    },

    promoteLegacyChecklistItems(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "checklists.promote_legacy",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.promoteLegacyChecklistItems(ownerId, parsed)
      );
    },

    convertChecklistItemToTask(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "checklists.convert_to_task",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.convertChecklistItemToTask(ownerId, parsed)
      );
    },

    groupTasksAsChecklist(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.group_as_checklist",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.groupTasksAsChecklist(ownerId, parsed)
      );
    },

    groupTasksAsChecklistTasks(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.group_as_checklist_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.groupTasksAsChecklistTasks(ownerId, parsed)
      );
    },

    groupTasksAsChecklistTasksV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.group_as_checklist_v3",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.groupTasksAsChecklistTasksV3(ownerId, parsed)
      );
    },

    splitTaskDuration(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.split_duration",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.splitTaskDuration(ownerId, parsed)
      );
    },

    applyChecklistTasksV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "checklists.apply_v3",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.applyChecklistTasksV3(ownerId, parsed)
      );
    },

    splitTaskDurationV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.split_duration_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.splitTaskDurationV2(ownerId, parsed)
      );
    },

    groupTasksAsChecklistTasksV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.group_as_checklist_v4",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.groupTasksAsChecklistTasksV4(ownerId, parsed)
      );
    },

    reorderListTasks(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.reorder_in_list",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.reorderListTasks(ownerId, parsed)
      );
    },

    moveTaskInList(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "tasks.move_in_list",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.moveTaskInList(ownerId, parsed)
      );
    },

    getCustomListIcon(principal: ApplicationPrincipal, input: unknown) {
      return read("lists.get_custom_icon", principal, input, (port, ownerId, parsed) =>
        port.getCustomListIcon(ownerId, parsed)
      );
    },

    setCustomListIcon(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "lists.set_custom_icon",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.setCustomListIcon(ownerId, parsed)
      );
    },

    getCustomLabelIcon(principal: ApplicationPrincipal, input: unknown) {
      return read("labels.get_custom_icon", principal, input, (port, ownerId, parsed) =>
        port.getCustomLabelIcon(ownerId, parsed)
      );
    },

    setCustomLabelIcon(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.set_custom_icon",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.setCustomLabelIcon(ownerId, parsed)
      );
    },

    listLabels(principal: ApplicationPrincipal, input: unknown) {
      return read("labels.list", principal, input, async (port, ownerId, parsed) => ({
        labels: await port.listLabels(ownerId, parsed)
      }));
    },

    reorderLabels(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.reorder",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          labels: await port.reorderLabels(ownerId, parsed)
        })
      );
    },

    getTaskLabels(principal: ApplicationPrincipal, input: unknown) {
      return read("labels.get_for_task", principal, input, (port, ownerId, { taskId }) =>
        port.getTaskLabels(ownerId, taskId)
      );
    },

    applyLabel(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.apply",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          label: await port.applyLabel(ownerId, command)
        })
      );
    },

    applyLabelV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.apply_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          label: await port.applyLabelV2(ownerId, command)
        })
      );
    },

    assignLabels(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.assign",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.assignLabels(ownerId, parsed)
      );
    },

    removeLabel(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "labels.remove",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.removeLabel(ownerId, parsed),
        "tasks:delete"
      );
    },

    listListLabels(principal: ApplicationPrincipal, input: unknown) {
      return read("list_labels.list", principal, input, async (port, ownerId, parsed) => ({
        labels: await port.listListLabels(ownerId, parsed)
      }));
    },

    getTaskListLabels(principal: ApplicationPrincipal, input: unknown) {
      return read("list_labels.get_for_task", principal, input, (port, ownerId, parsed) =>
        port.getTaskListLabels(ownerId, parsed)
      );
    },

    applyListLabel(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "list_labels.apply",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { listId, command }) => ({
          label: await port.applyListLabel(ownerId, listId, command)
        })
      );
    },

    applyListLabelV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "list_labels.apply_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { listId, command }) => ({
          label: await port.applyListLabelV2(ownerId, listId, command)
        })
      );
    },

    assignListLabels(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "list_labels.assign",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.assignListLabels(ownerId, parsed)
      );
    },

    assignListLabelsV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "list_labels.assign_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.assignListLabelsV2(ownerId, parsed)
      );
    },

    removeListLabel(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "list_labels.remove",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) => port.removeListLabel(ownerId, parsed),
        "tasks:delete"
      );
    },

    listStatuses(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.list", principal, input, async (port, ownerId, parsed) => ({
        catalog: await port.listStatuses(ownerId, parsed)
      }));
    },

    updateStatusCatalog(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.update",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          catalog: await port.updateStatusCatalog(ownerId, command)
        })
      );
    },

    getTaskStatuses(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.get_for_tasks", principal, input, async (port, ownerId, parsed) => ({
        selections: await port.getTaskStatuses(ownerId, parsed)
      }));
    },

    assignTaskStatus(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.assign",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          selection: await port.assignTaskStatus(ownerId, parsed)
        })
      );
    },

    listStatusesV2(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.list_v2", principal, input, async (port, ownerId, parsed) => ({
        catalog: await port.listStatusesV2(ownerId, parsed)
      }));
    },

    updateStatusCatalogV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.update_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          catalog: await port.updateStatusCatalogV2(ownerId, command)
        })
      );
    },

    getTaskStatusesV2(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.get_for_tasks_v2", principal, input, async (port, ownerId, parsed) => ({
        selections: await port.getTaskStatusesV2(ownerId, parsed)
      }));
    },

    assignTaskStatusV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.assign_v2",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          selection: await port.assignTaskStatusV2(ownerId, parsed)
        })
      );
    },

    listStatusesV3(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.list_v3", principal, input, async (port, ownerId, parsed) => ({
        catalog: await port.listStatusesV3(ownerId, parsed)
      }));
    },

    updateStatusCatalogV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.update_v3",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          catalog: await port.updateStatusCatalogV3(ownerId, command)
        })
      );
    },

    getTaskStatusesV3(principal: ApplicationPrincipal, input: unknown) {
      return read("statuses.get_for_tasks_v3", principal, input, async (port, ownerId, parsed) => ({
        selections: await port.getTaskStatusesV3(ownerId, parsed)
      }));
    },

    assignTaskStatusV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.assign_v3",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          selection: await port.assignTaskStatusV3(ownerId, parsed)
        })
      );
    },

    assignTaskStatusV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "statuses.assign_v4",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          selection: await port.assignTaskStatusV4(ownerId, parsed)
        })
      );
    },

    listWorkSessions(principal: ApplicationPrincipal, input: unknown) {
      return read("work_sessions.list", principal, input, async (port, ownerId, { taskId }) => ({
        taskId,
        sessions: await port.listWorkSessions(ownerId, taskId)
      }));
    },

    startWorkSession(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "work_sessions.start",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) =>
          port.startWorkSession(ownerId, {
            ...parsed,
            source: principal.source,
            clientId: principal.clientId
          })
      );
    },

    updateWorkSession(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "work_sessions.update",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed) =>
          port.updateWorkSession(ownerId, {
            ...parsed,
            source: principal.source,
            clientId: principal.clientId
          })
      );
    },

    listSavedViews(principal: ApplicationPrincipal, input: unknown) {
      return read("saved_views.list", principal, input, async (port, ownerId, parsed) => ({
        views: await port.listSavedViews(ownerId, parsed)
      }));
    },

    applySavedView(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "saved_views.apply",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          view: await port.applySavedView(ownerId, command)
        })
      );
    },

    applySavedViewV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "saved_views.apply_v2",
        principal,
        input,
        ({ command }) => command.idempotencyKey,
        async (port, ownerId, { command }) => ({
          view: await port.applySavedViewV2(ownerId, command)
        })
      );
    },

    previewImport(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "imports.preview",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        (port, ownerId, parsed, { timezone }) =>
          port.previewImport(ownerId, { ...parsed, timezone })
      );
    },

    commitImport(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "imports.commit",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          batch: await port.commitImport(ownerId, parsed)
        })
      );
    },

    getImportStatus(principal: ApplicationPrincipal, input: unknown) {
      return read("imports.status", principal, input, async (port, ownerId, { batchId }) => {
        const batch = await port.getImportStatus(ownerId, batchId);
        if (!batch) throw new ApplicationError("NOT_FOUND", "The import batch was not found.");
        return { batch };
      });
    },

    cancelImport(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "imports.cancel",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          batch: await port.cancelImport(ownerId, parsed)
        })
      );
    },

    rollbackImport(principal: ApplicationPrincipal, input: unknown) {
      return mutation(
        "imports.rollback",
        principal,
        input,
        ({ idempotencyKey }) => idempotencyKey,
        async (port, ownerId, parsed) => ({
          result: await port.rollbackImport(ownerId, parsed)
        })
      );
    }
  };
}

export type AdvancedTaskApplication = ReturnType<typeof createAdvancedTaskApplication>;
