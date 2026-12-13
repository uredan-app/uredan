import type { TaskAttachmentDraft } from "@uredan/ui";

import type { PlannerTask } from "../planner";
import { waitForPlannerReplicaCreateAcknowledgement } from "../planner-mutations";
import type {
  PlannerReplica,
  PlannerReplicaCreateInput,
  PlannerReplicaLabel
} from "../planner-replica";
import { assignQuickAddLabels, assignQuickAddListLabels } from "../quick-add-labels";
import { attachDraftsToTask, type TaskAttachmentBatchResult } from "../task-attachments-client";
import { duplicateIncompleteChecklistItems, duplicateTaskCreatePayload } from "../task-duplication";
import { taskSystemTaskToPlannerTask, type TaskSystemTaskPayload } from "../task-system-client";
import { readTaskSystemJson } from "../task-system-request";
import type { ListLabelRecord } from "../planner-sync-protocol/list-labels";
import { attachmentsSaveLocally, queueCaptureAttachments } from "./attachments";
import { captureQueuesListLabels, listLabelsCopyable, queueTaskListLabels } from "./labels";

/**
 * Capture commands (ADR 0055, LF-38): Quick Add, which creates a task with its List and global
 * labels as one local replica write, and Duplicate. Planner, Tasks, and route Quick Add call
 * these; focus, announcements, notifications, and layout stay in the components.
 */

/** The replica methods a capture command uses. */
export type CaptureReplica = Pick<PlannerReplica, "write" | "assignList" | "setLabels">;

/**
 * The replica methods a step that waits for the server's acknowledgement uses, plus the files on
 * this device that `uploadCaptureAttachments` queues.
 */
export type CaptureSyncReplica = Pick<
  PlannerReplica,
  "sync" | "attemptSync" | "getSnapshot" | "subscribe" | "attachmentFiles" | "write"
>;

function readTaskJson<T>(response: Response): Promise<T> {
  return readTaskSystemJson<T>(response, "The task request could not be completed.");
}

/**
 * A detail of a just-created task that its own replica transaction did not commit. `"List labels"`
 * comes only with `"List"`: a capture's List labels wait for their List ({@link captureTask}).
 */
export type LocalTaskDetailFailure = "List" | "labels" | "List labels";

export type LocalTaskDetails = {
  /** The List to assign, or null for none. */
  listId: string | null;
  /**
   * Reads the List's current version, which the protocol requires to assign it. Read again on a
   * retry, so a refreshed catalog can unblock it. Null leaves the List unassigned.
   */
  listVersion: () => number | null | Promise<number | null>;
  /** Global labels to set. List-scoped labels are not replica fields. */
  globalLabels: readonly PlannerReplicaLabel[];
  /**
   * The List's labels to queue with the create as `set-list-labels`, with the cached labels they
   * are checked against (ADR 0026, 2026-11-08 amendment). Only while the kind is queueable and the
   * label cache is served ({@link captureListLabelsCache}); otherwise the caller applies them once
   * the create is acknowledged. They are left out with the List when its version is unknown, and
   * {@link captureTask} then reports them for the retry to apply after the List.
   */
  listLabels?: {
    labels: readonly PlannerReplicaLabel[];
    cached: readonly ListLabelRecord[];
  } | null;
};

export type LocalTaskDetailsResult = {
  /** The latest local projection, or null when no detail step committed. */
  task: PlannerTask | null;
  failures: LocalTaskDetailFailure[];
  /**
   * Re-applies only the failed steps to the same task, so retrying never creates another task.
   * Null when nothing failed.
   */
  retry: (() => Promise<LocalTaskDetailsResult>) | null;
};

/**
 * Apply an existing task's List and global labels as local replica commands, each in its own
 * replica transaction. A new task gets its details atomically through
 * {@link createTaskWithLocalDetails}; this remains the retry for a detail that could not be
 * included then (a List whose version this device did not know).
 */
