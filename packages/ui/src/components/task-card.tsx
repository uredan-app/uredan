"use client";

import {
  BellIcon,
  CalendarClockIcon,
  CheckIcon,
  ImageIcon,
  InboxIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  Repeat2Icon,
  RotateCcwIcon,
  XIcon
} from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import { AiProgressIndicator } from "./ai-progress-indicator";
import { Button } from "./button";
import { MarkdownContent } from "./markdown-content";
import {
  LabelColorIcon,
  type TaskLabelColorToken,
  type TaskLabelIconName
} from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import {
  TaskSourceIndicator,
  taskSourceFromOrigin,
  type TaskOrigin
} from "./task-source-indicator";
import { formatPlannedDuration, TaskPriorityIndicator } from "./task-property-controls";
import { TaskStatusIndicator, type TaskStatusOption } from "./task-status-picker";
import { TaskWorkSessions, type TaskWorkSessionSummary } from "./task-work-sessions";

const taskCardSurfaceClassName =
  "group relative flex min-h-0 max-w-full flex-col overflow-x-clip rounded-lg border border-transparent bg-card px-2 py-0 text-card-foreground shadow-sm transition-[border-color,background-color,box-shadow,opacity] hover:border-border-strong hover:shadow-md motion-reduce:transition-none";
const taskCardNotesClassName =
  "mt-0.5 line-clamp-2 w-full min-w-0 whitespace-normal break-words text-xs leading-4 text-muted-foreground";
const taskCardUnsetControlClassName =
  "uredan-task-card-unset-control transition-opacity motion-reduce:transition-none";
const taskCardDetailsExcludedSelector =
  'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"]), [data-no-task-card-details]';

export type TaskPriority = "none" | "low" | "medium" | "high";

export type TaskCompletionOrigin = Readonly<{
  x: number;
  y: number;
}>;

export type TaskCardTask = {
  id: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  plannedStartMinutes?: number | null;
  plannedStartPassed?: boolean;
  plannedDateLabel?: string | null;
  /**
   * Marks a task that has no planned day and no weekly Backlog week, so a
   * surface that mixes placements can show its Braindump origin above the
   * title. Braindump's own projections leave this unset.
   */
  inBraindump?: boolean;
  priority: TaskPriority;
  completed: boolean;
  rolloverCount: number;
  listName?: string | null;
  listIcon?: TaskListIconName | null;
  listColorToken?: TaskListColorToken | null;
  listCustomIconUrl?: string | null;
  dueLabel?: string | null;
  dueState?: "overdue" | "today" | "upcoming" | null;
  checklistProgress?: { completed: number; total: number } | null;
  checklistPlannedMinutes?: number | null;
  labels?: string[];
  labelColorTokens?: TaskLabelColorToken[];
  labelIcons?: Array<TaskLabelIconName | null>;
  labelCustomIconUrls?: Array<string | null>;
  recurrenceStatus?: "active" | "paused" | null;
  reminderLabel?: string | null;
  reminderStatus?: "scheduled" | "suspended" | null;
  reminderTimeZone?: string | null;
  attachmentPreview?: {
    id: string;
    filename: string;
    contentType: string;
    thumbnailDataUrl?: string | null;
  } | null;
  origin?: TaskOrigin | null;
  status?: TaskStatusOption | null;
  workSessions?: TaskWorkSessionSummary[];
};

export type PlannedRepeatPreview = {
  key: string;
  sourceTaskId: string;
  date: string;
  dateLabel: string;
  title: string;
  notes?: string | null;
  plannedMinutes?: number | null;
  priority: TaskCardTask["priority"];
  listName?: string | null;
  listIcon?: TaskListIconName | null;
  listColorToken?: TaskListColorToken | null;
  listCustomIconUrl?: string | null;
  labels?: Array<{
    name: string;
    colorToken: TaskLabelColorToken;
    icon?: TaskLabelIconName | null;
    customIconUrl?: string | null;
  }>;
  checklistTotal?: number;
  reminderLabel?: string | null;
  reminderTimeZone?: string | null;
};

