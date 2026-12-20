import { PLANNER_SYNC_SCHEMA_VERSION, type SyncMutation } from "../planner-sync-protocol";
import {
  MAX_TASK_ATTACHMENT_BYTES,
  sanitizeTaskAttachmentFilename
} from "../task-attachments-client";
import { classifyPlannerReplicaStorageFailure } from "./durability";
import { readTrashedTask } from "./page-replica";
import { rebuildRowsFromQueue } from "./queued-row-rebuild";
import type { PlannerReplicaAttachmentTransferContext } from "./replica";
import type { ReplicaTaskRowsStep } from "./replica-base";
import {
  type AttachmentTransferRefusal,
  type ReplicaAttachmentBlobRecord,
  type ReplicaTransactionTables,
  taskRowsKey,
  withTaskRowsStamp
} from "./storage";
import type { PlannerReplicaMutationInput, PlannerReplicaWrite } from "./task-operations";

/** An `add-attachment` before the replica assigns its identity. */
type QueuedAttachmentAdd = Omit<
  Extract<SyncMutation, { kind: "add-attachment" }>,
  "mutationId" | "clientId" | "clientSequence"
>;

/**
 * Files saved on this device until they upload (ADR 0056, "Local file storage" and "Upload
 * queue"). A file reaches the server in four steps:
 *
 * 1. `stageAttachmentFile` writes the file alone, `staged`, within the pending-file budget. A
 *    refusal or a full device affects only that file.
 * 2. `appendAttachmentAdd` queues its `add-attachment` record, with `pathname` null, in a replica
 *    write. The same transaction moves the file to `stored`, and refuses when the file is gone.
 * 3. The sync engine holds the record (`uploadableOutboxRecords`). The transfer uploads the file
 *    and, in one transaction, moves it to `uploaded` and writes `pathname` into the record
 *    (`releaseAttachmentAdd`), which releases it.
 * 4. Once the server acknowledges the add, the engine deletes the file in the same transaction.
 *
 * Nothing here is used until the `add-attachment` kind is advertised: a replica refuses to queue
 * a closed kind, and nothing stages a file before queueing it.
 */

/** A replica's fenced access to its own files (`PlannerReplica.attachmentFiles()`). */
export type AttachmentFileStore = Omit<PlannerReplicaAttachmentTransferContext, "signal">;

/** ADR 0056 decision A1: files waiting to upload use at most 200 MB... */
export const PENDING_ATTACHMENT_FILES_MAX_BYTES = 200 * 1024 * 1024;
/** ...or 20% of the quota `navigator.storage.estimate()` reports, whichever is smaller. */
export const PENDING_ATTACHMENT_QUOTA_SHARE = 0.2;
/**
 * How long a `staged` file nothing refers to is kept before the sweep deletes it. Another tab may
 * be between its two steps; step 2 refuses a file the sweep already removed.
 */
export const STAGED_ATTACHMENT_FILE_GRACE_MS = 10 * 60_000;

/** The field-scoped refusal: the file is over the pending budget, or the device is full. */
export class AttachmentDeviceStorageError extends Error {
  constructor(readonly attachmentId: string) {
    super("Not enough space on this device to keep this file until it uploads");
    this.name = "AttachmentDeviceStorageError";
  }
}

export type AttachmentFileOptions = {
  /** `navigator.storage.estimate`, injectable for tests. */
  estimate?: () => Promise<{ quota?: number } | undefined>;
  now?: () => Date;
};

function defaultEstimate(): Promise<{ quota?: number } | undefined> {
  return typeof navigator === "undefined" || !navigator.storage?.estimate
    ? Promise.resolve(undefined)
    : navigator.storage.estimate();
}

/**
 * The bytes files waiting to upload may use (ADR 0056 decision A1). Without a usable estimate,
 * the 200 MB cap alone applies.
 */
