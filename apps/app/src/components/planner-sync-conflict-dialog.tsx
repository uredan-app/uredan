"use client";

import type {
  PlannerReplicaConflict,
  PlannerReplicaQueuedChange,
  PlannerReplicaTaskMetadataCatalog
} from "@/lib/planner-replica";
import {
  CHECKLIST_RULE_MESSAGES,
  checklistRuleTask,
  splitSourceViolation
} from "@/lib/checklist-rules";
import { PlannerQueueRecoveryError } from "@/lib/planner-queue-recovery-error";
import {
  nameCollision,
  renameRefusal,
  takenNameCreate,
  TakenNameResolutionError,
  type NameCollision,
  type NameCollisionEntity,
  type TakenNameCreate,
  type TakenNameDecision
} from "@/lib/planner-sync-protocol/entity-name-collision";
import {
  groupConflictRegroups,
  groupRetryDestination,
  planChecklistAddRetry,
  type GroupSourcePlacement,
  planChecklistRemoveRetry,
  planChecklistReorderRetry
} from "@/lib/planner-sync-protocol/checklists";
import {
  listRetryLists,
  parseListEdit,
  planListRetry,
  type ListRetryList
} from "@/lib/planner-sync-protocol/list-retry";
import {
  labelRetryLabels,
  parseLabelEdit,
  planLabelRetry,
  type LabelRetryLabel
} from "@/lib/planner-sync-protocol/label-retry";
import {
  parseSavedViewEdit,
  planSavedViewRetry,
  savedViewRetryViews,
  type SavedViewRetryView
} from "@/lib/planner-sync-protocol/saved-view-retry";
import {
  effectiveStatusCatalog,
  planStatusRetry,
  queuedShownStatusChange,
  type StatusCatalogRecord,
  type StatusRetryPlan
} from "@/lib/planner-sync-protocol/status";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineError,
  Input
} from "@uredan/ui";
import { getPlannerWeekStart } from "@/lib/planner";
import {
  saveDeviceAttachmentFile,
  type AttachmentReviewState,
  type DeviceAttachmentFile
} from "@/lib/task-commands/attachments";
import { restoreAsNewTaskCopy } from "@/lib/planner-sync-protocol/restore-retry";
import { MAX_TASK_ATTACHMENTS } from "@/lib/task-attachments-client";
import { addDays, format, parseISO } from "date-fns";
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";

type PlannerSyncConflictDialogProps = {
  open: boolean;
  conflicts: PlannerReplicaConflict[];
  onOpenChange: (open: boolean) => void;
  onDiscard: (conflict: PlannerReplicaConflict) => Promise<void>;
  onRetry: (conflict: PlannerReplicaConflict) => Promise<void>;
  /**
   * Use existing and Rename for a label or saved-view create refused for a taken name (ADR 0055,
   * Track B step B3b). Without it, Review offers Discard only for that create.
   */
  onResolveTakenName?: (
    conflict: PlannerReplicaConflict,
    decision: TakenNameDecision
  ) => Promise<void>;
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
  /**
   * The cached Status workflows a Status Retry is rebuilt against (`status-catalog`), so Review
   * offers Retry only where the rebuild can queue it; null while the replica cannot answer for
   * them. Without it, Review plans against the server task's workflow alone.
   */
  statusCatalogs?: readonly StatusCatalogRecord[] | null;
  /**
   * Where a task is as this device shows it, so a group's Review says where Group again puts the
   * checklist, or why it cannot (`groupRetryDestination`). Without it, Review offers no Group
   * again.
   */
  currentTask?: (taskId: string) => GroupSourcePlacement | undefined;
  /**
   * The owner's today in their timezone (`YYYY-MM-DD`), so Review labels a day as Planner does:
   * "today", "tomorrow", or the weekday and date. Without it, Review gives the full date.
   */
  today?: string;
  /**
   * This device's copy of each file in Review, and the server's file count per task
   * (`useAttachmentReview`), so a refused file offers Save file, and Upload again only where it
   * can help (`attachmentConflictReview`). Without it, a file's Review offers Discard only.
   */
  attachmentReview?: AttachmentReviewState | null;
};

/** What a group's Review reads on this device besides the conflict (`groupReview`). */
type GroupReviewContext = {
  currentTask?: (taskId: string) => GroupSourcePlacement | undefined;
  today?: string;
};

/**
 * What the Status Retry rebuild reads on this device besides the conflict: the queued changes,
 * which can leave only the server able to say which status the task shows, and the cached
 * workflows (`undefined` when the dialog was given none).
 */
type StatusRetryContext = {
  queuedChanges: readonly PlannerReplicaQueuedChange[];
  statusCatalogs: readonly StatusCatalogRecord[] | null | undefined;
  /** Every conflict this review lists, so a change held behind one of their creates names it. */
  conflicts: readonly PlannerReplicaConflict[];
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
  /**
   * The Lists this device shows, the server's with this device's queued changes folded in, when
   * the replica serves them. A List conflict offers Retry only with them (`planListRetry`).
   */
  lists?: ReadonlyMap<string, ListRetryList> | null;
  /** The names of every List this device last read, by ID, so Review can name a destination. */
  listNames?: ReadonlyMap<string, string>;
  /**
   * The labels this device shows, global and List-scoped, the server's with this device's queued
   * changes folded in, when the replica serves them. A label conflict offers Retry only with them
   * (`planLabelRetry`).
   */
  labels?: ReadonlyMap<string, LabelRetryLabel> | null;
  /**
   * The saved views this device shows, the server's with this device's queued changes folded
   * in, when the replica serves them. A saved-view conflict offers Retry only with them
   * (`planSavedViewRetry`).
   */
  savedViews?: ReadonlyMap<string, SavedViewRetryView> | null;
};

/**
 * The reference catalog from the replica's saved task metadata catalog and its projected Lists
 * and labels, or null without a saved catalog.
 */