export type TaskCardProps = {
  task: TaskCardTask;
  onToggle?: (task: TaskCardTask, origin: TaskCompletionOrigin) => void | Promise<void>;
  onEdit?: (task: TaskCardTask, event: React.MouseEvent<HTMLElement>) => void;
  onAttachmentThumbnailGenerated?: (attachmentId: string, dataUrl: string) => void;
  keyboardShortcuts?: string;
  durationControl?: React.ReactNode;
  /**
   * Keeps the duration control in the leading timing row while the server
   * estimates a planned time for a task that does not have one yet.
   */
  durationPending?: boolean;
  plannedDateControl?: React.ReactNode;
  plannedStartControl?: React.ReactNode;
  priorityControl?: React.ReactNode;
  statusControl?: React.ReactNode;
  dueControl?: React.ReactNode;
  labelControl?: React.ReactNode;
  listControl?: React.ReactNode;
  recurrenceControl?: React.ReactNode;
  checklistControl?: React.ReactNode;
  checklistExpandedContent?: React.ReactNode;
  planningControl?: React.ReactNode;
  showPlannedStart?: boolean;
  deemphasized?: boolean;
  selected?: boolean;
  readOnly?: boolean;
  /**
   * Shows only cached attachment thumbnails, as when the browser is offline. An
   * offline shell sets it while the browser may still report itself online.
   */
  offline?: boolean;
  className?: string;
};

const taskAttachmentThumbnailClassName =
  "pointer-events-none relative z-10 size-11 shrink-0 rounded-md border border-border sm:size-9";

function TaskAttachmentThumbnail({
  attachment,
  onGenerated,
  offline = false
}: {
  attachment: NonNullable<TaskCardTask["attachmentPreview"]>;
  onGenerated?: TaskCardProps["onAttachmentThumbnailGenerated"];
  offline?: boolean;
}) {
  const [browserOnline, setOnline] = React.useState(true);
  const online = browserOnline && !offline;
  const [remoteFailed, setRemoteFailed] = React.useState(false);
  const [failedCachedSource, setFailedCachedSource] = React.useState<string | null>(null);
  const generatedAttachmentIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const update = () => {
      const nextOnline = navigator.onLine;
      setOnline(nextOnline);
      if (nextOnline) setRemoteFailed(false);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const cachedThumbnail = attachment.thumbnailDataUrl ?? null;
  const source =
    cachedThumbnail && cachedThumbnail !== failedCachedSource
      ? cachedThumbnail
      : online && !remoteFailed
        ? `/api/task-attachments/${encodeURIComponent(attachment.id)}/content?thumbnail=1`
        : null;

  if (!source) {
    return (
      <span
        data-slot="task-card-attachment-fallback"
        data-offline={!cachedThumbnail && !online ? "true" : undefined}
        aria-hidden="true"
        className={cn(
          taskAttachmentThumbnailClassName,
          "flex items-center justify-center bg-muted text-muted-foreground"
        )}
      >
        <ImageIcon className="size-4" />
      </span>
    );
  }

  return (
    <img
      key={`${attachment.id}:${online ? "online" : "offline"}`}
      data-slot="task-card-attachment-preview"
      src={source}
      alt=""
      className={cn(taskAttachmentThumbnailClassName, "object-cover")}
      onError={() => {
        if (source === cachedThumbnail) setFailedCachedSource(source);
        else setRemoteFailed(true);
      }}
      onLoad={(event) => {
        if (cachedThumbnail || !onGenerated || generatedAttachmentIdRef.current === attachment.id) {
          return;
        }
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 48;
          canvas.height = 48;
          const context = canvas.getContext("2d");
          if (!context) return;
          context.drawImage(event.currentTarget, 0, 0, 48, 48);
          const dataUrl = canvas.toDataURL("image/webp", 0.55);
          generatedAttachmentIdRef.current = attachment.id;
          onGenerated(attachment.id, dataUrl);
        } catch {
          // The authenticated thumbnail remains visible; local caching is best effort.
        }
      }}
    />
  );
}

const priorityLabels: Record<TaskPriority, string> = {
  none: "No",
  low: "Low",
  medium: "Medium",
  high: "High"
};

const previewPriorityLabels = {
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority"
} as const;

function formatTaskStartTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(bounded / 60)).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
}