export async function pendingAttachmentBudget(
  estimate: AttachmentFileOptions["estimate"] = defaultEstimate
): Promise<number> {
  const quota = await estimate().then(
    (result) => result?.quota,
    () => undefined
  );
  return typeof quota === "number" && Number.isFinite(quota) && quota > 0
    ? Math.min(
        PENDING_ATTACHMENT_FILES_MAX_BYTES,
        Math.floor(quota * PENDING_ATTACHMENT_QUOTA_SHARE)
      )
    : PENDING_ATTACHMENT_FILES_MAX_BYTES;
}

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Step 1: saves one file on this device, `staged`, before its task command. A file that would
 * take the files waiting to upload over the budget, or one the device has no room for, is
 * refused with `AttachmentDeviceStorageError` and nothing is written. It never sets the replica's
 * unsafe-storage state, because tasks and the queue are still safe.
 *
 * When the device is full, the thumbnail cache is released first (ADR 0056, "Durability") and the
 * file is saved again once: cached thumbnails are fetched again when online, while a file waiting
 * to upload exists only here. The budget is a limit, not a full device, so it releases nothing.
 *
 * `taskId` is the task the file is for, or `""` while a capture has not created it yet; step 2
 * binds the file to its add's task. Saving an attachment ID again replaces a file that is still
 * `staged`, such as one from a capture that failed, and refuses one already queued.
 */
export async function stageAttachmentFile(
  store: AttachmentFileStore,
  input: { taskId: string; attachmentId: string; file: File },
  options: AttachmentFileOptions = {}
): Promise<ReplicaAttachmentBlobRecord> {
  const { taskId, attachmentId, file } = input;
  if (file.size < 1 || file.size > MAX_TASK_ATTACHMENT_BYTES) {
    throw new Error("Each attachment must be smaller than 25 MB.");
  }
  const [budget, sha256] = await Promise.all([
    pendingAttachmentBudget(options.estimate),
    sha256Hex(file)
  ]);
  const record: ReplicaAttachmentBlobRecord = {
    ownerId: store.ownerId,
    attachmentId,
    taskId,
    blob: file,
    filename: sanitizeTaskAttachmentFilename(file.name),
    contentType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    sha256,
    state: "staged",
    createdAt: (options.now?.() ?? new Date()).toISOString()
  };
  const save = () =>
    store.write(["attachmentBlobs"], async (tables) => {
      const rows = await tables.attachmentBlobs.where("ownerId").equals(store.ownerId).toArray();
      const previous = rows.find((row) => row.attachmentId === attachmentId);
      if (previous && previous.state !== "staged") {
        throw new Error("This attachment is already saved on this device.");
      }
      const waiting = rows.reduce(
        (total, row) => (row === previous ? total : total + row.sizeBytes),
        0
      );
      if (waiting + record.sizeBytes > budget) throw new AttachmentDeviceStorageError(attachmentId);
      await tables.attachmentBlobs.put(record);
    });
  const deviceFull = (error: unknown) => classifyPlannerReplicaStorageFailure(error) === "quota";
  try {
    await save();
  } catch (error) {
    if (!deviceFull(error)) throw error;
    if (!(await releaseThumbnailCache(store))) throw new AttachmentDeviceStorageError(attachmentId);
    try {
      await save();
    } catch (retryError) {
      if (deviceFull(retryError)) throw new AttachmentDeviceStorageError(attachmentId);
      throw retryError;
    }
  }
  return record;
}

/**
 * Deletes this owner's cached thumbnails to make room on a full device. True when it deleted any:
 * only then can saving again succeed. The cards show their image tiles until online, when the
 * thumbnails are fetched and cached again.
 */
async function releaseThumbnailCache(store: AttachmentFileStore): Promise<boolean> {
  const released = await store
    .write(["attachmentThumbnails"], (tables) =>
      tables.attachmentThumbnails.where("ownerId").equals(store.ownerId).delete()
    )
    .catch(() => 0);
  return released > 0;
}

/**
 * Inside a replica write, the base revision of an attachment change to `taskId`: its task row's,
 * or, for a task in Trash, its stored `trashed-task` row's (`readTrashedTask`). A task in Trash
 * keeps its attachments and takes more (ADR 0056, "Task in Trash"), and the server's base check
 * accepts that revision: the task moved to Trash, and has changed since, only at revisions it took
 * itself. Undefined when this device cannot base a change on the task: it has no row and either
 * `trashed-task` is not served, or the task is in Trash only through a `delete` queued here.
 * Appending the change writes no task row for a task in Trash, so it stays in Trash.
 */
