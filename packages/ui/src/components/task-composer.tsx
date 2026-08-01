"use client";

import { LoaderCircleIcon, PlusIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { taskCardSurfaceClassName, type TaskPriority } from "./task-card";
import { TaskDayPicker, type TaskDayOption } from "./task-day-picker";
import { TaskDurationPicker, TaskPriorityPicker } from "./task-property-controls";

export type TaskComposerSubmitOptions = {
  openDetails: boolean;
  priority: TaskPriority;
  plannedMinutes: number | null;
  dueDate: string | null;
};

export type TaskComposerProps = {
  destinationId: string;
  destinationLabel: string;
  onSubmit: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  placeholder?: string;
  submitErrorMessage?: string;
  dueOptions?: TaskDayOption[];
  readOnly?: boolean;
  className?: string;
  inputClassName?: string;
};

function TaskComposer({
  destinationId,
  destinationLabel,
  onSubmit,
  placeholder = "Add",
  submitErrorMessage = "Task could not be added. Try again.",
  dueOptions = [],
  readOnly = false,
  className,
  inputClassName
}: TaskComposerProps) {
  const inputId = useId();
  const errorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [plannedMinutes, setPlannedMinutes] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showActions = title.trim().length > 0 || submitting || error !== null;

  async function submit(openDetails: boolean, restoreFocusAfterSubmit = false) {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || readOnly || submittingRef.current) return;

    const form = formRef.current;
    let focusMovedOutside = false;
    function markOutsideInteraction(event: Event) {
      const target = event.target;
      if (target instanceof Node && target !== document.body && !form?.contains(target)) {
        focusMovedOutside = true;
      }
    }

    if (restoreFocusAfterSubmit) {
      document.addEventListener("focusin", markOutsideInteraction);
      document.addEventListener("pointerdown", markOutsideInteraction, true);
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      await onSubmit(trimmedTitle, { openDetails, priority, plannedMinutes, dueDate });
      setTitle("");
      setPriority("none");
      setPlannedMinutes(null);
      setDueDate(null);
      if (restoreFocusAfterSubmit && !focusMovedOutside) {
        requestAnimationFrame(() => {
          const activeElement = document.activeElement;
          if (
            !focusMovedOutside &&
            (activeElement === document.body || formRef.current?.contains(activeElement))
          ) {
            inputRef.current?.focus();
          }
        });
      }
    } catch {
      setError(submitErrorMessage);
    } finally {
      if (restoreFocusAfterSubmit) {
        document.removeEventListener("focusin", markOutsideInteraction);
        document.removeEventListener("pointerdown", markOutsideInteraction, true);
      }
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(false, true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (submittingRef.current) return;
      setTitle("");
      setError(null);
      event.currentTarget.blur();
      return;
    }

    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit(true);
    }
  }

  return (
    <div data-slot="task-composer" className={cn("min-w-0", className)}>
      <form
        ref={formRef}
        data-task-composer={destinationId}
        data-actions-visible={showActions || undefined}
        aria-busy={submitting || undefined}
        onSubmit={handleSubmit}
        className={cn(
          taskCardSurfaceClassName,
          "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
        )}
      >
        <label htmlFor={inputId} className="sr-only">
          Add task to {destinationLabel}
        </label>
        <Input
          ref={inputRef}
          id={inputId}
          value={title}
          maxLength={240}
          placeholder={placeholder}
          disabled={readOnly}
          readOnly={submitting}
          aria-describedby={error ? errorId : undefined}
          aria-keyshortcuts="Enter Control+Enter Meta+Enter Escape"
          autoComplete="off"
          onChange={(event) => {
            setTitle(event.currentTarget.value);
            setError(null);
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            "h-11 border-0 bg-transparent px-1 py-1 text-[0.9375rem] font-semibold leading-5 shadow-none focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0",
            inputClassName
          )}
        />

        {showActions ? (
          <div
            data-slot="task-composer-actions"
            className="flex min-h-11 w-full min-w-0 items-center gap-0.5"
          >
            <TaskPriorityPicker
              value={priority}
              disabled={readOnly || submitting}
              onSelect={(value) => setPriority(value)}
            />
            <TaskDurationPicker
              value={plannedMinutes}
              disabled={readOnly || submitting}
              onSelect={(value) => setPlannedMinutes(value)}
            />
            <TaskDayPicker
              value={dueDate}
              options={dueOptions}
              trigger="icon"
              triggerLabel={`Due date for new task: ${dueDate ?? "Not set"}`}
              title="Due date"
              customDateLabel="Choose a due date"
              disabled={readOnly || submitting}
              onSelect={(value) => setDueDate(value)}
              className="text-muted-foreground"
            />
            <Button
              type="submit"
              size="icon-sm"
              variant="ghost"
              disabled={readOnly || submitting || !title.trim()}
              aria-label={`Add task to ${destinationLabel}`}
              className="ml-auto"
            >
              {submitting ? (
                <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
              ) : (
                <PlusIcon />
              )}
            </Button>
          </div>
        ) : null}
      </form>
      {error ? (
        <InlineError id={errorId} className="mt-2 px-2.5 py-1.5 text-xs">
          {error}
        </InlineError>
      ) : null}
    </div>
  );
}

export { TaskComposer };