function getTaskMetadata(task: TaskCardTask): string[] {
  const values: string[] = [];
  if (task.inBraindump) values.push("In Braindump");
  if (task.plannedDateLabel) values.push(`Planned for ${task.plannedDateLabel}`);
  if (task.plannedMinutes) {
    values.push(formatPlannedDuration(task.plannedMinutes, "long"));
  }
  if (task.plannedStartMinutes != null) {
    values.push(`Scheduled at ${formatTaskStartTime(task.plannedStartMinutes)}`);
  }
  if (task.priority !== "none") {
    values.push(`${priorityLabels[task.priority]} priority`);
  }
  if (task.status) values.push(`Status ${task.status.name}`);
  const activeWorkSessions = task.workSessions?.filter(({ status }) =>
    ["working", "waiting"].includes(status)
  );
  if (activeWorkSessions?.length) {
    values.push(
      `External work ${activeWorkSessions.map(({ clientName }) => clientName).join(", ")}`
    );
  }
  if (task.rolloverCount > 0) {
    values.push(`Rolled over ${task.rolloverCount} ${task.rolloverCount === 1 ? "time" : "times"}`);
  }
  if (task.listName) values.push(`List ${task.listName}`);
  if (task.dueLabel) values.push(`Due ${task.dueLabel}`);
  if (task.recurrenceStatus) {
    values.push(task.recurrenceStatus === "paused" ? "Repeating paused" : "Repeating");
  }
  if (task.reminderLabel) {
    values.push(
      task.reminderStatus === "suspended"
        ? `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}, notifications paused`
        : `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}`
    );
  }
  if (task.checklistProgress) {
    values.push(
      `${task.checklistProgress.completed} of ${task.checklistProgress.total} checklist items`
    );
  }
  if (task.checklistPlannedMinutes && task.checklistPlannedMinutes !== (task.plannedMinutes ?? 0)) {
    values.push(
      `Checklist tasks total ${formatPlannedDuration(task.checklistPlannedMinutes, "long")}`
    );
  }
  if (task.labels?.length) values.push(`Labels ${task.labels.join(", ")}`);
  if (task.attachmentPreview) values.push(`Image attachment ${task.attachmentPreview.filename}`);
  if (task.origin?.kind === "google_calendar") values.push("Created from Google Calendar");
  if (task.origin?.kind === "github") values.push("Created from GitHub");
  return values;
}

function plannedRepeatAccessibleLabel(preview: PlannedRepeatPreview): string {
  const metadata = [
    `Planned repeat for ${preview.dateLabel}`,
    preview.plannedMinutes ? formatPlannedDuration(preview.plannedMinutes, "long") : null,
    preview.priority === "none" ? null : previewPriorityLabels[preview.priority],
    preview.listName ? `List ${preview.listName}` : null,
    preview.reminderLabel
      ? `Reminder ${preview.reminderLabel}${preview.reminderTimeZone ? ` ${preview.reminderTimeZone}` : ""}`
      : null,
    preview.checklistTotal ? `0 of ${preview.checklistTotal} checklist items` : null,
    preview.labels?.length ? `Labels ${preview.labels.map(({ name }) => name).join(", ")}` : null
  ].filter(Boolean);
  return `${preview.title}. ${metadata.join(". ")}`;
}

type TaskCardTimingRowProps = {
  inBraindump?: boolean;
  plannedDateLabel?: string | null;
  plannedDateControl?: React.ReactNode;
  plannedStartLabel?: string | null;
  plannedStartPassed?: boolean;
  plannedStartControl?: React.ReactNode;
  plannedMinutes?: number | null;
  checklistPlannedMinutes?: number | null;
  durationControl?: React.ReactNode;
  durationPending?: boolean;
};