export function conflictReferenceCatalog(
  catalog: PlannerReplicaTaskMetadataCatalog | null,
  projectedLists: Parameters<typeof listRetryLists>[0] | null = null,
  projectedLabels: Parameters<typeof labelRetryLabels>[0] | null = null,
  projectedSavedViews: Parameters<typeof savedViewRetryViews>[0] | null = null
): ConflictReferenceCatalog | null {
  if (!catalog) return null;
  return {
    savedViews: projectedSavedViews ? savedViewRetryViews(projectedSavedViews) : null,
    lists: projectedLists ? listRetryLists(projectedLists) : null,
    listNames: new Map(catalog.lists.map(({ id, name }) => [id, name])),
    labels: projectedLabels ? labelRetryLabels(projectedLabels) : null,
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

/**
 * The entity create, listed in this review, that holds one of the task's queued changes deciding
 * its shown status (a List move or completion change), named for a sentence, such as "the new
 * List “Errands”". Null when none of those changes waits for a listed create.
 */
function shownStatusChangeBlocker(taskId: string, statusRetry: StatusRetryContext): string | null {
  const creates = new Map(
    statusRetry.conflicts
      .filter(({ mutation }) => isEntityCreate(mutation))
      .map(({ mutationId, mutation }) => [mutationId, mutation])
  );
  for (const change of statusRetry.queuedChanges) {
    const { kind, taskId: changed } = change.mutation as { kind: string; taskId?: string };
    if (changed !== taskId || (kind !== "assign-list" && kind !== "set-completion")) continue;
    for (const id of change.heldByAll ?? (change.heldBy ? [change.heldBy] : [])) {
      const create = creates.get(id) as { kind: string; entityKind: string } | undefined;
      if (!create) continue;
      const noun = ENTITY_NOUNS[create.entityKind] ?? "planner item";
      const name = entityCreateName(create);
      return `the new ${noun}${name ? ` “${name}”` : ""}`;
    }
  }
  return null;
}

function quotedNames(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  return quoted.length === 1
    ? quoted[0]!
    : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

/**
 * Review for Status and List-label changes (ADR 0032 and ADR 0026, 2026-11-08 amendments): why
 * the server refused the change, and whether Retry can rebuild it (`CONFLICT_RETRY_REBUILDERS`).
 * The server task carries its current workflow and the conflict names an archived List or label,
 * so each reason is told from the conflict alone. A Status change runs the rebuild's own plan
 * (`planStatusRetry`) against that workflow, so Review offers Retry exactly where the rebuild
 * queues. Null leaves the conflict to the general wording and Retry rule.
 */
function statusOrListLabelReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null,
  statusRetry: StatusRetryContext
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation;
  const server = conflict.serverTask;
  if (conflict.status !== "conflict" || server === null) return null;
  const retained = "Your attempted change is retained below.";
  if (mutation.kind === "set-status") {
    // After a queued List move or completion change, only the server's row can say which status
    // the task shows, so the rebuild waits for it to sync (`queuedShownStatusChange`). The task
    // is on the server, so it is no capture.
    const shownStatusPending = queuedShownStatusChange(server.id, statusRetry.queuedChanges, []);
    const task = { ...server, shownStatusPending };
    // The summary explains the change from the server's view: the workflow its task carries.
    const plan = planStatusRetry(task, mutation, {
      catalogId: mutation.catalogId,
      // The server task carries the workflow's statuses only while Statuses are on for it.
      enabled: server.statusOptions !== undefined,
      assignByDefault: false,
      statuses: server.statusOptions ?? []
    });
    // The rebuild runs the same plan against the cached workflow, and cannot run until the
    // replica answers for it. Retry is offered only where it queues too.
    const { statusCatalogs } = statusRetry;
    const rebuild: StatusRetryPlan =
      statusCatalogs === undefined
        ? plan
        : statusCatalogs === null
          ? { kind: "unresolved" }
          : planStatusRetry(task, mutation, effectiveStatusCatalog(statusCatalogs, server.listId));
    const rebuildable = (candidate: StatusRetryPlan) =>
      candidate.kind === "queue" || candidate.kind === "unchanged";
    const retry = rebuildable(plan);
    // The conflict stays until the queued change syncs; Retry is offered once it has. A change
    // held behind a create this review lists syncs only once that conflict is resolved, so the
    // summary names it.
    if (plan.kind === "unresolved" && shownStatusPending) {
      const blocker = shownStatusChangeBlocker(server.id, statusRetry);
      return {
        summary: blocker
          ? `Another change to this task is waiting for ${blocker}, which also needs review here. Retry is available once both have synced. ${retained}`
          : `Another change to this task is still waiting to sync. Retry is available once it has. ${retained}`,
        retry: false
      };
    }
    // The server's workflow allows the change, but the cached one this device rebuilds it
    // against does not yet, or the replica cannot answer for it yet.
    if (retry && !rebuildable(rebuild)) {
      return {
        summary: `This device is still catching up with this task's statuses. Retry is available once it has. ${retained}`,
        retry: false
      };
    }
    // Sync refuses reopening a completed recurring occurrence through a status; Retry reopens it
    // through its Reopen action first.
    if (plan.kind === "queue" && plan.reopen) {
      return {
        summary: `This recurring task was completed on another device. Retry reopens it, then sets the status. ${retained}`,
        retry
      };
    }
    if (conflict.localTask !== null && conflict.localTask.listId !== server.listId) {
      return { summary: `The task moved to another List. ${retained}`, retry };
    }
    if (plan.kind === "refused" || plan.kind === "unresolved") {
      const reason = plan.kind === "refused" ? plan.reason : "missing";
      const summary =
        reason === "disabled"
          ? "Statuses are turned off for this task's List."
          : reason === "recurring-complete"
            ? "Complete this recurring task with its Complete action."
            : "This status no longer exists.";
      return { summary: `${summary} ${retained}`, retry: false };
    }
    const definition = server.statusOptions?.find(({ id }) => id === mutation.statusId);
    if (definition && definition.category !== mutation.expectedCategory) {
      return { summary: `This status now means something else. ${retained}`, retry };
    }
    return { summary: `Status changed on another device. ${retained}`, retry };
  }
  if (mutation.kind === "set-list-labels") {
    if (conflict.fields.includes("listId") || server.listId !== mutation.listId) {
      return { summary: `The task moved to another List. ${retained}`, retry: false };
    }
    if (conflict.reason === "deleted") {
      return {
        summary: `This change used a label that was removed on another device. ${retained}`,
        retry: false
      };
    }
    // Resending an archived List or a newly added archived label conflicts again, so these stay
    // for Discard until the owner restores what was archived.
    if (conflict.fields.includes("archivedList")) {
      const name = catalog?.archivedLists.get(mutation.listId);
      return {
        summary: `${
          name === undefined
            ? "This change used a List that was archived on another device."
            : `This change used the List ${quotedNames([name])}, which was archived on another device.`
        } Restore the List to try the change again. ${retained}`,
        retry: false
      };
    }
    if (conflict.fields.includes("archivedLabel")) {
      // With one newly added label, that label is the archived one.
      const previous = new Set(mutation.previousLabelIds);
      const added = mutation.labels.filter(({ id }) => !previous.has(id));
      return {
        summary: `${
          added.length === 1
            ? `This change added the label ${quotedNames([added[0]!.name])}, which was archived on another device.`
            : "This change added a label that was archived on another device."
        } Restore the label to try the change again. ${retained}`,
        retry: false
      };
    }
  }
  return null;
}

/**
 * Review for checklist, split, and grouping changes (ADR 0034, 2026-11-08 amendment): why the
 * server refused the change, and whether Retry can rebuild it (`CONFLICT_RETRY_REBUILDERS`). Each
 * kind runs its rebuild's own plan against the parent the server task shows, so Review offers
 * Retry exactly where the rebuild queues, and says where the rebuilt change goes when that
 * differs from what the owner saw. Null leaves the conflict to the general wording and Retry
 * rule.
 */
function checklistReview(
  conflict: PlannerReplicaConflict
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation;
  const server = conflict.serverTask;
  if (conflict.status !== "conflict" || server === null) return null;
  const retained = "Your attempted change is retained below.";
  if (mutation.kind === "checklist-add") {
    const plan = planChecklistAddRetry(server, mutation);
    if (plan.kind === "refused") {
      return { summary: `${CHECKLIST_RULE_MESSAGES[plan.violation]} ${retained}`, retry: false };
    }
    const one = mutation.items.length === 1;
    if (plan.kind === "unchanged") {
      return {
        summary: `The checklist already has ${one ? "this item" : "these items"}. ${retained}`,
        retry: true
      };
    }
    if (plan.atEnd) {
      const them = one ? "it" : "them";
      return {
        summary: `The checklist changed on another device, and the items next to ${them} are gone. Retry adds ${them} at the end of the checklist. ${retained}`,
        retry: true
      };
    }
    return { summary: `The checklist changed on another device. ${retained}`, retry: true };
  }
  if (mutation.kind === "checklist-reorder") {
    const plan = planChecklistReorderRetry(server, mutation);
    if (plan.kind === "unchanged") {
      if (plan.reason === "gone") {
        return {
          summary: `This item is no longer on the checklist, so there is nothing to move. ${retained}`,
          retry: true
        };
      }
      // Says which neighbour placed it: another order can satisfy the same anchors.
      const placement = plan.placement;
      const where =
        placement.kind === "after"
          ? `already follows ${quotedNames([placement.title])}`
          : placement.kind === "before"
            ? `already comes before ${quotedNames([placement.title])}`
            : placement.kind === "start"
              ? "is already first"
              : "is already last";
      return { summary: `This item ${where} on the checklist. ${retained}`, retry: true };
    }
    if (plan.atEnd) {
      return {
        summary: `The checklist changed on another device, and the items next to it are gone. Retry moves it to the end of the checklist. ${retained}`,
        retry: true
      };
    }
    return { summary: `The checklist changed on another device. ${retained}`, retry: true };
  }
  if (mutation.kind === "checklist-remove") {
    const plan = planChecklistRemoveRetry(server, mutation);
    return {
      summary:
        plan.kind === "unchanged"
          ? `This item is no longer on the checklist, so there is nothing to remove. ${retained}`
          : `The checklist changed on another device. Retry removes the item and moves it to Trash. ${retained}`,
      retry: true
    };
  }
  // Discard only (`CONFLICT_DISCARD_ONLY_KINDS`): the item stays removed.
  if (mutation.kind === "checklist-restore") {
    return {
      summary:
        conflict.reason === "deleted"
          ? `This item was deleted forever on another device, so Undo can't put it back. ${retained}`
          : `This item or its checklist changed on another device, so Undo can't put it back. ${retained}`,
      retry: false
    };
  }
  // Discard only (`CONFLICT_DISCARD_ONLY_KINDS`): the task stays as the server has it. Says why
  // from the task now: a split rule it breaks, else the estimate the durations were chosen from.
  // A task removed on another device carries no server task and keeps the general wording.
  if (mutation.kind === "split-duration") {
    const violation = splitSourceViolation(checklistRuleTask(server));
    return {
      summary: `${
        violation !== null
          ? CHECKLIST_RULE_MESSAGES[violation]
          : server.plannedMinutes !== mutation.expectedPlannedMinutes
            ? "This task's planned time changed on another device, so the split no longer fits it."
            : "This task changed on another device, so the split can't be applied."
      } ${retained}`,
      retry: false
    };
  }
  return null;
}

/** How Review names the List details a `list-update` changes. */
const LIST_FIELD_NAMES: Readonly<Record<string, string>> = {
  name: "name",
  icon: "icon",
  colorToken: "color"
};

/**
 * Review for a conflicted group (ADR 0034, 2026-11-08 amendment), keyed to its kind. The parent
 * was never created, so the conflict carries no server task, only the fields of the sources that
 * changed. A source that is gone, or that a grouping rule now refuses, keeps the group for
 * Discard: Group again never groups fewer tasks than the owner chose. When a source only moved
 * to another List or placement (`groupConflictRegroups`), Review runs the rebuild's own check
 * (`groupRetryDestination`) on the sources as this device shows them: sources that no longer
 * share the day or List they shared stay for Discard, and Group again names where it puts the
 * checklist when that differs from what the owner saw. Without `currentTask`, it offers no Group
 * again. Null for any other change.
 */
function groupReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null,
  { currentTask, today }: GroupReviewContext
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation;
  if (
    mutation.kind !== "group-as-checklist" ||
    conflict.status !== "conflict" ||
    conflict.reason !== "changed-field"
  ) {
    return null;
  }
  const retained = "Your attempted change is retained below.";
  const fields = conflict.fields;
  if (fields.includes("task")) {
    return {
      summary: `A selected task was deleted or moved to Trash on another device, so the group can't include every task. ${retained}`,
      retry: false
    };
  }
  const rule = fields.includes("parentTaskId")
    ? "nested-source"
    : fields.includes("checklist")
      ? "source-has-checklist"
      : fields.includes("recurrence")
        ? "recurring-source"
        : null;
  if (rule) {
    return {
      summary: `A selected task changed on another device. ${CHECKLIST_RULE_MESSAGES[rule]} ${retained}`,
      retry: false
    };
  }
  if (!groupConflictRegroups(fields)) {
    return { summary: `A selected task changed on another device. ${retained}`, retry: false };
  }
  const moved =
    fields.length === 2
      ? "A selected task moved on another device."
      : fields[0] === "listId"
        ? "A selected task moved to another List on another device."
        : "A selected task was planned for another day or week on another device.";
  // Without this device's view, Review cannot say where Group again goes, so it offers none.
  if (!currentTask) return { summary: `${moved} ${retained}`, retry: false };
  const sources = mutation.sources.map(({ taskId }) => currentTask(taskId));
  if (sources.some((source) => source === undefined)) {
    return {
      summary: `${moved} This device no longer shows every selected task, so they can't be grouped again. ${retained}`,
      retry: false
    };
  }
  const destination = groupRetryDestination(mutation.sources, sources as GroupSourcePlacement[]);
  if (destination.kind === "apart") {
    const grouped = mutation.sources[0]!;
    const placement = grouped.plannedDate
      ? "on the same day"
      : grouped.backlogWeekStart
        ? "in the same week’s backlog"
        : "all in Braindump";
    const list = grouped.listId ? "in the same List" : "all without a List";
    const apart = [destination.placement && placement, destination.list && list]
      .filter(Boolean)
      .join(" or ");
    return {
      summary: `${moved} These tasks are no longer ${apart}, so they can't be grouped again. ${retained}`,
      retry: false
    };
  }
  if (destination.kind === "same") {
    return {
      summary: `${moved} Group again groups the same tasks as they are now. ${retained}`,
      retry: true
    };
  }
  const { plan, leaves } = destination;
  const listName = (listId: string) =>
    catalog?.lists?.get(listId)?.name ?? catalog?.listNames?.get(listId);
  const list = plan.listId
    ? listName(plan.listId)
      ? `in “${listName(plan.listId)}”`
      : "in the List they share"
    : "without a List";
  const placement = plan.placement?.plannedDate
    ? `planned for ${plannerDayLabel(plan.placement.plannedDate, today)}`
    : plan.placement?.backlogWeekStart
      ? `in ${plannerBacklogLabel(plan.placement.backlogWeekStart, today)}`
      : "in Braindump";
  // Every source Group again takes out of where another device moved it, by the title the owner
  // grouped: nothing moves without Review saying so.
  const left = leaves.map(({ index, listId, placement: from }) => {
    const parts = [
      listId && (listName(listId) ? `out of “${listName(listId)}”` : "out of its List"),
      from?.plannedDate
        ? `off ${plannerDayLabel(from.plannedDate, today)}`
        : from?.backlogWeekStart && `out of ${plannerBacklogLabel(from.backlogWeekStart, today)}`
    ].filter(Boolean);
    return `“${mutation.sources[index]!.title}” ${parts.join(" and ")}`;
  });
  const takes = left.length > 0 ? `, and takes ${left.join(", ")}` : "";
  return {
    summary: `${moved} Group again puts the checklist ${list}, ${placement}${takes}. ${retained}`,
    retry: true
  };
}

/**
 * A day as Planner labels it (`createTaskDayOptions`): "today" and "tomorrow" against the owner's
 * today in their timezone, else the weekday and date, with the year only when it differs. Without
 * `today`, the full date (`formatAccessibleDate`).
 */
function plannerDayLabel(date: string, today: string | undefined): string {
  if (!today) return format(parseISO(date), "EEEE, MMMM d, yyyy");
  if (date === today) return "today";
  if (date === format(addDays(parseISO(today), 1), "yyyy-MM-dd")) return "tomorrow";
  return format(
    parseISO(date),
    date.slice(0, 4) === today.slice(0, 4) ? "EEEE, MMMM d" : "EEEE, MMMM d, yyyy"
  );
}

/** A weekly backlog as Planner labels it: this or next week's, else the week's first day. */
function plannerBacklogLabel(weekStart: string, today: string | undefined): string {
  if (today) {
    const thisWeek = getPlannerWeekStart(today);
    if (weekStart === thisWeek) return "this week’s backlog";
    if (weekStart === format(addDays(parseISO(thisWeek), 7), "yyyy-MM-dd")) {
      return "next week’s backlog";
    }
  }
  const sameYear = today !== undefined && weekStart.slice(0, 4) === today.slice(0, 4);
  return `the backlog for the week of ${format(parseISO(weekStart), sameYear ? "MMMM d" : "MMMM d, yyyy")}`;
}

/**
 * Review for List changes (ADR 0055, Track B): why the server refused the change, and whether
 * Retry can rebuild it (`CONFLICT_RETRY_REBUILDERS`). An edit runs the rebuild's own plan
 * (`planListRetry`) over the Lists this device shows, so Review offers Retry exactly where the
 * rebuild queues; without them it offers none. A create is never retried: the changes waiting for
 * it were queued before it. Null for any other change.
 */
function listReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation as unknown as { kind: string; entityKind?: unknown };
  if (mutation.entityKind !== "list" || conflict.status === "paused") return null;
  const retained = "Your attempted change is retained below.";
  const removed = { summary: `This List was removed on another device. ${retained}`, retry: false };
  if (conflict.reason === "deleted" || conflict.reason === "not-found") return removed;
  if (conflict.reason === "read-only" && mutation.kind === "list-create") {
    return {
      summary: "Your access changed before this device could upload the change.",
      retry: false
    };
  }
  if (mutation.kind === "list-create") {
    return {
      summary:
        conflict.reason === "already-exists"
          ? `This List was removed on another device, or its identity is already in use, so it cannot be created again. ${retained}`
          : conflict.status === "rejected"
            ? `The List it belongs in was removed, or this List would be nested more than four levels deep. ${retained}`
            : `The List it belongs in was archived on another device. ${retained}`,
      retry: false
    };
  }
  const change = parseListEdit(conflict.mutation);
  // Any other List change keeps the general wording, and no Retry.
  if (!change) return null;
  if (conflict.status === "rejected" && conflict.reason !== "read-only") {
    return {
      summary:
        change.kind === "list-move"
          ? `The List could not move there: the destination was removed, or the move would nest Lists more than four levels deep. ${retained}`
          : "The server could not safely apply this older local change.",
      retry: false
    };
  }
  const plan = catalog?.lists ? planListRetry(change, catalog.lists) : null;
  if (plan?.kind === "refused") {
    if (plan.reason === "removed") return removed;
    const destination =
      change.kind === "list-move" && change.parentListId !== null
        ? catalog?.lists?.get(change.parentListId)?.name
        : undefined;
    const summary =
      plan.reason === "destination-archived"
        ? `${
            destination === undefined
              ? "This change moved the List into a List that was archived on another device."
              : `This change moved the List into ${quotedNames([destination])}, which was archived on another device.`
          } Restore that List to try the change again.`
        : plan.reason === "destination-missing"
          ? "This change moved the List into a List that was removed on another device."
          : plan.reason === "not-synced"
            ? "This List has not synced yet, so the change can be tried again only once it has."
            : "Moving the List there now would put it inside itself or nest Lists more than four levels deep.";
    return { summary: `${summary} ${retained}`, retry: false };
  }
  const retry = plan !== null;
  if (conflict.reason === "read-only") {
    return { summary: "Your access changed before this device could upload the change.", retry };
  }
  if (plan?.kind === "unchanged") {
    return { summary: `This List already shows your change. ${retained}`, retry };
  }
  if (change.kind === "list-update") {
    const fields = conflict.fields
      .map((field) => LIST_FIELD_NAMES[field])
      .filter((field): field is string => field !== undefined);
    const details =
      fields.length === 0
        ? "details"
        : fields.length === 1
          ? fields[0]!
          : `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
    return { summary: `This List's ${details} changed on another device. ${retained}`, retry };
  }
  if (change.kind === "list-move") {
    return { summary: `This List moved on another device. ${retained}`, retry };
  }
  return { summary: `This List changed on another device. ${retained}`, retry };
}

