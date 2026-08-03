"use client";

import { ChevronDownIcon, Clock3Icon, LoaderCircleIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { cn } from "../lib/utils";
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

const priorityLabels: Record<TaskPriority, string> = {
  none: "No priority",
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority"
};

const priorityDotClasses: Record<TaskPriority, string> = {
  none: "border-2 border-current bg-background",
  low: "border-info bg-info",
  medium: "border-warning bg-warning",
  high: "border-error-foreground bg-error-foreground"
};

const durationPresets = [15, 30, 45, 60] as const;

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
    <span
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : priorityLabels[priority]}
      data-task-priority={priority}
      style={priority === "none" ? { borderColor: "currentColor" } : undefined}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full border",
        priorityDotClasses[priority],
        className
      )}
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
            : "text-muted-foreground",
          className
        )}
      >
        <TaskPriorityIndicator priority={value} />
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{priorityLabels[value]}</span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : null}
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
  taskTitle?: string;
  disabled?: boolean;
  selectionErrorMessage?: string;
  trigger?: "compact" | "field";
  className?: string;
};

function TaskDurationPicker({
  value,
  onSelect,
  taskTitle,
  disabled = false,
  selectionErrorMessage = "Planned time could not be changed. Try again.",
  trigger = "compact",
  className
}: TaskDurationPickerProps) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ? String(value) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = taskTitle
    ? `Planned time for ${taskTitle}: ${value ? `${value} minutes` : "Not set"}`
    : `Planned time: ${value ? `${value} minutes` : "Not set"}`;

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

  function submitCustomMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = draft.trim();
    if (!normalized) {
      void saveMinutes(null);
      return;
    }

    const minutes = Number(normalized);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setError("Enter a whole number from 1 to 1440 minutes.");
      return;
    }
    void saveMinutes(minutes);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          setOpen(nextOpen);
          setDraft(value ? String(value) : "");
          if (!nextOpen) setError(null);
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
            : "gap-1 px-1.5 text-muted-foreground",
          className
        )}
      >
        <Clock3Icon aria-hidden="true" />
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">
              {value ? `${value} minutes` : "No planned time"}
            </span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : value ? (
          <span className="text-[0.6875rem] tabular-nums">{value}m</span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="start" aria-busy={busy || undefined} className="w-64 p-3">
        <PopoverHeader>
          <PopoverTitle>Planned time</PopoverTitle>
          <PopoverDescription>Estimate this task in minutes.</PopoverDescription>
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
        <form className="mt-3 grid gap-2" onSubmit={submitCustomMinutes}>
          <label htmlFor={inputId} className="text-xs font-medium">
            Custom minutes
          </label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              type="number"
              min={1}
              max={1440}
              step={1}
              inputMode="numeric"
              value={draft}
              disabled={busy}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setError(null);
              }}
            />
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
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
          {error ? <InlineError className="text-xs">{error}</InlineError> : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}

export { TaskDurationPicker, TaskPriorityIndicator, TaskPriorityPicker };
