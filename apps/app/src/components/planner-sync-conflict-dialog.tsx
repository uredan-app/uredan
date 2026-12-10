"use client";

import type {
  PlannerReplicaConflict,
  PlannerReplicaQueuedChange,
  PlannerReplicaTaskMetadataCatalog
} from "@/lib/planner-replica";
import { PlannerQueueRecoveryError } from "@/lib/planner-queue-recovery-error";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineError
} from "@uredan/ui";
import { useEffect, useRef, useState, type RefObject } from "react";

type PlannerSyncConflictDialogProps = {
  open: boolean;
  conflicts: PlannerReplicaConflict[];
  onOpenChange: (open: boolean) => void;
  onDiscard: (conflict: PlannerReplicaConflict) => Promise<void>;
  onRetry: (conflict: PlannerReplicaConflict) => Promise<void>;
  canRetryReadOnly: boolean;
  queuedChanges?: PlannerReplicaQueuedChange[];
  syncError?: string | null;
  queueDisabledReason?: string | null;
  onSetAside?: (taskId: string, mutationIds: string[]) => Promise<void>;
  onRestore?: (taskId: string) => Promise<void>;
  onSyncRetry?: () => Promise<void>;
  syncDisabled?: boolean;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  /** What this device last read of the Lists and labels a conflict names; null when unknown. */
  referenceCatalog?: ConflictReferenceCatalog | null;
};

/**
 * What this device last read of its Lists and global labels. It tells a List or label archived
 * on another device apart from a stale one (ADR 0055): retrying sends the archived reference
 * again, so it can succeed only after the List or label is restored.
 */
export type ConflictReferenceCatalog = {
  /** Archived Lists by ID, with their names. */
  archivedLists: ReadonlyMap<string, string>;
  /** The IDs of the active global labels. */
  activeLabelIds: ReadonlySet<string>;
};

/** The reference catalog from the replica's saved task metadata catalog, or null without one. */
export function conflictReferenceCatalog(
  catalog: PlannerReplicaTaskMetadataCatalog | null
): ConflictReferenceCatalog | null {
  if (!catalog) return null;
  return {
    archivedLists: new Map(
      catalog.lists
        .filter(({ archivedAt }) => Boolean(archivedAt))
        .map(({ id, name }) => [id, name])
    ),
    activeLabelIds: new Set(
      catalog.globalLabels.filter(({ archived }) => !archived).map(({ id }) => id)
    )
  };
}

/** The names of the archived List or labels a `changed-field` conflict sent, or null. */
function archivedReference(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): { field: "listId" | "labels"; names: string[] } | null {
  if (!catalog || conflict.status !== "conflict" || conflict.reason !== "changed-field") {
    return null;
  }
  const mutation = conflict.mutation;
  if (mutation.kind === "assign-list" && mutation.listId !== null) {
    const name = catalog.archivedLists.get(mutation.listId);
    return name === undefined ? null : { field: "listId", names: [name] };
  }
  if (mutation.kind === "set-labels" && conflict.serverTask !== null) {
    // The server still has the labels this change started from, so it refused a label the change
    // added rather than a concurrent label change.
    const previous = new Set(mutation.previousLabelIds);
    const server = conflict.serverTask.labels.map(({ id }) => id);
    if (server.length !== previous.size || server.some((id) => !previous.has(id))) return null;
    const names = mutation.labels
      .filter(({ id }) => !previous.has(id) && !catalog.activeLabelIds.has(id))
      .map(({ name }) => name);
    return names.length === 0 ? null : { field: "labels", names };
  }
  return null;
}