/**
 * List wording for a queued or conflicted List change; null for any other change, which keeps
 * the general entity wording.
 */
function listAttemptedChange(mutation: { kind: string; entityKind: string }): string | null {
  if (mutation.entityKind !== "list") return null;
  if (mutation.kind === "list-create") {
    const name = (mutation as { list?: { name?: unknown } }).list?.name;
    return typeof name === "string" ? `Create List “${name}”` : null;
  }
  const change = parseListEdit(mutation);
  switch (change?.kind) {
    case "list-update": {
      const { values } = change;
      const parts = [
        ...(values.name !== undefined ? [`Rename to “${values.name}”`] : []),
        ...(values.icon !== undefined
          ? [values.icon === null ? "Remove icon" : "Change icon"]
          : []),
        ...(values.colorToken !== undefined
          ? [values.colorToken === null ? "Remove color" : "Change color"]
          : [])
      ];
      return parts.join(" · ");
    }
    case "list-move":
      return change.parentListId === change.previousParentListId
        ? "Reorder List"
        : change.parentListId === null
          ? "Move List to the top level"
          : "Move List into another List";
    case "list-set-archived":
      return change.archived ? "Archive List" : "Restore List";
    default:
      return null;
  }
}

/** How Review names the label details a `label-update` changes. */
const LABEL_FIELD_NAMES: Readonly<Record<string, string>> = {
  name: "name",
  icon: "icon",
  colorToken: "color"
};