export async function applyLocalTaskDetails(
  replica: Pick<PlannerReplica, "assignList" | "setLabels">,
  taskId: string,
  details: LocalTaskDetails
): Promise<LocalTaskDetailsResult> {
  let task: PlannerTask | null = null;
  const failures: LocalTaskDetailFailure[] = [];
  if (details.listId) {
    const version = await details.listVersion();
    if (version === null) failures.push("List");
    else {
      try {
        task = await replica.assignList(taskId, details.listId, version);
      } catch {
        failures.push("List");
      }
    }
  }
  if (details.globalLabels.length > 0) {
    try {
      task = await replica.setLabels(
        taskId,
        details.globalLabels.map(({ id, name }) => ({ id, name }))
      );
    } catch {
      failures.push("labels");
    }
  }
  if (failures.length === 0) return { task, failures, retry: null };
  return {
    task,
    failures,
    retry: () =>
      applyLocalTaskDetails(replica, taskId, {
        listId: failures.includes("List") ? details.listId : null,
        listVersion: details.listVersion,
        globalLabels: failures.includes("labels") ? details.globalLabels : []
      })
  };
}

export type CreateTaskWithLocalDetailsResult = Omit<LocalTaskDetailsResult, "task"> & {
  task: PlannerTask;
  /** Whether the List labels were queued with the create, so nothing is left to apply later. */
  listLabelsQueued: boolean;
};

/**
 * Create a task with its List and global labels as one atomic replica write (ADR 0010, Wave 2):
 * the task, its `create`, `assign-list`, and `set-labels` outbox records, and its projection
 * commit together, or none of them does. A List whose version this device does not know cannot be
 * assigned by the protocol, so it is left out and reported with a retry for the same task.
 *
 * Given `listLabels`, the List's labels are queued last in the same write as `set-list-labels`,
 * which then names no earlier assignments (`previousLabelIds` is empty), so the server applies
 * the create, the List, and the labels in that order. A choice `list_labels.assign_v2` would
 * refuse rolls the whole write back ({@link queueTaskListLabels}). Without the List they are not
 * queued, and the result says so.
 */
export async function createTaskWithLocalDetails(
  replica: CaptureReplica,
  input: PlannerReplicaCreateInput,
  details: LocalTaskDetails
): Promise<CreateTaskWithLocalDetailsResult> {
  const listVersion = details.listId ? await details.listVersion() : null;
  const listId = details.listId && listVersion !== null ? details.listId : null;
  const queuedListLabels = listId && details.listLabels?.labels.length ? details.listLabels : null;
  const { result: taskId, tasks } = await replica.write(async (write) => {
    const created = await write.create(input);
    if (listId) await write.assignList(created.id, listId, listVersion ?? undefined);
    if (details.globalLabels.length > 0) {
      await write.setLabels(
        created.id,
        details.globalLabels.map(({ id, name }) => ({ id, name }))
      );
    }
    if (listId && queuedListLabels) {
      await queueTaskListLabels(
        write,
        { taskId: created.id, listId, labels: queuedListLabels.labels },
        queuedListLabels.cached
      );
    }
    return created.id;
  });
  const task = tasks.get(taskId);
  if (!task) throw new Error("The task could not be saved on this device.");
  const listLabelsQueued = Boolean(queuedListLabels);
  if (!details.listId || listId) return { task, failures: [], retry: null, listLabelsQueued };
  const failures: LocalTaskDetailFailure[] = ["List"];
  return {
    task,
    listLabelsQueued,
    failures,
    retry: () =>
      applyLocalTaskDetails(replica, task.id, {
        listId: details.listId,
        listVersion: details.listVersion,
        globalLabels: []
      })
  };
}

const LOCAL_TASK_DETAIL_ORDER: readonly LocalTaskDetailFailure[] = [
  "List",
  "labels",
  "List labels"
];

export function localTaskDetailFailureMessage(
  title: string,
  failures: readonly LocalTaskDetailFailure[],
  action: "created" | "duplicated" = "created"
): string {
  const missing = LOCAL_TASK_DETAIL_ORDER.filter((detail) => failures.includes(detail));
  const named =
    missing.length < 3
      ? missing.join(" and ")
      : `${missing.slice(0, -1).join(", ")}, and ${missing.at(-1)}`;
  const verb = missing.length === 1 && missing[0] === "List" ? "still needs" : "still need";
  return `${title} was ${action}, but its ${named} ${verb} to be applied.`;
}