function quotedNames(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length === 1
    ? quoted[0]!
    : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

function conflictSummary(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): string {
  const archived = archivedReference(conflict, catalog);
  if (archived?.field === "listId") {
    return `This change used the List ${quotedNames(archived.names)}, which was archived on another device. Restore the List to try the change again. Your attempted change is retained below.`;
  }
  if (archived?.field === "labels") {
    return archived.names.length === 1
      ? `This change added the label ${quotedNames(archived.names)}, which was archived on another device. Restore the label to try the change again. Your attempted change is retained below.`
      : `This change added the labels ${quotedNames(archived.names)}, which were archived on another device. Restore the labels to try the change again. Your attempted change is retained below.`;
  }
  // ADR 0055, "Delete wins": the task is still active, but a List or label it referenced is gone.
  if (conflict.reason === "deleted" && conflict.serverTask !== null) {
    if (conflict.fields.includes("listId")) {
      return "This change used a List that was removed on another device. Your attempted change is retained below.";
    }
    if (conflict.fields.includes("labels")) {
      return "This change used a label that was removed on another device. Your attempted change is retained below.";
    }
  }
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

function attemptedChange(conflict: Pick<PlannerReplicaConflict, "mutation">): string {
  const mutation = conflict.mutation;
  switch (mutation.kind) {
    case "create":
      return `Create “${mutation.task.title}”`;
    case "patch":
      return Object.entries(mutation.values)
        .map(([field, value]) => {
          const labels: Record<string, string> = {
            title: "Title",
            notes: "Notes",
            plannedMinutes: "Planned time",
            plannedStartMinutes: "Start time",
            priority: "Priority",
            dueDate: "Due date",
            dueTime: "Due time"
          };
          const display =
            value === null
              ? "Not set"
              : field === "plannedMinutes"
                ? `${value} minutes`
                : field === "plannedStartMinutes" && typeof value === "number"
                  ? `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`
                  : String(value);
          return `${labels[field] ?? "Task detail"}: ${display}`;
        })
        .join(" · ");
    case "set-completion":
      return mutation.completed ? "Mark complete" : "Mark incomplete";
    case "correct-completed-timeline":
      return `Correct completed task timing: ${String(Math.floor(mutation.plannedStartMinutes / 60)).padStart(2, "0")}:${String(mutation.plannedStartMinutes % 60).padStart(2, "0")} · ${mutation.plannedMinutes} minutes`;
    case "place":
      return mutation.plannedDate
        ? `Move to ${mutation.plannedDate}`
        : mutation.backlogWeekStart
          ? `Move to backlog for ${mutation.backlogWeekStart}`
          : "Move to Braindump";
    case "assign-list":
      return mutation.listId ? "Assign to List" : "Move to Braindump";
    case "set-labels":
      return mutation.labels.length > 0 ? "Change labels" : "Remove all labels";
    case "delete":
      return "Delete task";
    case "checklist-add":
      return mutation.items.length === 1
        ? `Add checklist item “${mutation.items[0]?.title ?? ""}”`
        : `Add ${mutation.items.length} checklist items`;
    case "checklist-reorder":
      return "Reorder checklist";
    case "checklist-remove":
      return "Remove checklist item";
    case "checklist-restore":
      return "Restore checklist item";
    case "split-duration":
      return `Split into ${mutation.originalPlannedMinutes} and ${mutation.createdPlannedMinutes} minutes`;
    case "group-as-checklist":
      return `Group ${mutation.sources.length} tasks as “${mutation.title}”`;
  }
}

function canRetry(
  conflict: PlannerReplicaConflict,
  canRetryReadOnly: boolean,
  catalog: ConflictReferenceCatalog | null
): boolean {
  if (conflict.status === "rejected") {
    return conflict.reason === "read-only" && canRetryReadOnly;
  }
  return (
    conflict.reason === "changed-field" &&
    // A retry would send the archived List or label again and conflict again.
    archivedReference(conflict, catalog) === null &&
    conflict.serverTask !== null &&
    conflict.mutation.kind !== "create" &&
    conflict.mutation.kind !== "delete"
  );
}

function groupByTask<T extends { taskId: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.taskId) ?? [];
    group.push(item);
    groups.set(item.taskId, group);
  }
  return groups;
}