/**
 * Review for label changes (ADR 0055, Track B step B2), global and List-scoped: why the server
 * refused the change, and whether Retry can rebuild it (`CONFLICT_RETRY_REBUILDERS`). An edit runs
 * the rebuild's own plan (`planLabelRetry`) over the labels and Lists this device shows, so Review
 * offers Retry exactly where the rebuild queues; without the labels it offers none. A create is
 * never retried: the changes waiting for it were queued before it. Null for any other change.
 */
/** A label or saved-view create refused for a taken name, and what has the name (B3b). */
type TakenNameReview = { create: TakenNameCreate; collision: NameCollision | null };

/**
 * The refused create and its name collision (ADR 0055, Track B step B3b), over the labels or
 * saved views this device shows; null for any other conflict, and while Review cannot read them,
 * when it keeps the general wording and Discard only.
 */
function takenNameReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): TakenNameReview | null {
  if (conflict.status !== "conflict" || conflict.reason !== "already-exists") return null;
  const create = takenNameCreate(conflict.mutation);
  if (!create) return null;
  const entities = create.kind === "label-create" ? catalog?.labels : catalog?.savedViews;
  if (!entities) return null;
  return { create, collision: nameCollision(create, entities.values()) };
}

/** The entities a Rename checks its name against, as `takenNameReview` read them. */
function takenNameCatalog(
  create: TakenNameCreate,
  catalog: ConflictReferenceCatalog | null
): NameCollisionEntity[] {
  const entities = create.kind === "label-create" ? catalog?.labels : catalog?.savedViews;
  return entities ? [...entities.values()] : [];
}

