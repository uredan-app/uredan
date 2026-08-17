"use client";

import { ChevronDownIcon, Clock3Icon, FlagTriangleRightIcon, LoaderCircleIcon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { AiSuggestionButton } from "./ai-suggestion-button";
import { Button, buttonVariants } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from "./popover";
import type { TaskPriority } from "./task-card";

export const TASK_PRIORITY_OPTIONS = [
  { value: "none", label: "No priority" },
  { value: "low", label: "Low priority" },
  { value: "medium", label: "Medium priority" },
  { value: "high", label: "High priority" }
] as const satisfies ReadonlyArray<{ value: TaskPriority; label: string }>;

const priorityLabels = Object.fromEntries(
  TASK_PRIORITY_OPTIONS.map(({ value, label }) => [value, label])
) as Record<TaskPriority, string>;

const priorityFlagClasses: Record<TaskPriority, string> = {
  none: "text-current",
  low: "text-info",
  medium: "text-warning",
  high: "text-error-foreground"
};

const durationPresets = [15, 30, 45, 60] as const;

export type PlannedDurationFormat = "compact" | "long";

function formatPlannedDuration(minutes: number, format: PlannedDurationFormat = "compact"): string {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  if (format === "long") {
    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
    if (remainingMinutes > 0 || hours === 0) {
      parts.push(`${remainingMinutes} ${remainingMinutes === 1 ? "minute" : "minutes"}`);
    }
    return parts.join(" ");
  }

  if (hours === 0) return `${remainingMinutes}m`;
  return remainingMinutes === 0 ? `${hours}h` : `${hours}h ${remainingMinutes}m`;
}

function durationDraft(value?: number | null): { hours: string; minutes: string } {
  if (!value) return { hours: "", minutes: "" };
  return {
    hours: String(Math.floor(value / 60)),
    minutes: String(value % 60)
  };
}

type TaskPriorityIndicatorProps = {
  priority: TaskPriority;
  className?: string;
  decorative?: boolean;
};

function TaskPriorityIndicator({
  priority,
  className,
  decorative = false
}: TaskPriorityIndicatorProps) {
  return (
    <FlagTriangleRightIcon
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : priorityLabels[priority]}
      data-task-priority={priority}
      className={cn("size-4 shrink-0", className, priorityFlagClasses[priority])}
    />
  );
}

export type TaskPriorityPickerProps = {
  value: TaskPriority;
  onSelect: (priority: TaskPriority) => void | Promise<void>;
  taskTitle?: string;
  disabled?: boolean;
  selectionErrorMessage?: string;
  trigger?: "compact" | "field";
  className?: string;
};

