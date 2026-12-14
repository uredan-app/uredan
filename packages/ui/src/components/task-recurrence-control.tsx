"use client";

import {
  CirclePauseIcon,
  CirclePlayIcon,
  Repeat2Icon,
  SkipForwardIcon,
  SquareIcon,
  Undo2Icon
} from "lucide-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { TaskDayPicker } from "./task-day-picker";

export type TaskRecurrenceKind = "daily" | "weekly" | "monthly" | "yearly" | "after_completion";

export type TaskRecurrenceRule =
  | {
      kind: "daily";
      interval: number;
      endsOn: string | null;
      occurrenceCount: number | null;
    }
  | {
      kind: "weekly";
      interval: number;
      weekdays: number[];
      endsOn: string | null;
      occurrenceCount: number | null;
    }
  | {
      kind: "monthly";
      interval: number;
      dayOfMonth: number;
      endsOn: string | null;
      occurrenceCount: number | null;
    }
  | {
      kind: "yearly";
      interval: number;
      month: number;
      dayOfMonth: number;
      endsOn: string | null;
      occurrenceCount: number | null;
    }
  | {
      kind: "after_completion";
      intervalDays: number;
      endsOn: string | null;
      occurrenceCount: number | null;
    };

export type TaskRecurrenceValue = {
  id: string;
  version: number;
  status: "active" | "paused" | "stopped";
  anchorKind: "planned_date" | "due_date";
  rule: TaskRecurrenceRule;
  summary: string;
  currentOccurrenceId: string | null;
};

export type TaskRecurrenceControlProps = {
  recurrence: TaskRecurrenceValue | null;
  defaultAnchorKind?: "planned_date" | "due_date";
  dueAnchorAvailable?: boolean;
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  error?: string | null;
  onSave: (
    anchorKind: "planned_date" | "due_date",
    rule: TaskRecurrenceRule
  ) => void | Promise<void>;
  onSkip: (recurrence: TaskRecurrenceValue) => void | Promise<void>;
  onPause: (recurrence: TaskRecurrenceValue) => void | Promise<void>;
  onResume: (recurrence: TaskRecurrenceValue) => void | Promise<void>;
  onStop: (recurrence: TaskRecurrenceValue) => void | Promise<void>;
  onUpdateDefaults?: (
    recurrence: TaskRecurrenceValue,
    scope: "future" | "all"
  ) => void | Promise<void>;
  undoLabel?: string | null;
  onUndo?: () => void | Promise<void>;
  initiallyEditing?: boolean;
  escapeClosesEditor?: boolean;
  /**
   * A reduced, read-only summary for while the series has not been read: offline, before the read
   * returns, or after it fails. It is the projected series status (`null` when the task does not
   * repeat). The rule and every action wait for the read: the editor stays closed and Edit is
   * disabled but focusable, described by the reason. Omit it for the full control.
   */
  previewStatus?: "active" | "paused" | null;
  /** With `previewStatus`, offers Try again after a failed read. */
  onRetry?: () => void;
  className?: string;
};

export type TaskRecurrencePopoverProps = {
  taskTitle: string;
  status: "active" | "paused";
  disabled?: boolean;
  children: ReactNode;
  className?: string;
};

type RecurrenceDraft = {
  kind: TaskRecurrenceKind;
  interval: number;
  weekdays: number[];
  dayOfMonth: number;
  month: number;
  endsOn: string;
  occurrenceCount: string;
  anchorKind: "planned_date" | "due_date";
};

const weekdays = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" }
] as const;

const recurrenceKindLabels: Record<TaskRecurrenceKind, string> = {
  daily: "Daily",
  weekly: "Selected weekdays",
  monthly: "Monthly",
  yearly: "Yearly",
  after_completion: "After completion"
};

const anchorKindLabels = {
  planned_date: "Planned date",
  due_date: "Due date"
} as const;

const monthLabels = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
] as const;

function formatEndDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  const monthLabel = month === undefined ? undefined : monthLabels[month - 1];
  if (!year || !monthLabel || !day) return value;
  return `${monthLabel} ${day}, ${year}`;
}

