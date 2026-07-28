"use client";

import { CalendarDaysIcon, CheckIcon, ChevronDownIcon, LoaderCircleIcon } from "lucide-react";
import { useId, useState } from "react";
import type { Matcher } from "react-day-picker";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import { Calendar } from "./calendar";
import { InlineError } from "./inline-error";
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

function parseDateOnly(value: string | null | undefined): Date | undefined {
  if (!value || !dateOnlyPattern.test(value)) return undefined;

  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return undefined;

  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month - 1, day);

  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined;
}

function formatDateOnly(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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
  const calendarLabelId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedOption = options.find((option) => option.value === value);
  const fieldLabel = selectedOption?.label ?? (typeof value === "string" ? value : triggerLabel);
  const accessibleTriggerLabel =
    trigger === "field" && fieldLabel !== triggerLabel
      ? `${triggerLabel}: ${fieldLabel}`
      : triggerLabel;
  const selectedDate = parseDateOnly(value);
  const initialCalendarMonth =
    selectedDate ??
    options.reduce<Date | undefined>(
      (date, option) => date ?? parseDateOnly(option.value),
      undefined
    );
  const minCalendarDate = parseDateOnly(minDate);
  const maxCalendarDate = parseDateOnly(maxDate);
  const disabledDates: Matcher[] = [
    ...(minCalendarDate ? [{ before: minCalendarDate }] : []),
    ...(maxCalendarDate ? [{ after: maxCalendarDate }] : [])
  ];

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
        aria-busy={busy || undefined}
        className="max-h-[var(--available-height)] w-[min(22rem,calc(100vw-0.5rem))] overscroll-contain overflow-y-auto p-0"
      >
        <div className="p-3">
          <PopoverHeader>
            <PopoverTitle>{title}</PopoverTitle>
            <PopoverDescription>{description}</PopoverDescription>
          </PopoverHeader>

          <div className="grid gap-1">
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
        </div>

        <div role="group" aria-labelledby={calendarLabelId} className="border-t border-border py-3">
          <p id={calendarLabelId} className="px-3 text-xs font-medium">
            {customDateLabel}
          </p>
          <Calendar
            mode="single"
            selected={selectedDate}
            defaultMonth={initialCalendarMonth}
            disabled={disabled || busy ? true : disabledDates}
            onSelect={(date) => {
              if (date) void selectDay(formatDateOnly(date));
            }}
            className="mx-auto bg-transparent p-0 pt-3 [--cell-size:2.75rem]"
          />
        </div>

        {busy || error ? (
          <div className="px-3 pb-3">
            {busy ? (
              <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                <LoaderCircleIcon
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                Saving date…
              </p>
            ) : null}
            {error ? (
              <InlineError className={cn("text-xs", busy && "mt-3")}>{error}</InlineError>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export { TaskDayPicker };