/** Why a create's name is taken, and what Review offers for it. */
function takenNameSummary(
  { create, collision }: TakenNameReview,
  catalog: ConflictReferenceCatalog | null,
  retained: string
): string {
  const noun = create.kind === "label-create" ? "label" : "saved view";
  if (!collision) {
    return `This ${noun}'s identity is already in use, so it cannot be created again. ${retained}`;
  }
  const name = quotedNames([collision.existing.name]);
  switch (collision.kind) {
    case "usable":
      return create.kind === "label-create"
        ? `A label named ${name} already exists. Use it for the changes waiting below, or rename this one.`
        : `A saved view named ${name} already exists. Use it, or rename this one.`;
    case "archived":
      return `A ${noun} named ${name} is archived. Rename this one, or restore ${name} from Archived items in Tasks instead.`;
    case "queued":
      return `A ${noun} named ${name} is waiting to sync on this device. Rename this one.`;
    case "other-scope": {
      const listId = collision.existing.listId ?? null;
      const listName = listId === null ? null : (catalog?.listNames?.get(listId) ?? null);
      const where =
        listId === null
          ? `A label named ${name} already exists outside this List.`
          : listName === null
            ? `Another List already has a label named ${name}.`
            : `The List ${quotedNames([listName])} already has a label named ${name}.`;
      return `${where} Label names are unique across your labels, so rename this one.`;
    }
  }
}

/**
 * Rename's name field for a refused create (B3b): filled with the attempted name and selected
 * when it opens. A name the device can tell the server would refuse, or that the replica refuses,
 * keeps the field open, focused, and marked invalid, with the reason under it.
 */
function TakenNameRename({
  create,
  catalog,
  working,
  disabled,
  onSave,
  onCancel
}: {
  create: TakenNameCreate;
  catalog: readonly NameCollisionEntity[];
  working: boolean;
  disabled: boolean;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(create.name);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const refusalId = useId();
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const refused = renameRefusal(create, name, catalog);
    if (refused) {
      setRefusal(refused);
      inputRef.current?.focus();
      return;
    }
    setRefusal(null);
    try {
      await onSave(name.trim());
    } catch (cause) {
      if (!(cause instanceof TakenNameResolutionError && cause.field === "name")) throw cause;
      setRefusal(cause.message);
      inputRef.current?.focus();
    }
  }

  return (
    <form className="grid gap-2" onSubmit={(event) => void save(event)}>
      <label htmlFor={inputId} className="text-sm font-medium">
        New name
      </label>
      <Input
        ref={inputRef}
        id={inputId}
        value={name}
        maxLength={100}
        // Read-only rather than disabled while saving, so a refusal can return focus to it.
        readOnly={disabled}
        aria-invalid={refusal ? true : undefined}
        aria-describedby={refusal ? refusalId : undefined}
        onChange={(event) => {
          setName(event.currentTarget.value);
          setRefusal(null);
        }}
      />
      {refusal ? (
        <p id={refusalId} role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" disabled={disabled} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={disabled}>
          {working ? "Saving…" : "Save name"}
        </Button>
      </div>
    </form>
  );
}

function labelReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation as unknown as {
    kind: string;
    entityKind?: unknown;
    label?: { listId?: unknown };
  };
  if (mutation.entityKind !== "label" || conflict.status === "paused") return null;
  const retained = "Your attempted change is retained below.";
  const removed = {
    summary: `This label was removed on another device. ${retained}`,
    retry: false
  };
  if (conflict.reason === "deleted" || conflict.reason === "not-found") return removed;
  if (conflict.reason === "read-only" && mutation.kind === "label-create") {
    return {
      summary: "Your access changed before this device could upload the change.",
      retry: false
    };
  }
  if (mutation.kind === "label-create") {
    const scoped = typeof mutation.label?.listId === "string";
    const taken = takenNameReview(conflict, catalog);
    return {
      summary: taken
        ? takenNameSummary(taken, catalog, retained)
        : conflict.reason === "already-exists"
          ? `This label's name is already in use, or its identity is, so it cannot be created again. ${retained}`
          : conflict.status === "rejected"
            ? scoped
              ? `The List it belongs in was removed, or it already has 500 labels. ${retained}`
              : `You already have 500 labels. ${retained}`
            : `The List it belongs in was archived on another device. ${retained}`,
      retry: false
    };
  }
  const change = parseLabelEdit(conflict.mutation);
  // Any other label change keeps the general wording, and no Retry.
  if (!change) return null;
  const plan = catalog?.labels
    ? planLabelRetry(change, catalog.labels, catalog.lists ?? null)
    : null;
  if (plan?.kind === "refused") {
    if (plan.reason === "removed") return removed;
    const listId = catalog?.labels?.get(change.entityId)?.listId;
    const listName = listId ? catalog?.lists?.get(listId)?.name : undefined;
    const summary =
      plan.reason === "list-archived"
        ? `${
            listName === undefined
              ? "This label's List was archived on another device."
              : `This label's List ${quotedNames([listName])} was archived on another device.`
          } Restore that List to try the change again.`
        : plan.reason === "list-missing"
          ? "This label's List was removed on another device."
          : plan.reason === "name-taken" && change.kind === "label-update"
            ? `Another label is already named ${quotedNames([change.values.name ?? ""])}.`
            : "This label has not synced yet, so the change can be tried again only once it has.";
    return { summary: `${summary} ${retained}`, retry: false };
  }
  if (conflict.status === "rejected" && conflict.reason !== "read-only") {
    return {
      summary: "The server could not safely apply this older local change.",
      retry: false
    };
  }
  if (conflict.reason === "already-exists" && change.kind === "label-update") {
    return {
      summary: `Another label is already named ${quotedNames([change.values.name ?? ""])}. ${retained}`,
      retry: false
    };
  }
  const retry = plan !== null;
  if (conflict.reason === "read-only") {
    return { summary: "Your access changed before this device could upload the change.", retry };
  }
  if (plan?.kind === "unchanged") {
    return { summary: `This label already shows your change. ${retained}`, retry };
  }
  if (change.kind === "label-update") {
    const fields = conflict.fields
      .map((field) => LABEL_FIELD_NAMES[field])
      .filter((field): field is string => field !== undefined);
    const details =
      fields.length === 0
        ? "details"
        : fields.length === 1
          ? fields[0]!
          : `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
    return { summary: `This label's ${details} changed on another device. ${retained}`, retry };
  }
  if (change.kind === "label-move") {
    return { summary: `This label moved on another device. ${retained}`, retry };
  }
  return { summary: `This label changed on another device. ${retained}`, retry };
}

