"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { TASK_TITLE_MAX_LENGTH } from "../lib/task-content-limits";
import { Button, buttonVariants } from "./button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "./dialog";
import { Input } from "./input";

export type TaskGroupingDialogProps = {
  count: number;
  error?: string | null;
  onOpenChange(open: boolean): void;
  onSuggestTitle?: () => Promise<string>;
  onSubmit(title: string): void | Promise<void>;
  open: boolean;
  saving?: boolean;
};

type TaskGroupingDialogFormProps = Pick<
  TaskGroupingDialogProps,
  "count" | "error" | "onSubmit" | "onSuggestTitle" | "saving"
>;

function TaskGroupingDialogForm({
  count,
  error = null,
  onSubmit,
  onSuggestTitle,
  saving = false
}: TaskGroupingDialogFormProps) {
  const [title, setTitle] = useState("");
  const [suggestionState, setSuggestionState] = useState<
    "idle" | "loading" | "suggested" | "failed"
  >("idle");
  const titleRevision = useRef(0);
  const requested = useRef(false);

  useEffect(() => {
    if (!onSuggestTitle || requested.current) return;
    requested.current = true;
    let active = true;
    setSuggestionState("loading");
    void onSuggestTitle()
      .then((suggestedTitle) => {
        if (!active) return;
        if (titleRevision.current > 0) {
          setSuggestionState("idle");
          return;
        }
        setTitle(suggestedTitle);
        setSuggestionState("suggested");
      })
      .catch(() => {
        if (active) setSuggestionState(titleRevision.current > 0 ? "idle" : "failed");
      });
    return () => {
      active = false;
    };
  }, [onSuggestTitle]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = title.trim();
    if (!normalized || saving) return;
    void onSubmit(normalized);
  }

  return (
    <DialogContent closeButtonDisabled={saving} className="max-w-md">
      <form onSubmit={submit}>
        <DialogHeader>
          <DialogTitle>Group {count} tasks into a checklist</DialogTitle>
          <DialogDescription>
            Create one parent task. The selected tasks move inside its checklist and keep their task
            details.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-5 space-y-2">
          <label htmlFor="grouped-task-title" className="text-sm font-medium">
            Parent task title
          </label>
          <Input
            id="grouped-task-title"
            autoFocus
            maxLength={TASK_TITLE_MAX_LENGTH}
            required
            value={title}
            disabled={saving}
            onChange={(event) => {
              titleRevision.current += 1;
              setSuggestionState("idle");
              setTitle(event.currentTarget.value);
            }}
            aria-describedby={error ? "grouped-task-error" : undefined}
            aria-invalid={Boolean(error) || undefined}
          />
          {suggestionState === "loading" ? (
            <p role="status" className="text-xs text-muted-foreground">
              Suggesting a title…
            </p>
          ) : suggestionState === "suggested" ? (
            <p role="status" className="text-xs text-muted-foreground">
              AI suggestion — review before creating.
            </p>
          ) : suggestionState === "failed" ? (
            <p className="text-xs text-muted-foreground">
              A title suggestion is unavailable. Enter a title yourself.
            </p>
          ) : null}
          {error ? (
            <p id="grouped-task-error" role="alert" className="text-sm text-error-foreground">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter className="mt-5">
          <DialogClose disabled={saving} className={buttonVariants({ variant: "outline" })}>
            Cancel
          </DialogClose>
          <Button type="submit" disabled={saving || title.trim().length === 0}>
            {saving ? "Grouping…" : "Create parent task"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function TaskGroupingDialog({
  count,
  error = null,
  onOpenChange,
  onSubmit,
  onSuggestTitle,
  open,
  saving = false
}: TaskGroupingDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!saving}>
      {open ? (
        <TaskGroupingDialogForm
          count={count}
          error={error}
          onSubmit={onSubmit}
          onSuggestTitle={onSuggestTitle}
          saving={saving}
        />
      ) : null}
    </Dialog>
  );
}

export { TaskGroupingDialog };