function draftFor(
  recurrence: TaskRecurrenceValue | null,
  defaultAnchorKind: "planned_date" | "due_date"
): RecurrenceDraft {
  const rule = recurrence?.rule;
  return {
    kind: rule?.kind ?? "daily",
    interval: rule?.kind === "after_completion" ? rule.intervalDays : (rule?.interval ?? 1),
    weekdays: rule?.kind === "weekly" ? rule.weekdays : [1, 2, 3, 4, 5],
    dayOfMonth: rule?.kind === "monthly" || rule?.kind === "yearly" ? rule.dayOfMonth : 1,
    month: rule?.kind === "yearly" ? rule.month : 1,
    endsOn: rule?.endsOn ?? "",
    occurrenceCount:
      rule?.occurrenceCount === null || rule?.occurrenceCount === undefined
        ? ""
        : String(rule.occurrenceCount),
    anchorKind: recurrence?.anchorKind ?? defaultAnchorKind
  };
}

function ruleFor(draft: RecurrenceDraft): TaskRecurrenceRule {
  const interval = Math.max(1, Math.min(3650, Math.trunc(draft.interval)));
  const endsOn = draft.endsOn || null;
  const occurrenceCount = draft.occurrenceCount
    ? Math.max(1, Math.min(10_000, Math.trunc(Number(draft.occurrenceCount))))
    : null;
  if (draft.kind === "daily") {
    return { kind: "daily", interval, endsOn, occurrenceCount };
  }
  if (draft.kind === "weekly") {
    return {
      kind: "weekly",
      interval,
      weekdays: [...draft.weekdays].sort((left, right) => left - right),
      endsOn,
      occurrenceCount
    };
  }
  if (draft.kind === "monthly") {
    return {
      kind: "monthly",
      interval,
      dayOfMonth: Math.max(1, Math.min(31, Math.trunc(draft.dayOfMonth))),
      endsOn,
      occurrenceCount
    };
  }
  if (draft.kind === "yearly") {
    return {
      kind: "yearly",
      interval,
      month: Math.max(1, Math.min(12, Math.trunc(draft.month))),
      dayOfMonth: Math.max(1, Math.min(31, Math.trunc(draft.dayOfMonth))),
      endsOn,
      occurrenceCount
    };
  }
  return {
    kind: "after_completion",
    intervalDays: interval,
    endsOn,
    occurrenceCount
  };
}

function intervalUnit(kind: TaskRecurrenceKind, interval: number): string {
  const singular =
    kind === "daily"
      ? "day"
      : kind === "weekly"
        ? "week"
        : kind === "monthly"
          ? "month"
          : kind === "yearly"
            ? "year"
            : "day after completion";
  return interval === 1 ? singular : `${singular}s`;
}