/**
 * Label wording for a queued or conflicted label change; null for any other change, which keeps
 * the general entity wording.
 */
function labelAttemptedChange(mutation: { kind: string; entityKind: string }): string | null {
  if (mutation.entityKind !== "label") return null;
  if (mutation.kind === "label-create") {
    const name = (mutation as { label?: { name?: unknown } }).label?.name;
    return typeof name === "string" ? `Create label “${name}”` : null;
  }
  const change = parseLabelEdit(mutation);
  switch (change?.kind) {
    case "label-update": {
      const { values } = change;
      const parts = [
        ...(values.name !== undefined ? [`Rename to “${values.name}”`] : []),
        ...(values.icon !== undefined
          ? [values.icon === null ? "Remove icon" : "Change icon"]
          : []),
        ...(values.colorToken !== undefined ? ["Change color"] : [])
      ];
      return parts.join(" · ");
    }
    case "label-move":
      return "Reorder label";
    case "label-set-archived":
      return change.archived ? "Archive label" : "Restore label";
    default:
      return null;
  }
}

/** How Review names the saved-view details a `saved-view-update` changes. */
const SAVED_VIEW_FIELD_NAMES: Readonly<Record<string, string>> = {
  name: "name",
  definition: "filters"
};

/**
 * Review for saved-view changes (ADR 0055, Track B step B3), as `labelReview` does for labels: an
 * edit runs the rebuild's own plan (`planSavedViewRetry`) over the views this device shows, so
 * Review offers Retry exactly where the rebuild queues; without them it offers none. A create is
 * never retried. Null for any other change.
 */
function savedViewReview(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null
): { summary: string; retry: boolean } | null {
  const mutation = conflict.mutation as unknown as { kind: string; entityKind?: unknown };
  if (mutation.entityKind !== "saved-view" || conflict.status === "paused") return null;
  const retained = "Your attempted change is retained below.";
  const removed = {
    summary: `This saved view was removed on another device. ${retained}`,
    retry: false
  };
  const accessChanged = "Your access changed before this device could upload the change.";
  if (conflict.reason === "deleted" || conflict.reason === "not-found") return removed;
  if (mutation.kind === "saved-view-create") {
    const taken = takenNameReview(conflict, catalog);
    return {
      summary:
        conflict.reason === "read-only"
          ? accessChanged
          : taken
            ? takenNameSummary(taken, catalog, retained)
            : conflict.reason === "already-exists"
              ? `This saved view's name is already in use, or its identity is, so it cannot be created again. ${retained}`
              : `It names a List or label that no longer exists, or you already have 100 saved views. ${retained}`,
      retry: false
    };
  }
  const change = parseSavedViewEdit(conflict.mutation);
  // Any other saved-view change keeps the general wording, and no Retry.
  if (!change) return null;
  const plan = catalog?.savedViews ? planSavedViewRetry(change, catalog.savedViews) : null;
  const takenName =
    change.kind === "saved-view-update"
      ? `Another saved view is already named ${quotedNames([change.values.name ?? ""])}.`
      : null;
  if (plan?.kind === "refused") {
    if (plan.reason === "removed") return removed;
    const summary =
      plan.reason === "name-taken" && takenName
        ? takenName
        : "This saved view has not synced yet, so the change can be tried again only once it has.";
    return { summary: `${summary} ${retained}`, retry: false };
  }
  if (conflict.status === "rejected" && conflict.reason !== "read-only") {
    return {
      summary:
        change.kind === "saved-view-update" && change.values.definition !== undefined
          ? `Its filters name a List or label that no longer exists. ${retained}`
          : "The server could not safely apply this older local change.",
      retry: false
    };
  }
  if (conflict.reason === "already-exists" && takenName) {
    return { summary: `${takenName} ${retained}`, retry: false };
  }
  const retry = plan !== null;
  if (conflict.reason === "read-only") return { summary: accessChanged, retry };
  if (plan?.kind === "unchanged") {
    return { summary: `This saved view already shows your change. ${retained}`, retry };
  }
  if (change.kind === "saved-view-update") {
    const fields = conflict.fields
      .map((field) => SAVED_VIEW_FIELD_NAMES[field])
      .filter((field): field is string => field !== undefined);
    const details = fields.length === 0 ? "details" : fields.join(" and ");
    return {
      summary: `This saved view's ${details} changed on another device. ${retained}`,
      retry
    };
  }
  if (change.kind === "saved-view-move") {
    return { summary: `This saved view moved on another device. ${retained}`, retry };
  }
  return { summary: `This saved view changed on another device. ${retained}`, retry };
}

/** Saved-view wording for a queued or conflicted saved-view change; null for any other change. */
function savedViewAttemptedChange(mutation: { kind: string; entityKind: string }): string | null {
  if (mutation.entityKind !== "saved-view") return null;
  if (mutation.kind === "saved-view-create") {
    const name = (mutation as { view?: { name?: unknown } }).view?.name;
    return typeof name === "string" ? `Save view “${name}”` : null;
  }
  const change = parseSavedViewEdit(mutation);
  switch (change?.kind) {
    case "saved-view-update": {
      const { values } = change;
      return [
        ...(values.name !== undefined ? [`Rename to “${values.name}”`] : []),
        ...(values.definition !== undefined ? ["Change filters"] : [])
      ].join(" · ");
    }
    case "saved-view-move":
      return "Reorder saved view";
    case "saved-view-set-archived":
      return change.archived ? "Archive saved view" : "Restore saved view";
    default:
      return null;
  }
}

/**
 * Review of a file (ADR 0056, "Conflicts and recovery"): why the server refused it, this device's
 * copy for Save file, and whether Upload again can help. Upload again needs that copy and the
 * task on this device, as its rebuild does (`CONFLICT_RETRY_REBUILDERS`), and never helps a task
 * deleted forever, one that already has 20 files, or an upload the server keeps under this
 * identity with other values. A removal the server refused because its file is on another task
 * says so. Null leaves any other change to the general wording and Retry rule.
 */
function attachmentConflictReview(
  conflict: PlannerReplicaConflict,
  review: AttachmentReviewState | null | undefined,
  group: GroupReviewContext
): { summary: string; upload: boolean; file: DeviceAttachmentFile | null } | null {
  const { mutation } = conflict;
  if (mutation.kind === "remove-attachment") {
    return conflict.status === "rejected" && conflict.reason === "invalid"
      ? {
          summary:
            "This file moved to another task before the removal synced. Your attempted change is retained below.",
          upload: false,
          file: null
        }
      : null;
  }
  if (mutation.kind !== "add-attachment") return null;
  const file = review?.files.get(mutation.attachmentId) ?? null;
  const copy = file
    ? " Save the file to keep a copy."
    : review
      ? " This device no longer keeps the file."
      : "";
  if (conflict.status === "conflict") {
    return {
      summary: `The server already has a different file under this upload's identity.${copy}`,
      upload: false,
      file
    };
  }
  if (conflict.reason === "not-found") {
    return {
      summary: `This task was deleted forever, so the file can't be attached.${copy}`,
      upload: false,
      file
    };
  }
  const uploadable = file !== null && group.currentTask?.(conflict.taskId) !== undefined;
  if (conflict.reason === "read-only") {
    return {
      summary: `Your access changed before this file could upload.${copy}`,
      upload: uploadable,
      file
    };
  }
  if ((review?.taskFileCounts?.get(conflict.taskId) ?? 0) >= MAX_TASK_ATTACHMENTS) {
    return {
      summary: `This task already has ${MAX_TASK_ATTACHMENTS} files, so this one can't be attached.${copy}`,
      upload: false,
      file
    };
  }
  return {
    summary: uploadable
      ? "The server couldn't keep this upload. Upload again sends the file from this device, or save it to keep a copy."
      : `The server couldn't keep this upload.${copy}`,
    upload: uploadable,
    file
  };
}

