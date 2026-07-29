"use client";

import { errorMessage } from "@/lib/error-message";
import type { PlannerTask } from "@/lib/planner";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  buttonVariants
} from "@uredan/ui";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

type TaskDeleteDialogProps = {
  open: boolean;
  task: PlannerTask | null;
  deleting: boolean;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (task: PlannerTask) => void | Promise<void>;
};

export function TaskDeleteDialog({
  open,
  task,
  deleting,
  error,
  onOpenChange,
  onConfirm
}: TaskDeleteDialogProps) {
  const [confirmationError, setConfirmationError] = useState<string | null>(null);
  const displayedError = error ?? confirmationError;

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && deleting) return;
    setConfirmationError(null);
    onOpenChange(nextOpen);
  }

  async function confirmDeletion() {
    if (!task || deleting) return;
    setConfirmationError(null);
    try {
      await onConfirm(task);
    } catch (deleteFailure) {
      setConfirmationError(
        errorMessage(deleteFailure, "The task could not be deleted. Try again.")
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} dismissible={!deleting}>
      <DialogContent closeButtonDisabled={deleting}>
        <DialogHeader>
          <DialogTitle>Delete this task?</DialogTitle>
          <DialogDescription>
            {task
              ? `“${task.title}” will be removed from your planner.`
              : "This task will be removed from your planner."}
          </DialogDescription>
        </DialogHeader>
        {displayedError ? <InlineError>{displayedError}</InlineError> : null}
        <DialogFooter>
          <DialogClose disabled={deleting} className={buttonVariants({ variant: "outline" })}>
            Keep task
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={!task || deleting}
            onClick={() => void confirmDeletion()}
          >
            <Trash2Icon />
            {deleting ? "Deleting…" : "Delete task"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