export async function attachmentChangeBaseRevision(
  write: PlannerReplicaWrite,
  taskId: string
): Promise<string | undefined> {
  return (await write.get(taskId))?.revision ?? (await readTrashedTask(write, taskId))?.revision;
}

/**
 * Step 2, inside a replica write: queues the file's `add-attachment` record with `pathname` null,
 * based on the task's current revision, or a task in Trash's (`attachmentChangeBaseRevision`), and
 * refuses with "Task not found." when there is neither. The write moves the file to `stored` in its
 * transaction, and commits nothing when the file is no longer on this device
 * (`ReplicaAttachmentFileMissingError`). The engine holds the record until the upload releases it.
 */
export async function appendAttachmentAdd(
  write: PlannerReplicaWrite,
  file: Pick<
    ReplicaAttachmentBlobRecord,
    "taskId" | "attachmentId" | "filename" | "contentType" | "sizeBytes" | "sha256"
  >
): Promise<SyncMutation> {
  const baseRevision = await attachmentChangeBaseRevision(write, file.taskId);
  if (baseRevision === undefined) throw new Error("Task not found.");
  const add: QueuedAttachmentAdd = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    kind: "add-attachment",
    taskId: file.taskId,
    baseRevision,
    attachmentId: file.attachmentId,
    filename: file.filename,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    pathname: null
  };
  return write.append(add as PlannerReplicaMutationInput);
}

/**
 * Step 3, in the transaction that records an upload: writes its `pathname` into the queued
 * `add-attachment` record that waits for it, which releases the record for the next sync. A record
 * in Review is left alone: Retry queues a new one, which uploads again.
 */
export async function releaseAttachmentAdd(
  tables: Pick<ReplicaTransactionTables, "outbox">,
  file: Pick<ReplicaAttachmentBlobRecord, "ownerId" | "taskId" | "attachmentId">,
  pathname: string
): Promise<void> {
  const queued = await tables.outbox
    .where("[ownerId+taskId]")
    .equals([file.ownerId, file.taskId])
    .toArray();
  for (const record of queued) {
    const { mutation } = record;
    if (
      mutation.kind === "add-attachment" &&
      mutation.attachmentId === file.attachmentId &&
      mutation.pathname === null
    ) {
      await tables.outbox.put({ ...record, mutation: { ...mutation, pathname } });
    }
  }
}

/** The reason Review gives a refused upload, as sync names the server's own refusals. */
const REFUSED_UPLOAD_REASONS: Readonly<Record<AttachmentTransferRefusal, string>> = {
  "not-found": "not-found",
  "read-only": "read-only",
  refused: "invalid"
};

/**
 * Moves the queued add of a file the token route refused for good to Review (ADR 0056,
 * "Conflicts and recovery"), as sync files a refusal: a `rejected` conflict with its reason. The
 * file stays, so Review can offer Save file and Upload again; nothing else waits behind the add.
 * Run in the transaction that marks the file. Returns whether an add was moved.
 */
export async function moveRefusedAttachmentAdd(
  tables: ReplicaTransactionTables,
  file: Pick<ReplicaAttachmentBlobRecord, "ownerId" | "taskId" | "attachmentId">,
  refusal: AttachmentTransferRefusal,
  at: string
): Promise<boolean> {
  const queued = await tables.outbox
    .where("[ownerId+taskId]")
    .equals([file.ownerId, file.taskId])
    .toArray();
  const add = queued.find(
    ({ mutation }) =>
      mutation.kind === "add-attachment" && mutation.attachmentId === file.attachmentId
  );
  if (!add) return false;
  const row = await tables.tasks.get([file.ownerId, file.taskId]);
  await tables.conflicts.put({
    ownerId: add.ownerId,
    mutationId: add.mutationId,
    taskId: add.taskId,
    mutation: add.mutation,
    status: "rejected",
    reason: REFUSED_UPLOAD_REASONS[refusal],
    // `queuedFields` of an add.
    fields: ["attachments"],
    taskTitle: row?.task?.title ?? row?.serverTask?.title ?? "Task",
    localTask: row?.task ?? null,
    serverTask: row?.serverTask ?? null,
    createdAt: at
  });
  await tables.outbox.delete([add.ownerId, add.mutationId]);
  await rebuildRowAfterAttachmentChange(tables, file.ownerId, file.taskId);
  return true;
}

