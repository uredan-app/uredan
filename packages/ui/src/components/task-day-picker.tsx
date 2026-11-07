"use client";

import { CalendarDaysIcon, ChevronDownIcon, LoaderCircleIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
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
import type { PopoverContentProps } from "./popover";

export type TaskDayValue = string | null;

export type TaskDayOption = {
  label: string;
  value: TaskDayValue;
  description?: string;
};

export type TaskDayPickerProps = {
  value?: TaskDayValue;
  options: readonly TaskDayOption[];
  onSelect: (value: TaskDayValue) => void | Promise<void>;
  trigger?: "icon" | "field";
  triggerLabel?: string;
  triggerIcon?: ReactNode;
  triggerText?: string | null;
  title?: string;
  description?: string;
  customDateLabel?: string;
  minDate?: string;
  maxDate?: string;
  selectionErrorMessage?: string;
  disabled?: boolean;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchor?: PopoverContentProps["anchor"];
  finalFocus?: PopoverContentProps["finalFocus"];
  showTrigger?: boolean;
  showActionOptions?: boolean;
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
  triggerIcon,
  triggerText,
  title = "Move task",
  description,
  customDateLabel = "Choose a date",
  minDate,
  maxDate,
  selectionErrorMessage = "Task date could not be changed. Try again.",
  disabled = false,
  className,
  open: controlledOpen,
  onOpenChange,
  anchor,
  finalFocus,
  showTrigger = true,
  showActionOptions = true
}: TaskDayPickerProps) {
  const calendarLabelId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = controlledOpen ?? uncontrolledOpen;
  const selectedOption = options.find((option) => option.value === value);
  const actionOptions = options.filter((option) => option.value !== value);
  const fieldLabel = selectedOption?.label ?? (typeof value === "string" ? value : triggerLabel);
  const visibleTriggerLabel = trigger === "field" ? fieldLabel : triggerText;
  const accessibleTriggerLabel =
    visibleTriggerLabel && visibleTriggerLabel !== triggerLabel
      ? `${triggerLabel}: ${visibleTriggerLabel}`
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

  function changeOpen(nextOpen: boolean) {
    if (controlledOpen === undefined) setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }

  async function selectDay(nextValue: TaskDayValue) {
    if (disabled || busy) return;

    setBusy(true);
    setError(null);
    try {
      await onSelect(nextValue);
      changeOpen(false);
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
          changeOpen(nextOpen);
          if (!nextOpen) setError(null);
        }
      }}
    >
      {showTrigger ? (
        <PopoverTrigger
          disabled={disabled}
          aria-label={accessibleTriggerLabel}
          className={cn(
            buttonVariants({
              variant: trigger === "icon" ? "ghost" : "outline",
              size: trigger === "icon" && !triggerText ? "icon-sm" : "sm"
            }),
            trigger === "field" && "w-full justify-start px-2.5",
            trigger === "icon" && "uredan-task-card-expandable-action",
            className
          )}
        >
          {triggerIcon ?? <CalendarDaysIcon aria-hidden="true" />}
          {trigger === "field" ? (
            <>
              <span className="min-w-0 flex-1 truncate text-left">{fieldLabel}</span>
              <ChevronDownIcon className="text-muted-foreground" aria-hidden="true" />
            </>
          ) : triggerText ? (
            <span className="uredan-task-card-action-text text-[0.6875rem] tabular-nums">
              {triggerText}
            </span>
          ) : null}
        </PopoverTrigger>
      ) : null}
      <PopoverContent
        align="start"
        anchor={anchor}
        aria-busy={busy || undefined}
        className="max-h-[var(--available-height)] w-[min(20rem,calc(100vw-0.5rem))] overscroll-contain overflow-y-auto p-0"
        finalFocus={finalFocus}
      >
        <div className={cn("p-3", showActionOptions ? "pb-2" : "pb-0")}>
          <PopoverHeader>
            <PopoverTitle>{title}</PopoverTitle>
            {description ? <PopoverDescription>{description}</PopoverDescription> : null}
          </PopoverHeader>

          {showActionOptions ? (
            <div className="grid gap-1">
              {actionOptions.map((option) => (
                <Button
                  key={`${option.value ?? "unscheduled"}-${option.label}`}
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void selectDay(option.value)}
                  className="h-11 w-full justify-start px-2.5 text-left text-sm font-medium md:h-8 md:px-2"
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                </Button>
              ))}
            </div>
          ) : null}
        </div>

        <div
          role="group"
          aria-labelledby={calendarLabelId}
          className={cn("py-3", showActionOptions && "border-t border-border")}
        >
          <p id={calendarLabelId} className="px-3 text-xs font-medium">
            {customDateLabel}
          </p>
          <Calendar
            mode="single"
            weekStartsOn={1}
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
