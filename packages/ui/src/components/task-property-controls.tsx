"use client";

import {
  CheckIcon,
  ChevronDownIcon,
  Clock3Icon,
  FlagTriangleRightIcon,
  InfoIcon,
  LoaderCircleIcon,
  XIcon
} from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { AiProgressIndicator } from "./ai-progress-indicator";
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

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

const durationPresets = [5, 15, 30, 45, 60] as const;

const durationFormatHint = "Enter minutes or a compact duration such as 1h30 or 1 30.";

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

function durationDraft(value?: number | null): string {
  return value ? formatPlannedDuration(value) : "";
}

export type PlannedDurationParseResult =
  { minutes: number | null; error: null } | { minutes: null; error: string };

export function parsePlannedDurationInput(value: string): PlannedDurationParseResult {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return { minutes: null, error: null };

  let hours = 0;
  let minutes = 0;
  let matched = false;

  if (/^\d+$/.test(normalized)) {
    minutes = Number(normalized);
    matched = true;
  } else {
    const hourAndMinuteMatch = normalized.match(
      /^(\d+)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes)?)?$/
    );
    const minuteMatch = normalized.match(/^(\d+)\s*(?:m|min|mins|minute|minutes)$/);
    const separatedMatch = normalized.match(/^(\d+)\s+(\d+)$/);
    const colonMatch = normalized.match(/^(\d+):(\d{1,2})$/);

    if (hourAndMinuteMatch) {
      hours = Number(hourAndMinuteMatch[1]);
      minutes = Number(hourAndMinuteMatch[2] ?? 0);
      matched = true;
    } else if (minuteMatch) {
      minutes = Number(minuteMatch[1]);
      matched = true;
    } else if (separatedMatch || colonMatch) {
      const match = separatedMatch ?? colonMatch!;
      hours = Number(match[1]);
      minutes = Number(match[2]);
      matched = true;
    }
  }

  if (!matched || !Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0) {
    return {
      minutes: null,
      error: "Enter minutes or a duration such as 1h30, 1 30, or 1:30."
    };
  }
  if (hours > 0 && minutes > 59) {
    return { minutes: null, error: "Minutes after an hour must be from 0 to 59." };
  }

  const totalMinutes = hours * 60 + minutes;
  if (totalMinutes < 1) {
    return { minutes: null, error: "Enter at least 1 minute, or leave the field empty to clear." };
  }
  if (totalMinutes > 1_440) {
    return { minutes: null, error: "Planned time cannot be longer than 24 hours." };
  }
  return { minutes: totalMinutes, error: null };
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
  /**
   * Reports that the server is estimating this planned time automatically. The
   * control stays operable so a manual value can still be chosen or entered.
   */
  pending?: boolean;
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
  pending = false,
  className
}: TaskDurationPickerProps) {
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [draftDuration, setDraftDuration] = useState(() => durationDraft(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionMessage, setSuggestionMessage] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const draftRevision = useRef(0);
  const openRef = useRef(false);
  const durationInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const valueLabel = pending
    ? "Estimating"
    : value
      ? formatPlannedDuration(value, "long")
      : "Not set";
  const visibleValue = value
    ? formatPlannedDuration(value, trigger === "field" ? "long" : "compact")
    : pending
      ? trigger === "field"
        ? "Estimating planned time"
        : ""
      : "No planned time";
  const contextLabel = taskTitle
    ? `Planned time for ${taskTitle}: ${valueLabel}`
    : `Planned time: ${valueLabel}`;
  const label =
    visibleValue && visibleValue !== valueLabel ? `${contextLabel}, ${visibleValue}` : contextLabel;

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
      setDraftDuration(durationDraft(minutes));
      setSuggestionMessage(`Suggested ${formatPlannedDuration(minutes, "long")}. Review and save.`);
    } catch {
      if (openRef.current) setSuggestionError("A time suggestion is unavailable. Try again.");
    } finally {
      setSuggesting(false);
    }
  }

  function submitCustomMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = parsePlannedDurationInput(draftDuration);
    if (result.error) {
      setError(result.error);
      return;
    }
    void saveMinutes(result.minutes);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          openRef.current = nextOpen;
          setOpen(nextOpen);
          setDraftDuration(durationDraft(value));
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
        ref={triggerRef}
        disabled={disabled}
        aria-label={label}
        aria-busy={pending || undefined}
        data-task-duration-trigger
        data-task-duration-pending={pending || undefined}
        className={cn(
          buttonVariants({
            variant: trigger === "field" ? "outline" : "ghost",
            size: trigger === "field" || value || pending ? "sm" : "icon-sm"
          }),
          trigger === "field"
            ? "w-full justify-start gap-2 px-2.5 text-foreground"
            : "uredan-task-card-expandable-action gap-1 px-1.5 text-muted-foreground",
          className
        )}
      >
        {pending ? (
          <AiProgressIndicator label={label} decorative />
        ) : showIcon ? (
          <Clock3Icon aria-hidden="true" />
        ) : null}
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">
              {value
                ? formatPlannedDuration(value, "long")
                : pending
                  ? "Estimating planned time"
                  : "No planned time"}
            </span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : value ? (
          <span className="uredan-task-card-action-text text-[0.6875rem] tabular-nums">
            {formatPlannedDuration(value)}
          </span>
        ) : pending ? null : (
          <span className="uredan-task-card-action-text hidden text-[0.6875rem]">
            No planned time
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        finalFocus={() => {
          const trigger = triggerRef.current;
          // A closing animation must not steal focus from the next picker.
          const nextTrigger = trigger?.ownerDocument.querySelector(
            '[data-slot="popover-trigger"][aria-expanded="true"]'
          );
          return nextTrigger && nextTrigger !== trigger ? false : trigger;
        }}
        align="start"
        aria-busy={busy || undefined}
        initialFocus={durationInputRef}
        className="w-64 p-3"
      >
        <div className="flex items-start justify-between gap-2">
          <PopoverHeader className="mb-0 min-w-0 flex-1 flex-row items-center gap-1">
            <PopoverTitle>Planned time</PopoverTitle>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger
                  aria-label="Planned time format"
                  data-task-duration-hint
                  className={cn(
                    buttonVariants({ variant: "ghost", size: "icon-xs" }),
                    "-my-1 shrink-0 text-muted-foreground"
                  )}
                >
                  <InfoIcon aria-hidden="true" className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent>{durationFormatHint}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <PopoverDescription className="sr-only">{durationFormatHint}</PopoverDescription>
          </PopoverHeader>
          <div className="-mr-1 -mt-1 flex shrink-0 items-center gap-0.5">
            {value ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Clear planned time"
                disabled={busy}
                className="text-muted-foreground"
                onClick={() => void saveMinutes(null)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            ) : null}
            {onSuggest ? (
              <AiSuggestionButton
                label="Suggest time"
                loadingLabel="Suggesting time..."
                loading={suggesting}
                disabled={busy}
                onClick={() => void suggestMinutes()}
              />
            ) : null}
          </div>
        </div>
        {pending ? (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            Estimating a planned time. Choosing one now keeps your value.
          </p>
        ) : null}
        <form className="mt-3 grid gap-2" onSubmit={submitCustomMinutes}>
          <Input
            ref={durationInputRef}
            type="text"
            inputMode="text"
            autoComplete="off"
            aria-label="Duration"
            placeholder="1h 30m"
            value={draftDuration}
            disabled={busy}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              draftRevision.current += 1;
              setDraftDuration(event.currentTarget.value);
              setError(null);
              setSuggestionMessage(null);
            }}
          />
          <div className="grid grid-cols-5 gap-1" aria-label="Planned time presets">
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
          {onSuggest && (suggestionMessage || suggestionError) ? (
            <div className="grid gap-1">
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
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? (
              <LoaderCircleIcon
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <CheckIcon aria-hidden="true" />
            )}
            {busy ? "Saving…" : "Save"}
          </Button>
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