/**
 * The replica could not create the task at all (no IndexedDB, a quarantined or changed session,
 * a storage failure), so nothing was written locally.
 */
export class LocalTaskCreateUnavailableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "This device could not save the task locally.", {
      cause
    });
    this.name = "LocalTaskCreateUnavailableError";
  }
}

/**
 * Create locally first (ADR 0025). When the replica cannot create the task and the browser is
 * online, fall back to the server route so capture still works; offline, or after a local create
 * committed, the failure is reported instead so a task is never created twice.
 */
export async function createLocallyOrOnServer<Result>({
  createLocally,
  createOnServer,
  online
}: {
  createLocally: () => Promise<Result>;
  createOnServer: () => Promise<Result>;
  online: () => boolean;
}): Promise<Result> {
  try {
    return await createLocally();
  } catch (error) {
    if (error instanceof LocalTaskCreateUnavailableError && online()) return createOnServer();
    throw error;
  }
}

// Quick Add (ADR 0025, LF-11): the task, its List, and its global labels commit to the replica
// first. List-scoped labels and staged attachments need the task on the server, so they follow
// once its create is acknowledged and never block it.

/** A label a capture may carry. A global label has no List. */
export type CaptureLabelOption = { id: string; name: string; listId?: string | null };

export type CaptureTaskInput = PlannerReplicaCreateInput & {
  /** The List to assign, or null for none. */
  listId: string | null;
  /** Every selected label: global labels commit with the task, List labels follow online. */
  labelIds: readonly string[];
};

export type CaptureTaskCatalog = {
  labelsById: ReadonlyMap<string, CaptureLabelOption>;
  /** Whether this device offers the List. */
  listAvailable: (listId: string) => boolean;
  /**
   * Reads the List's version, which the protocol requires to assign it. Read again on a retry.
   * Null leaves the List unassigned and reports it with a retry for the same task.
   */
  listVersion: (listId: string) => number | null | Promise<number | null>;
};

export type CaptureTaskResult = CreateTaskWithLocalDetailsResult & {
  /**
   * The selected List labels still to apply, which {@link assignCaptureListLabels} applies once
   * synced. Empty when they were queued with the create.
   */
  listLabels: CaptureLabelOption[];
};

/** The selected List is not one this device offers. Nothing was written. */
export class CaptureListUnavailableError extends Error {
  constructor() {
    super("The selected List is no longer available.");
    this.name = "CaptureListUnavailableError";
  }
}

/**
 * Refuse a List this device does not offer before anything is written, so nothing is
 * half-created. {@link captureTask} checks this itself; a caller may check it first, before it
 * opens storage.
 */
export function assertCaptureListAvailable(
  listId: string | null,
  catalog: Pick<CaptureTaskCatalog, "listAvailable">
): void {
  if (listId && !catalog.listAvailable(listId)) throw new CaptureListUnavailableError();
}

/**
 * Split the selected labels into global labels and labels of the selected List. A label the
 * catalog does not know, or one of another List, is left out.
 */
export function partitionCaptureLabels(
  labelIds: readonly string[],
  listId: string | null,
  labelsById: ReadonlyMap<string, CaptureLabelOption>
): { globalLabels: CaptureLabelOption[]; listLabels: CaptureLabelOption[] } {
  const selected = labelIds.flatMap((labelId) => {
    const label = labelsById.get(labelId);
    return label ? [label] : [];
  });
  return {
    globalLabels: selected.filter((label) => !label.listId),
    listLabels: listId ? selected.filter((label) => label.listId === listId) : []
  };
}

/**
 * Quick Add: create a task with its List and global labels as one replica write (see
 * {@link createTaskWithLocalDetails}). An unavailable List fails before anything is written.
 *
 * While `set-list-labels` is queueable and the label cache is served, the List labels are queued
 * in that same write. Otherwise they are returned for {@link assignCaptureListLabels} once the
 * server has the task, as before; while the kind is not advertised nothing more is awaited.
 *
 * A List left out because its version is unknown takes its List labels with it. They are then
 * reported as `"List labels"` with the List, never dropped: the caller's retry applies them after
 * the List ({@link retryCaptureDetails}, {@link applyCaptureListLabels}).
 */