function TaskCardTimingRow({
  inBraindump = false,
  plannedDateLabel,
  plannedDateControl,
  plannedStartLabel,
  plannedStartPassed = false,
  plannedStartControl,
  plannedMinutes,
  checklistPlannedMinutes,
  durationControl,
  durationPending = false
}: TaskCardTimingRowProps) {
  const showChecklistDuration = Boolean(
    checklistPlannedMinutes && checklistPlannedMinutes !== (plannedMinutes ?? 0)
  );
  const showDuration = Boolean(plannedMinutes) || durationPending;
  const values: Array<{ key: string; node: React.ReactNode }> = [];

  if (inBraindump) {
    values.push({
      key: "braindump",
      node: (
        <span
          role="img"
          data-slot="task-card-braindump"
          data-task-card-braindump="true"
          aria-label="In Braindump"
          className="inline-flex translate-y-1 items-center text-muted-foreground"
        >
          <InboxIcon className="size-3" aria-hidden="true" />
        </span>
      )
    });
  }

  if (plannedDateLabel) {
    values.push({
      key: "planned-date",
      node: (
        <span
          data-slot="task-card-planned-date"
          data-task-card-planned-date={plannedDateLabel}
          className="inline-flex min-h-11 shrink-0 items-center text-[0.6875rem] font-semibold [&>*>span]:translate-y-1 [&>*>svg]:translate-y-1 sm:min-h-8"
        >
          {plannedDateControl ?? <span className="translate-y-1">{plannedDateLabel}</span>}
        </span>
      )
    });
  }

  if (plannedStartLabel) {
    values.push({
      key: "planned-start",
      node: (
        <span
          data-slot="task-card-start-time"
          data-task-card-start-time={plannedStartLabel}
          data-state={plannedStartPassed ? "past" : "scheduled"}
          className={cn(
            "inline-flex shrink-0 items-center bg-transparent text-[0.6875rem] font-semibold tabular-nums",
            plannedStartPassed
              ? "text-warning-foreground"
              : "text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))]"
          )}
        >
          {plannedStartControl ?? <span className="translate-y-1">{plannedStartLabel}</span>}
        </span>
      )
    });
  }

  if (showDuration) {
    values.push({
      key: "duration",
      node: (
        <span
          data-task-card-optional-control="duration"
          data-assigned={plannedMinutes ? "true" : "false"}
          data-pending={durationPending || undefined}
          className="inline-flex min-h-11 shrink-0 items-center sm:min-h-8"
        >
          {durationControl ??
            (plannedMinutes ? (
              <span className="inline-flex translate-y-1 text-[0.6875rem] tabular-nums text-muted-foreground">
                {formatPlannedDuration(plannedMinutes)}
              </span>
            ) : (
              <AiProgressIndicator label="Estimating planned time" className="translate-y-1" />
            ))}
        </span>
      )
    });
  }

  if (showChecklistDuration) {
    values.push({
      key: "checklist-duration",
      node: (
        <span
          role="img"
          data-task-card-checklist-duration={checklistPlannedMinutes}
          aria-label={`Checklist tasks total ${formatPlannedDuration(checklistPlannedMinutes!, "long")}`}
          className="inline-flex translate-y-1 items-center gap-1 text-[0.6875rem] tabular-nums text-muted-foreground"
        >
          <ListChecksIcon className="size-3" aria-hidden="true" />
          <span aria-hidden="true">{formatPlannedDuration(checklistPlannedMinutes!)}</span>
        </span>
      )
    });
  }

  if (values.length === 0) return null;

  return (
    <div
      data-slot="task-card-time-row"
      className="flex min-h-11 min-w-0 items-center gap-1 px-1 [&_[data-task-duration-trigger]]:justify-start [&_[data-task-duration-trigger]]:px-0 [&_[data-task-duration-trigger]>span]:translate-y-1 [&_[data-task-scheduled-time-trigger]]:justify-start [&_[data-task-scheduled-time-trigger]]:px-0 [&_[data-task-scheduled-time-trigger]>span]:translate-y-1 sm:min-h-8"
    >
      {values.map(({ key, node }, index) => (
        <React.Fragment key={key}>
          {index > 0 ? (
            <span
              data-slot="task-card-time-separator"
              aria-hidden="true"
              className="translate-y-1 text-[0.6875rem] text-muted-foreground"
            >
              ·
            </span>
          ) : null}
          {node}
        </React.Fragment>
      ))}
    </div>
  );
}

type TaskCardLayoutProps = {
  timingRow?: React.ReactNode;
  titleRow: React.ReactNode;
  actions: React.ReactNode;
  actionsClassName?: string;
  planningControl?: React.ReactNode;
};

function TaskCardLayout({
  timingRow,
  titleRow,
  actions,
  actionsClassName,
  planningControl
}: TaskCardLayoutProps) {
  return (
    <>
      <div data-slot="task-card-header" className="flex w-full min-w-0 flex-col">
        {timingRow}
        {titleRow}
      </div>
      <div
        data-slot="task-card-action-row"
        className="flex min-h-11 w-full min-w-0 items-start gap-0.5 sm:min-h-8"
      >
        <span
          data-slot="task-card-actions"
          className={cn("flex min-w-0 flex-1 flex-wrap items-center gap-0", actionsClassName)}
        >
          {actions}
        </span>
        {planningControl ? (
          <div data-slot="task-card-planning-control" data-no-day-swipe className="shrink-0">
            {planningControl}
          </div>
        ) : null}
      </div>
    </>
  );
}

