"use client";

import { plannerRecurrencePreviewTemplate, type PlannerTask } from "@/lib/planner";
import { runOptimisticMutation } from "@/lib/optimistic-mutation";
import { createPlannerMutationQueue, type TaskPreparationIntent } from "@/lib/planner-mutations";
import { checklistAnchorIndex } from "@/lib/checklist-rules";
import {
  addChecklistItemsCommand,
  checklistItemsSaveLocally,
  removeChecklistItemCommand,
  reorderChecklistItemCommand,
  type ChecklistCommandReplica,
  type ChecklistCommandResult,
  type ChecklistLocalUndo,
  undoChecklistRemoveCommand
} from "@/lib/task-commands/checklist";
import { TaskCommandNeedsConnectionError } from "@/lib/task-commands/context";
import {
  createLabelCommand,
  LabelCommandError,
  labelEditsSaveOnDevice
} from "@/lib/task-commands/label-catalog";
import { listLabelsOutbox } from "@/lib/task-commands/labels";
import { useProjectedLabels } from "@/hooks/use-projected-labels";
import { checklistItemsAsMarkdown } from "@/lib/task-copy";
import { taskListIdentityProps } from "@/lib/task-list-presentation";
import { taskSystemTaskToPlannerTask, type TaskSystemTaskPayload } from "@/lib/task-system-client";
import {
  isTaskSystemConflict,
  TaskSystemRequestError,
  taskSystemConflictMessage
} from "@/lib/task-system-request";
import {
  Button,
  InlineError,
  TaskChecklist,
  TaskLabelPickerPopover,
  TaskRecurrenceControl,
  TaskReminderControl,
  type QuickAddListOption,
  type TaskChecklistItem,
  type TaskDayOption,
  type TaskLabelColorToken,
  type TaskLabelOption,
  type TaskRecurrenceRule,
  type TaskRecurrenceValue,
  type TaskReminderScheduleInput,
  type TaskReminderValue
} from "@uredan/ui";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { readTaskPropertyJson } from "./task-client/task-client-request";
import {
  ChecklistTaskCard,
  type ChecklistTaskPersistence
} from "./task-client/checklist-task-card";
import { TaskCard } from "./task-card";

type RecurrenceSeries = {
  id: string;
  version: number;
  status: "active" | "paused" | "stopped";
  timezone: string;
  anchorKind: "planned_date" | "due_date";
  rule: TaskRecurrenceRule;
  template: RecurrenceTemplate;
  currentOccurrence: {
    id: string;
    sequence: number;
    anchorDate: string;
  } | null;
};

type RecurrenceTemplate = {
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  plannedStartMinutes?: number | null;
  priority: PlannerTask["priority"];
  organization: { kind: "braindump" } | { kind: "list"; listId: string };
  labelIds: string[];
  checklistTitles: string[];
  reminder: { dayOffsetFromAnchor: number; localTime: string } | null;
};

type ReminderPayload = TaskReminderValue & {
  taskId: string;
  resolved: {
    instant: string;
    resolution: "exact" | "first_valid_after_gap" | "earlier_ambiguous";
  };
  deliveryKey: string;
  deliveredAt: string | null;
  suspensionReason: "read_only" | null;
  cancellationReason: string | null;
};

type ChecklistPayload = {
  taskId: string;
  taskVersion: number;
  items: TaskChecklistItem[];
  undo: {
    item: TaskChecklistItem;
    index: number;
  } | null;
};

type LabelPayload = TaskLabelOption & {
  normalizedName: string;
  archived: boolean;
};

type TaskLabelsPayload = {
  taskId: string;
  taskVersion: number;
  labels: TaskLabelOption[];
};

type AdvancedSection = "checklist" | "reminder" | "recurrence" | "labels";

type RecurrenceUndo = {
  kind: "skip" | "pause" | "stop";
  before: RecurrenceSeries;
};

type RecurrencePayload = {
  series: RecurrenceSeries;
  futureDates: string[];
  /** The committed version of each task the change involved; absent from an older replay. */
  taskVersions?: Record<string, number>;
};

type ReminderMutationPayload = {
  reminder: ReminderPayload;
  /** The version the task committed at; absent from an older replay. */
  taskVersion?: number;
};

type OptionalRecurrencePayload = {
  series: RecurrenceSeries | null;
  futureDates: string[];
};

type TaskAdvancedPropertiesProps = {
  task: PlannerTask;
  today: string;
  timeZone: string;
  mode: "mock" | "live";
  readOnly: boolean;
  online: boolean;
  display?: "all" | "recurrence" | "checklist";
  recurrenceInitiallyEditing?: boolean;
  /**
   * Prepare the task for a canonical call. Opening a panel passes `read`; changing a server-backed
   * property passes `write`, which synchronizes the replica immediately before the call.
   */
  prepareTask?: (task: PlannerTask, intent?: TaskPreparationIntent) => Promise<PlannerTask>;
  list?: QuickAddListOption | null;
  planningOptions?: TaskDayOption[];
  dueOptions?: TaskDayOption[];
  currentMinutes?: number;
  aiSuggestionsEnabled?: boolean;
  labelOptions?: readonly TaskLabelOption[];
  /**
   * Whether a List-label choice for the task needs a connection now (`listLabelsNeedConnection`).
   * Without it, the List's labels need one whenever the page is offline.
   */
  listLabelsNeedConnection?: (task: PlannerTask) => boolean;
  onSetLabels?: (
    task: PlannerTask,
    labels: readonly TaskLabelOption[],
    changedScopeListId?: string | null
  ) => Promise<PlannerTask>;
  onSuggestLabels?: () => Promise<readonly string[]>;
  onTaskCreated?: (task: PlannerTask) => void | Promise<void>;
  onOpenTask?: (task: PlannerTask) => void | Promise<void>;
  /**
   * A task this section changed on this device: a child, or this task after a checklist change
   * saved locally (only its checklist fields change). The replica already holds the change, so it
   * is never server state.
   */
  onChecklistTaskChange?: (task: PlannerTask) => void;
  checklistTaskPersistence?: ChecklistTaskPersistence;
  /**
   * The tab's replica. While the server advertises every checklist item kind and the replica
   * holds this task, the checklist reads its items and children from the replica, online or
   * offline, and add, reorder, delete, and Undo save there (ADR 0034, 2026-11-08 amendment;
   * `task-commands/checklist.ts`). Otherwise it keeps the online checklist commands.
   */
  checklistReplica?: ChecklistCommandReplica;
  onTaskMetadataChange: (
    taskId: string,
    values: Partial<
      Pick<
        PlannerTask,
        | "version"
        | "checklistProgress"
        | "checklistItems"
        | "labels"
        | "labelIds"
        | "recurrenceStatus"
        | "recurrenceFutureDates"
        | "recurrencePreviewTemplate"
        | "reminder"
      >
    >
  ) => void;
};

const emptyTaskDayOptions: TaskDayOption[] = [];

function createUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const value = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(
    16,
    20
  )}-${value.slice(20)}`;
}

const readJson = <T,>(response: Response) => readTaskPropertyJson<T>(response);

function recurrenceSummary(rule: TaskRecurrenceRule): string {
  const base =
    rule.kind === "daily"
      ? rule.interval === 1
        ? "Every day"
        : `Every ${rule.interval} days`
      : rule.kind === "weekly"
        ? rule.interval === 1
          ? "Every week"
          : `Every ${rule.interval} weeks`
        : rule.kind === "monthly"
          ? rule.interval === 1
            ? "Every month"
            : `Every ${rule.interval} months`
          : rule.kind === "yearly"
            ? rule.interval === 1
              ? "Every year"
              : `Every ${rule.interval} years`
            : rule.intervalDays === 1
              ? "One day after completion"
              : `${rule.intervalDays} days after completion`;
  return rule.occurrenceCount
    ? `${base} · ${rule.occurrenceCount} occurrence${rule.occurrenceCount === 1 ? "" : "s"}`
    : base;
}

function recurrenceValue(series: RecurrenceSeries | null): TaskRecurrenceValue | null {
  if (!series) return null;
  return {
    id: series.id,
    version: series.version,
    status: series.status,
    anchorKind: series.anchorKind,
    rule: series.rule,
    summary: recurrenceSummary(series.rule),
    currentOccurrenceId: series.currentOccurrence?.id ?? null
  };
}

type DateParts = { year: number; month: number; day: number };

function dateParts(value: string): DateParts {
  const [year, month, day] = value.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

function formatDate(year: number, month: number, day: number): string {
  return [year, month, day]
    .map((value, index) => value.toString().padStart(index === 0 ? 4 : 2, "0"))
    .join("-");
}

function addDateDays(value: string, amount: number): string {
  const { year, month, day } = dateParts(value);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return formatDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function mondayOfWeek(value: string): string {
  const { year, month, day } = dateParts(value);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
  return addDateDays(value, 1 - weekday);
}

function dateWeekday(value: string): number {
  const { year, month, day } = dateParts(value);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
}

function nextMockRecurrenceDate(
  rule: TaskRecurrenceRule,
  anchor: string,
  threshold: string
): string | null {
  let next: string;
  if (rule.kind === "daily") {
    const elapsed = Math.max(
      0,
      Math.floor(
        (Date.parse(`${threshold}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000
      )
    );
    next = addDateDays(anchor, (Math.floor(elapsed / rule.interval) + 1) * rule.interval);
  } else if (rule.kind === "weekly") {
    const phaseMonday = mondayOfWeek(anchor);
    let candidate = addDateDays(threshold, 1);
    for (;;) {
      const candidateMonday = mondayOfWeek(candidate);
      const weeksFromPhase =
        (Date.parse(`${candidateMonday}T00:00:00Z`) - Date.parse(`${phaseMonday}T00:00:00Z`)) /
        (7 * 86_400_000);
      if (
        weeksFromPhase >= 0 &&
        weeksFromPhase % rule.interval === 0 &&
        rule.weekdays.includes(dateWeekday(candidate))
      ) {
        next = candidate;
        break;
      }
      candidate = addDateDays(candidate, 1);
    }
  } else if (rule.kind === "monthly") {
    const anchorParts = dateParts(anchor);
    const thresholdParts = dateParts(threshold);
    const baseMonth = anchorParts.year * 12 + anchorParts.month - 1;
    const thresholdMonth = thresholdParts.year * 12 + thresholdParts.month - 1;
    let cycles = Math.ceil(Math.max(0, thresholdMonth - baseMonth) / rule.interval);
    for (;;) {
      const monthIndex = baseMonth + cycles * rule.interval;
      const year = Math.floor(monthIndex / 12);
      const month = (monthIndex % 12) + 1;
      const candidate = formatDate(
        year,
        month,
        Math.min(rule.dayOfMonth, daysInMonth(year, month))
      );
      if (candidate > threshold) {
        next = candidate;
        break;
      }
      cycles += 1;
    }
  } else if (rule.kind === "yearly") {
    const anchorYear = dateParts(anchor).year;
    let cycles = Math.max(0, Math.ceil((dateParts(threshold).year - anchorYear) / rule.interval));
    for (;;) {
      const year = anchorYear + cycles * rule.interval;
      const candidate = formatDate(
        year,
        rule.month,
        Math.min(rule.dayOfMonth, daysInMonth(year, rule.month))
      );
      if (candidate > threshold) {
        next = candidate;
        break;
      }
      cycles += 1;
    }
  } else {
    return null;
  }

  return rule.endsOn && next > rule.endsOn ? null : next;
}