export async function captureTask(
  context: { replica: CaptureListLabelsReplica },
  { listId, labelIds, ...input }: CaptureTaskInput,
  catalog: CaptureTaskCatalog
): Promise<CaptureTaskResult> {
  assertCaptureListAvailable(listId, catalog);
  const { globalLabels, listLabels } = partitionCaptureLabels(labelIds, listId, catalog.labelsById);
  // Nothing is awaited here unless the kind is queueable.
  const cacheRead = listLabels.length > 0 ? captureListLabelsCache(context.replica) : null;
  const cached = cacheRead ? await cacheRead : null;
  const details = await createTaskWithLocalDetails(context.replica, input, {
    listId,
    listVersion: () => (listId ? catalog.listVersion(listId) : null),
    globalLabels: globalLabels.map(({ id, name }) => ({ id, name })),
    listLabels: cached ? { labels: listLabels.map(({ id, name }) => ({ id, name })), cached } : null
  });
  const listLabelsLeftOut = details.failures.includes("List") && listLabels.length > 0;
  return {
    ...details,
    failures: listLabelsLeftOut ? [...details.failures, "List labels"] : details.failures,
    listLabels: details.listLabelsQueued ? [] : listLabels
  };
}

/** The replica a capture or a Duplicate that may queue its List labels uses. */
export type CaptureListLabelsReplica = CaptureReplica &
  Pick<PlannerReplica, "getSnapshot" | "readProjectedEntities">;

/**
 * The cached labels a capture's List labels are checked against when it can queue them with its
 * create, or null, where it applies them after the create is acknowledged. Only a capture with List
 * labels calls it. While `set-list-labels` is not queueable it reads only the replica's snapshot
 * and answers at once ({@link captureQueuesListLabels}).
 */
export function captureListLabelsCache(
  replica: Pick<PlannerReplica, "getSnapshot" | "readProjectedEntities">
): Promise<readonly ListLabelRecord[] | null> | null {
  return captureQueuesListLabels(replica) ? replica.readProjectedEntities("label") : null;
}

/**
 * A retry for the details a capture could not commit locally. Each attempt re-applies only what
 * is still missing on the same task, so it never creates another; while something is still
 * missing it throws, naming what remains. `onApplied` sees every attempt's result.
 *
 * `applyListLabels` applies the List labels the capture reported with its List (`"List labels"`).
 * It runs once the List and labels are applied, since List labels need their List; after that an
 * attempt repeats only it.
 */
export function retryCaptureDetails(
  title: string,
  retry: () => Promise<LocalTaskDetailsResult>,
  onApplied?: (result: LocalTaskDetailsResult) => void,
  applyListLabels?: () => Promise<void>
): () => Promise<void> {
  let pendingRetry: (() => Promise<LocalTaskDetailsResult>) | null = retry;
  return async () => {
    if (pendingRetry) {
      const result = await pendingRetry();
      onApplied?.(result);
      if (result.retry) {
        pendingRetry = result.retry;
        const missing: LocalTaskDetailFailure[] = applyListLabels
          ? [...result.failures, "List labels"]
          : result.failures;
        throw new Error(localTaskDetailFailureMessage(title, missing));
      }
      pendingRetry = null;
    }
    if (!applyListLabels) return;
    try {
      await applyListLabels();
    } catch (error) {
      throw new Error(localTaskDetailFailureMessage(title, ["List labels"]), { cause: error });
    }
  };
}

/**
 * Apply the List labels a capture reported with its List (`"List labels"`), once a retry has
 * applied the List: queued on this device while `set-list-labels` is queueable and the label cache
 * is served, as the capture would have queued them; otherwise assigned once the server has the
 * task ({@link assignCaptureListLabels}). A choice the server would refuse throws
 * `TaskListLabelsChoiceError` and queues nothing.
 */