function TaskRecurrenceControl({
  recurrence,
  defaultAnchorKind = "planned_date",
  dueAnchorAvailable = false,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  error,
  onSave,
  onSkip,
  onPause,
  onResume,
  onStop,
  onUpdateDefaults,
  undoLabel,
  onUndo,
  initiallyEditing = false,
  escapeClosesEditor = true,
  previewStatus,
  onRetry,
  className
}: TaskRecurrenceControlProps) {
  const labelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(initiallyEditing);
  const [draft, setDraft] = useState(() => draftFor(recurrence, defaultAnchorKind));
  const previewing = previewStatus !== undefined;
  // The editor waits for the read. When the read replaces the summary in place, the draft starts
  // from the series it read, as a newly mounted control's would.
  const editorOpen = editing && !previewing;
  const [draftPreviewing, setDraftPreviewing] = useState(previewing);
  if (draftPreviewing !== previewing) {
    setDraftPreviewing(previewing);
    if (!previewing) setDraft(draftFor(recurrence, defaultAnchorKind));
  }
  const reasonId = `${labelId}-reason`;
  const errorId = `${labelId}-error`;
  const offlineReason = previewing && offline;
  const retryAvailable = previewing && Boolean(error) && onRetry !== undefined && !offline;
  const [editScope, setEditScope] = useState<"this" | "future" | "all">("this");
  const disabled = loading || pending || readOnly || offline;
  const invalidWeek = draft.kind === "weekly" && draft.weekdays.length === 0;
  const currentRule = recurrence?.rule;

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || invalidWeek) return;
    try {
      await onSave(draft.anchorKind, ruleFor(draft));
      closeEditor();
    } catch {
      // Preserve the attempted schedule while the controlled error surface explains the failure.
    }
  }

  function beginEditing() {
    setDraft(draftFor(recurrence, defaultAnchorKind));
    setEditing(true);
  }

  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  return (
    <section
      aria-labelledby={labelId}
      aria-busy={previewing && loading ? true : undefined}
      className={cn("space-y-3", className)}
      onKeyDown={(event) => {
        if (!escapeClosesEditor || !editorOpen || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closeEditor();
      }}
    >
      <div className="flex min-h-8 items-start justify-between gap-3">
        <div>
          <h3 id={labelId} className="text-sm font-medium">
            Repeat
          </h3>
          <p className="text-xs text-muted-foreground">
            {previewing
              ? previewStatus === "active"
                ? "Repeats · One task at a time"
                : previewStatus === "paused"
                  ? "Repeats · Paused"
                  : "Does not repeat"
              : loading
                ? "Loading recurrence…"
                : recurrence && recurrence.status !== "stopped"
                  ? `${recurrence.summary} · ${recurrence.status === "paused" ? "Paused" : "One task at a time"}`
                  : "Does not repeat"}
          </p>
        </div>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || previewing}
          focusableWhenDisabled={previewing ? true : undefined}
          aria-describedby={offlineReason ? reasonId : retryAvailable ? errorId : undefined}
          aria-expanded={editorOpen}
          onClick={editorOpen ? closeEditor : beginEditing}
        >
          <Repeat2Icon />
          {editorOpen
            ? "Close repeat settings"
            : previewing
              ? previewStatus
                ? "Edit repeat"
                : "Add repeat"
              : recurrence && recurrence.status !== "stopped"
                ? "Edit repeat"
                : "Add repeat"}
        </Button>
      </div>
      {offlineReason ? (
        <p id={reasonId} className="text-xs text-muted-foreground">
          Connect to the internet to change recurrence.
        </p>
      ) : null}

      {editorOpen ? (
        <form className="space-y-3 rounded-lg border border-border p-3" onSubmit={saveRule}>
          <p className="text-xs leading-5 text-muted-foreground">
            Only the current task appears in Planner. The next task is created after this one is
            completed, skipped, or moved to Trash.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-medium">
              Repeat pattern
              <Select
                value={draft.kind}
                disabled={disabled}
                onValueChange={(value) => {
                  if (value) {
                    setDraft((current) => ({ ...current, kind: value as TaskRecurrenceKind }));
                  }
                }}
              >
                <SelectTrigger aria-label="Repeat pattern" className="w-full">
                  <SelectValue>{recurrenceKindLabels[draft.kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Selected weekdays</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="yearly">Yearly</SelectItem>
                  <SelectItem value="after_completion">After completion</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1.5 text-xs font-medium">
              Repeat every
              <span className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={draft.kind === "after_completion" ? 3650 : 100}
                  value={draft.interval}
                  disabled={disabled}
                  className="w-20"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      interval: Number(event.currentTarget.value)
                    }))
                  }
                />
                <span className="text-sm font-normal text-muted-foreground">
                  {intervalUnit(draft.kind, draft.interval)}
                </span>
              </span>
            </label>
          </div>

          {draft.kind === "weekly" ? (
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium">Weekdays</legend>
              <div className="flex flex-wrap gap-1">
                {weekdays.map((weekday) => {
                  const selected = draft.weekdays.includes(weekday.value);
                  return (
                    <Button
                      key={weekday.value}
                      type="button"
                      size="sm"
                      variant={selected ? "secondary" : "outline"}
                      aria-pressed={selected}
                      disabled={disabled}
                      className="min-w-12 px-2 text-xs"
                      onClick={() =>
                        setDraft((current) => {
                          const currentlySelected = current.weekdays.includes(weekday.value);
                          return {
                            ...current,
                            weekdays: currentlySelected
                              ? current.weekdays.filter((value) => value !== weekday.value)
                              : [...new Set([...current.weekdays, weekday.value])]
                          };
                        })
                      }
                    >
                      {weekday.label}
                    </Button>
                  );
                })}
              </div>
              {invalidWeek ? <InlineError>Select at least one weekday.</InlineError> : null}
            </fieldset>
          ) : null}

          {draft.kind === "monthly" || draft.kind === "yearly" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {draft.kind === "yearly" ? (
                <label className="grid gap-1.5 text-xs font-medium">
                  Month
                  <Input
                    type="number"
                    min={1}
                    max={12}
                    value={draft.month}
                    disabled={disabled}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        month: Number(event.currentTarget.value)
                      }))
                    }
                  />
                </label>
              ) : null}
              <label className="grid gap-1.5 text-xs font-medium">
                Day of month
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={draft.dayOfMonth}
                  disabled={disabled}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      dayOfMonth: Number(event.currentTarget.value)
                    }))
                  }
                />
              </label>
            </div>
          ) : null}

          <label className="grid gap-1.5 text-xs font-medium sm:max-w-72">
            Repeat from
            <Select
              value={draft.anchorKind}
              disabled={disabled || Boolean(recurrence)}
              onValueChange={(value) => {
                if (value === "planned_date" || value === "due_date") {
                  setDraft((current) => ({ ...current, anchorKind: value }));
                }
              }}
            >
              <SelectTrigger aria-label="Repeat from" className="w-full">
                <SelectValue>{anchorKindLabels[draft.anchorKind]}</SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="planned_date">Planned date</SelectItem>
                <SelectItem value="due_date" disabled={!dueAnchorAvailable}>
                  {dueAnchorAvailable ? "Due date" : "Due date (add one first)"}
                </SelectItem>
              </SelectContent>
            </Select>
          </label>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium">Ends</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5 text-xs font-medium">
                <span>End date</span>
                <TaskDayPicker
                  value={draft.endsOn || null}
                  options={[
                    { label: "No end date", value: null },
                    ...(draft.endsOn
                      ? [{ label: formatEndDate(draft.endsOn), value: draft.endsOn }]
                      : [])
                  ]}
                  onSelect={(value) =>
                    setDraft((current) => ({
                      ...current,
                      endsOn: typeof value === "string" ? value : ""
                    }))
                  }
                  triggerLabel="Change repeat end date"
                  title="Repeat end date"
                  description="Choose the last date this repeat can create a task."
                  customDateLabel="Choose an end date"
                  disabled={disabled}
                />
              </div>
              <label className="grid gap-1.5 text-xs font-medium">
                Stop after
                <span className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    max={10_000}
                    value={draft.occurrenceCount}
                    placeholder="No limit"
                    disabled={disabled}
                    className="w-32"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        occurrenceCount: event.currentTarget.value
                      }))
                    }
                  />
                  <span className="text-sm font-normal text-muted-foreground">tasks</span>
                </span>
              </label>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              The current task counts toward the limit. If you set both, whichever comes first ends
              the repeat.
            </p>
          </fieldset>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={closeEditor}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={disabled || invalidWeek}>
              <Repeat2Icon />
              {pending ? "Saving…" : recurrence ? "Save repeat" : "Add repeat"}
            </Button>
          </div>
        </form>
      ) : null}

      {recurrence && recurrence.status !== "stopped" && editorOpen ? (
        <div className="space-y-3">
          {onUpdateDefaults ? (
            <fieldset className="space-y-2 rounded-lg border border-border p-3">
              <legend className="px-1 text-xs font-medium">Apply task changes to</legend>
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name={`${labelId}-scope`}
                    value="this"
                    checked={editScope === "this"}
                    disabled={disabled}
                    onChange={() => setEditScope("this")}
                  />
                  This task
                </label>
                <label className="inline-flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name={`${labelId}-scope`}
                    value="future"
                    checked={editScope === "future"}
                    disabled={disabled}
                    onChange={() => setEditScope("future")}
                  />
                  Future tasks
                </label>
                <label className="inline-flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name={`${labelId}-scope`}
                    value="all"
                    checked={editScope === "all"}
                    disabled={disabled}
                    onChange={() => setEditScope("all")}
                  />
                  All tasks
                </label>
              </div>
              {editScope !== "this" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    void Promise.resolve(onUpdateDefaults(recurrence, editScope))
                      .then(() => setEditScope("this"))
                      .catch(() => undefined);
                  }}
                >
                  {editScope === "future"
                    ? "Use this task for future tasks"
                    : "Use this task for all tasks"}
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Task changes normally apply only to this task.
                </p>
              )}
              {editScope === "all" ? (
                <p className="text-xs text-muted-foreground">
                  This updates the current task and the defaults for future tasks. Completed history
                  stays unchanged.
                </p>
              ) : null}
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {recurrence.status === "active" && recurrence.currentOccurrenceId ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  void Promise.resolve(onSkip(recurrence)).catch(() => undefined);
                }}
              >
                <SkipForwardIcon />
                Skip this occurrence
              </Button>
            ) : null}
            {recurrence.status === "active" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  void Promise.resolve(onPause(recurrence)).catch(() => undefined);
                }}
              >
                <CirclePauseIcon />
                Pause
              </Button>
            ) : null}
            {recurrence.status === "paused" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  void Promise.resolve(onResume(recurrence)).catch(() => undefined);
                }}
              >
                <CirclePlayIcon />
                Resume
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => {
                void Promise.resolve(onStop(recurrence)).catch(() => undefined);
              }}
            >
              <SquareIcon />
              Stop repeating
            </Button>
          </div>
        </div>
      ) : null}

      {undoLabel && onUndo ? (
        <div
          role="status"
          className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs"
        >
          <span>{undoLabel}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              void Promise.resolve(onUndo()).catch(() => undefined);
            }}
          >
            <Undo2Icon />
            Undo
          </Button>
        </div>
      ) : null}
      {editorOpen && currentRule && !onUpdateDefaults ? (
        <p className="text-xs leading-5 text-muted-foreground">
          Repeat changes apply to this task and future tasks. Other task changes apply only to this
          task.
        </p>
      ) : null}
      {editorOpen && offline ? (
        <p className="text-xs text-muted-foreground">
          Connect to the internet to change recurrence.
        </p>
      ) : null}
      {error ? <InlineError id={previewing ? errorId : undefined}>{error}</InlineError> : null}
      {retryAvailable ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onRetry?.();
            // The read's loading state disables Edit, which stays focusable: focus waits there.
            triggerRef.current?.focus();
          }}
        >
          Try again
        </Button>
      ) : null}
    </section>
  );
}

function TaskRecurrencePopover({
  taskTitle,
  status,
  disabled = false,
  children,
  className
}: TaskRecurrencePopoverProps) {
  const [open, setOpen] = useState(false);
  const stateLabel = status === "paused" ? "Repeating task, paused" : "Repeating task";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        aria-label={`Repeat for ${taskTitle}: ${stateLabel}`}
        data-task-recurrence-trigger
        className={buttonVariants({
          variant: "ghost",
          size: "icon-sm",
          className: "uredan-task-card-expandable-action gap-1 text-muted-foreground"
        })}
      >
        <Repeat2Icon className="!size-4" aria-hidden="true" />
        <span className="uredan-task-card-action-text hidden text-[0.6875rem]">
          {status === "paused" ? "Paused" : "Repeating"}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`Repeat settings for ${taskTitle}`}
        className={cn(
          "max-h-[min(42rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto p-4",
          className
        )}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export { TaskRecurrenceControl, TaskRecurrencePopover };