function TaskPriorityPicker({
  value,
  onSelect,
  taskTitle,
  disabled = false,
  selectionErrorMessage = "Priority could not be changed. Try again.",
  trigger = "compact",
  className
}: TaskPriorityPickerProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = taskTitle
    ? `Priority for ${taskTitle}: ${priorityLabels[value]}`
    : `Priority: ${priorityLabels[value]}`;

  async function selectPriority(priority: TaskPriority) {
    if (disabled || busy) return;
    if (priority === value) {
      setOpen(false);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await onSelect(priority);
      setOpen(false);
    } catch {
      setError(selectionErrorMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          setOpen(nextOpen);
          if (!nextOpen) setError(null);
        }
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        data-task-priority-trigger
        className={cn(
          buttonVariants({
            variant: trigger === "field" ? "outline" : "ghost",
            size: trigger === "field" ? "sm" : "icon-sm"
          }),
          trigger === "field"
            ? "w-full justify-start px-2.5 text-foreground"
            : "uredan-task-card-expandable-action gap-1 text-muted-foreground",
          className
        )}
      >
        <TaskPriorityIndicator priority={value} />
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{priorityLabels[value]}</span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : (
          <span className="uredan-task-card-action-text hidden text-[0.6875rem]">
            {priorityLabels[value]}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" aria-busy={busy || undefined} className="w-52 p-2">
        <PopoverHeader className="px-2 pt-1">
          <PopoverTitle>Priority</PopoverTitle>
          <PopoverDescription>Choose how important this task is.</PopoverDescription>
        </PopoverHeader>
        <div className="grid gap-1">
          {(Object.keys(priorityLabels) as TaskPriority[]).map((priority) => (
            <Button
              key={priority}
              type="button"
              variant="ghost"
              disabled={busy}
              aria-label={priorityLabels[priority]}
              aria-pressed={priority === value}
              className="w-full justify-start px-2.5"
              onClick={() => void selectPriority(priority)}
            >
              <TaskPriorityIndicator priority={priority} />
              {priorityLabels[priority]}
              {busy && priority === value ? (
                <LoaderCircleIcon
                  className="ml-auto animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : null}
            </Button>
          ))}
        </div>
        {error ? <InlineError className="mt-2 px-2 text-xs">{error}</InlineError> : null}
      </PopoverContent>
    </Popover>
  );
}

export type TaskDurationPickerProps = {
  value?: number | null;
  onSelect: (minutes: number | null) => void | Promise<void>;
  onSuggest?: () => Promise<number>;
  taskTitle?: string;
  disabled?: boolean;
  selectionErrorMessage?: string;
  trigger?: "compact" | "field";
  showIcon?: boolean;
  className?: string;
};

function TaskDurationPicker({
  value,
  onSelect,
  onSuggest,
  taskTitle,
  disabled = false,
  selectionErrorMessage = "Planned time could not be changed. Try again.",
  trigger = "compact",
  showIcon = true,
  className
}: TaskDurationPickerProps) {
  const hoursInputId = useId();
  const minutesInputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const initialDraft = durationDraft(value);
  const [draftHours, setDraftHours] = useState(initialDraft.hours);
  const [draftMinutes, setDraftMinutes] = useState(initialDraft.minutes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionMessage, setSuggestionMessage] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const draftRevision = useRef(0);
  const openRef = useRef(false);
  const label = taskTitle
    ? `Planned time for ${taskTitle}: ${value ? formatPlannedDuration(value, "long") : "Not set"}`
    : `Planned time: ${value ? formatPlannedDuration(value, "long") : "Not set"}`;

  async function saveMinutes(minutes: number | null) {
    if (disabled || busy) return;
    if ((value ?? null) === minutes) {
      setOpen(false);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await onSelect(minutes);
      setOpen(false);
    } catch {
      setError(selectionErrorMessage);
    } finally {
      setBusy(false);
    }
  }

  async function suggestMinutes() {
    if (!onSuggest || disabled || busy || suggesting) return;
    const revision = draftRevision.current;
    setSuggesting(true);
    setSuggestionMessage(null);
    setSuggestionError(null);
    try {
      const minutes = await onSuggest();
      if (!openRef.current || draftRevision.current !== revision) return;
      const nextDraft = durationDraft(minutes);
      setDraftHours(nextDraft.hours);
      setDraftMinutes(nextDraft.minutes);
      setSuggestionMessage(`Suggested ${formatPlannedDuration(minutes, "long")}. Review and save.`);
    } catch {
      if (openRef.current) setSuggestionError("A time suggestion is unavailable. Try again.");
    } finally {
      setSuggesting(false);
    }
  }

  function submitCustomMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedHours = draftHours.trim();
    const normalizedMinutes = draftMinutes.trim();
    if (!normalizedHours && !normalizedMinutes) {
      void saveMinutes(null);
      return;
    }

    const hours = normalizedHours ? Number(normalizedHours) : 0;
    const minutes = normalizedMinutes ? Number(normalizedMinutes) : 0;
    if (
      !Number.isInteger(hours) ||
      hours < 0 ||
      hours > 24 ||
      !Number.isInteger(minutes) ||
      minutes < 0 ||
      minutes > 59
    ) {
      setError("Enter whole hours from 0 to 24 and minutes from 0 to 59.");
      return;
    }

    const totalMinutes = hours * 60 + minutes;
    if (totalMinutes < 1) {
      setError("Enter at least 1 minute, or leave both fields empty to clear planned time.");
      return;
    }
    if (totalMinutes > 1440) {
      setError("Planned time cannot be longer than 24 hours.");
      return;
    }
    void saveMinutes(totalMinutes);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          openRef.current = nextOpen;
          setOpen(nextOpen);
          const nextDraft = durationDraft(value);
          setDraftHours(nextDraft.hours);
          setDraftMinutes(nextDraft.minutes);
          draftRevision.current = 0;
          if (!nextOpen) {
            setError(null);
            setSuggestionMessage(null);
            setSuggestionError(null);
          }
        }
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        data-task-duration-trigger
        className={cn(
          buttonVariants({
            variant: trigger === "field" ? "outline" : "ghost",
            size: trigger === "field" || value ? "sm" : "icon-sm"
          }),
          trigger === "field"
            ? "w-full justify-start gap-2 px-2.5 text-foreground"
            : "uredan-task-card-expandable-action gap-1 px-1.5 text-muted-foreground",
          className
        )}
      >
        {showIcon ? <Clock3Icon aria-hidden="true" /> : null}
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">
              {value ? formatPlannedDuration(value, "long") : "No planned time"}
            </span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : value ? (
          <span className="uredan-task-card-action-text text-[0.6875rem] tabular-nums">
            {formatPlannedDuration(value)}
          </span>
        ) : (
          <span className="uredan-task-card-action-text hidden text-[0.6875rem]">
            No planned time
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" aria-busy={busy || undefined} className="w-64 p-3">
        <PopoverHeader>
          <PopoverTitle>Planned time</PopoverTitle>
          <PopoverDescription>Estimate this task in hours and minutes.</PopoverDescription>
        </PopoverHeader>
        <div className="grid grid-cols-4 gap-1" aria-label="Planned time presets">
          {durationPresets.map((minutes) => (
            <Button
              key={minutes}
              type="button"
              variant={minutes === value ? "secondary" : "ghost"}
              size="sm"
              disabled={busy}
              onClick={() => void saveMinutes(minutes)}
            >
              {minutes === 60 ? "1h" : `${minutes}m`}
            </Button>
          ))}
        </div>
        {onSuggest ? (
          <div className="mt-2 grid gap-1">
            <div className="flex justify-end">
              <AiSuggestionButton
                label="Suggest time"
                loadingLabel="Suggesting time..."
                loading={suggesting}
                disabled={busy}
                onClick={() => void suggestMinutes()}
              />
            </div>
            {suggestionMessage ? (
              <p role="status" className="text-xs text-muted-foreground">
                {suggestionMessage}
              </p>
            ) : null}
            {suggestionError ? (
              <InlineError className="text-xs">{suggestionError}</InlineError>
            ) : null}
          </div>
        ) : null}
        <form className="mt-3 grid gap-2" onSubmit={submitCustomMinutes}>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Custom planned time</legend>
            <label htmlFor={hoursInputId} className="grid min-w-0 gap-1 text-xs font-medium">
              Hours
              <Input
                id={hoursInputId}
                type="number"
                min={0}
                max={24}
                step={1}
                inputMode="numeric"
                value={draftHours}
                disabled={busy}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) => {
                  draftRevision.current += 1;
                  setDraftHours(event.currentTarget.value);
                  setError(null);
                  setSuggestionMessage(null);
                }}
              />
            </label>
            <label htmlFor={minutesInputId} className="grid min-w-0 gap-1 text-xs font-medium">
              Minutes
              <Input
                id={minutesInputId}
                type="number"
                min={0}
                max={59}
                step={1}
                inputMode="numeric"
                value={draftMinutes}
                disabled={busy}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? errorId : undefined}
                onChange={(event) => {
                  draftRevision.current += 1;
                  setDraftMinutes(event.currentTarget.value);
                  setError(null);
                  setSuggestionMessage(null);
                }}
              />
            </label>
          </fieldset>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {value ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              className="justify-start"
              onClick={() => void saveMinutes(null)}
            >
              Clear planned time
            </Button>
          ) : null}
          {error ? (
            <InlineError id={errorId} className="text-xs">
              {error}
            </InlineError>
          ) : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}

export { formatPlannedDuration, TaskDurationPicker, TaskPriorityIndicator, TaskPriorityPicker };