export async function applyCaptureListLabels(
  replica: Pick<PlannerReplica, "getSnapshot" | "readProjectedEntities"> & CaptureSyncReplica,
  input: {
    taskId: string;
    listId: string;
    labels: readonly CaptureLabelOption[];
    idempotencyKey: string;
  }
): Promise<void> {
  const cacheRead = captureListLabelsCache(replica);
  const cached = cacheRead ? await cacheRead : null;
  if (cached) {
    await replica.write((write) =>
      queueTaskListLabels(
        write,
        {
          taskId: input.taskId,
          listId: input.listId,
          labels: input.labels.map(({ id, name }) => ({ id, name }))
        },
        cached
      )
    );
    return;
  }
  await assignCaptureListLabels(replica, {
    taskId: input.taskId,
    listId: input.listId,
    labelIds: input.labels.map(({ id }) => id),
    idempotencyKey: input.idempotencyKey
  });
}

/**
 * Apply a captured task's List labels once the server has acknowledged its create. List labels
 * are not replica fields yet, so the server assigns them, and the replica then syncs the result.
 */
export async function assignCaptureListLabels(
  replica: CaptureSyncReplica,
  input: { taskId: string; listId: string; labelIds: readonly string[]; idempotencyKey: string }
): Promise<void> {
  const snapshot = await waitForPlannerReplicaCreateAcknowledgement(replica, input.taskId);
  const syncedTask = snapshot.tasks.find(({ id }) => id === input.taskId);
  if (!syncedTask) throw new Error("The created task could not be refreshed.");
  await assignQuickAddListLabels({
    taskId: input.taskId,
    expectedTaskVersion: syncedTask.version ?? 0,
    listId: input.listId,
    labelIds: input.labelIds,
    idempotencyKey: input.idempotencyKey
  });
  await replica.sync();
}

/**
 * Upload a captured task's staged attachments once the server has acknowledged its create. This
 * is the one place a local capture hands its staged files on. While the server advertises
 * `add-attachment`, the files are queued on this device instead (ADR 0056).
 */
export async function uploadCaptureAttachments(
  replica: CaptureSyncReplica,
  ownerId: string,
  taskId: string,
  drafts: readonly TaskAttachmentDraft[]
): Promise<TaskAttachmentBatchResult> {
  if (attachmentsSaveLocally(replica)) {
    return queueCaptureAttachments(replica, ownerId, taskId, drafts);
  }
  await waitForPlannerReplicaCreateAcknowledgement(replica, taskId);
  return attachDraftsToTask(ownerId, taskId, drafts);
}

// Duplicate (ADR 0025): the copy, its List, and its global labels commit to the replica first.
// The checklist and List-scoped labels, which the replica cannot express yet, follow online once
// the copy's create is acknowledged and never block it (LF-10).

type DuplicateChecklistPayload = {
  taskVersion: number;
  items: Array<{ id: string; title: string; completed: boolean; version: number }>;
};

export type DuplicateMetadataFailure =
  "labels" | "global labels" | "List labels" | "checklist" | "List";

/** A label as Duplicate needs it: its name and, for a List-scoped label, its List. */
export type DuplicateLabelOption = { name: string; listId?: string | null };

export type DuplicateTaskInput = {
  source: PlannerTask;
  /** Client-generated identifier of the copy. */
  id: string;
  /**
   * Every label this surface knows, with its scope. A label's scope comes only from here, because
   * replica rows hold both scopes; a label missing here is left off the copy and reported.
   */
  labelsById: ReadonlyMap<string, DuplicateLabelOption>;
  /**
   * Reads a List's current version, which assigning it requires; null when this device does not
   * know the List. It is read again on a retry, so a refreshed catalog can unblock it.
   */
  listVersion: (listId: string) => number | null | Promise<number | null>;
};

export type CopyDuplicateServerDetailsOptions = {
  /**
   * Resolve the copy once the server has acknowledged its create, with its current canonical
   * version. Rejects when the copy cannot be acknowledged.
   */
  prepareDuplicate: () => Promise<PlannerTask>;
  createId: () => string;
  request?: typeof fetch;
};

export type DuplicateTaskResult = {
  /** The copy as this device now projects it. */
  task: PlannerTask;
  /**
   * Details the copy did not get, in the order they are reported: `List` when this device did not
   * know the source's List, then `labels` when the catalog did not know one of its labels.
   */
  failures: DuplicateMetadataFailure[];
  /**
   * Assigns a List that was left out, on the same copy, once this device knows its version. Null
   * when the copy has its List. A retry never creates another copy.
   */
  retryList: (() => Promise<LocalTaskDetailsResult>) | null;
  /** Whether the source has details only the online routes copy: open checklist items or List labels. */
  needsServerDetails: boolean;
  /**
   * Copies those details once the copy's create is acknowledged. It runs after the local copy
   * exists and never blocks it; it resolves with the details that could not be copied.
   */
  copyServerDetails: (
    options: CopyDuplicateServerDetailsOptions
  ) => Promise<DuplicateMetadataFailure[]>;
};

