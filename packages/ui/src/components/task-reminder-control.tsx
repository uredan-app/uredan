"use client";

import { BellIcon, BellOffIcon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";

export type TaskReminderValue = {
  id: string;
  version: number;
  localDate: string;
  localTime: string;
  timezone: string;
  schedule:
    | { kind: "exact" }
    | { kind: "relative_to_due"; minutesBeforeDue: number }
    | { kind: "relative_to_planned_start"; minutesBeforeStart: number };
  status: "scheduled" | "suspended" | "delivered" | "cancelled";
  cancellationReason?: string | null;
};

/** The reminder fields an offline replica projects: a scheduled or suspended reminder. */
export type TaskReminderPreview = {
  localDate: string;
  localTime: string;
  timezone: string;
  status: "scheduled" | "suspended";
};

export type TaskReminderScheduleInput =
  | { kind: "exact"; localDate: string; localTime: string }
  | { kind: "relative_to_due"; minutesBeforeDue: number }
  | { kind: "relative_to_planned_start"; minutesBeforeStart: number };

export type TaskReminderControlProps = {
  reminder: TaskReminderValue | null;
  defaultDate: string;
  defaultTime?: string;
  dueDate?: string | null;
  dueTime?: string | null;
  plannedDate?: string | null;
  plannedStartMinutes?: number | null;
  savedTimeZone?: string;
  now?: Date;
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  deliveryConfigured?: boolean;
  deliveryAvailable?: boolean;
  error?: string | null;
  undoAvailable?: boolean;
  onSet: (schedule: TaskReminderScheduleInput) => void | Promise<void>;
  onRemove: (reminder: TaskReminderValue) => void | Promise<void>;
  onSnooze?: (
    reminder: TaskReminderValue,
    localDate: string,
    localTime: string
  ) => void | Promise<void>;
  onDismiss?: (reminder: TaskReminderValue) => void | Promise<void>;
  onUndo?: () => void | Promise<void>;
  /**
   * A reduced, read-only summary for while the reminder has not been read: offline, before the
   * read returns, or after it fails. `null` says no reminder is scheduled. Every change waits for
   * the read: Edit is disabled but focusable, described by the reason. Omit it for the full
   * control.
   */
  preview?: TaskReminderPreview | null;
  /** With `preview`, offers Try again after a failed read. */
  onRetry?: () => void;
  className?: string;
};

function TaskReminderControl({
  reminder,
  defaultDate,
  defaultTime = "09:00",
  dueDate = null,
  dueTime = null,
  plannedDate = null,
  plannedStartMinutes = null,
  savedTimeZone = reminder?.timezone ?? "UTC",
  now = new Date(),
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  deliveryConfigured = false,
  deliveryAvailable = false,
  error,
  undoAvailable = false,
  onSet,
  onRemove,
  onSnooze,
  onDismiss,
  onUndo,
  preview,
  onRetry,
  className
}: TaskReminderControlProps) {
  const fieldId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const previewing = preview !== undefined;
  const editorOpen = editing && !previewing;
  const offlineReason = previewing && offline;
  const retryAvailable = previewing && Boolean(error) && onRetry !== undefined && !offline;
  const [localDate, setLocalDate] = useState(reminder?.localDate ?? defaultDate);
  const [localTime, setLocalTime] = useState(reminder?.localTime ?? defaultTime);
  const disabled = pending || readOnly || offline;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: savedTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  );
  const savedToday = `${parts.year}-${parts.month}-${parts.day}`;
  const savedTime = `${parts.hour}:${parts.minute}`;
  const expired = reminder?.status === "cancelled" && reminder.cancellationReason === "expired";
  const dismissed =
    reminder?.status === "cancelled" && reminder.cancellationReason === "reminder_dismissed";
  const activeReminder = reminder && reminder.status !== "cancelled" ? reminder : null;
  const relativeAnchor =
    dueDate && dueTime
      ? "due"
      : plannedDate && plannedStartMinutes !== null
        ? "planned_start"
        : null;
  const reminderStatusLabel = expired
    ? "Expired"
    : dismissed
      ? "Dismissed"
      : reminder?.status === "suspended"
        ? "Suspended"
        : reminder?.status === "delivered"
          ? "Delivered"
          : reminder?.status === "scheduled" && readOnly
            ? "Paused"
            : null;

  function beginEditing() {
    setLocalDate(reminder?.localDate ?? defaultDate);
    setLocalTime(reminder?.localTime ?? defaultTime);
    setEditing(true);
  }

  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function addDays(date: string, days: number): string {
    const [year, month, day] = date.split("-").map(Number);
    const next = new Date(Date.UTC(year!, month! - 1, day! + days));
    return next.toISOString().slice(0, 10);
  }

  async function applyShortcut(date: string, time: string) {
    if (disabled) return;
    setLocalDate(date);
    setLocalTime(time);
    try {
      await onSet({ kind: "exact", localDate: date, localTime: time });
      closeEditor();
    } catch {
      // The controlled error surface remains authoritative.
    }
  }

  const currentHour = Number(parts.hour);
  const laterTodayHour = currentHour < 18 ? 18 : currentHour + 1;
  const laterTodayTime =
    laterTodayHour <= 23 ? `${String(laterTodayHour).padStart(2, "0")}:00` : null;

  function addMinutes(date: string, time: string, minutes: number) {
    const [year, month, day] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    const next = new Date(Date.UTC(year!, month! - 1, day!, hour!, minute! + minutes));
    return {
      date: next.toISOString().slice(0, 10),
      time: next.toISOString().slice(11, 16)
    };
  }

  async function snooze(minutes: number) {
    if (!reminder || !onSnooze || disabled) return;
    const target = addMinutes(savedToday, savedTime, minutes);
    try {
      await onSnooze(reminder, target.date, target.time);
    } catch {
      // The controlled error surface remains authoritative.
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !localDate || !localTime) return;
    try {
      await onSet({ kind: "exact", localDate, localTime });
      closeEditor();
    } catch {
      // The controlled error surface remains authoritative.
    }
  }

  async function applyRelative(minutesBeforeAnchor: number) {
    if (disabled || !relativeAnchor) return;
    try {
      await onSet(
        relativeAnchor === "due"
          ? { kind: "relative_to_due", minutesBeforeDue: minutesBeforeAnchor }
          : {
              kind: "relative_to_planned_start",
              minutesBeforeStart: minutesBeforeAnchor
            }
      );
      closeEditor();
    } catch {
      // Preserve the editor while the controlled error surface explains the failure.
    }
  }

  return (
    <section
      aria-labelledby={`${fieldId}-heading`}
      aria-busy={previewing && loading ? true : undefined}
      className={cn("space-y-2", className)}
      onKeyDown={(event) => {
        if (!editorOpen || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closeEditor();
      }}
    >
      <div className="flex min-h-8 items-start justify-between gap-3">
        <div>
          <h3 id={`${fieldId}-heading`} className="text-sm font-medium">
            Reminder
          </h3>
          <p className="text-xs text-muted-foreground">
            {previewing
              ? preview
                ? `${preview.localDate} at ${preview.localTime} (${preview.timezone})${
                    preview.status === "suspended" ? " · Suspended" : readOnly ? " · Paused" : ""
                  }`
                : "No upcoming reminder"
              : loading
                ? "Loading reminder…"
                : reminder && (reminder.status !== "cancelled" || expired || dismissed)
                  ? `${reminder.localDate} at ${reminder.localTime} (${reminder.timezone})${
                      reminder.schedule.kind === "relative_to_due"
                        ? ` · ${reminder.schedule.minutesBeforeDue} minutes before due`
                        : reminder.schedule.kind === "relative_to_planned_start"
                          ? ` · ${reminder.schedule.minutesBeforeStart} minutes before scheduled time`
                          : ""
                    }${reminderStatusLabel ? ` · ${reminderStatusLabel}` : ""}`
                  : "No reminder set"}
          </p>
        </div>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading || readOnly || offline || previewing}
          focusableWhenDisabled={previewing ? true : undefined}
          aria-describedby={
            offlineReason ? `${fieldId}-reason` : retryAvailable ? `${fieldId}-error` : undefined
          }
          aria-expanded={editorOpen}
          onClick={editorOpen ? closeEditor : beginEditing}
        >
          <BellIcon />
          {activeReminder || (previewing && preview) ? "Edit reminder" : "Add reminder"}
        </Button>
      </div>
      {offlineReason ? (
        <p id={`${fieldId}-reason`} className="text-xs text-muted-foreground">
          Connect to the internet to create or change a reminder.
        </p>
      ) : null}

      {editorOpen ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          {expired ? (
            <p className="text-xs text-muted-foreground">
              This reminder expired before a subscribed browser push service accepted it. It was not
              delivered.
            </p>
          ) : dismissed ? (
            <p className="text-xs text-muted-foreground">
              This delivered reminder was dismissed. It will not notify you again.
            </p>
          ) : reminder?.status === "suspended" ? (
            <p className="text-xs text-muted-foreground">
              Delivery is suspended while this planner is read-only. Past reminders are not
              replayed.
            </p>
          ) : reminder?.status === "delivered" ? (
            <p className="text-xs text-muted-foreground">
              Delivery was accepted by at least one subscribed browser push service. The browser or
              operating system may still delay or suppress it.
            </p>
          ) : reminder?.status === "scheduled" && readOnly ? (
            <p className="text-xs text-muted-foreground">
              Delivery is paused while this planner is read-only. It will not hand off unless write
              access returns before the reminder time.
            </p>
          ) : reminder?.status === "scheduled" && deliveryAvailable ? (
            <p className="text-xs text-muted-foreground">
              Scheduled for background handoff to subscribed browsers.
            </p>
          ) : null}

          <form onSubmit={submit} className="grid gap-2">
            <div className="flex flex-wrap gap-2" aria-label="Reminder shortcuts">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled || laterTodayTime === null}
                onClick={() => {
                  if (laterTodayTime) void applyShortcut(savedToday, laterTodayTime);
                }}
              >
                Later today
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => void applyShortcut(addDays(savedToday, 1), "09:00")}
              >
                Tomorrow morning
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => void applyShortcut(addDays(savedToday, 7), savedTime)}
              >
                One week from now
              </Button>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-xs text-muted-foreground">
                {relativeAnchor === "planned_start"
                  ? "Relative to scheduled time"
                  : "Relative to due time"}
              </legend>
              <div className="flex flex-wrap gap-2">
                {[
                  {
                    label: relativeAnchor === "planned_start" ? "At scheduled time" : "At due time",
                    minutes: 0
                  },
                  { label: "15 min before", minutes: 15 },
                  { label: "1 hour before", minutes: 60 },
                  { label: "1 day before", minutes: 1440 }
                ].map((option) => (
                  <Button
                    key={option.minutes}
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={disabled || !relativeAnchor}
                    onClick={() => void applyRelative(option.minutes)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              {!relativeAnchor ? (
                <p className="text-xs text-muted-foreground">
                  Add a due date and time, or plan the task with a scheduled time, to use a relative
                  reminder.
                </p>
              ) : null}
            </fieldset>
            <div className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] md:grid-cols-1">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Reminder date
                <Input
                  type="date"
                  value={localDate}
                  min={savedToday}
                  disabled={disabled}
                  onChange={(event) => setLocalDate(event.currentTarget.value)}
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Reminder time
                <Input
                  type="time"
                  value={localTime}
                  disabled={disabled}
                  onChange={(event) => setLocalTime(event.currentTarget.value)}
                />
              </label>
              <div className="flex items-end gap-2">
                <Button
                  type="submit"
                  size="sm"
                  variant={activeReminder ? "outline" : "default"}
                  disabled={disabled || !localDate || !localTime}
                >
                  <BellIcon />
                  {activeReminder ? "Update" : "Set reminder"}
                </Button>
                {activeReminder ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => {
                      void Promise.resolve(onRemove(activeReminder))
                        .then(closeEditor)
                        .catch(() => undefined);
                    }}
                  >
                    <BellOffIcon />
                    Remove
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={closeEditor}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </form>

          {reminder?.status === "delivered" && onSnooze && onDismiss ? (
            <div className="space-y-2 rounded-md border border-border p-2">
              <p className="text-xs font-medium">Delivered reminder</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void snooze(10)}
                >
                  Snooze 10 min
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void snooze(60)}
                >
                  Snooze 1 hour
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    void Promise.resolve(onSnooze(reminder, addDays(savedToday, 1), "09:00")).catch(
                      () => undefined
                    );
                  }}
                >
                  Tomorrow morning
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => {
                    void Promise.resolve(onDismiss(reminder)).catch(() => undefined);
                  }}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}

          {!deliveryAvailable ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs leading-5 text-amber-950">
              {deliveryConfigured
                ? activeReminder
                  ? "This reminder is saved, but no browser is subscribed. Enable notifications in Account to receive it."
                  : "No browser is subscribed. A saved reminder cannot notify you until notifications are enabled in Account."
                : activeReminder
                  ? "This reminder is saved, but background browser delivery is not enabled on this deployment."
                  : "Background browser delivery is not enabled on this deployment. A saved reminder cannot notify you yet."}
            </p>
          ) : null}
          {offline ? (
            <p className="text-xs text-muted-foreground">
              Connect to the internet to create or change a reminder.
            </p>
          ) : null}
        </div>
      ) : null}
      {undoAvailable && onUndo ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-md border border-border px-2 py-1.5 text-xs"
        >
          <span>Reminder removed.</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => {
              void Promise.resolve(onUndo()).catch(() => undefined);
            }}
          >
            Undo
          </Button>
        </div>
      ) : null}
      {error ? (
        <InlineError id={previewing ? `${fieldId}-error` : undefined}>{error}</InlineError>
      ) : null}
      {retryAvailable ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onRetry?.();
            // The read's loading state keeps Edit disabled but focusable: focus waits there.
            triggerRef.current?.focus();
          }}
        >
          Try again
        </Button>
      ) : null}
    </section>
  );
}

export { TaskReminderControl };
