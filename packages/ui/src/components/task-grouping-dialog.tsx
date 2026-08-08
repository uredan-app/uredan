"use client";

import { useState, type FormEvent } from "react";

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
  onSubmit(title: string): void | Promise<void>;
  open: boolean;
  saving?: boolean;
};

type TaskGroupingDialogFormProps = Pick<
  TaskGroupingDialogProps,
  "count" | "error" | "onSubmit" | "saving"
>;

function TaskGroupingDialogForm({
  count,
  error = null,
  onSubmit,
  saving = false
}: TaskGroupingDialogFormProps) {
  const [title, setTitle] = useState("");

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
            Create one parent task. The selected tasks become checklist items and move to
            recoverable Trash.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-5 space-y-2">
          <label htmlFor="grouped-task-title" className="text-sm font-medium">
            Parent task title
          </label>
          <Input
            id="grouped-task-title"
            autoFocus
            maxLength={240}
            required
            value={title}
            disabled={saving}
            onChange={(event) => setTitle(event.currentTarget.value)}
            aria-describedby={error ? "grouped-task-error" : undefined}
            aria-invalid={Boolean(error) || undefined}
          />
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
  open,
  saving = false
}: TaskGroupingDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!saving}>
      {open ? (
        <TaskGroupingDialogForm count={count} error={error} onSubmit={onSubmit} saving={saving} />
      ) : null}
    </Dialog>
  );
}

export { TaskGroupingDialog };