/**
 * Duplicate a task as one local command (ADR 0025): the copy, its List, and its global labels
 * commit to the replica and its outbox in one atomic write (Wave 2), before any network work. A
 * List this device does not know, or a label the catalog does not know, is left off the copy and
 * reported. Details the replica cannot express yet follow through the result's
 * `copyServerDetails` once the copy exists.
 */
export async function duplicateTask(
  context: { replica: CaptureListLabelsReplica },
  { source, id, labelsById, listVersion }: DuplicateTaskInput
): Promise<DuplicateTaskResult> {
  const replicaSource =
    context.replica.getSnapshot().tasks.find((task) => task.id === source.id) ?? null;
  const { globalLabels, listLabelIds, unknownLabelIds } = partitionDuplicateLabels(
    source,
    replicaSource,
    labelsById
  );
  const listId = source.listId ?? null;
  // The List labels go with the copy's create while the kind is queueable, the label cache is
  // served, and the cache holds each of them, unarchived, in the copy's List. Otherwise they keep
  // the request after the copy's create, which reports a label it cannot copy; a stale label never
  // fails the copy itself.
  const cacheRead =
    listId && listLabelIds.length > 0 ? captureListLabelsCache(context.replica) : null;
  const cached = cacheRead ? await cacheRead : null;
  const queuedListLabels =
    listId && cached && listLabelsCopyable(listId, listLabelIds, cached)
      ? {
          labels: listLabelIds.map((labelId) => ({
            id: labelId,
            name: labelsById.get(labelId)?.name ?? ""
          })),
          cached
        }
      : null;
  const details = await createTaskWithLocalDetails(
    context.replica,
    {
      id,
      title: source.title,
      notes: source.notes ?? null,
      plannedMinutes: source.plannedMinutes ?? null,
      priority: source.priority,
      plannedDate: source.plannedDate,
      backlogWeekStart: source.backlogWeekStart,
      dueDate: source.dueDate ?? null,
      dueTime: source.dueDate ? (source.dueTime ?? null) : null
    },
    {
      listId,
      listVersion: () => (listId ? listVersion(listId) : null),
      globalLabels,
      listLabels: queuedListLabels
    }
  );
  const failures = duplicateDetailFailures(details.failures);
  if (unknownLabelIds.length > 0) failures.push("labels");
  const listOmitted = failures.includes("List");
  const serverListLabelIds = details.listLabelsQueued ? [] : listLabelIds;
  return {
    task: details.task,
    failures,
    retryList: details.retry,
    needsServerDetails: duplicateNeedsServerDetails(source, serverListLabelIds),
    copyServerDetails: (options) =>
      copyDuplicateServerDetails({
        ...options,
        source,
        listId: listOmitted ? null : listId,
        listLabelIds: serverListLabelIds
      })
  };
}

export function duplicateDetailFailures(
  failures: readonly LocalTaskDetailFailure[]
): DuplicateMetadataFailure[] {
  return failures.map((failure) => (failure === "List" ? "List" : "global labels"));
}

/**
 * The local projection of a copy for a surface without a replica (the Task Library preview):
 * lifecycle-clean, with only its incomplete checklist items.
 */
export function duplicateTaskProjection(source: PlannerTask, createId: () => string): PlannerTask {
  const checklistItems = duplicateIncompleteChecklistItems(
    source.checklistItems ?? [],
    createId
  ).map((item) => ({ ...item, completed: false, version: 1 }));
  return {
    ...source,
    id: createId(),
    completed: false,
    completedAt: null,
    rolloverCount: 0,
    plannedStartMinutes: null,
    recurrenceStatus: null,
    recurrenceFutureDates: [],
    recurrencePreviewTemplate: undefined,
    reminder: null,
    attachmentPreview: null,
    origin: null,
    trashed: false,
    version: 1,
    checklistItems,
    checklistProgress:
      checklistItems.length > 0 ? { completed: 0, total: checklistItems.length } : null
  };
}

