"use client";

import { Clock3Icon, LoaderCircleIcon } from "lucide-react";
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

function formatScheduledTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(1439, minutes));
  return `${String(Math.floor(bounded / 60)).padStart(2, "0")}:${String(bounded % 60).padStart(2, "0")}`;
}

function scheduledTimeMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export type TaskScheduledTimePickerProps = {
  value?: number | null;
  onSelect: (minutes: number | null) => void | Promise<void>;
  taskTitle?: string;
  disabled?: boolean;
  state?: "scheduled" | "past";
  selectionErrorMessage?: string;
  className?: string;
};

function TaskScheduledTimePicker({
  value,
  onSelect,
  taskTitle,
  disabled = false,
  state = "scheduled",
  selectionErrorMessage = "Scheduled time could not be changed. Try again.",
  className
}: TaskScheduledTimePickerProps) {
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value == null ? "" : formatScheduledTime(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visibleValue = value == null ? "Not set" : formatScheduledTime(value);
  const label = taskTitle
    ? `Scheduled time for ${taskTitle}: ${visibleValue}`
    : `Scheduled time: ${visibleValue}`;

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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) {
      void saveMinutes(null);
      return;
    }
    const minutes = scheduledTimeMinutes(draft);
    if (minutes === null) {
      setError("Enter a valid 24-hour time.");
      return;
    }
    if (minutes % 5 !== 0) {
      setError("Scheduled time uses 5-minute increments.");
      return;
    }
    void saveMinutes(minutes);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (busy) return;
        setOpen(nextOpen);
        setDraft(value == null ? "" : formatScheduledTime(value));
        setError(null);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={label}
        data-task-scheduled-time-trigger
        className={cn(
          buttonVariants({ variant: "ghost", size: value == null ? "icon-sm" : "sm" }),
          "gap-1 px-1.5 text-[0.6875rem] font-semibold tabular-nums",
          state === "past"
            ? "text-warning-foreground hover:text-warning-foreground"
            : "text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))] hover:text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))]",
          className
        )}
      >
        {value == null ? (
          <Clock3Icon aria-hidden="true" />
        ) : (
          <span>{formatScheduledTime(value)}</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" aria-busy={busy || undefined} className="w-64 p-3">
        <PopoverHeader>
          <PopoverTitle>Scheduled time</PopoverTitle>
          <PopoverDescription>Choose when this task should start.</PopoverDescription>
        </PopoverHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <label htmlFor={inputId} className="grid gap-1 text-xs font-medium">
            Time
            <Input
              id={inputId}
              type="time"
              step={300}
              value={draft}
              disabled={busy}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setError(null);
              }}
            />
          </label>
          {error ? (
            <InlineError id={errorId} className="text-xs">
              {error}
            </InlineError>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || value == null}
              onClick={() => void saveMinutes(null)}
            >
              Clear
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? (
                <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
              ) : null}
              Save
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export { TaskScheduledTimePicker };