/**
 * Restore from Trash (Track B step B4). For a task deleted forever on another device, Retry is
 * **Restore as new task** (B4b2), which its `CONFLICT_RETRY_REBUILDERS` entry rebuilds as a copy,
 * and the copy says what the copy leaves out. Every other answer stays for Discard, which leaves
 * the task where the server has it, with the general wording: a `changed-field` restore conflict
 * comes only from a closed recurring occurrence, which this device never queues
 * (`restoreQueueable`).
 */
function restoreReview(
  conflict: PlannerReplicaConflict,
  writable: boolean,
  catalog: ConflictReferenceCatalog | null = null
): { summary: string | null; retry: boolean } | null {
  if (conflict.mutation.kind !== "restore") return null;
  if (conflict.status !== "conflict" || conflict.reason !== "deleted") {
    return { summary: null, retry: false };
  }
  // The copy keeps only a List and labels this device shows active (`restoredCopy`), so the
  // sentence names the rest once Review has read them.
  const references = catalog
    ? {
        lists: catalog.lists ?? null,
        labels: catalog.labels ?? null,
        ...(catalog.listNames ? { listNames: catalog.listNames } : {})
      }
    : undefined;
  const restore = writable ? ` ${restoreAsNewTaskCopy(conflict.mutation.task, references)}` : "";
  return {
    summary: `This task was deleted forever on another device, so it can't be restored.${restore} Your attempted change is retained below.`,
    retry: writable
  };
}

/**
 * A move inside a List (ADR 0055, Track B step B5; offline catalog UX amendment of 2026-12-14)
 * offers Discard only: an order in a List the task has left, or in one that is archived or
 * removed, means nothing to retry. Null for any other change.
 */
function organizationOrderReview(
  conflict: PlannerReplicaConflict
): { summary: string; retry: false } | null {
  // Only the handler's List refusals name `listId` and carry the task; a task that is gone
  // (Trash or deleted forever) settles as `deleted` with no fields and no task, and keeps the
  // general message.
  if (
    conflict.mutation.kind !== "set-organization-order" ||
    conflict.serverTask === null ||
    !conflict.fields.includes("listId")
  ) {
    return null;
  }
  if (conflict.reason === "deleted") {
    return {
      summary:
        "This task's List was archived or removed before its new order synced. Your attempted change is retained below.",
      retry: false
    };
  }
  // Only a task now in another List left it. A conflict that leaves it in the same List (a full
  // List, or an order changed elsewhere) keeps the general wording.
  if (
    conflict.reason === "changed-field" &&
    conflict.serverTask.listId !== conflict.mutation.listId
  ) {
    return {
      summary:
        "This task moved to another List before its new order synced. Your attempted change is retained below.",
      retry: false
    };
  }
  return null;
}

function conflictSummary(
  conflict: PlannerReplicaConflict,
  catalog: ConflictReferenceCatalog | null,
  statusRetry: StatusRetryContext,
  group: GroupReviewContext = {},
  attachmentReview: AttachmentReviewState | null = null,
  writable = false
): string {
  const restoring = restoreReview(conflict, writable, catalog)?.summary;
  if (restoring) return restoring;
  const review =
    organizationOrderReview(conflict) ??
    statusOrListLabelReview(conflict, catalog, statusRetry) ??
    checklistReview(conflict) ??
    listReview(conflict, catalog) ??
    groupReview(conflict, catalog, group) ??
    labelReview(conflict, catalog) ??
    savedViewReview(conflict, catalog) ??
    attachmentConflictReview(conflict, attachmentReview, group);
  if (review) return review.summary;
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
    case "set-organization-order":
      return "Move within its List";
    case "set-labels":
      return mutation.labels.length > 0 ? "Change labels" : "Remove all labels";
    case "delete":
      return "Delete task";
    case "restore":
      return `Restore “${mutation.task.title}” from Trash`;
    case "set-status":
      return `Set status to “${mutation.status.name}”`;
    case "set-list-labels":
      return mutation.labels.length > 0 ? "Change List labels" : "Remove all List labels";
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
    case "add-attachment":
      return `Attach “${mutation.filename}”`;
    case "remove-attachment":
      return "Remove attachment";
    default:
      return (
        listAttemptedChange(mutation) ??
        labelAttemptedChange(mutation) ??
        savedViewAttemptedChange(mutation) ??
        entityAttemptedChange(mutation)
      );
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
  const named =
    entityCreateName(mutation) ??
    (typeof mutation.name === "string" && mutation.name.trim() ? mutation.name : null);
  const name = named ? ` “${named}”` : "";
  if (action === "create") return `Create ${noun}${name}`;
  if (action === "set-archived") {
    return mutation.archived === false ? `Restore ${noun}${name}` : `Archive ${noun}${name}`;
  }
  if (action === "move") return `Move ${noun}${name}`;
  return `Change ${noun}${name}`;
}

/**
 * The name a List or label create gives its new item, which it carries inside `list` or `label`
 * (`listCreateMutationSchema`, `labelCreateMutationSchema`); null for any other change.
 */
