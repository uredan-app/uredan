"use client";

import type { PlannerReplicaConflict, PlannerReplicaQueuedChange } from "@/lib/planner-replica";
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
    default:
      return entityAttemptedChange(mutation);
  }
}

/** How Review names each entity kind (ADR 0055) inside a sentence. */
const ENTITY_NOUNS: Readonly<Record<string, string>> = {
  list: "List",
  label: "label",
  "saved-view": "saved view",
  "planner-preferences": "planner preferences",
  "trashed-task": "task in Trash"
};

/** A generic description of an entity change; each kind's own wording replaces it as it ships. */
function entityAttemptedChange(mutation: {
  kind: string;
  entityKind: string;
  name?: unknown;
  archived?: unknown;
}): string {
  const noun = ENTITY_NOUNS[mutation.entityKind] ?? "planner item";
  const action = mutation.kind.slice(mutation.entityKind.length + 1);
  const name =
    typeof mutation.name === "string" && mutation.name.trim() ? ` “${mutation.name}”` : "";
  if (action === "create") return `Create ${noun}${name}`;
  if (action === "set-archived") {
    return mutation.archived === false ? `Restore ${noun}${name}` : `Archive ${noun}${name}`;
  }
  if (action === "move") return `Move ${noun}${name}`;
  return `Change ${noun}${name}`;
}

function isEntityCreate(mutation: PlannerReplicaConflict["mutation"]): boolean {
  return "entityKind" in mutation && mutation.kind.endsWith("-create");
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

function groupByTask<T extends { taskId: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.taskId) ?? [];
    group.push(item);
    groups.set(item.taskId, group);
  }
  return groups;
}

/** Queued changes that wait for an entity create needing attention, listed under it. */
function HeldChanges({
  changes,
  note
}: {
  changes: readonly PlannerReplicaQueuedChange[];
  note: string;
}) {
  if (changes.length === 0) return null;
  return (
    <div className="grid gap-2 text-sm">
      <p className="font-medium">Waiting for this · {changes.length}</p>
      <ul className="grid gap-2">
        {changes.map((change) => (
          <li
            key={change.mutationId}
            className="rounded-md border border-border bg-background p-3 whitespace-pre-wrap break-words"
          >
            <span className="block font-medium">{change.taskTitle}</span>
            <span className="text-muted-foreground">{attemptedChange(change)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-5 text-muted-foreground">{note}</p>
    </div>
  );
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
  returnFocusRef
}: PlannerSyncConflictDialogProps) {
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (announcement && !workingId) resultRef.current?.focus();
  }, [announcement, workingId]);
  // A change held behind entity creates that need attention (ADR 0055) is listed under each of
  // those creates, since discarding any one sets it aside; one whose creates are not in this list
  // stays in its task's queue group.
  const conflictIds = new Set(conflicts.map(({ mutationId }) => mutationId));
  const heldByCreate = new Map<string, PlannerReplicaQueuedChange[]>();
  const listedChanges: PlannerReplicaQueuedChange[] = [];
  for (const change of queuedChanges) {
    const creates = (change.heldByAll ?? (change.heldBy ? [change.heldBy] : [])).filter((id) =>
      conflictIds.has(id)
    );
    for (const create of creates) {
      heldByCreate.set(create, [...(heldByCreate.get(create) ?? []), change]);
    }
    if (creates.length === 0) listedChanges.push(change);
  }
  const queuedTasks = groupByTask(listedChanges);
  const allQueuedByTask = groupByTask(queuedChanges);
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
            <h3 className="font-medium">Queued changes · {listedChanges.length}</h3>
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
          {listedChanges.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes are waiting to sync.</p>
          ) : null}
          {[...queuedTasks].map(([taskId, changes]) => {
            // Remove from queue covers the task's whole queue, held changes included.
            const taskChanges = allQueuedByTask.get(taskId) ?? changes;
            const heldElsewhere = taskChanges.length - changes.length;
            return (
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
                {heldElsewhere > 0 ? (
                  <p className="text-xs leading-5 text-muted-foreground">
                    {heldElsewhere} more {heldElsewhere === 1 ? "change waits" : "changes wait"} for
                    a List or label that needs attention, listed under it below.
                  </p>
                ) : null}
                <p className="text-xs leading-5 text-muted-foreground">
                  Remove all {taskChanges.length} queued{" "}
                  {taskChanges.length === 1 ? "change" : "changes"} for this task. Uredan checks the
                  synced version first and keeps your attempt in Set aside.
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
                          taskChanges.map((item) => item.mutationId)
                        ),
                      "Changes set aside. Your saved attempt is available below."
                    )
                  }
                >
                  {workingId === taskId ? "Checking…" : "Remove from queue"}
                </Button>
              </section>
            );
          })}
        </section>

        {pausedTasks.size > 0 ? (
          <section className="grid gap-3" aria-label="Set aside">
            <h3 className="font-medium">Set aside</h3>
            <p className="text-sm text-muted-foreground">
              These attempts stay on this device and will not upload until restored.
            </p>
            {[...pausedTasks].map(([taskId, items]) => {
              const create = items.find((item) => isEntityCreate(item.mutation));
              const held = items.flatMap((item) => heldByCreate.get(item.mutationId) ?? []);
              return (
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
                  <HeldChanges
                    changes={held}
                    note="They sync after this is restored to the queue. Discarding it sets them aside."
                  />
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
                  {create ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(workingId)}
                      onClick={() =>
                        void queueDecision(
                          create.mutationId,
                          () => onDiscard(create),
                          held.length > 0
                            ? "Saved attempt discarded. Changes that waited for it are set aside."
                            : "Saved attempt discarded."
                        )
                      }
                    >
                      {workingId === create.mutationId ? "Saving…" : "Discard saved attempt"}
                    </Button>
                  ) : null}
                  {!canRetryReadOnly ? (
                    <p className="text-sm text-muted-foreground">
                      Writable access is needed to restore changes.
                    </p>
                  ) : null}
                </section>
              );
            })}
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
                <HeldChanges
                  changes={heldByCreate.get(conflict.mutationId) ?? []}
                  note="They sync after this change does. Discarding it sets them aside, where you can restore them."
                />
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