function mockRecurrenceFutureDates(series: RecurrenceSeries, localToday: string): string[] {
  const occurrence = series.currentOccurrence;
  if (
    series.status !== "active" ||
    series.anchorKind !== "planned_date" ||
    !occurrence ||
    series.rule.kind === "after_completion"
  ) {
    return [];
  }

  const limit = Math.min(
    28,
    series.rule.occurrenceCount === null
      ? 28
      : Math.max(0, series.rule.occurrenceCount - occurrence.sequence)
  );
  const dates: string[] = [];
  let threshold = localToday > occurrence.anchorDate ? localToday : occurrence.anchorDate;
  while (dates.length < limit) {
    const next = nextMockRecurrenceDate(series.rule, occurrence.anchorDate, threshold);
    if (!next) break;
    dates.push(next);
    threshold = next;
  }
  return dates;
}

function recurrenceReminder(
  reminder: ReminderPayload | null,
  anchorDate: string
): { dayOffsetFromAnchor: number; localTime: string } | null {
  if (!reminder || reminder.status !== "scheduled") return null;
  const anchor = Date.parse(`${anchorDate}T00:00:00.000Z`);
  const reminderDate = Date.parse(`${reminder.localDate}T00:00:00.000Z`);
  const dayOffsetFromAnchor = Math.round((reminderDate - anchor) / 86_400_000);
  if (dayOffsetFromAnchor < -365 || dayOffsetFromAnchor > 365) return null;
  return { dayOffsetFromAnchor, localTime: reminder.localTime };
}

function plannerReminder(reminder: ReminderPayload | null): PlannerTask["reminder"] {
  return reminder?.status === "scheduled" || reminder?.status === "suspended"
    ? {
        localDate: reminder.localDate,
        localTime: reminder.localTime,
        timezone: reminder.timezone,
        status: reminder.status
      }
    : null;
}

/**
 * The key for a control that shows a summary until its read lands. The value that replaces the
 * summary keeps the summary's key, so the control updates in place and focus stays where it was;
 * any later change gets its own key and remounts the control, as before.
 */
function useSummaryKey(summary: boolean, loadedKey: string): string {
  const [state, setState] = useState<{ summary: boolean; replacedBy: string | null }>({
    summary,
    replacedBy: null
  });
  if (state.summary !== summary) {
    setState({ summary, replacedBy: summary ? null : loadedKey });
  }
  if (summary) return "summary";
  return state.replacedBy === loadedKey ? "summary" : loadedKey;
}

const LABEL_CREATE_FAILED = "The label could not be created and applied. Try again.";

/**
 * The reasons a failed **Create and apply** shows: refusals from this device's label command or
 * from the server, which word them the same. Anything else, such as a dropped connection's
 * "Failed to fetch" or a server error's text, gets the general message.
 */
const LABEL_CREATE_REASONS: ReadonlySet<string> = new Set([
  "A label with that name already exists.",
  "At most 500 labels can be active or archived.",
  "Restore the List before changing its labels.",
  "The List was not found."
]);

