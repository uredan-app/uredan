"use client";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineError
} from "@uredan/ui";
import { useState } from "react";

type PlannerSyncConflictDialogProps = {
  open: boolean;
  conflicts: PlannerReplicaConflict[];
  onOpenChange: (open: boolean) => void;
  onDiscard: (conflict: PlannerReplicaConflict) => Promise<void>;
  onRetry: (conflict: PlannerReplicaConflict) => Promise<void>;
  canRetryReadOnly: boolean;
};

function conflictSummary(conflict: PlannerReplicaConflict): string {
  if (conflict.reason === "deleted" || conflict.reason === "not-found") {
    return "This task was removed on another device. Your attempted change is retained below.";
  }
  if (conflict.reason === "read-only") {
    return "Your access changed before this device could upload the change.";
  }
  if (conflict.reason === "already-exists") {
    return "A task with this identity already exists in the synced planner.";
  }
  if (conflict.reason === "invalid") {
    return "The server could not safely apply this older local change.";
  }
  return "The same task field changed elsewhere before this device synchronized.";
}

function attemptedChange(conflict: PlannerReplicaConflict): string {
  const mutation = conflict.mutation;
  switch (mutation.kind) {
    case "create":
      return `Create “${mutation.task.title}”`;
    case "patch":
      return Object.entries(mutation.values)
        .map(([field, value]) => `${field}: ${value === null ? "empty" : String(value)}`)
        .join(" · ");
    case "set-completion":
      return mutation.completed ? "Mark complete" : "Mark incomplete";
    case "correct-completed-timeline":
      return "Correct completed task timing";
    case "place":
      return mutation.plannedDate ? `Move to ${mutation.plannedDate}` : "Move to Braindump";
    case "assign-list":
      return mutation.listId ? "Assign to List" : "Move to Braindump";
    case "set-labels":
      return mutation.labels.length > 0 ? "Change labels" : "Remove all labels";
    case "delete":
      return "Delete task";
  }
}

function canRetry(conflict: PlannerReplicaConflict, canRetryReadOnly: boolean): boolean {
  if (conflict.status === "rejected") {
    return conflict.reason === "read-only" && canRetryReadOnly;
  }
  return (
    conflict.reason === "changed-field" &&
    conflict.serverTask !== null &&
    conflict.mutation.kind !== "create" &&
    conflict.mutation.kind !== "delete"
  );
}

export function PlannerSyncConflictDialog({
  open,
  conflicts,
  onOpenChange,
  onDiscard,
  onRetry,
  canRetryReadOnly
}: PlannerSyncConflictDialogProps) {
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolve(
    conflict: PlannerReplicaConflict,
    action: "discard" | "retry"
  ): Promise<void> {
    setWorkingId(conflict.mutationId);
    setError(null);
    try {
      await (action === "retry" ? onRetry(conflict) : onDiscard(conflict));
      if (conflicts.length === 1) onOpenChange(false);
    } catch {
      setError("This sync decision could not be saved. Try again.");
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (workingId) return;
        setError(null);
        onOpenChange(nextOpen);
      }}
      dismissible={!workingId}
    >
      <DialogContent closeButtonDisabled={Boolean(workingId)} className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Review changes that could not sync</DialogTitle>
          <DialogDescription>
            Uredan kept your attempted changes on this device. Resolve each item without blocking
            the rest of your planner.
          </DialogDescription>
        </DialogHeader>

        {error ? <InlineError>{error}</InlineError> : null}

        <div className="grid gap-3">
          {conflicts.map((conflict) => {
            const working = workingId === conflict.mutationId;
            return (
              <section
                key={conflict.mutationId}
                className="grid gap-3 rounded-lg border border-border bg-muted/50 p-4"
              >
                <div className="grid gap-1">
                  <h3 className="font-medium">{conflict.taskTitle}</h3>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {conflictSummary(conflict)}
                  </p>
                </div>
                <div className="rounded-md border border-border bg-background px-3 py-2 text-sm">
                  <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Attempted on this device
                  </span>
                  <span className="mt-1 block whitespace-pre-wrap break-words">
                    {attemptedChange(conflict)}
                  </span>
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={Boolean(workingId)}
                    onClick={() => void resolve(conflict, "discard")}
                  >
                    {working ? "Saving…" : "Discard local change"}
                  </Button>
                  {canRetry(conflict, canRetryReadOnly) ? (
                    <Button
                      type="button"
                      disabled={Boolean(workingId)}
                      onClick={() => void resolve(conflict, "retry")}
                    >
                      {working ? "Saving…" : "Try my change again"}
                    </Button>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