function entityCreateName(mutation: { kind: string }): string | null {
  const created =
    mutation.kind === "list-create"
      ? (mutation as { list?: { name?: unknown } }).list
      : mutation.kind === "label-create"
        ? (mutation as { label?: { name?: unknown } }).label
        : undefined;
  const name = created?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

function isEntityCreate(mutation: PlannerReplicaConflict["mutation"]): boolean {
  return "entityKind" in mutation && mutation.kind.endsWith("-create");
}

function canRetry(
  conflict: PlannerReplicaConflict,
  canRetryReadOnly: boolean,
  catalog: ConflictReferenceCatalog | null,
  statusRetry: StatusRetryContext,
  group: GroupReviewContext = {},
  attachmentReview: AttachmentReviewState | null = null
): boolean {
  // A List, label, or saved-view change offers Retry only where its rebuild queues
  // (`listReview`, `labelReview`, `savedViewReview`); it carries no server task.
  const entity =
    listReview(conflict, catalog) ??
    labelReview(conflict, catalog) ??
    savedViewReview(conflict, catalog);
  if (entity) return entity.retry && (conflict.status !== "rejected" || canRetryReadOnly);
  // A move inside a List offers Discard only (`organizationOrderReview`).
  if (conflict.mutation.kind === "set-organization-order") return false;
  // A restore offers Restore as new task only for a task deleted forever (`restoreReview`).
  const restoring = restoreReview(conflict, canRetryReadOnly);
  if (restoring) return restoring.retry;
  // Group again is keyed to its kind: a group's parent was never created, so its conflict carries
  // no server task (`groupReview`).
  const grouping = groupReview(conflict, catalog, group);
  if (grouping) return grouping.retry;
  // Upload again writes the queue, so it needs writable access whatever the server said.
  const file = attachmentConflictReview(conflict, attachmentReview, group);
  if (file) return file.upload && canRetryReadOnly;
  if (conflict.status === "rejected") {
    return conflict.reason === "read-only" && canRetryReadOnly;
  }
  return (
    conflict.reason === "changed-field" &&
    // A retry would send the archived List or label again and conflict again.
    archivedReference(conflict, catalog) === null &&
    // A Status, List-label, or checklist change Retry cannot rebuild stays for Discard.
    ((statusOrListLabelReview(conflict, catalog, statusRetry) ?? checklistReview(conflict))
      ?.retry ??
      true) &&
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
  note,
  setAsideIf = null
}: {
  changes: readonly PlannerReplicaQueuedChange[];
  note: string;
  /**
   * For a create Use existing can resolve (B3b): its entity, whose own edits Use existing sets
   * aside, and the existing name; each such edit says so.
   */
  setAsideIf?: { entityId: string; name: string } | null;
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
            {setAsideIf &&
            (change.mutation as { entityId?: unknown }).entityId === setAsideIf.entityId ? (
              <span className="mt-1 block text-xs text-muted-foreground">
                Set aside if you use {quotedNames([setAsideIf.name])}
              </span>
            ) : null}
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
  onResolveTakenName,
  canRetryReadOnly,
  queuedChanges = [],
  syncError = null,
  queueDisabledReason = null,
  onSetAside,
  onRestore,
  onSyncRetry,
  syncDisabled = false,
  returnFocusRef,
  referenceCatalog = null,
  statusCatalogs,
  currentTask,
  today,
  attachmentReview = null
}: PlannerSyncConflictDialogProps) {
  const groupContext: GroupReviewContext = { currentTask, today };
  const statusRetry: StatusRetryContext = { queuedChanges, statusCatalogs, conflicts };
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  // The refused create whose Rename field is open (B3b), and the button that opened it.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const renameButtons = useRef(new Map<string, HTMLButtonElement>());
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
      // Restore as new task stays open to say where the task went: the copy is new, so nothing
      // on the page says so where focus returns.
      if (action === "retry" && conflict.mutation.kind === "restore") {
        const title = conflict.mutation.task.title;
        // A task restored elsewhere before this Retry is back as itself, and no copy was made.
        setAnnouncement(
          currentTask?.(conflict.taskId)
            ? `“${title}” is already back in your tasks.`
            : `Restored “${title}” as a new task.`
        );
        return;
      }
      if (conflicts.length === 1 && queuedChanges.length === 0) onOpenChange(false);
    } catch {
      setError("This sync decision could not be saved. Try again.");
    } finally {
      setWorkingId(null);
    }
  }

  /**
   * Use existing or Rename for a refused create (B3b). A refused name stays at Rename's field;
   * any other refusal uses the dialog's error line.
   */
  async function resolveTakenName(
    conflict: PlannerReplicaConflict,
    decision: TakenNameDecision,
    done: string
  ): Promise<void> {
    if (!onResolveTakenName) return;
    setWorkingId(conflict.mutationId);
    setError(null);
    setAnnouncement(null);
    try {
      await onResolveTakenName(conflict, decision);
      setRenamingId(null);
      setAnnouncement(done);
    } catch (cause) {
      if (cause instanceof TakenNameResolutionError && cause.field === "name") throw cause;
      setError(
        cause instanceof TakenNameResolutionError
          ? cause.message
          : "This sync decision could not be saved. Your changes are still kept on this device. Try again."
      );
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
            const savedFile =
              attachmentConflictReview(conflict, attachmentReview, groupContext)?.file ?? null;
            const taken = takenNameReview(conflict, referenceCatalog);
            // Use existing and Rename change the queue, so read-only access hides them as it
            // hides Retry.
            const takenActions = Boolean(onResolveTakenName) && canRetryReadOnly && taken !== null;
            return (
              <section
                key={conflict.mutationId}
                className="grid gap-3 rounded-lg border border-border bg-muted/50 p-4"
              >
                <div className="grid gap-1">
                  <h3 className="font-medium">{conflict.taskTitle}</h3>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {conflictSummary(
                      conflict,
                      referenceCatalog,
                      statusRetry,
                      groupContext,
                      attachmentReview,
                      canRetryReadOnly
                    )}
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
                  setAsideIf={
                    taken?.collision?.kind === "usable" && takenActions
                      ? {
                          entityId: taken.create.entityId,
                          name: taken.collision.existing.name
                        }
                      : null
                  }
                />
                {taken && renamingId === conflict.mutationId ? (
                  <TakenNameRename
                    create={taken.create}
                    catalog={takenNameCatalog(taken.create, referenceCatalog)}
                    working={working}
                    disabled={Boolean(workingId)}
                    onSave={(name) =>
                      resolveTakenName(
                        conflict,
                        { action: "rename", name },
                        `Renamed to ${quotedNames([name])}.`
                      )
                    }
                    onCancel={() => {
                      setRenamingId(null);
                      requestAnimationFrame(() =>
                        renameButtons.current.get(conflict.mutationId)?.focus()
                      );
                    }}
                  />
                ) : null}
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={Boolean(workingId)}
                    onClick={() => void resolve(conflict, "discard")}
                  >
                    {working ? "Saving…" : "Discard local change"}
                  </Button>
                  {savedFile ? (
                    // ADR 0056: downloads this device's copy, from the click.
                    <Button
                      type="button"
                      variant="outline"
                      disabled={Boolean(workingId)}
                      onClick={() => {
                        setError(null);
                        try {
                          saveDeviceAttachmentFile(savedFile);
                        } catch {
                          setError("The file could not be saved. Try again.");
                        }
                      }}
                    >
                      Save file
                    </Button>
                  ) : null}
                  {takenActions && taken?.collision && renamingId !== conflict.mutationId ? (
                    <Button
                      type="button"
                      variant={taken.collision.kind === "usable" ? "outline" : "default"}
                      disabled={Boolean(workingId)}
                      ref={(button) => {
                        if (button) renameButtons.current.set(conflict.mutationId, button);
                        else renameButtons.current.delete(conflict.mutationId);
                      }}
                      onClick={() => {
                        setError(null);
                        setRenamingId(conflict.mutationId);
                      }}
                    >
                      Rename
                    </Button>
                  ) : null}
                  {takenActions && taken?.collision?.kind === "usable" ? (
                    <Button
                      type="button"
                      disabled={Boolean(workingId)}
                      onClick={() => {
                        const existing = taken.collision!.existing;
                        void resolveTakenName(
                          conflict,
                          { action: "use-existing", existingId: existing.id },
                          `Waiting changes now use ${quotedNames([existing.name])}.`
                        );
                      }}
                    >
                      {working
                        ? "Saving…"
                        : `Use existing ${quotedNames([taken.collision.existing.name])}`}
                    </Button>
                  ) : null}
                  {canRetry(
                    conflict,
                    canRetryReadOnly,
                    referenceCatalog,
                    statusRetry,
                    groupContext,
                    attachmentReview
                  ) ? (
                    <Button
                      type="button"
                      disabled={Boolean(workingId)}
                      onClick={() => void resolve(conflict, "retry")}
                    >
                      {working
                        ? "Saving…"
                        : conflict.mutation.kind === "group-as-checklist"
                          ? "Group again"
                          : conflict.mutation.kind === "restore"
                            ? "Restore as new task"
                            : conflict.mutation.kind === "add-attachment"
                              ? "Upload again"
                              : "Try my change again"}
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