/**
 * Rebuilds a task's row from its server row and the queue once one of its attachment changes
 * leaves the queue without reaching the server (refused into Review, cancelled, or undone): the
 * change projected the card's preview. Like every write of task rows, it replaces the stamp, so
 * tabs know to reread the row; the step is null when there was no row to write. Run in a
 * transaction that holds `tasks`, `outbox`, and `meta`.
 */
export async function rebuildRowAfterAttachmentChange(
  tables: ReplicaTransactionTables,
  ownerId: string,
  taskId: string
): Promise<ReplicaTaskRowsStep | null> {
  const outbox = await tables.outbox.where("ownerId").equals(ownerId).toArray();
  const written = await rebuildRowsFromQueue(tables, ownerId, new Set([taskId]), outbox);
  const meta = await tables.meta.get(ownerId);
  if (written.length === 0 || !meta) return null;
  const stamped = withTaskRowsStamp(meta);
  await tables.meta.put(stamped);
  return { before: taskRowsKey(meta), after: taskRowsKey(stamped) };
}

/**
 * Keeps the files on this device in step with their records, in one transaction:
 *
 * - **Sweep.** Deletes every file no `add-attachment` record refers to, in the outbox or
 *   `conflicts`: nothing can send or review it. A `staged` file is kept for
 *   `STAGED_ATTACHMENT_FILE_GRACE_MS` first, in case another tab is between its two steps.
 * - **Release.** An `uploaded` file whose queued add has no `pathname` yet, such as one set aside
 *   and restored from Review, gets it now, so its add is never held for an upload that already
 *   happened.
 * - **Review.** A refused file whose add is still queued, as an earlier build left it, moves its
 *   add to Review (`moveRefusedAttachmentAdd`).
 *
 * The transfer runs this at the start of each run. Returns how many files it deleted.
 */
export async function reconcileAttachmentFiles(
  store: AttachmentFileStore,
  now: Date = new Date()
): Promise<number> {
  return store.write(["attachmentBlobs", "outbox", "conflicts", "tasks"], async (tables) => {
    const ownerId = store.ownerId;
    const outbox = await tables.outbox.where("ownerId").equals(ownerId).toArray();
    const conflicts = await tables.conflicts.where("ownerId").equals(ownerId).toArray();
    const referenced = new Set<string>();
    const unreleased = new Set<string>();
    for (const { mutation } of outbox) {
      if (mutation.kind !== "add-attachment") continue;
      referenced.add(mutation.attachmentId);
      if (mutation.pathname === null) unreleased.add(mutation.attachmentId);
    }
    for (const { mutation } of conflicts) {
      if (mutation.kind === "add-attachment") referenced.add(mutation.attachmentId);
    }
    const stagedBefore = now.getTime() - STAGED_ATTACHMENT_FILE_GRACE_MS;
    const files = await tables.attachmentBlobs.where("ownerId").equals(ownerId).toArray();
    const orphans = files.filter(
      (file) =>
        !referenced.has(file.attachmentId) &&
        (file.state !== "staged" || Date.parse(file.createdAt) <= stagedBefore)
    );
    await tables.attachmentBlobs.bulkDelete(orphans.map((file) => [ownerId, file.attachmentId]));
    for (const file of files) {
      if (file.state === "uploaded" && file.pathname && unreleased.has(file.attachmentId)) {
        await releaseAttachmentAdd(tables, file, file.pathname);
      }
      if (file.state === "stored" && file.needsAttention && unreleased.has(file.attachmentId)) {
        await moveRefusedAttachmentAdd(tables, file, file.needsAttention.reason, now.toISOString());
      }
    }
    return orphans.length;
  });
}