function TaskCard({
  task,
  onToggle,
  onEdit,
  onAttachmentThumbnailGenerated,
  keyboardShortcuts,
  durationControl,
  durationPending = false,
  plannedDateControl,
  plannedStartControl,
  priorityControl,
  statusControl,
  dueControl,
  labelControl,
  listControl,
  recurrenceControl,
  checklistControl,
  checklistExpandedContent,
  planningControl,
  showPlannedStart = false,
  deemphasized = false,
  selected = false,
  readOnly = false,
  offline = false,
  className
}: TaskCardProps) {
  const checklistRegionId = React.useId();
  const [checklistExpanded, setChecklistExpanded] = React.useState(false);
  const recurrenceLabel =
    task.recurrenceStatus === "paused"
      ? "Repeating task, paused"
      : task.recurrenceStatus === "active"
        ? "Repeating task"
        : null;
  const plannedStartLabel =
    !showPlannedStart || task.plannedStartMinutes == null
      ? null
      : formatTaskStartTime(task.plannedStartMinutes);
  const plannedStartPassed = Boolean(
    plannedStartLabel && task.plannedStartPassed && !task.completed
  );
  const hasTimingMetadata = Boolean(
    task.inBraindump ||
    task.plannedDateLabel ||
    plannedStartLabel ||
    task.plannedMinutes ||
    durationPending ||
    (task.checklistPlannedMinutes && task.checklistPlannedMinutes !== (task.plannedMinutes ?? 0))
  );
  const rolloverLabel = `Rolled over ${task.rolloverCount} ${task.rolloverCount === 1 ? "time" : "times"}`;
  const rolloverValueClassName =
    task.rolloverCount < 10
      ? "text-[0.5625rem]"
      : task.rolloverCount < 100
        ? "text-[0.5rem]"
        : "text-[0.4375rem] tracking-[-0.04em]";
  const taskText = (
    <>
      <span
        data-slot="task-card-title"
        className="block w-full whitespace-normal break-words text-[0.9375rem] font-semibold leading-5"
      >
        <MarkdownContent variant="title">{task.title}</MarkdownContent>
      </span>
      {task.notes ? (
        <span data-slot="task-card-notes" className={taskCardNotesClassName}>
          <MarkdownContent variant="excerpt">{task.notes}</MarkdownContent>
        </span>
      ) : null}
    </>
  );

  return (
    <article
      data-slot="task-card"
      data-completed={task.completed || undefined}
      data-deemphasized={(!task.completed && deemphasized) || undefined}
      data-selected={selected || undefined}
      onClick={(event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (
          !onEdit ||
          event.defaultPrevented ||
          event.button !== 0 ||
          (target !== null && !event.currentTarget.contains(target)) ||
          target?.closest(taskCardDetailsExcludedSelector)
        ) {
          return;
        }

        onEdit(task, event);
      }}
      className={cn(
        taskCardSurfaceClassName,
        "data-[completed]:bg-muted/35 data-[completed]:hover:bg-card data-[completed]:focus-within:bg-card data-[deemphasized]:opacity-70 data-[deemphasized]:[&_.text-muted-foreground]:text-foreground data-[deemphasized]:hover:opacity-100 data-[deemphasized]:focus-within:opacity-100 data-[selected]:border-selection-border data-[selected]:bg-selection-surface data-[selected]:opacity-100 data-[selected]:shadow-[0_0_0_1px_var(--ring)] data-[selected]:hover:bg-selection-surface data-[selected]:focus-within:bg-selection-surface data-[selected]:[&_.text-muted-foreground]:text-foreground",
        className
      )}
    >
      <TaskCardLayout
        timingRow={
          hasTimingMetadata ? (
            <TaskCardTimingRow
              inBraindump={task.inBraindump}
              plannedDateLabel={task.plannedDateLabel}
              plannedDateControl={plannedDateControl}
              plannedStartLabel={plannedStartLabel}
              plannedStartPassed={plannedStartPassed}
              plannedStartControl={plannedStartControl}
              plannedMinutes={task.plannedMinutes}
              checklistPlannedMinutes={task.checklistPlannedMinutes}
              durationControl={durationControl}
              durationPending={durationPending}
            />
          ) : undefined
        }
        titleRow={
          <div
            className={cn(
              "relative flex w-full min-w-0 items-start gap-0.5 rounded-md px-1 pb-0 text-left",
              hasTimingMetadata ? "pt-0" : "min-h-11 pt-3 sm:min-h-8 sm:pt-2",
              task.attachmentPreview ? "gap-2" : "flex-col"
            )}
          >
            <button
              type="button"
              data-task-card-details
              disabled={!onEdit}
              aria-keyshortcuts={keyboardShortcuts}
              aria-label={`View details for ${task.title}${recurrenceLabel ? `. ${recurrenceLabel}` : ""}`}
              aria-description={
                plannedStartLabel
                  ? `Scheduled at ${plannedStartLabel}${plannedStartPassed ? ", passed" : ""}`
                  : undefined
              }
              aria-pressed={onEdit ? selected : undefined}
              onClick={(event) => onEdit?.(task, event)}
              className="absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
            >
              <span className="sr-only">View details for {task.title}</span>
            </button>
            {task.attachmentPreview ? (
              <TaskAttachmentThumbnail
                key={task.attachmentPreview.id}
                attachment={task.attachmentPreview}
                onGenerated={onAttachmentThumbnailGenerated}
                offline={offline}
              />
            ) : null}
            <span className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col">
              {taskText}
            </span>
          </div>
        }
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={readOnly || !onToggle}
              data-task-completion
              aria-label={`${task.completed ? "Reopen" : "Complete"}: ${task.title}`}
              className={cn("text-foreground", task.completed && "hover:text-success")}
              onClick={
                onToggle
                  ? (event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      void onToggle(task, {
                        x: bounds.left + bounds.width / 2,
                        y: bounds.top + bounds.height / 2
                      });
                    }
                  : undefined
              }
            >
              <span
                data-task-completion-state={task.completed ? "completed" : "active"}
                className={cn(
                  "grid size-5 place-items-center rounded-full",
                  task.completed && "bg-success text-background"
                )}
              >
                <CheckIcon className={cn(task.completed && "!size-3.5 stroke-[3]")} />
              </span>
            </Button>
            {statusControl ? (
              <span
                data-task-card-property-control="status"
                data-assigned={Boolean(task.status)}
                className={cn("inline-flex min-w-0", !task.status && taskCardUnsetControlClassName)}
              >
                {statusControl}
              </span>
            ) : task.status ? (
              <span
                role="img"
                aria-label={`Status ${task.status.name}`}
                data-assigned="true"
                className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
              >
                <TaskStatusIndicator colorToken={task.status.colorToken} />
                <span aria-hidden="true" className="uredan-task-card-action-text">
                  {task.status.name}
                </span>
              </span>
            ) : null}
            {task.workSessions ? <TaskWorkSessions sessions={task.workSessions} /> : null}
            {priorityControl || task.priority !== "none" ? (
              <span
                data-task-card-optional-control="priority"
                data-assigned={task.priority !== "none"}
                className={cn(
                  "inline-flex items-center",
                  task.priority === "none" && taskCardUnsetControlClassName
                )}
              >
                {priorityControl ?? (
                  <>
                    <TaskPriorityIndicator
                      priority={task.priority}
                      className="text-muted-foreground"
                    />
                    <span
                      aria-hidden="true"
                      className="uredan-task-card-action-text text-[0.6875rem] text-muted-foreground"
                    >
                      {priorityLabels[task.priority]} priority
                    </span>
                  </>
                )}
              </span>
            ) : null}
            {!task.plannedMinutes && !durationPending ? (
              <span
                data-task-card-optional-control="duration"
                data-assigned="false"
                className={cn("inline-flex items-center", taskCardUnsetControlClassName)}
              >
                {durationControl}
              </span>
            ) : null}
            {listControl ? (
              <span
                data-task-card-optional-control="list"
                data-assigned={Boolean(task.listName)}
                className={cn(
                  "inline-flex min-w-0",
                  !task.listName && taskCardUnsetControlClassName
                )}
              >
                {listControl}
              </span>
            ) : task.listName ? (
              <span
                role="img"
                aria-label={`List ${task.listName}`}
                data-assigned="true"
                className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
              >
                <TaskListIcon
                  icon={task.listIcon}
                  colorToken={task.listColorToken}
                  customIconUrl={task.listCustomIconUrl}
                  className="size-3"
                />
                <span aria-hidden="true" className="uredan-task-card-action-text">
                  {task.listName}
                </span>
              </span>
            ) : null}
            <span
              data-task-card-optional-control="due"
              data-assigned={Boolean(task.dueLabel)}
              className={cn(
                "inline-flex items-center",
                !task.dueLabel && taskCardUnsetControlClassName
              )}
            >
              {dueControl ??
                (task.dueLabel ? (
                  <span
                    role="img"
                    aria-label={`${task.dueState === "overdue" ? "Overdue" : task.dueState === "today" ? "Due today" : "Due"}: ${task.dueLabel}`}
                    className={cn(
                      "inline-flex items-center gap-1 text-[0.6875rem]",
                      task.dueState === "overdue"
                        ? "text-error-foreground"
                        : task.dueState === "today"
                          ? "text-warning-foreground"
                          : "text-muted-foreground"
                    )}
                  >
                    <CalendarClockIcon className="size-3" aria-hidden="true" />
                    <span aria-hidden="true" className="uredan-task-card-action-text">
                      {task.dueLabel}
                    </span>
                  </span>
                ) : null)}
            </span>
            {labelControl ? (
              <span
                data-task-card-optional-control="labels"
                data-assigned={Boolean(task.labels?.length)}
                className={cn(
                  "inline-flex min-w-0",
                  !task.labels?.length && taskCardUnsetControlClassName
                )}
              >
                {labelControl}
              </span>
            ) : null}
            {task.recurrenceStatus && recurrenceControl ? (
              <span
                data-task-card-property-control="recurrence"
                data-assigned="true"
                className="inline-flex"
              >
                {recurrenceControl}
              </span>
            ) : task.recurrenceStatus ? (
              <span
                role="img"
                aria-label={recurrenceLabel ?? undefined}
                data-assigned="true"
                className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
              >
                <Repeat2Icon className="size-4" aria-hidden="true" />
                <span aria-hidden="true" className="uredan-task-card-action-text">
                  {task.recurrenceStatus === "paused" ? "Paused" : "Repeating"}
                </span>
              </span>
            ) : null}
            {task.reminderLabel ? (
              <span
                role="img"
                data-assigned="true"
                aria-label={
                  task.reminderStatus === "suspended"
                    ? `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}. Notifications paused`
                    : `Reminder ${task.reminderLabel}${task.reminderTimeZone ? ` ${task.reminderTimeZone}` : ""}`
                }
                className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
              >
                <BellIcon className="size-3" aria-hidden="true" />
                <span aria-hidden="true" className="uredan-task-card-action-text">
                  {task.reminderLabel}
                  {task.reminderStatus === "suspended" ? " · Paused" : ""}
                </span>
              </span>
            ) : null}
            {task.checklistProgress && checklistExpandedContent ? (
              <span
                data-task-card-property-control="checklist"
                data-assigned="true"
                className="inline-flex"
              >
                <button
                  type="button"
                  aria-expanded={checklistExpanded}
                  aria-controls={checklistRegionId}
                  aria-label={`${checklistExpanded ? "Collapse" : "Expand"} checklist for ${task.title}: ${task.checklistProgress.completed} of ${task.checklistProgress.total} complete, ${task.checklistProgress.completed}/${task.checklistProgress.total}`}
                  data-task-checklist-trigger
                  className="inline-flex h-11 min-w-11 items-center gap-1 rounded-md px-2 text-[0.6875rem] text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:min-w-0"
                  onClick={() => setChecklistExpanded((current) => !current)}
                >
                  <ListChecksIcon className="size-3" aria-hidden="true" />
                  <span aria-hidden="true">
                    {task.checklistProgress.completed}/{task.checklistProgress.total}
                  </span>
                </button>
              </span>
            ) : task.checklistProgress && checklistControl ? (
              <span
                data-task-card-property-control="checklist"
                data-assigned="true"
                className="inline-flex"
              >
                {checklistControl}
              </span>
            ) : task.checklistProgress ? (
              <span
                role="img"
                data-assigned="true"
                aria-label={`${task.checklistProgress.completed} of ${task.checklistProgress.total} checklist items complete`}
                className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
              >
                <ListChecksIcon className="size-3" aria-hidden="true" />
                <span aria-hidden="true">
                  {task.checklistProgress.completed}/{task.checklistProgress.total}
                </span>
              </span>
            ) : null}
            {task.origin ? (
              <TaskSourceIndicator
                sources={[taskSourceFromOrigin(task.origin)]}
                taskTitle={task.title}
              />
            ) : null}
            {!labelControl
              ? task.labels?.slice(0, 2).map((label, index) => (
                  <span
                    key={label}
                    role="img"
                    aria-label={`Label ${label}`}
                    data-assigned="true"
                    className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
                  >
                    <LabelColorIcon
                      colorToken={task.labelColorTokens?.[index] ?? "stone"}
                      icon={task.labelIcons?.[index]}
                      customIconUrl={task.labelCustomIconUrls?.[index]}
                    />
                    <span aria-hidden="true" className="uredan-task-card-action-text">
                      {label}
                    </span>
                  </span>
                ))
              : null}
            {!labelControl && (task.labels?.length ?? 0) > 2 ? (
              <span
                role="img"
                aria-label={`${task.labels!.length - 2} more labels`}
                data-assigned="true"
                className="inline-flex items-center self-center"
              >
                <span
                  aria-hidden="true"
                  className="uredan-task-card-action-text text-[0.6875rem] text-muted-foreground"
                >
                  +{task.labels!.length - 2}
                </span>
              </span>
            ) : null}
            {task.rolloverCount > 0 ? (
              <span
                data-slot="task-card-rollover-count"
                role="img"
                aria-label={rolloverLabel}
                className="relative inline-grid size-5 shrink-0 place-items-center self-center opacity-100 text-muted-foreground"
              >
                <RotateCcwIcon
                  className="absolute inset-0 size-5 stroke-[1.5]"
                  aria-hidden="true"
                />
                <span
                  data-slot="task-card-rollover-value"
                  aria-hidden="true"
                  className={cn(
                    "relative z-10 pt-px font-semibold leading-none tabular-nums",
                    rolloverValueClassName
                  )}
                >
                  {task.rolloverCount}
                </span>
              </span>
            ) : null}
          </>
        }
        planningControl={planningControl}
      />
      {checklistExpanded && checklistExpandedContent ? (
        <div
          id={checklistRegionId}
          role="region"
          data-task-checklist-expanded
          data-no-task-card-details
          aria-label={`Checklist for ${task.title}`}
          className="mx-1 mb-2 mt-1 rounded-lg border border-border bg-background p-3"
        >
          {checklistExpandedContent}
        </div>
      ) : null}
    </article>
  );
}