export type DuplicateCanonicalTaskInput = {
  source: PlannerTask;
  globalLabelIds: readonly string[];
  listLabelIds: readonly string[];
  createId: () => string;
  request?: typeof fetch;
};

export type DuplicateCanonicalTaskResult = {
  task: PlannerTask;
  metadataFailures: DuplicateMetadataFailure[];
};

/**
 * Duplicate through the online task-system routes, for a surface without a replica: the copy,
 * then its global labels, List labels, and incomplete checklist items.
 */
export async function duplicateCanonicalTask({
  source,
  globalLabelIds,
  listLabelIds,
  createId,
  request = fetch
}: DuplicateCanonicalTaskInput): Promise<DuplicateCanonicalTaskResult> {
  const checklist = await readTaskJson<DuplicateChecklistPayload>(
    await request(`/api/task-system/tasks/${encodeURIComponent(source.id)}/checklist`, {
      cache: "no-store"
    })
  );
  let duplicated = taskSystemTaskToPlannerTask(
    (
      await readTaskJson<{ task: TaskSystemTaskPayload }>(
        await request("/api/task-system/tasks", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(duplicateTaskCreatePayload(source, createId()))
        })
      )
    ).task
  );

  const metadataFailures: DuplicateCanonicalTaskResult["metadataFailures"] = [];
  if (globalLabelIds.length > 0) {
    try {
      const assignment = await assignQuickAddLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          labelIds: globalLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      duplicated = {
        ...duplicated,
        version: assignment.taskVersion,
        labelIds: assignment.labels.map(({ id }) => id),
        labels: assignment.labels.map(({ name }) => name)
      };
    } catch {
      metadataFailures.push("global labels");
    }
  }

  if (source.listId && listLabelIds.length > 0) {
    try {
      const assignment = await assignQuickAddListLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          listId: source.listId,
          labelIds: listLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      const globalNamesById = new Map(
        (duplicated.labelIds ?? []).map((id, index) => [id, duplicated.labels?.[index] ?? id])
      );
      const assignedNamesById = new Map(assignment.labels.map(({ id, name }) => [id, name]));
      const labelIds = [...new Set([...(duplicated.labelIds ?? []), ...listLabelIds])];
      duplicated = {
        ...duplicated,
        version: assignment.taskVersion,
        labelIds,
        labels: labelIds.map((id) => assignedNamesById.get(id) ?? globalNamesById.get(id) ?? id)
      };
    } catch {
      metadataFailures.push("List labels");
    }
  }

  const checklistItems = duplicateIncompleteChecklistItems(checklist.items, createId);
  if (checklistItems.length > 0) {
    try {
      const duplicatedChecklist = await readTaskJson<DuplicateChecklistPayload>(
        await request(`/api/task-system/tasks/${encodeURIComponent(duplicated.id)}/checklist`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedTaskVersion: duplicated.version ?? 0,
            command: {
              kind: "add_many",
              expectedItemCount: 0,
              idempotencyKey: createId(),
              items: checklistItems
            }
          })
        })
      );
      duplicated = {
        ...duplicated,
        version: duplicatedChecklist.taskVersion,
        checklistItems: duplicatedChecklist.items,
        checklistProgress: { completed: 0, total: duplicatedChecklist.items.length }
      };
    } catch {
      metadataFailures.push("checklist");
    }
  }

  return { task: duplicated, metadataFailures };
}

/**
 * Split a source task's labels by scope. The replica's `set-labels` mutation replaces only global
 * labels, and the server rejects a List-scoped label in it, so List-scoped labels are copied
 * online instead. Replica rows hold both scopes, so scope always comes from the label catalog; a
 * label the catalog does not know is left out rather than risk a rejected mutation that would
 * hold up the outbox.
 */
