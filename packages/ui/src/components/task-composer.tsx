"use client";

import { LoaderCircleIcon, PlusIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";

export type TaskComposerSubmitOptions = {
  openDetails: boolean;
};

export type TaskComposerProps = {
  destinationId: string;
  destinationLabel: string;
  onSubmit: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  placeholder?: string;
  submitErrorMessage?: string;
  readOnly?: boolean;
  className?: string;
  inputClassName?: string;
};

function TaskComposer({
  destinationId,
  destinationLabel,
  onSubmit,
  placeholder = "Add a task",
  submitErrorMessage = "Task could not be added. Try again.",
  readOnly = false,
  className,
  inputClassName
}: TaskComposerProps) {
  const inputId = useId();
  const errorId = useId();
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(openDetails: boolean) {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || readOnly || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      await onSubmit(trimmedTitle, { openDetails });
      setTitle("");
    } catch {
      setError(submitErrorMessage);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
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
        data-task-composer={destinationId}
        aria-busy={submitting || undefined}
        onSubmit={handleSubmit}
        className="flex min-w-0 items-center gap-2"
      >
        <label htmlFor={inputId} className="sr-only">
          Add task to {destinationLabel}
        </label>
        <Input
          id={inputId}
          value={title}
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
            "border-transparent bg-transparent shadow-none focus-visible:bg-background",
            inputClassName
          )}
        />
        <Button
          type="submit"
          size="icon-sm"
          variant="ghost"
          disabled={readOnly || submitting || !title.trim()}
          aria-label={`Add task to ${destinationLabel}`}
        >
          {submitting ? (
            <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" />
          ) : (
            <PlusIcon />
          )}
        </Button>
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
