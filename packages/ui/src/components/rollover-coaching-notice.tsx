"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { InlineError } from "./inline-error";
import { TaskDayPicker, type TaskDayOption, type TaskDayValue } from "./task-day-picker";

export const ROLLOVER_COACHING_COPY = {
  heading: "Still a fit for today?",
  body: (title: string) =>
    `“${title}” has carried forward a few times. Keep it here, or give it a place that fits better.`,
  keep: "Keep today",
  reschedule: "Reschedule",
  complete: "Complete",
  braindump: "Move to Braindump",
  failure: "That didn’t save. Your task is unchanged."
} as const;

type RolloverCoachingAction = "keep" | "complete" | "braindump";

export type RolloverCoachingNoticeProps = {
  taskTitle: string;
  /** The task's current day; the day picker hides it from its choices. */
  currentDate?: string;
  rescheduleOptions: readonly TaskDayOption[];
  onKeep: () => void | Promise<void>;
  onReschedule: (value: TaskDayValue) => void | Promise<void>;
  onComplete: () => void | Promise<void>;
  onReturnToBraindump: () => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
};

function RolloverCoachingNotice({
  taskTitle,
  currentDate,
  rescheduleOptions,
  onKeep,
  onReschedule,
  onComplete,
  onReturnToBraindump,
  disabled = false,
  disabledReason,
  className
}: RolloverCoachingNoticeProps) {
  const headingId = useId();
  const descriptionId = useId();
  const rescheduleRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<RolloverCoachingAction | "reschedule" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const controlsDisabled = disabled || pending !== null;
  // Braindump has its own action, so the picker only offers dated or backlog places.
  const dayOptions = rescheduleOptions.filter(
    (option) => option.value !== null && option.value !== currentDate
  );

  async function run(action: RolloverCoachingAction, handler: () => void | Promise<void>) {
    if (controlsDisabled) return;
    setPending(action);
    setError(null);
    try {
      await handler();
    } catch {
      setError(ROLLOVER_COACHING_COPY.failure);
    } finally {
      setPending(null);
    }
  }

  async function reschedule(value: TaskDayValue) {
    setPending("reschedule");
    setError(null);
    try {
      await onReschedule(value);
    } finally {
      setPending(null);
    }
  }

  return (
    <section
      data-slot="rollover-coaching-notice"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      aria-busy={pending !== null || undefined}
      className={cn("grid gap-2.5 rounded-lg border border-border bg-card/70 p-3", className)}
    >
      <div className="grid gap-1">
        <h3 id={headingId} className="text-sm font-medium leading-5">
          {ROLLOVER_COACHING_COPY.heading}
        </h3>
        <p
          id={descriptionId}
          className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]"
        >
          {ROLLOVER_COACHING_COPY.body(taskTitle)}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 data-[disabled]:opacity-50 md:h-8"
          disabled={controlsDisabled}
          focusableWhenDisabled
          onClick={() => void run("keep", onKeep)}
        >
          {ROLLOVER_COACHING_COPY.keep}
        </Button>
        <Button
          ref={rescheduleRef}
          type="button"
          variant="outline"
          size="sm"
          className="h-11 data-[disabled]:opacity-50 md:h-8"
          aria-haspopup="dialog"
          aria-expanded={rescheduleOpen}
          disabled={controlsDisabled}
          focusableWhenDisabled
          onClick={() => {
            setError(null);
            setRescheduleOpen(true);
          }}
        >
          {ROLLOVER_COACHING_COPY.reschedule}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 data-[disabled]:opacity-50 md:h-8"
          disabled={controlsDisabled}
          focusableWhenDisabled
          onClick={() => void run("complete", onComplete)}
        >
          {ROLLOVER_COACHING_COPY.complete}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 data-[disabled]:opacity-50 md:h-8"
          disabled={controlsDisabled}
          focusableWhenDisabled
          onClick={() => void run("braindump", onReturnToBraindump)}
        >
          {ROLLOVER_COACHING_COPY.braindump}
        </Button>
      </div>

      <TaskDayPicker
        showTrigger={false}
        open={rescheduleOpen}
        onOpenChange={setRescheduleOpen}
        anchor={rescheduleRef}
        finalFocus={rescheduleRef}
        value={currentDate}
        options={dayOptions}
        onSelect={reschedule}
        title="Reschedule task"
        description={taskTitle}
        minDate={currentDate}
        selectionErrorMessage={ROLLOVER_COACHING_COPY.failure}
        disabled={disabled}
      />

      {pending ? (
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <LoaderCircleIcon
            className="size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          Saving…
        </p>
      ) : null}
      {disabled && disabledReason ? (
        <p className="text-xs text-muted-foreground">{disabledReason}</p>
      ) : null}
      {error ? <InlineError className="text-xs">{error}</InlineError> : null}
    </section>
  );
}

export { RolloverCoachingNotice };