export function PlannerSyncConflictDialog({
  open,
  conflicts,
  onOpenChange,
  onDiscard,
  onRetry,
  canRetryReadOnly,
  queuedChanges = [],
  syncError = null,
  queueDisabledReason = null,
  onSetAside,
  onRestore,
  onSyncRetry,
  syncDisabled = false,
  returnFocusRef,
  referenceCatalog = null
}: PlannerSyncConflictDialogProps) {
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (announcement && !workingId) resultRef.current?.focus();
  }, [announcement, workingId]);
  const queuedTasks = groupByTask(queuedChanges);
  const pausedTasks = groupByTask(conflicts.filter((item) => item.status === "paused"));
  const settledConflicts = conflicts.filter((item) => item.status !== "paused");

  async function queueDecision(id: string, action: () => Promise<void>, message: string) {
    setWorkingId(id);
    setError(null);
    setAnnouncement(null);
    try {
      await action();
      setAnnouncement(message);
    } catch (cause) {
      setError(
        cause instanceof PlannerQueueRecoveryError
          ? cause.message
          : "This sync decision could not be saved. Your changes are still kept on this device. Try again."
      );
    } finally {
      setWorkingId(null);
    }
  }

  async function resolve(
    conflict: PlannerReplicaConflict,
    action: "discard" | "retry"
  ): Promise<void> {
    setWorkingId(conflict.mutationId);
    setError(null);
    try {
      await (action === "retry" ? onRetry(conflict) : onDiscard(conflict));
      if (conflicts.length === 1 && queuedChanges.length === 0) onOpenChange(false);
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
        setAnnouncement(null);
        onOpenChange(nextOpen);
      }}
      dismissible={!workingId}
    >
      <DialogContent
        finalFocus={returnFocusRef}
        closeButtonDisabled={Boolean(workingId)}
        className="max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Review changes that could not sync</DialogTitle>
          <DialogDescription>
            Review queued changes and saved attempts on this device. Removing changes from the queue
            keeps a copy here and does not undo changes already saved to Uredan.
          </DialogDescription>
        </DialogHeader>

        {error ? <InlineError>{error}</InlineError> : null}
        {announcement ? (
          <p ref={resultRef} tabIndex={-1} role="status" className="text-sm outline-none">
            {announcement}
          </p>
        ) : null}

        <section className="grid gap-3" aria-label="Queued changes">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-medium">Queued changes · {queuedChanges.length}</h3>
            {onSyncRetry ? (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(workingId) || syncDisabled}
                onClick={() =>
                  void queueDecision(
                    "sync",
                    onSyncRetry,
                    "Sync checked. Review any changes still waiting."
                  )
                }
              >
                {workingId === "sync" ? "Retrying…" : "Retry sync"}
              </Button>
            ) : null}
          </div>
          {syncError && !queuedChanges.some((item) => item.failed) ? (
            <p className="text-sm text-muted-foreground">
              Sync could not complete. No individual failing change was identified.
            </p>
          ) : null}
          {queueDisabledReason ? (
            <p className="text-sm text-muted-foreground">{queueDisabledReason}</p>
          ) : null}
          {queuedChanges.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes are waiting to sync.</p>
          ) : null}
          {[...queuedTasks].map(([taskId, changes]) => (
            <section
              key={taskId}
              className="grid min-w-0 gap-3 rounded-lg border border-border p-4"
              aria-label={changes[0]!.taskTitle}
            >
              <h4 className="break-words font-medium">{changes[0]!.taskTitle}</h4>
              <ul className="grid gap-2">
                {changes.map((change) => (
                  <li
                    key={change.mutationId}
                    data-sync-failed={change.failed || undefined}
                    className={`rounded-md border p-3 text-sm ${change.failed ? "border-destructive" : "border-border"}`}
                  >
                    <span
                      className={
                        change.failed ? "font-medium text-foreground" : "text-muted-foreground"
                      }
                    >
                      {change.failed
                        ? "Could not sync this change"
                        : change.heldBy
                          ? "Waiting for a List or label that needs attention"
                          : "Waiting to sync"}
                    </span>
                    <p className="mt-1 whitespace-pre-wrap break-words">
                      {attemptedChange(change)}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="text-xs leading-5 text-muted-foreground">
                Remove all {changes.length} queued {changes.length === 1 ? "change" : "changes"} for
                this task. Uredan checks the synced version first and keeps your attempt in Set
                aside.
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(workingId) || Boolean(queueDisabledReason) || !onSetAside}
                onClick={() =>
                  void queueDecision(
                    taskId,
                    () =>
                      onSetAside!(
                        taskId,
                        changes.map((item) => item.mutationId)
                      ),
                    "Changes set aside. Your saved attempt is available below."
                  )
                }
              >
                {workingId === taskId ? "Checking…" : "Remove from queue"}
              </Button>
            </section>
          ))}
        </section>

        {pausedTasks.size > 0 ? (
          <section className="grid gap-3" aria-label="Set aside">
            <h3 className="font-medium">Set aside</h3>
            <p className="text-sm text-muted-foreground">
              These attempts stay on this device and will not upload until restored.
            </p>
            {[...pausedTasks].map(([taskId, items]) => (
              <section
                key={taskId}
                className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/50 p-4"
              >
                <h4 className="break-words font-medium">{items[0]!.taskTitle}</h4>
                <ul className="grid gap-2 text-sm">
                  {items.map((item) => (
                    <li key={item.mutationId} className="whitespace-pre-wrap break-words">
                      {attemptedChange(item)}
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    Boolean(workingId) ||
                    Boolean(queueDisabledReason) ||
                    !canRetryReadOnly ||
                    !onRestore
                  }
                  onClick={() =>
                    void queueDecision(
                      taskId,
                      () => onRestore!(taskId),
                      "Saved attempt restored to the queue."
                    )
                  }
                >
                  {workingId === taskId ? "Restoring…" : "Restore to queue"}
                </Button>
                {!canRetryReadOnly ? (
                  <p className="text-sm text-muted-foreground">
                    Writable access is needed to restore changes.
                  </p>
                ) : null}
              </section>
            ))}
          </section>
        ) : null}

        <div className="grid gap-3">
          {settledConflicts.map((conflict) => {
            const working = workingId === conflict.mutationId;
            return (
              <section
                key={conflict.mutationId}
                className="grid gap-3 rounded-lg border border-border bg-muted/50 p-4"
              >
                <div className="grid gap-1">
                  <h3 className="font-medium">{conflict.taskTitle}</h3>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {conflictSummary(conflict, referenceCatalog)}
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
                  {canRetry(conflict, canRetryReadOnly, referenceCatalog) ? (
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