export type PlannedRepeatTaskCardProps = {
  preview: PlannedRepeatPreview;
  onDismiss?: (preview: PlannedRepeatPreview) => void | Promise<void>;
  dismissDisabled?: boolean;
  dismissDisabledReason?: string;
  dismissPending?: boolean;
};

function PlannedRepeatTaskCard({
  preview,
  onDismiss,
  dismissDisabled = false,
  dismissDisabledReason,
  dismissPending = false
}: PlannedRepeatTaskCardProps) {
  const hasTimingMetadata = Boolean(preview.plannedMinutes);
  const dismissLabel = `Dismiss ${preview.title} on ${preview.dateLabel}`;

  return (
    <div
      data-slot="planned-repeat-preview"
      data-planned-repeat-key={preview.key}
      role="note"
      aria-label={plannedRepeatAccessibleLabel(preview)}
      className={cn(
        taskCardSurfaceClassName,
        "border-dashed border-border bg-muted/35 text-muted-foreground shadow-sm hover:border-border hover:shadow-sm"
      )}
    >
      <TaskCardLayout
        timingRow={
          hasTimingMetadata ? (
            <TaskCardTimingRow plannedMinutes={preview.plannedMinutes} />
          ) : undefined
        }
        titleRow={
          <div
            className={cn(
              "flex w-full min-w-0 flex-col px-1 pb-0",
              hasTimingMetadata ? "pt-0" : "pt-3 sm:pt-2"
            )}
          >
            <span className="block w-full whitespace-normal break-words text-[0.9375rem] font-semibold leading-5 text-foreground/80">
              {preview.title}
            </span>
            {preview.notes ? (
              <span data-slot="task-card-notes" className={taskCardNotesClassName}>
                {preview.notes}
              </span>
            ) : null}
          </div>
        }
        actionsClassName="min-h-11 gap-x-1.5 gap-y-1 px-1 text-[0.6875rem] text-muted-foreground sm:min-h-8"
        actions={
          <>
            <span
              role="img"
              aria-label="Planned repeat"
              title="Planned repeat"
              className="inline-flex items-center font-medium"
            >
              <Repeat2Icon className="size-3.5" aria-hidden="true" />
            </span>
            {preview.priority !== "none" ? (
              <TaskPriorityIndicator
                priority={preview.priority}
                className="text-muted-foreground"
              />
            ) : null}
            {preview.listName ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <TaskListIcon
                  icon={preview.listIcon}
                  colorToken={preview.listColorToken}
                  customIconUrl={preview.listCustomIconUrl}
                  className="size-3"
                />
                <span className="truncate">{preview.listName}</span>
              </span>
            ) : null}
            {preview.reminderLabel ? (
              <span className="inline-flex items-center gap-1">
                <BellIcon className="size-3" aria-hidden="true" />
                {preview.reminderLabel}
              </span>
            ) : null}
            {preview.checklistTotal ? (
              <span className="inline-flex items-center gap-1">
                <ListChecksIcon className="size-3" aria-hidden="true" />
                0/{preview.checklistTotal}
              </span>
            ) : null}
            {preview.labels?.slice(0, 2).map(({ name, colorToken, icon, customIconUrl }) => (
              <span key={name} className="inline-flex min-w-0 items-center gap-1">
                <LabelColorIcon colorToken={colorToken} icon={icon} customIconUrl={customIconUrl} />
                <span className="truncate">{name}</span>
              </span>
            ))}
            {(preview.labels?.length ?? 0) > 2 ? (
              <span aria-label={`${preview.labels!.length - 2} more labels`}>
                +{preview.labels!.length - 2}
              </span>
            ) : null}
          </>
        }
        planningControl={
          onDismiss ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="uredan-planned-repeat-dismiss-action text-muted-foreground transition-opacity motion-reduce:transition-none"
              disabled={dismissDisabled || dismissPending}
              data-planned-repeat-action="dismiss"
              aria-label={dismissLabel}
              aria-busy={dismissPending || undefined}
              title={dismissDisabledReason ?? dismissLabel}
              onClick={() => void onDismiss(preview)}
            >
              {dismissPending ? (
                <LoaderCircleIcon
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <XIcon aria-hidden="true" />
              )}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

export {
  formatTaskStartTime,
  getTaskMetadata,
  PlannedRepeatTaskCard,
  TaskCard,
  taskCardSurfaceClassName
};