export function partitionDuplicateLabels(
  source: PlannerTask,
  replicaSource: PlannerTask | null,
  labelsById: ReadonlyMap<string, DuplicateLabelOption>
): { globalLabels: PlannerReplicaLabel[]; listLabelIds: string[]; unknownLabelIds: string[] } {
  const ids = [...new Set([...(source.labelIds ?? []), ...(replicaSource?.labelIds ?? [])])];
  const globalLabels: PlannerReplicaLabel[] = [];
  const listLabelIds: string[] = [];
  const unknownLabelIds: string[] = [];
  for (const id of ids) {
    const option = labelsById.get(id);
    if (!option) unknownLabelIds.push(id);
    else if (option.listId) listLabelIds.push(id);
    else globalLabels.push({ id, name: option.name });
  }
  return { globalLabels, listLabelIds, unknownLabelIds };
}

/**
 * Whether a source task has details that only the online task-system routes can copy: open
 * checklist items or List-scoped labels.
 */
export function duplicateNeedsServerDetails(
  source: PlannerTask,
  listLabelIds: readonly string[]
): boolean {
  return listLabelIds.length > 0 || duplicateChecklistMayExist(source);
}

/**
 * Whether the source may have incomplete checklist items. A `null` progress is the projection of
 * "no checklist"; an absent one is unknown and is checked online.
 */
function duplicateChecklistMayExist(source: PlannerTask): boolean {
  if (source.checklistItems?.length) return source.checklistItems.some((item) => !item.completed);
  const progress = source.checklistProgress;
  if (progress === undefined) return true;
  return progress !== null && progress.total > progress.completed;
}

export type CopyDuplicateServerDetailsInput = CopyDuplicateServerDetailsOptions & {
  source: PlannerTask;
  /** The List the local copy was assigned to, if any. */
  listId: string | null;
  listLabelIds: readonly string[];
};

/**
 * Copy the details a local duplicate cannot carry yet: incomplete checklist items and List-scoped
 * labels. This runs after the local copy exists and never blocks it. Returns the details that
 * could not be copied.
 */
export async function copyDuplicateServerDetails({
  source,
  listId,
  listLabelIds,
  prepareDuplicate,
  createId,
  request = fetch
}: CopyDuplicateServerDetailsInput): Promise<DuplicateMetadataFailure[]> {
  const copyListLabels = Boolean(listId) && listLabelIds.length > 0;
  const failures: DuplicateMetadataFailure[] = [];
  if (listLabelIds.length > 0 && !listId) failures.push("List labels");
  const checklistMayExist = duplicateChecklistMayExist(source);
  if (!copyListLabels && !checklistMayExist) return failures;

  let duplicated: PlannerTask;
  try {
    duplicated = await prepareDuplicate();
  } catch {
    if (copyListLabels) failures.push("List labels");
    if (checklistMayExist) failures.push("checklist");
    return failures;
  }

  if (copyListLabels && listId) {
    try {
      const assignment = await assignQuickAddListLabels(
        {
          taskId: duplicated.id,
          expectedTaskVersion: duplicated.version ?? 0,
          listId,
          labelIds: listLabelIds,
          idempotencyKey: createId()
        },
        request
      );
      duplicated = { ...duplicated, version: assignment.taskVersion };
    } catch {
      failures.push("List labels");
    }
  }

  if (checklistMayExist) {
    try {
      const checklist = await readTaskJson<DuplicateChecklistPayload>(
        await request(`/api/task-system/tasks/${encodeURIComponent(source.id)}/checklist`, {
          cache: "no-store"
        })
      );
      const checklistItems = duplicateIncompleteChecklistItems(checklist.items, createId);
      if (checklistItems.length > 0) {
        await readTaskJson<DuplicateChecklistPayload>(
          await request(`/api/task-system/tasks/${encodeURIComponent(duplicated.id)}/checklist`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              expectedTaskVersion: duplicated.version ?? 0,
              command: {
                kind: "add_many",
                expectedItemCount: 0,
                idempotencyKey: createId(),
                items: checklistItems
              }
            })
          })
        );
      }
    } catch {
      failures.push("checklist");
    }
  }

  return failures;
}

export function duplicateFailureDescription(failures: readonly DuplicateMetadataFailure[]): string {
  return `Its ${failures.join(" and ")} could not be copied. The original task was not changed.`;
}

export function duplicateOfflineDescription(): string {
  return "Its checklist and List labels can be copied only while online. The original task was not changed.";
}
