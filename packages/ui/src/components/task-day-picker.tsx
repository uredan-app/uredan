"use client";

import { CalendarDaysIcon, CheckIcon, ChevronDownIcon, LoaderCircleIcon } from "lucide-react";
import { useId, useState } from "react";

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

export type TaskDayValue = string | null;

export type TaskDayOption = {
  label: string;
  value: TaskDayValue;
  description?: string;
};

export type TaskDayPickerProps = {
  value?: TaskDayValue;
  options: TaskDayOption[];
  onSelect: (value: TaskDayValue) => void | Promise<void>;
  trigger?: "icon" | "field";
  triggerLabel?: string;
  title?: string;
  description?: string;
  customDateLabel?: string;
  minDate?: string;
  maxDate?: string;
  selectionErrorMessage?: string;
  disabled?: boolean;
  className?: string;
};

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

function TaskDayPicker({
  value,
  options,
  onSelect,
  trigger = "field",
  triggerLabel = "Change task date",
  title = "Choose a day",
  description = "Move this task without leaving your current view.",
  customDateLabel = "Choose another date",
  minDate,
  maxDate,
  selectionErrorMessage = "Task date could not be changed. Try again.",
  disabled = false,
  className
}: TaskDayPickerProps) {
  const dateInputId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedOption = options.find((option) => option.value === value);
  const fieldLabel = selectedOption?.label ?? (typeof value === "string" ? value : triggerLabel);
  const accessibleTriggerLabel =
    trigger === "field" && fieldLabel !== triggerLabel
      ? `${triggerLabel}: ${fieldLabel}`
      : triggerLabel;
  const customDateValue = typeof value === "string" && dateOnlyPattern.test(value) ? value : "";

  async function selectDay(nextValue: TaskDayValue) {
    if (disabled || busy) return;

    setBusy(true);
    setError(null);
    try {
      await onSelect(nextValue);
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
        aria-label={accessibleTriggerLabel}
        className={cn(
          buttonVariants({
            variant: trigger === "icon" ? "ghost" : "outline",
            size: trigger === "icon" ? "icon-sm" : "sm"
          }),
          trigger === "field" && "w-full justify-start px-2.5",
          className
        )}
      >
        <CalendarDaysIcon aria-hidden="true" />
        {trigger === "field" ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{fieldLabel}</span>
            <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
          </>
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[var(--available-height)] w-[min(20rem,calc(100vw-1.5rem))] overscroll-contain overflow-y-auto p-3"
      >
        <PopoverHeader>
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverDescription>{description}</PopoverDescription>
        </PopoverHeader>

        <div className="grid gap-1" aria-busy={busy || undefined}>
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <Button
                key={`${option.value ?? "unscheduled"}-${option.label}`}
                type="button"
                variant="ghost"
                disabled={busy}
                aria-pressed={selected}
                onClick={() => void selectDay(option.value)}
                className="h-auto w-full justify-start px-2.5 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{option.label}</span>
                  {option.description ? (
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
                {selected ? <CheckIcon aria-hidden="true" /> : null}
              </Button>
            );
          })}
        </div>

        <div className="mt-3 border-t border-border pt-3">
          <label htmlFor={dateInputId} className="mb-1.5 block text-xs font-medium">
            {customDateLabel}
          </label>
          <Input
            id={dateInputId}
            type="date"
            value={customDateValue}
            min={minDate}
            max={maxDate}
            disabled={disabled || busy}
            onChange={(event) => {
              const nextValue = event.currentTarget.value;
              if (nextValue) void selectDay(nextValue);
            }}
          />
        </div>

        {busy ? (
          <p role="status" className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircleIcon
              className="size-3.5 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            Saving date…
          </p>
        ) : null}
        {error ? <InlineError className="mt-3 text-xs">{error}</InlineError> : null}
      </PopoverContent>
    </Popover>
  );
}

export { TaskDayPicker };