function labelCreateFailureMessage(error: unknown): string {
  if (error instanceof TaskCommandNeedsConnectionError) {
    return "Connect to the internet to create this label.";
  }
  const reason =
    error instanceof LabelCommandError
      ? error.message
      : error instanceof TaskSystemRequestError
        ? error.serverMessage
        : null;
  return reason !== null && LABEL_CREATE_REASONS.has(reason) ? reason : LABEL_CREATE_FAILED;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function TaskAdvancedProperties({
  task,
  today,
  timeZone,
  mode,
  readOnly,
  online,
  display = "all",
  recurrenceInitiallyEditing = false,
  prepareTask,
  list = null,
  planningOptions = emptyTaskDayOptions,
  dueOptions = emptyTaskDayOptions,
  currentMinutes,
  aiSuggestionsEnabled = false,
  labelOptions,
  listLabelsNeedConnection,
  onSetLabels,
  onSuggestLabels,
  onTaskCreated,
  onOpenTask,
  onChecklistTaskChange,
  checklistTaskPersistence,
  checklistReplica,
  onTaskMetadataChange
}: TaskAdvancedPropertiesProps) {
  const initialTaskLabels = useMemo(() => {
    const initialLabelOptionsById = new Map(labelOptions?.map((label) => [label.id, label]));
    return (task.labelIds ?? []).flatMap((labelId, index) => {
      const option = initialLabelOptionsById.get(labelId);
      const name = task.labels?.[index];
      return option ?? (name ? [{ id: labelId, name, version: 1 }] : []);
    });
  }, [labelOptions, task.labelIds, task.labels]);
  const taskRef = useRef(task);
  const prepareTaskRef = useRef(prepareTask);
  const preparationRef = useRef<Promise<PlannerTask> | null>(null);
  const readPreparationRef = useRef<Promise<PlannerTask> | null>(null);
  const taskVersionRef = useRef(task.version ?? 1);
  const checklistRef = useRef<TaskChecklistItem[]>(task.checklistItems ?? []);
  const taskLabelsRef = useRef<TaskLabelOption[]>(initialTaskLabels);
  const savedTaskLabelsRef = useRef<TaskLabelOption[]>(initialTaskLabels);
  const labelMutationRevisionRef = useRef(0);
  const enqueueLabelMutationRef = useRef(createPlannerMutationQueue());
  const [checklist, setChecklist] = useState<TaskChecklistItem[]>(task.checklistItems ?? []);
  const [checklistTasks, setChecklistTasks] = useState<Record<string, PlannerTask>>(() =>
    Object.fromEntries((task.checklistTasks ?? []).map((child) => [child.id, child]))
  );
  const [checklistTaskErrors, setChecklistTaskErrors] = useState<Record<string, string>>({});
  const [checklistTaskLoadRevision, setChecklistTaskLoadRevision] = useState(0);
  const [checklistUndo, setChecklistUndo] = useState<ChecklistPayload["undo"]>(null);
  const [localChecklistUndo, setLocalChecklistUndo] = useState<ChecklistLocalUndo | null>(null);
  const checklistCommandContext = useMemo(
    () => (checklistReplica && mode === "live" ? { replica: checklistReplica, online } : null),
    [checklistReplica, mode, online]
  );
  const subscribeToChecklistReplica = useCallback(
    (listener: () => void) => checklistReplica?.subscribe(listener) ?? (() => undefined),
    [checklistReplica]
  );
  const checklistSavesLocally = useSyncExternalStore(
    subscribeToChecklistReplica,
    () =>
      checklistCommandContext !== null &&
      checklistItemsSaveLocally(checklistCommandContext, task.id),
    () => false
  );
  /** This task as the replica projects it, while its checklist saves there. */
  const localChecklistParent = useSyncExternalStore(
    subscribeToChecklistReplica,
    () => (checklistSavesLocally ? checklistReplica?.getTask(task.id) : undefined),
    () => undefined
  );
  // Offline catalog UX amendment "inline label create in task details": while the Tasks
  // sidebar's label edits save on this device, so does **Create and apply**, online or offline. It
  // reads the replica's labels as the sidebar does, and only while the label kinds are advertised.
  const labelReplicaSnapshot = useSyncExternalStore(
    subscribeToChecklistReplica,
    () =>
      checklistCommandContext !== null &&
      checklistReplica?.getSnapshot().syncFeatures?.entityKinds.includes("label")
        ? checklistReplica.getSnapshot()
        : null,
    () => null
  );
  const projectedLabels = useProjectedLabels(
    labelReplicaSnapshot ? (checklistReplica ?? null) : null,
    labelReplicaSnapshot
  );
  const labelCreateSavesOnDevice =
    checklistCommandContext !== null &&
    onSetLabels !== undefined &&
    labelEditsSaveOnDevice(checklistCommandContext, projectedLabels.labels);
  const [reminder, setReminder] = useState<ReminderPayload | null>(null);
  const [reminderUndo, setReminderUndo] = useState<ReminderPayload | null>(null);
  const [recurrence, setRecurrence] = useState<RecurrenceSeries | null>(null);
  // The task whose reminder and series this panel has read from the server. Until then, live mode
  // shows each one's projected summary, and every change waits for the read (offline checklist
  // operations UX amendment "reminder and repeat summaries in task details").
  const [serverReadFor, setServerReadFor] = useState<{
    reminder: string | null;
    recurrence: string | null;
  }>({ reminder: null, recurrence: null });
  const [recurrenceUndo, setRecurrenceUndo] = useState<RecurrenceUndo | null>(null);
  const [labels, setLabels] = useState<TaskLabelOption[]>(() => [...(labelOptions ?? [])]);
  const [taskLabels, setTaskLabels] = useState<TaskLabelOption[]>(initialTaskLabels);
  const [loading, setLoading] = useState<Record<AdvancedSection, boolean>>({
    checklist: mode === "live" && online,
    reminder: mode === "live" && online,
    recurrence: mode === "live" && online,
    labels: mode === "live" && online && labelOptions === undefined
  });
  const [pending, setPending] = useState<AdvancedSection | null>(null);
  const pendingRef = useRef(false);
  const [errors, setErrors] = useState<Partial<Record<AdvancedSection, string>>>({});
  const [reminderDelivery, setReminderDelivery] = useState({
    configured: false,
    available: false
  });

  useEffect(() => {
    taskRef.current = task;
    prepareTaskRef.current = prepareTask;
  }, [prepareTask, task]);

  useEffect(() => {
    if (display === "recurrence") return;
    // Retry and cross-surface task events intentionally restart this load.
    void checklistTaskLoadRevision;
    const linkedItems = checklist.filter((item): item is TaskChecklistItem & { taskId: string } =>
      Boolean(item.taskId)
    );
    const linkedTaskIds = new Set(linkedItems.map(({ taskId }) => taskId));
    setChecklistTasks((current) =>
      Object.fromEntries(Object.entries(current).filter(([taskId]) => linkedTaskIds.has(taskId)))
    );
    setChecklistTaskErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([taskId]) => linkedTaskIds.has(taskId)))
    );
    if (linkedItems.length === 0) return;

    if (mode === "mock" || !online || checklistSavesLocally) {
      // While the checklist saves on this device, a child may exist only there, so its card comes
      // from the replica's projection rather than the server.
      const cachedTasks = new Map(
        (
          (checklistSavesLocally ? localChecklistParent?.checklistTasks : undefined) ??
          task.checklistTasks ??
          []
        ).map((child) => [child.id, child])
      );
      setChecklistTasks((current) =>
        Object.fromEntries(
          linkedItems.map((item) => {
            const existing = cachedTasks.get(item.taskId) ?? current[item.taskId];
            return [
              item.taskId,
              {
                id: item.taskId,
                parentTaskId: task.id,
                title: item.title,
                notes: existing?.notes,
                plannedMinutes: existing?.plannedMinutes,
                plannedStartMinutes: existing?.plannedStartMinutes ?? null,
                priority: existing?.priority ?? "none",
                plannedDate: existing?.plannedDate ?? null,
                backlogWeekStart: existing?.backlogWeekStart ?? null,
                completed: item.completed,
                completedAt: item.completed
                  ? (existing?.completedAt ?? new Date().toISOString())
                  : null,
                rolloverCount: existing?.rolloverCount ?? 0,
                sortKey: existing?.sortKey ?? task.sortKey,
                version: Math.max(existing?.version ?? 0, item.version),
                listId: task.listId ?? null,
                organizationSortKey:
                  existing?.organizationSortKey ?? task.organizationSortKey ?? task.sortKey,
                dueDate: existing?.dueDate ?? null,
                dueTime: existing?.dueTime ?? null,
                checklistProgress: null,
                checklistItems: [],
                labels: existing?.labels ?? [],
                labelIds: existing?.labelIds ?? [],
                reminder: existing?.reminder ?? null,
                status: existing?.status,
                statusOptions: existing?.statusOptions
              }
            ];
          })
        )
      );
      return;
    }

    const controller = new AbortController();
    const statusSelections = fetch("/api/task-system/statuses/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskIds: linkedItems.map(({ taskId }) => taskId) }),
      signal: controller.signal
    }).then((response) =>
      readJson<{
        selections: Array<{
          taskId: string;
          taskVersion: number;
          status: PlannerTask["status"] | null;
          catalog: { statuses: NonNullable<PlannerTask["statusOptions"]> };
        }>;
      }>(response)
    );

    for (const item of linkedItems) {
      const taskId = item.taskId;
      void Promise.all([
        fetch(`/api/task-system/tasks/${encodeURIComponent(taskId)}`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ task: TaskSystemTaskPayload }>(response)),
        fetch(`/api/task-system/tasks/${encodeURIComponent(taskId)}/labels`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<TaskLabelsPayload>(response)),
        fetch(`/api/task-system/tasks/${encodeURIComponent(taskId)}/reminder`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ reminder: ReminderPayload | null }>(response)),
        statusSelections
      ])
        .then(([taskPayload, labelsPayload, reminderPayload, statusesPayload]) => {
          if (controller.signal.aborted) return;
          const selection = statusesPayload.selections.find(
            (candidate) => candidate.taskId === taskId
          );
          const next = taskSystemTaskToPlannerTask({
            ...taskPayload.task,
            labels: labelsPayload.labels.map(({ id, name }) => ({ id, name })),
            reminder:
              reminderPayload.reminder?.status === "scheduled" ||
              reminderPayload.reminder?.status === "suspended"
                ? {
                    localDate: reminderPayload.reminder.localDate,
                    localTime: reminderPayload.reminder.localTime,
                    timezone: reminderPayload.reminder.timezone,
                    status: reminderPayload.reminder.status
                  }
                : null,
            status: selection?.status ?? null,
            statusOptions: selection?.catalog.statuses
          });
          setChecklistTasks((current) => ({
            ...current,
            [taskId]: {
              ...next,
              version: Math.max(
                next.version ?? 0,
                labelsPayload.taskVersion,
                selection?.taskVersion ?? 0
              )
            }
          }));
          setChecklistTaskErrors((current) => {
            const { [taskId]: _removed, ...nextErrors } = current;
            return nextErrors;
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setChecklistTaskErrors((current) => ({
            ...current,
            [taskId]: errorMessage(error, "Task details could not be loaded.")
          }));
        });
    }

    return () => controller.abort();
  }, [
    checklist,
    checklistSavesLocally,
    checklistTaskLoadRevision,
    display,
    localChecklistParent,
    mode,
    online,
    task.id,
    task.checklistTasks,
    task.listId,
    task.organizationSortKey,
    task.sortKey
  ]);

  useEffect(() => {
    if (display === "recurrence" || mode !== "live") return;
    const onTaskSystemChanged = (event: Event) => {
      const changedTaskId = (event as CustomEvent<{ taskId?: string }>).detail?.taskId;
      if (changedTaskId && !checklistRef.current.some(({ taskId }) => taskId === changedTaskId)) {
        return;
      }
      setChecklistTaskLoadRevision((current) => current + 1);
    };
    window.addEventListener("uredan:task-system-changed", onTaskSystemChanged);
    return () => window.removeEventListener("uredan:task-system-changed", onTaskSystemChanged);
  }, [display, mode]);

  const setSectionLoading = useCallback((section: AdvancedSection, value: boolean) => {
    setLoading((current) => ({ ...current, [section]: value }));
  }, []);

  const setSectionError = useCallback((section: AdvancedSection, value?: string) => {
    setErrors((current) => ({ ...current, [section]: value }));
  }, []);

  function beginSectionMutation(section: AdvancedSection): boolean {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(section);
    setSectionError(section);
    return true;
  }

  function finishSectionMutation() {
    pendingRef.current = false;
    setPending(null);
  }

  const updateTaskVersion = useCallback((version: number) => {
    taskVersionRef.current = version;
  }, []);

  // A server result's task version lets the replica store it as canonical, so the next pull's
  // echo of this change is not mistaken for an edit made elsewhere (ADR 0057 A.3).
  const commitReminder = useCallback(
    (nextReminder: ReminderPayload | null, version?: number) => {
      setReminder(nextReminder);
      setServerReadFor((current) =>
        current.reminder === task.id ? current : { ...current, reminder: task.id }
      );
      if (version !== undefined) updateTaskVersion(version);
      onTaskMetadataChange(task.id, {
        ...(version === undefined ? {} : { version }),
        reminder: plannerReminder(nextReminder)
      });
    },
    [onTaskMetadataChange, task.id, updateTaskVersion]
  );

  const commitRecurrence = useCallback(
    (nextRecurrence: RecurrenceSeries | null, futureDates: string[] = [], version?: number) => {
      setRecurrence(nextRecurrence);
      setServerReadFor((current) =>
        current.recurrence === task.id ? current : { ...current, recurrence: task.id }
      );
      if (version !== undefined) updateTaskVersion(version);
      onTaskMetadataChange(task.id, {
        ...(version === undefined ? {} : { version }),
        recurrenceStatus:
          nextRecurrence?.status === "active" || nextRecurrence?.status === "paused"
            ? nextRecurrence.status
            : null,
        recurrenceFutureDates: nextRecurrence?.status === "active" ? futureDates : [],
        recurrencePreviewTemplate: nextRecurrence
          ? plannerRecurrencePreviewTemplate(nextRecurrence)
          : undefined
      });
    },
    [onTaskMetadataChange, task.id, updateTaskVersion]
  );

  const refreshRecurrence = useCallback(async () => {
    if (mode !== "live") return;
    const payload = await readJson<OptionalRecurrencePayload>(
      await fetch(`/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`, {
        cache: "no-store"
      })
    );
    commitRecurrence(payload.series, payload.futureDates);
  }, [commitRecurrence, mode, task.id]);

  // While the checklist saves on this device its items are the replica's, so a change saved
  // here, in another tab, or by the next pull shows at once. The page already reads the replica,
  // so nothing is reported to it as server state.
  useEffect(() => {
    if (!localChecklistParent) return;
    const items = localChecklistParent.checklistItems ?? [];
    checklistRef.current = items;
    setChecklist(items);
  }, [localChecklistParent]);

  const commitChecklist = useCallback(
    (items: TaskChecklistItem[], version: number) => {
      checklistRef.current = items;
      setChecklist(items);
      updateTaskVersion(version);
      onTaskMetadataChange(task.id, {
        version,
        checklistItems: items,
        checklistProgress:
          items.length > 0
            ? {
                completed: items.filter((item) => item.completed).length,
                total: items.length
              }
            : null
      });
    },
    [onTaskMetadataChange, task.id, updateTaskVersion]
  );

  const commitTaskLabels = useCallback(
    (nextLabels: TaskLabelOption[], version?: number) => {
      taskLabelsRef.current = nextLabels;
      setTaskLabels(nextLabels);
      if (version !== undefined) updateTaskVersion(version);
      onTaskMetadataChange(task.id, {
        ...(version === undefined ? {} : { version }),
        labels: nextLabels.map((label) => label.name),
        labelIds: nextLabels.map((label) => label.id)
      });
    },
    [onTaskMetadataChange, task.id, updateTaskVersion]
  );

  useEffect(() => {
    if (labelOptions === undefined) return;
    setSectionLoading("labels", false);

    const optionsById = new Map(
      [...taskLabelsRef.current, ...labelOptions].map((label) => [label.id, label])
    );
    const nextTaskLabels = (task.labelIds ?? []).flatMap((labelId, index) => {
      const option = optionsById.get(labelId);
      const name = task.labels?.[index];
      return option ?? (name ? [{ id: labelId, name, version: 1 }] : []);
    });
    const catalogIds = new Set(labelOptions.map(({ id }) => id));
    setLabels([...labelOptions, ...nextTaskLabels.filter(({ id }) => !catalogIds.has(id))]);
    savedTaskLabelsRef.current = nextTaskLabels;
    taskLabelsRef.current = nextTaskLabels;
    setTaskLabels(nextTaskLabels);
    if (task.version !== undefined) updateTaskVersion(task.version);
  }, [
    labelOptions,
    setSectionLoading,
    task.labelIds,
    task.labels,
    task.version,
    updateTaskVersion
  ]);

  function expectedTaskVersion(): number {
    return Math.max(taskVersionRef.current, task.version ?? 1);
  }

  const ensureTaskPrepared = useCallback(
    async (intent: TaskPreparationIntent = "write"): Promise<PlannerTask> => {
      const currentTask = taskRef.current;
      const prepare = prepareTaskRef.current;
      if (mode === "mock" || !prepare) return currentTask;
      if (preparationRef.current) return preparationRef.current;
      // Opening a panel only needs a server-acknowledged task; it never synchronizes or queues
      // ahead of local edits. The first server-backed change prepares with `write`.
      const cacheRef = intent === "read" ? readPreparationRef : preparationRef;
      if (cacheRef.current) return cacheRef.current;

      const request = prepare(currentTask, intent)
        .then((preparedTask) => {
          taskVersionRef.current = Math.max(
            taskVersionRef.current,
            preparedTask.version ?? taskVersionRef.current
          );
          return preparedTask;
        })
        .catch((error: unknown) => {
          if (cacheRef.current === request) cacheRef.current = null;
          throw error;
        });
      cacheRef.current = request;
      return request;
    },
    [mode]
  );

  // Try again for a failed reminder or series read. Reconnecting and reopening the details read
  // again through the load effect.
  const retryControllersRef = useRef<Partial<Record<"reminder" | "recurrence", AbortController>>>(
    {}
  );
  useEffect(() => {
    const controllers = retryControllersRef.current;
    return () => {
      controllers.reminder?.abort();
      controllers.recurrence?.abort();
    };
  }, [task.id]);

  const retryRead = useCallback(
    (section: "reminder" | "recurrence") => {
      if (mode !== "live") return;
      retryControllersRef.current[section]?.abort();
      const controller = new AbortController();
      retryControllersRef.current[section] = controller;
      setSectionError(section);
      setSectionLoading(section, true);
      void ensureTaskPrepared("read")
        .then(async () => {
          if (section === "reminder") {
            const payload = await readJson<{ reminder: ReminderPayload | null }>(
              await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
                cache: "no-store",
                signal: controller.signal
              })
            );
            if (!controller.signal.aborted) commitReminder(payload.reminder);
          } else {
            const payload = await readJson<OptionalRecurrencePayload>(
              await fetch(`/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`, {
                cache: "no-store",
                signal: controller.signal
              })
            );
            if (!controller.signal.aborted) commitRecurrence(payload.series, payload.futureDates);
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setSectionError(
            section,
            errorMessage(error, `The ${section} details could not be loaded.`)
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setSectionLoading(section, false);
        });
    },
    [
      commitRecurrence,
      commitReminder,
      ensureTaskPrepared,
      mode,
      setSectionError,
      setSectionLoading,
      task.id
    ]
  );

  async function reconcileAdvancedConflict(
    section: AdvancedSection,
    error: unknown
  ): Promise<string | null> {
    if (!isTaskSystemConflict(error) || mode !== "live") return null;

    let reconciled = false;
    try {
      if (section === "checklist") {
        const payload = await readJson<ChecklistPayload>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist-tasks`, {
            cache: "no-store"
          })
        );
        commitChecklist(payload.items, payload.taskVersion);
      } else if (section === "reminder") {
        const payload = await readJson<{ reminder: ReminderPayload | null }>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
            cache: "no-store"
          })
        );
        commitReminder(payload.reminder);
      } else if (section === "recurrence") {
        const payload = await readJson<OptionalRecurrencePayload>(
          await fetch(`/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`, {
            cache: "no-store"
          })
        );
        commitRecurrence(payload.series, payload.futureDates);
      } else {
        const payload = await readJson<TaskLabelsPayload>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/labels`, {
            cache: "no-store"
          })
        );
        savedTaskLabelsRef.current = payload.labels;
        commitTaskLabels(payload.labels, payload.taskVersion);
      }
      reconciled = true;
    } catch {
      // Keep the structured conflict visible even when the follow-up read is unavailable.
    }

    const fallback =
      taskSystemConflictMessage(error) ??
      "This item changed elsewhere. Review the latest version and try again.";
    return reconciled
      ? fallback.replace("is being loaded", "is now loaded")
      : "This item changed elsewhere. Refresh to load the latest version, then try again.";
  }

  async function handleAdvancedFailure(
    section: AdvancedSection,
    error: unknown,
    fallback: string
  ): Promise<void> {
    setSectionError(
      section,
      (await reconcileAdvancedConflict(section, error)) ?? errorMessage(error, fallback)
    );
  }

  useEffect(() => {
    if (mode === "mock") return;
    if (!online) {
      setErrors((current) => ({ ...current, checklist: undefined }));
      setLoading({ checklist: false, reminder: false, recurrence: false, labels: false });
      return;
    }
    if (checklistSavesLocally && display === "checklist") {
      // The replica holds the checklist, so the card needs no server-acknowledged task.
      setSectionError("checklist");
      setSectionLoading("checklist", false);
      return;
    }
    const controller = new AbortController();
    const request = <T,>(
      section: AdvancedSection,
      url: string,
      apply: (payload: T) => void
    ): Promise<void> =>
      fetch(url, { cache: "no-store", signal: controller.signal })
        .then(readJson<T>)
        .then((payload) => {
          if (!controller.signal.aborted) {
            apply(payload);
            setSectionError(section);
          }
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setSectionError(
              section,
              errorMessage(error, `The ${section} details could not be loaded.`)
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSectionLoading(section, false);
        });

    void ensureTaskPrepared("read")
      .then(() => {
        const checklistRequest = (): Promise<void> =>
          checklistSavesLocally
            ? Promise.resolve(setSectionLoading("checklist", false))
            : request<ChecklistPayload>(
                "checklist",
                `/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist-tasks`,
                (payload) => {
                  commitChecklist(payload.items, payload.taskVersion);
                }
              );
        const reminderRequest = () =>
          request<{ reminder: ReminderPayload | null }>(
            "reminder",
            `/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`,
            ({ reminder: nextReminder }) => commitReminder(nextReminder)
          );
        const recurrenceRequest = () =>
          request<OptionalRecurrencePayload>(
            "recurrence",
            `/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`,
            ({ series, futureDates }) => commitRecurrence(series, futureDates)
          );
        const pendingRequests: Promise<void>[] =
          display === "checklist"
            ? [checklistRequest()]
            : display === "recurrence"
              ? [recurrenceRequest()]
              : [
                  checklistRequest(),
                  reminderRequest(),
                  recurrenceRequest(),
                  ...(labelOptions === undefined
                    ? [
                        request<{ labels: LabelPayload[] }>(
                          "labels",
                          "/api/task-system/labels",
                          (payload) => setLabels(payload.labels)
                        ),
                        request<TaskLabelsPayload>(
                          "labels",
                          `/api/task-system/tasks/${encodeURIComponent(task.id)}/labels`,
                          (payload) => {
                            savedTaskLabelsRef.current = payload.labels;
                            commitTaskLabels(payload.labels, payload.taskVersion);
                          }
                        )
                      ]
                    : [])
                ];
        return Promise.allSettled(pendingRequests);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = errorMessage(error, "The task is still being prepared.");
        setErrors({
          // A checklist the replica holds does not wait for the server.
          checklist: checklistSavesLocally ? undefined : message,
          reminder: message,
          recurrence: message,
          labels: message
        });
        setLoading({ checklist: false, reminder: false, recurrence: false, labels: false });
      });

    return () => controller.abort();
  }, [
    checklistSavesLocally,
    commitChecklist,
    commitRecurrence,
    commitReminder,
    commitTaskLabels,
    display,
    ensureTaskPrepared,
    labelOptions,
    mode,
    online,
    setSectionError,
    setSectionLoading,
    task.id
  ]);

  useEffect(() => {
    // Offline, including an offline shell, there is no server to ask; reminders stay editable.
    if (mode === "mock" || display !== "all" || !online) return;
    const controller = new AbortController();
    void fetch("/api/push-subscriptions", {
      cache: "no-store",
      signal: controller.signal
    })
      .then(readJson<{ available: boolean; subscribed: boolean }>)
      .then((payload) => {
        if (!controller.signal.aborted) {
          setReminderDelivery({
            configured: payload.available,
            available: payload.available && payload.subscribed
          });
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [display, mode, online]);

  /**
   * Saves an add, a reorder or delete of a linked item, or its Undo on this device while the
   * server advertises the kind (`task-commands/checklist.ts`). False sends the command online;
   * a kind that is neither advertised nor reachable throws "needs a connection".
   */
  async function applyChecklistLocally(command: Record<string, unknown>): Promise<boolean> {
    const context = checklistCommandContext;
    if (!context) return false;
    const item =
      typeof command.itemId === "string"
        ? checklistRef.current.find(({ id }) => id === command.itemId)
        : undefined;
    let result: ChecklistCommandResult;
    let undo: ChecklistLocalUndo | null = null;
    if (command.kind === "add_many") {
      result = await addChecklistItemsCommand(context, {
        parentId: task.id,
        titles: (command.items as Array<{ title: string }>).map(({ title }) => title),
        createId: createUuid
      });
    } else if (command.kind === "reorder" && item?.taskId) {
      result = await reorderChecklistItemCommand(context, {
        parentId: task.id,
        childTaskId: item.taskId,
        targetIndex: command.targetIndex as number
      });
    } else if (command.kind === "delete" && item?.taskId) {
      const removal = await removeChecklistItemCommand(context, {
        parentId: task.id,
        childTaskId: item.taskId
      });
      if (removal.route === "outbox") undo = removal.undo;
      result = removal;
    } else if (command.kind === "restore" && localChecklistUndo) {
      // Cancelled on this device while the removal is unsent; otherwise a queued restore.
      result = await undoChecklistRemoveCommand(context, {
        parentId: task.id,
        undo: localChecklistUndo
      });
    } else {
      return false;
    }
    if (result.route !== "outbox") return false;
    const items = result.parent.checklistItems ?? [];
    checklistRef.current = items;
    setChecklist(items);
    setChecklistUndo(null);
    setLocalChecklistUndo(undo);
    onChecklistTaskChange?.({
      ...taskRef.current,
      checklistItems: items,
      checklistProgress: result.parent.checklistProgress ?? null
    });
    return true;
  }

  async function applyChecklist(command: Record<string, unknown>) {
    if (!beginSectionMutation("checklist")) return;
    try {
      if (mode === "live" && (await applyChecklistLocally(command))) return;
      if (mode === "live" && online) await ensureTaskPrepared();
      if (mode === "mock") {
        const kind = command.kind;
        let next = [...checklistRef.current];
        if (kind === "add_many") {
          const newItems = (command.items as Array<{ id: string; title: string }>).map((item) => ({
            ...item,
            taskId: item.id,
            completed: false,
            version: 1
          }));
          next = [...next, ...newItems];
          setChecklistUndo(null);
        } else if (kind === "restore" && checklistUndo) {
          next.splice(checklistUndo.index, 0, {
            ...checklistUndo.item,
            version: checklistUndo.item.version + 1
          });
          setChecklistUndo(null);
        } else {
          const itemId = command.itemId as string;
          if (kind === "delete") {
            const index = next.findIndex((item) => item.id === itemId);
            if (index >= 0) {
              setChecklistUndo({ item: next[index]!, index });
              next = next.filter((item) => item.id !== itemId);
            }
          } else if (kind === "reorder") {
            const index = next.findIndex((item) => item.id === itemId);
            if (index >= 0) {
              const [moving] = next.splice(index, 1);
              next.splice(command.targetIndex as number, 0, {
                ...moving!,
                version: moving!.version + 1
              });
            }
          } else {
            next = next.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    ...(kind === "rename" ? { title: command.title as string } : {}),
                    ...(kind === "set_completed"
                      ? { completed: command.completed as boolean }
                      : {}),
                    version: item.version + 1
                  }
                : item
            );
          }
        }
        commitChecklist(next, expectedTaskVersion() + 1);
        return;
      }

      const payload = await readJson<ChecklistPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist-tasks`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedTaskVersion: expectedTaskVersion(),
            command
          })
        })
      );
      commitChecklist(payload.items, payload.taskVersion);
      setChecklistUndo(payload.undo);
      setLocalChecklistUndo(null);
    } catch (error) {
      await handleAdvancedFailure(
        "checklist",
        error,
        "The checklist could not be changed. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  function addChecklistItems(titles: string[]) {
    return applyChecklist({
      kind: "add_many",
      expectedItemCount: checklist.length,
      idempotencyKey: createUuid(),
      items: titles.map((title) => ({ id: createUuid(), title }))
    });
  }

  async function upgradeLegacyChecklistItems(items: readonly TaskChecklistItem[]) {
    if (!beginSectionMutation("checklist")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        const taskIds = new Map(items.map((item) => [item.id, createUuid()]));
        const next = checklistRef.current.map((item) => {
          const taskId = taskIds.get(item.id);
          return taskId ? { ...item, taskId, version: item.version + 1 } : item;
        });
        commitChecklist(next, expectedTaskVersion() + 1);
        setChecklistUndo(null);
        return;
      }

      const payload = await readJson<ChecklistPayload>(
        await fetch(
          `/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist-tasks/promote`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createUuid(),
              expectedTaskVersion: expectedTaskVersion(),
              expectedLegacyItemCount: items.length,
              items: items.map((item) => ({
                itemId: item.id,
                expectedVersion: item.version,
                taskId: createUuid()
              }))
            })
          }
        )
      );
      commitChecklist(payload.items, payload.taskVersion);
      setChecklistUndo(null);
    } catch (error) {
      await handleAdvancedFailure(
        "checklist",
        error,
        "The checklist items could not be upgraded. Nothing changed."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  function toggleChecklistItem(item: TaskChecklistItem, completed: boolean) {
    const child = item.taskId ? checklistTasks[item.taskId] : undefined;
    if (child && checklistTaskPersistence) {
      return persistLinkedChecklistCompletion(child, item, completed);
    }
    return applyChecklist({
      kind: "set_completed",
      itemId: item.id,
      expectedVersion: item.version,
      idempotencyKey: createUuid(),
      completed
    });
  }

  async function persistLinkedChecklistCompletion(
    child: PlannerTask,
    item: TaskChecklistItem,
    completed: boolean
  ) {
    await checklistTaskPersistence!.toggleComplete(child, completed);
    const nextChild = {
      ...child,
      completed,
      completedAt: completed ? (child.completedAt ?? new Date().toISOString()) : null,
      version: (child.version ?? 0) + 1
    };
    commitChecklistTaskChange(nextChild);
    commitChecklist(
      checklistRef.current.map((candidate) =>
        candidate.id === item.id || candidate.taskId === child.id
          ? { ...candidate, completed, title: nextChild.title }
          : candidate
      ),
      expectedTaskVersion()
    );
  }

  function renameChecklistItem(item: TaskChecklistItem, title: string) {
    return applyChecklist({
      kind: "rename",
      itemId: item.id,
      expectedVersion: item.version,
      idempotencyKey: createUuid(),
      title
    });
  }

  function deleteChecklistItem(item: TaskChecklistItem) {
    return applyChecklist({
      kind: "delete",
      itemId: item.id,
      expectedVersion: item.version,
      idempotencyKey: createUuid()
    });
  }

  function moveChecklistItem(item: TaskChecklistItem, targetIndex: number) {
    return applyChecklist({
      kind: "reorder",
      itemId: item.id,
      expectedVersion: item.version,
      idempotencyKey: createUuid(),
      targetIndex
    });
  }

  async function openChecklistTask(item: TaskChecklistItem) {
    if (!item.taskId || !onOpenTask) return;
    const loadedTask = checklistTasks[item.taskId];
    if (loadedTask) {
      await onOpenTask(loadedTask);
      return;
    }
    if (mode === "mock" || !online) {
      await onOpenTask({
        id: item.taskId,
        parentTaskId: task.id,
        title: item.title,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null,
        completed: item.completed,
        completedAt: null,
        rolloverCount: 0,
        sortKey: task.sortKey,
        version: item.version,
        listId: task.listId ?? null,
        organizationSortKey: task.organizationSortKey ?? task.sortKey,
        dueDate: null,
        dueTime: null,
        checklistProgress: null,
        checklistItems: []
      });
      return;
    }
    const payload = await readJson<{ task: TaskSystemTaskPayload }>(
      await fetch(`/api/task-system/tasks/${encodeURIComponent(item.taskId)}`, {
        cache: "no-store"
      })
    );
    await onOpenTask(taskSystemTaskToPlannerTask(payload.task));
  }

  function commitChecklistTaskChange(nextTask: PlannerTask) {
    setChecklistTasks((current) => ({ ...current, [nextTask.id]: nextTask }));
    onChecklistTaskChange?.(nextTask);
    if (mode === "live") {
      window.dispatchEvent(
        new CustomEvent("uredan:task-system-changed", {
          detail: { taskId: nextTask.id }
        })
      );
    }
  }

  async function convertChecklistItem(item: TaskChecklistItem) {
    if (!onTaskCreated || !beginSectionMutation("checklist")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        const createdTask: PlannerTask = {
          id: createUuid(),
          title: item.title,
          priority: "none",
          plannedDate: task.plannedDate,
          backlogWeekStart: task.backlogWeekStart,
          completed: false,
          completedAt: null,
          rolloverCount: 0,
          sortKey: task.sortKey,
          version: 1,
          listId: task.listId ?? null,
          organizationSortKey: task.organizationSortKey ?? task.sortKey,
          dueDate: null,
          dueTime: null,
          checklistProgress: null,
          checklistItems: []
        };
        commitChecklist(
          checklistRef.current.filter(({ id }) => id !== item.id),
          expectedTaskVersion() + 1
        );
        await onTaskCreated(createdTask);
        return;
      }

      const createdTaskId = createUuid();
      const payload = await readJson<ChecklistPayload & { createdTaskId: string }>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createUuid(),
            expectedTaskVersion: expectedTaskVersion(),
            itemId: item.id,
            expectedItemVersion: item.version,
            createdTaskId
          })
        })
      );
      commitChecklist(payload.items, payload.taskVersion);
      setChecklistUndo(null);
      window.dispatchEvent(
        new CustomEvent("uredan:task-system-changed", {
          detail: { createdTaskId: payload.createdTaskId }
        })
      );
      try {
        const createdPayload = await readJson<{ task: TaskSystemTaskPayload }>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(payload.createdTaskId)}`, {
            cache: "no-store"
          })
        );
        await onTaskCreated(taskSystemTaskToPlannerTask(createdPayload.task));
      } catch {
        // The conversion is already authoritative; background projection refresh will load it.
      }
    } catch (error) {
      await handleAdvancedFailure(
        "checklist",
        error,
        "The checklist item could not be converted. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function copyChecklist(items: readonly TaskChecklistItem[]) {
    await navigator.clipboard.writeText(checklistItemsAsMarkdown(items));
  }

  function restoreChecklistItem() {
    if (localChecklistUndo) {
      // Saved on this device when the restore kind is advertised; otherwise the online restore
      // puts the item back at the index its former neighbours give now.
      return applyChecklist({
        kind: "restore",
        expectedItemCount: checklist.length,
        idempotencyKey: createUuid(),
        undo: {
          item: localChecklistUndo.item,
          index: checklistAnchorIndex(checklistRef.current, localChecklistUndo.anchor)
        }
      });
    }
    if (!checklistUndo) return;
    return applyChecklist({
      kind: "restore",
      expectedItemCount: checklist.length,
      idempotencyKey: createUuid(),
      undo: checklistUndo
    });
  }

  function effectiveReminderSchedule(schedule: TaskReminderScheduleInput) {
    if (schedule.kind === "exact") {
      return { localDate: schedule.localDate, localTime: schedule.localTime };
    }
    const anchor =
      schedule.kind === "relative_to_due"
        ? task.dueDate && task.dueTime
          ? { date: task.dueDate, time: task.dueTime, minutes: schedule.minutesBeforeDue }
          : null
        : task.plannedDate && task.plannedStartMinutes != null
          ? {
              date: task.plannedDate,
              time: `${String(Math.floor(task.plannedStartMinutes / 60)).padStart(2, "0")}:${String(task.plannedStartMinutes % 60).padStart(2, "0")}`,
              minutes: schedule.minutesBeforeStart
            }
          : null;
    if (!anchor) {
      throw new Error("Add a due time or schedule the planned task before setting this reminder.");
    }
    const [year, month, day] = anchor.date.split("-").map(Number);
    const [hour, minute] = anchor.time.split(":").map(Number);
    const adjusted = new Date(Date.UTC(year!, month! - 1, day!, hour!, minute! - anchor.minutes));
    return {
      localDate: adjusted.toISOString().slice(0, 10),
      localTime: adjusted.toISOString().slice(11, 16)
    };
  }

  async function setTaskReminder(schedule: TaskReminderScheduleInput) {
    if (!beginSectionMutation("reminder")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      const { localDate, localTime } = effectiveReminderSchedule(schedule);
      if (mode === "mock") {
        const nextReminder: ReminderPayload = {
          id: reminder?.id ?? createUuid(),
          taskId: task.id,
          version: (reminder?.version ?? 0) + 1,
          localDate,
          localTime,
          timezone: timeZone,
          schedule:
            schedule.kind === "exact"
              ? { kind: "exact" }
              : schedule.kind === "relative_to_due"
                ? {
                    kind: "relative_to_due",
                    minutesBeforeDue: schedule.minutesBeforeDue
                  }
                : {
                    kind: "relative_to_planned_start",
                    minutesBeforeStart: schedule.minutesBeforeStart
                  },
          resolved: { instant: `${localDate}T${localTime}:00.000Z`, resolution: "exact" },
          status: "scheduled",
          deliveryKey: createUuid(),
          deliveredAt: null,
          suspensionReason: null,
          cancellationReason: null
        };
        commitReminder(nextReminder);
        if (recurrence?.currentOccurrence) {
          const nextRecurrence = {
            ...recurrence,
            version: recurrence.version + 1,
            template: {
              ...recurrence.template,
              reminder: recurrenceReminder(nextReminder, recurrence.currentOccurrence.anchorDate)
            }
          };
          commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
        }
        setReminderUndo(null);
        return;
      }
      const payload = await readJson<ReminderMutationPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createUuid(),
            reminderId: reminder?.id ?? createUuid(),
            expectedVersion: reminder?.version ?? null,
            schedule
          })
        })
      );
      commitReminder(payload.reminder, payload.taskVersion);
      await refreshRecurrence();
      setReminderUndo(null);
    } catch (error) {
      await handleAdvancedFailure("reminder", error, "The reminder could not be saved. Try again.");
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function removeTaskReminder(value: TaskReminderValue) {
    if (!beginSectionMutation("reminder")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      const existing = reminder;
      if (mode === "mock") {
        if (existing) {
          setReminderUndo(existing);
          commitReminder({ ...existing, version: existing.version + 1, status: "cancelled" });
          if (recurrence?.currentOccurrence) {
            const nextRecurrence = {
              ...recurrence,
              version: recurrence.version + 1,
              template: { ...recurrence.template, reminder: null }
            };
            commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
          }
        }
        return;
      }
      const payload = await readJson<ReminderMutationPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createUuid(),
            reminderId: value.id,
            expectedVersion: value.version,
            reason: "reminder_removed"
          })
        })
      );
      if (existing) setReminderUndo(existing);
      commitReminder(payload.reminder, payload.taskVersion);
      await refreshRecurrence();
    } catch (error) {
      await handleAdvancedFailure(
        "reminder",
        error,
        "The reminder could not be removed. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function undoReminderRemoval() {
    if (!reminderUndo) return;
    const removed = reminderUndo;
    await setTaskReminder(
      removed.schedule.kind !== "exact"
        ? removed.schedule
        : {
            kind: "exact",
            localDate: removed.localDate,
            localTime: removed.localTime
          }
    );
  }

  async function snoozeTaskReminder(
    value: TaskReminderValue,
    localDate: string,
    localTime: string
  ) {
    if (!beginSectionMutation("reminder")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        commitReminder({
          ...(reminder as ReminderPayload),
          version: value.version + 1,
          localDate,
          localTime,
          schedule: { kind: "exact" },
          resolved: {
            instant: `${localDate}T${localTime}:00.000Z`,
            resolution: "exact"
          },
          status: "scheduled",
          deliveryKey: createUuid(),
          deliveredAt: null,
          cancellationReason: null
        });
        return;
      }
      const payload = await readJson<ReminderMutationPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "snooze",
            idempotencyKey: createUuid(),
            reminderId: value.id,
            expectedVersion: value.version,
            localDate,
            localTime
          })
        })
      );
      commitReminder(payload.reminder, payload.taskVersion);
    } catch (error) {
      await handleAdvancedFailure(
        "reminder",
        error,
        "The reminder could not be snoozed. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function dismissTaskReminder(value: TaskReminderValue) {
    if (!beginSectionMutation("reminder")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        commitReminder({
          ...(reminder as ReminderPayload),
          version: value.version + 1,
          status: "cancelled",
          deliveryKey: createUuid(),
          deliveredAt: null,
          cancellationReason: "reminder_dismissed"
        });
        return;
      }
      const payload = await readJson<ReminderMutationPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/reminder`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "dismiss",
            idempotencyKey: createUuid(),
            reminderId: value.id,
            expectedVersion: value.version
          })
        })
      );
      commitReminder(payload.reminder, payload.taskVersion);
    } catch (error) {
      await handleAdvancedFailure(
        "reminder",
        error,
        "The reminder could not be dismissed. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  function recurrenceAnchor(anchorKind: "planned_date" | "due_date"): string {
    return anchorKind === "due_date" && task.dueDate ? task.dueDate : (task.plannedDate ?? today);
  }

  function currentRecurrenceTemplate(
    anchorDate: string,
    anchorKind: "planned_date" | "due_date"
  ): RecurrenceTemplate {
    return {
      title: task.title,
      notes: task.notes ?? null,
      plannedMinutes: task.plannedMinutes ?? null,
      plannedStartMinutes:
        anchorKind === "planned_date" ? (task.plannedStartMinutes ?? null) : null,
      priority: task.priority,
      organization: task.listId ? { kind: "list", listId: task.listId } : { kind: "braindump" },
      labelIds: taskLabelsRef.current.map((label) => label.id),
      checklistTitles: checklistRef.current.map((item) => item.title),
      reminder: recurrenceReminder(reminder, anchorDate)
    };
  }

  async function saveRecurrence(anchorKind: "planned_date" | "due_date", rule: TaskRecurrenceRule) {
    const anchorDate = recurrenceAnchor(anchorKind);
    if (!beginSectionMutation("recurrence")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        const nextRecurrence: RecurrenceSeries = {
          id: recurrence?.id ?? createUuid(),
          version: (recurrence?.version ?? 0) + 1,
          status: recurrence?.status === "paused" ? "paused" : "active",
          timezone: timeZone,
          anchorKind,
          rule,
          template: currentRecurrenceTemplate(anchorDate, anchorKind),
          currentOccurrence: recurrence?.currentOccurrence ?? {
            id: task.id,
            sequence: 1,
            anchorDate
          }
        };
        commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
        return;
      }

      if (recurrence && recurrence.status !== "stopped") {
        const payload = await readJson<RecurrencePayload>(
          await fetch(`/api/task-system/recurrence/${encodeURIComponent(recurrence.id)}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              command: {
                kind: "update_rule",
                expectedVersion: recurrence.version,
                idempotencyKey: createUuid(),
                rule
              }
            })
          })
        );
        commitRecurrence(payload.series, payload.futureDates, payload.taskVersions?.[task.id]);
        setRecurrenceUndo(null);
        return;
      }

      const payload = await readJson<RecurrencePayload>(
        await fetch("/api/task-system/recurrence", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createUuid(),
            seriesId: createUuid(),
            taskId: task.id,
            anchorDate,
            anchorKind,
            rule,
            template: currentRecurrenceTemplate(anchorDate, anchorKind)
          })
        })
      );
      commitRecurrence(payload.series, payload.futureDates, payload.taskVersions?.[task.id]);
      setRecurrenceUndo(null);
    } catch (error) {
      await handleAdvancedFailure(
        "recurrence",
        error,
        "The repeat schedule could not be saved. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function updateRecurrenceDefaults(value: TaskRecurrenceValue, scope: "future" | "all") {
    if (!recurrence || recurrence.id !== value.id || recurrence.status === "stopped") return;
    if (!beginSectionMutation("recurrence")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      const template = currentRecurrenceTemplate(
        recurrence.currentOccurrence?.anchorDate ?? recurrenceAnchor(recurrence.anchorKind),
        recurrence.anchorKind
      );
      if (mode === "mock") {
        const nextRecurrence: RecurrenceSeries = {
          ...recurrence,
          template,
          version: recurrence.version + 1
        };
        commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
        setRecurrenceUndo(null);
        return;
      }
      const payload = await readJson<RecurrencePayload>(
        await fetch(`/api/task-system/recurrence/${encodeURIComponent(recurrence.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            command: {
              kind: "update_template",
              expectedVersion: recurrence.version,
              idempotencyKey: createUuid(),
              template,
              scope,
              expectedOccurrenceVersion: scope === "all" ? expectedTaskVersion() : null
            }
          })
        })
      );
      commitRecurrence(payload.series, payload.futureDates, payload.taskVersions?.[task.id]);
      setRecurrenceUndo(null);
    } catch (error) {
      await handleAdvancedFailure(
        "recurrence",
        error,
        scope === "all"
          ? "The current task and future defaults could not be updated. Try again."
          : "Future task defaults could not be updated. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function applyRecurrenceAction(
    value: TaskRecurrenceValue,
    kind: "skip" | "pause" | "resume" | "stop"
  ) {
    if (!beginSectionMutation("recurrence")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      const before = recurrence;
      if (!before || before.id !== value.id) {
        throw new Error("The repeat schedule changed. Refresh and try again.");
      }
      if (mode === "mock") {
        if (kind === "skip") {
          const nextOccurrenceId = createUuid();
          const nextAnchorDate = mockRecurrenceFutureDates(before, today)[0] ?? null;
          const nextRecurrence: RecurrenceSeries = {
            ...before,
            version: before.version + 1,
            status: nextAnchorDate ? "active" : "stopped",
            currentOccurrence:
              before.currentOccurrence && nextAnchorDate
                ? {
                    ...before.currentOccurrence,
                    id: nextOccurrenceId,
                    sequence: before.currentOccurrence.sequence + 1,
                    anchorDate: nextAnchorDate
                  }
                : null
          };
          commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
          setRecurrenceUndo({ kind, before });
          window.dispatchEvent(new CustomEvent("uredan:task-system-changed"));
          return;
        }
        const nextRecurrence: RecurrenceSeries = {
          ...before,
          version: before.version + 1,
          status: kind === "pause" ? "paused" : kind === "resume" ? "active" : "stopped",
          currentOccurrence: kind === "stop" ? null : before.currentOccurrence
        };
        commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
        setRecurrenceUndo(kind === "resume" ? null : { kind, before });
        return;
      }
      if (kind === "skip" && !value.currentOccurrenceId) {
        throw new Error("The current recurring occurrence is unavailable. Refresh and try again.");
      }
      const payload = await readJson<RecurrencePayload>(
        await fetch(`/api/task-system/recurrence/${encodeURIComponent(value.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            command: {
              kind,
              expectedVersion: value.version,
              idempotencyKey: createUuid(),
              ...(kind === "skip"
                ? {
                    occurrenceId: value.currentOccurrenceId,
                    nextOccurrenceId: createUuid()
                  }
                : {})
            }
          })
        })
      );
      commitRecurrence(payload.series, payload.futureDates, payload.taskVersions?.[task.id]);
      setRecurrenceUndo(kind === "resume" ? null : { kind, before });
      if (kind === "skip") {
        window.dispatchEvent(new CustomEvent("uredan:task-system-changed"));
      }
    } catch (error) {
      const pastTense = {
        skip: "skipped",
        pause: "paused",
        resume: "resumed",
        stop: "stopped"
      }[kind];
      await handleAdvancedFailure(
        "recurrence",
        error,
        `The repeat schedule could not be ${pastTense}. Try again.`
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function undoRecurrenceAction() {
    if (!recurrenceUndo || !recurrence) return;
    const undo = recurrenceUndo;
    const previousOccurrence = undo.before.currentOccurrence;
    if ((undo.kind === "stop" || undo.kind === "skip") && !previousOccurrence) {
      setSectionError("recurrence", "The previous occurrence is unavailable to restore.");
      return;
    }
    if (!beginSectionMutation("recurrence")) return;
    try {
      if (mode === "live") await ensureTaskPrepared();
      if (mode === "mock") {
        const nextRecurrence: RecurrenceSeries = {
          ...undo.before,
          version: recurrence.version + 1
        };
        commitRecurrence(nextRecurrence, mockRecurrenceFutureDates(nextRecurrence, today));
        setRecurrenceUndo(null);
        if (undo.kind === "skip") {
          window.dispatchEvent(new CustomEvent("uredan:task-system-changed"));
        }
        return;
      }
      const command =
        undo.kind === "pause"
          ? {
              kind: "resume" as const,
              expectedVersion: recurrence.version,
              idempotencyKey: createUuid()
            }
          : undo.kind === "stop"
            ? {
                kind: "undo_stop" as const,
                expectedVersion: recurrence.version,
                idempotencyKey: createUuid(),
                occurrence: previousOccurrence!
              }
            : {
                kind: "undo_skip" as const,
                expectedVersion: recurrence.version,
                idempotencyKey: createUuid(),
                previousOccurrence: previousOccurrence!,
                generatedOccurrenceId: recurrence.currentOccurrence?.id ?? null
              };
      const payload = await readJson<RecurrencePayload>(
        await fetch(`/api/task-system/recurrence/${encodeURIComponent(recurrence.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command })
        })
      );
      commitRecurrence(payload.series, payload.futureDates, payload.taskVersions?.[task.id]);
      setRecurrenceUndo(null);
      if (undo.kind === "skip") {
        window.dispatchEvent(new CustomEvent("uredan:task-system-changed"));
      }
    } catch (error) {
      await handleAdvancedFailure(
        "recurrence",
        error,
        "The recurrence change could not be undone. Try again."
      );
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  async function assignTaskLabels(nextLabelIds: string[], additionalLabel?: TaskLabelOption) {
    const revision = labelMutationRevisionRef.current + 1;
    labelMutationRevisionRef.current = revision;
    const previousAssignedLabels = taskLabelsRef.current;
    const labelsById = new Map(
      [...labels, ...previousAssignedLabels, ...(additionalLabel ? [additionalLabel] : [])].map(
        (label) => [label.id, label] as const
      )
    );
    const previousIds = new Set(previousAssignedLabels.map(({ id }) => id));
    const nextIds = new Set(nextLabelIds);
    const changedLabelId = [...new Set([...previousIds, ...nextIds])].find(
      (labelId) => previousIds.has(labelId) !== nextIds.has(labelId)
    );
    const changedScopeListId = changedLabelId
      ? (labelsById.get(changedLabelId)?.listId ?? null)
      : undefined;
    const optimisticLabels = nextLabelIds.flatMap((labelId) => {
      const label = labelsById.get(labelId);
      return label ? [label] : [];
    });
    setSectionError("labels");
    commitTaskLabels(optimisticLabels);
    try {
      const payload = await enqueueLabelMutationRef.current([`task:${task.id}`], async () => {
        const version = expectedTaskVersion();
        if (onSetLabels) {
          const saved = await onSetLabels(taskRef.current, optimisticLabels, changedScopeListId);
          return {
            taskId: saved.id,
            taskVersion: saved.version ?? version,
            labels: optimisticLabels
          };
        }
        if (mode === "mock") {
          return {
            taskId: task.id,
            taskVersion: version + 1,
            labels: optimisticLabels
          };
        }
        await ensureTaskPrepared();
        const scopedListId = changedScopeListId ?? undefined;
        const listLabelIds = scopedListId
          ? nextLabelIds.filter((labelId) => labelsById.get(labelId)?.listId === scopedListId)
          : [];
        const globalLabelIds = nextLabelIds.filter((labelId) => !labelsById.get(labelId)?.listId);
        const scopedChanged = scopedListId !== undefined;
        const payload = await readJson<TaskLabelsPayload>(
          await fetch(
            scopedChanged
              ? `/api/task-system/tasks/${encodeURIComponent(task.id)}/list-labels`
              : `/api/task-system/tasks/${encodeURIComponent(task.id)}/labels`,
            {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                idempotencyKey: createUuid(),
                expectedTaskVersion: expectedTaskVersion(),
                ...(scopedChanged
                  ? { listId: scopedListId, labelIds: listLabelIds }
                  : { labelIds: globalLabelIds })
              })
            }
          )
        );
        const authoritativeById = new Map(
          [...optimisticLabels, ...payload.labels].map((label) => [label.id, label] as const)
        );
        return {
          ...payload,
          labels: nextLabelIds.flatMap((labelId) => {
            const label = authoritativeById.get(labelId);
            return label ? [label] : [];
          })
        };
      });
      savedTaskLabelsRef.current = payload.labels;
      if (labelMutationRevisionRef.current === revision) {
        commitTaskLabels(payload.labels, payload.taskVersion);
      } else {
        updateTaskVersion(payload.taskVersion);
        onTaskMetadataChange(task.id, { version: payload.taskVersion });
      }
    } catch (error) {
      if (labelMutationRevisionRef.current === revision) {
        commitTaskLabels(savedTaskLabelsRef.current, expectedTaskVersion());
        await handleAdvancedFailure("labels", error, "Labels could not be applied. Try again.");
        throw error;
      }
    }
  }

  function toggleTaskLabel(label: TaskLabelOption, selected: boolean) {
    const ids = new Set(taskLabelsRef.current.map((current) => current.id));
    if (selected) ids.add(label.id);
    else ids.delete(label.id);
    return assignTaskLabels([...ids]);
  }

  /**
   * Saves a new label on this device, as the Tasks sidebar's **Create** does, or returns null where
   * the create keeps its online request. The label is applied next through `onSetLabels`, which
   * saves the assignment on the device too; the sync holds it behind the queued create
   * (`referencedEntityKeys`). A List label is saved here only while its assignment saves on the
   * device as well, so an online assignment never names a label the server does not have yet.
   */
  async function createLabelOnDevice(
    name: string,
    colorToken: TaskLabelColorToken,
    listId: string | null
  ): Promise<LabelPayload | null> {
    if (mode !== "live" || !labelCreateSavesOnDevice || !checklistCommandContext) return null;
    if (
      listId !== null &&
      !listLabelsOutbox(checklistCommandContext.replica, online, {
        taskId: task.id,
        listId,
        labelIds: []
      })
    ) {
      return null;
    }
    const id = createUuid();
    const result = await createLabelCommand(checklistCommandContext, {
      id,
      listId,
      name,
      icon: null,
      colorToken
    });
    if (result.route === "online") return null;
    projectedLabels.show(result.labels);
    const saved = result.labels.find((label) => label.id === id);
    return {
      id,
      name: saved?.name ?? name,
      normalizedName: saved?.normalizedName ?? name.trim().toLocaleLowerCase(),
      colorToken,
      listId,
      archived: false,
      version: saved?.version ?? 1
    };
  }

  async function createAndApplyLabel(
    name: string,
    colorToken: TaskLabelColorToken,
    listId: string | null
  ) {
    if (!beginSectionMutation("labels")) return;
    const previousLabels = taskLabelsRef.current;
    try {
      const savedOnDevice = await createLabelOnDevice(name, colorToken, listId);
      if (!savedOnDevice && mode === "live" && !online) {
        throw new TaskCommandNeedsConnectionError("label-create");
      }
      if (!savedOnDevice && mode === "live") await ensureTaskPrepared();
      const newLabel: LabelPayload =
        savedOnDevice ??
        (mode === "mock"
          ? {
              id: createUuid(),
              name,
              normalizedName: name.trim().toLocaleLowerCase(),
              colorToken,
              listId,
              archived: false,
              version: 1
            }
          : (
              await readJson<{ label: LabelPayload }>(
                await fetch(
                  listId
                    ? `/api/task-system/lists/${encodeURIComponent(listId)}/labels`
                    : "/api/task-system/labels",
                  {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      command: {
                        kind: "create",
                        expectedCount: labels.filter((label) => (label.listId ?? null) === listId)
                          .length,
                        idempotencyKey: createUuid(),
                        id: createUuid(),
                        name,
                        colorToken
                      }
                    })
                  }
                )
              )
            ).label);
      setLabels((current) => [...current, newLabel]);
      await assignTaskLabels([...previousLabels.map(({ id }) => id), newLabel.id], newLabel);
      // A label saved on the device reaches the other views through the replica, not a re-read.
      if (mode === "live" && !savedOnDevice) {
        window.dispatchEvent(new CustomEvent("uredan:task-system-changed"));
      }
    } catch (error) {
      // A conflict still reloads the task's labels. The picker shows only a deliberate reason, and
      // keeps the name to edit; anything else gets the general message.
      await reconcileAdvancedConflict("labels", error);
      setSectionError("labels", labelCreateFailureMessage(error));
      throw error;
    } finally {
      finishSectionMutation();
    }
  }

  const visibleReminder =
    reminder?.status === "cancelled" &&
    reminder.cancellationReason !== "expired" &&
    reminder.cancellationReason !== "reminder_dismissed"
      ? null
      : reminder;
  const recurrenceControlValue = recurrenceValue(recurrence);
  const reminderSummary = mode === "live" && serverReadFor.reminder !== task.id;
  const recurrenceSummary = mode === "live" && serverReadFor.recurrence !== task.id;
  const reminderKey = useSummaryKey(
    reminderSummary,
    `${visibleReminder?.id ?? "none"}:${visibleReminder?.version ?? 0}`
  );
  const recurrenceKey = useSummaryKey(
    recurrenceSummary,
    `${recurrenceControlValue?.id ?? "none"}:${recurrenceControlValue?.version ?? 0}`
  );
  const recurrenceControl = (
    <TaskRecurrenceControl
      key={`recurrence:${recurrenceKey}`}
      recurrence={recurrenceControlValue}
      previewStatus={recurrenceSummary ? (task.recurrenceStatus ?? null) : undefined}
      onRetry={() => retryRead("recurrence")}
      defaultAnchorKind={task.dueDate ? "due_date" : "planned_date"}
      dueAnchorAvailable={Boolean(task.dueDate)}
      loading={loading.recurrence}
      pending={pending === "recurrence"}
      readOnly={readOnly}
      offline={!online}
      error={errors.recurrence}
      initiallyEditing={recurrenceInitiallyEditing}
      escapeClosesEditor={display !== "recurrence"}
      onSave={saveRecurrence}
      onSkip={(value) => applyRecurrenceAction(value, "skip")}
      onPause={(value) => applyRecurrenceAction(value, "pause")}
      onResume={(value) => applyRecurrenceAction(value, "resume")}
      onStop={(value) => applyRecurrenceAction(value, "stop")}
      onUpdateDefaults={updateRecurrenceDefaults}
      undoLabel={
        recurrenceUndo
          ? recurrenceUndo.kind === "skip"
            ? "Skipped this occurrence."
            : recurrenceUndo.kind === "pause"
              ? "Paused this series."
              : "Stopped repeating."
          : null
      }
      onUndo={undoRecurrenceAction}
    />
  );

  if (display === "recurrence") {
    return <div data-task-recurrence-card-editor>{recurrenceControl}</div>;
  }

  const checklistControl = task.parentTaskId ? null : (
    <TaskChecklist
      items={checklist}
      loading={loading.checklist}
      pending={pending === "checklist"}
      readOnly={readOnly}
      offline={!online}
      savesOffline={checklistSavesLocally}
      error={errors.checklist}
      undoLabel={localChecklistUndo?.item.title ?? checklistUndo?.item.title}
      // Only an Undo of a change saved on this device restores there; any other needs the server.
      undoNeedsConnection={localChecklistUndo === null}
      onAdd={addChecklistItems}
      onToggle={toggleChecklistItem}
      onRename={renameChecklistItem}
      onDelete={deleteChecklistItem}
      onMove={moveChecklistItem}
      onOpenTask={onOpenTask ? openChecklistTask : undefined}
      onConvert={onTaskCreated ? convertChecklistItem : undefined}
      onUpgradeLegacy={upgradeLegacyChecklistItems}
      onCopy={copyChecklist}
      onUndo={restoreChecklistItem}
      renderItem={(item, { disabled, reorderControl, actionsControl }) => {
        if (!item.taskId) return null;
        const checklistTask = checklistTasks[item.taskId];
        const loadError = checklistTaskErrors[item.taskId];
        if (!checklistTask) {
          const loadingTask: PlannerTask = {
            id: item.taskId,
            parentTaskId: task.id,
            title: item.title,
            priority: "none",
            plannedDate: null,
            backlogWeekStart: null,
            completed: item.completed,
            completedAt: item.completed ? new Date().toISOString() : null,
            rolloverCount: 0,
            sortKey: task.sortKey,
            version: item.version,
            listId: task.listId ?? null,
            organizationSortKey: task.organizationSortKey ?? task.sortKey,
            dueDate: null,
            dueTime: null,
            checklistProgress: null,
            checklistItems: []
          };
          return (
            <div
              role={loadError ? undefined : "status"}
              aria-label={loadError ? undefined : `Loading task details for ${item.title}`}
              className="space-y-1"
            >
              <TaskCard
                task={{
                  ...loadingTask,
                  ...taskListIdentityProps(list)
                }}
                readOnly
                className="border-border bg-card shadow-none"
                planningControl={
                  <div className="flex items-center gap-0.5">
                    {reorderControl}
                    {actionsControl}
                  </div>
                }
              />
              {loadError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <InlineError>{loadError}</InlineError>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setChecklistTaskLoadRevision((current) => current + 1)}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
            </div>
          );
        }
        return (
          <ChecklistTaskCard
            task={checklistTask}
            today={today}
            currentMinutes={currentMinutes}
            mode={mode}
            readOnly={disabled}
            online={online}
            aiSuggestionsEnabled={aiSuggestionsEnabled}
            list={list}
            planningOptions={planningOptions}
            dueOptions={dueOptions}
            labelOptions={labels}
            reorderControl={reorderControl}
            actionsControl={actionsControl}
            persistence={checklistTaskPersistence}
            onToggleComplete={async (completed) => {
              await toggleChecklistItem(item, completed);
            }}
            onOpenTask={onOpenTask}
            onTaskChange={commitChecklistTaskChange}
          />
        );
      }}
    />
  );

  if (display === "checklist") {
    return <div data-task-checklist-card-editor>{checklistControl}</div>;
  }

  return (
    <div className="space-y-5 border-t border-border pt-5">
      {checklistControl}
      <div className="space-y-2">
        <span className="block text-sm font-medium">Labels</span>
        <TaskLabelPickerPopover
          trigger="field"
          taskTitle={task.title}
          labels={labels}
          list={list}
          selectedIds={taskLabels.map((label) => label.id)}
          loading={loading.labels}
          pending={false}
          readOnly={readOnly}
          offline={!online && !onSetLabels}
          listLabelsOffline={listLabelsNeedConnection ? listLabelsNeedConnection(task) : !online}
          error={errors.labels}
          allowCreate={online || labelCreateSavesOnDevice}
          onSuggest={onSuggestLabels}
          onToggle={toggleTaskLabel}
          onCreate={createAndApplyLabel}
        />
      </div>
      {task.parentTaskId ? null : recurrenceControl}
      <TaskReminderControl
        key={`reminder:${reminderKey}`}
        reminder={visibleReminder}
        preview={reminderSummary ? (task.reminder ?? null) : undefined}
        onRetry={() => retryRead("reminder")}
        defaultDate={task.dueDate ?? task.plannedDate ?? today}
        defaultTime={
          task.dueTime ??
          (task.plannedStartMinutes != null
            ? `${String(Math.floor(task.plannedStartMinutes / 60)).padStart(2, "0")}:${String(task.plannedStartMinutes % 60).padStart(2, "0")}`
            : undefined)
        }
        dueDate={task.dueDate}
        dueTime={task.dueTime ?? null}
        plannedDate={task.plannedDate}
        plannedStartMinutes={task.plannedStartMinutes ?? null}
        savedTimeZone={timeZone}
        loading={loading.reminder}
        pending={pending === "reminder"}
        readOnly={readOnly}
        offline={!online}
        deliveryConfigured={reminderDelivery.configured}
        deliveryAvailable={reminderDelivery.available}
        error={errors.reminder}
        undoAvailable={Boolean(reminderUndo)}
        onSet={setTaskReminder}
        onRemove={removeTaskReminder}
        onSnooze={snoozeTaskReminder}
        onDismiss={dismissTaskReminder}
        onUndo={undoReminderRemoval}
      />
    </div>
  );
}

export { TaskAdvancedProperties };
