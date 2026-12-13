import { put as blobPut } from "@vercel/blob/client";

import { SYNC_MUTATION_GATES, syncMutationKindQueueable } from "../planner-sync-protocol";
import { taskAttachmentUploadPathname } from "../task-attachments-client";
import {
  moveRefusedAttachmentAdd,
  reconcileAttachmentFiles,
  releaseAttachmentAdd
} from "./attachment-blobs";
import type {
  PlannerReplica,
  PlannerReplicaAttachmentTransfer,
  PlannerReplicaAttachmentTransferContext
} from "./replica";
import type { AttachmentTransferRefusal, ReplicaAttachmentBlobRecord } from "./storage";

/** The route that issues a client token for one upload (ADR 0024). */
export const ATTACHMENT_TOKEN_URL = "/api/task-attachments/upload";
/** ADR 0056, "Transfer": at most two uploads at once. */
export const ATTACHMENT_UPLOAD_CONCURRENCY = 2;
/** Files at least this large upload in parts, as the online upload does. */
const MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
/** ADR 0010's backoff between automatic attempts: equal jitter from 1 s to 5 minutes. */
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 5 * 60_000;
/** ADR 0010 honours `Retry-After` up to 10 minutes. */
const RETRY_AFTER_MAX_MS = 10 * 60_000;

export type AttachmentTransferOptions = {
  fetch?: typeof fetch;
  put?: typeof blobPut;
  /** Milliseconds on a monotonic clock: a device clock change never stalls or shortens a wait. */
  monotonicNow?: () => number;
  /** The wall clock, for when a refusal was recorded. */
  now?: () => Date;
  random?: () => number;
};

type RetryWait = { attempts: number; notBefore: number };

/** A failure worth retrying: the network, a 5xx, a 429, or a token the route did not return. */
class TransientTransferFailure extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super("The upload can be retried.");
    this.name = "TransientTransferFailure";
  }
}

type TokenOutcome = { token: string } | { refusal: AttachmentTransferRefusal };

/**
 * Uploads the files saved on this device (ADR 0056, "Transfer"). The sync engine runs it in the
 * sync leader once the outbox has settled; see `PlannerReplicaAttachmentTransfer`.
 *
 * - **First** it reconciles the files with their records (`reconcileAttachmentFiles`): it sweeps
 *   files nothing refers to and releases adds whose file already uploaded.
 * - **Which files.** `stored` files whose `add-attachment` record is queued and waits for them,
 *   except those whose task was created here and is not yet acknowledged, because the token route
 *   checks that the task exists. A file whose task row is gone (trashed or deleted and synced
 *   away) is sent, so the route's 404 can mark it for Review. `staged`, `uploaded`, and refused
 *   files are skipped, and so is a file whose add is in Review.
 * - **Each upload** requests a fresh token, uploads the local bytes, and then, in one
 *   transaction, moves the file to `uploaded` with the returned `pathname` and writes that
 *   `pathname` into its queued add, which releases it (ADR 0056, "Gating"). A file removed while
 *   it uploads stays removed.
 * - **Cancellation.** The run's `signal` goes to every request, and the run checks it before each
 *   step; its fenced reads and writes refuse to run once it aborts. A cancelled upload is not a
 *   failure and records nothing.
 * - **Retry.** A network failure, a 5xx, a 401, 408, 425, or 429, or a failed upload waits in
 *   memory with ADR 0010's backoff, honouring `Retry-After` from the route or from Blob storage.
 *   While any file is waiting to retry, the run rejects, so the engine keeps reporting it; the
 *   report clears once those uploads succeed or the files are removed. A reload starts again
 *   from the beginning, because the bytes are still local.
 * - **Refusal.** Any other 4xx from the token route is permanent: the file records why under
 *   `needsAttention` and is not tried again, and in the same transaction its add moves to Review
 *   (`moveRefusedAttachmentAdd`). That is reviewable state, not a transfer failure.
 */
export function createAttachmentTransfer(
  options: AttachmentTransferOptions = {}
): PlannerReplicaAttachmentTransfer {
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  const put = options.put ?? blobPut;
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  const now = options.now ?? (() => new Date());
  const random = options.random ?? Math.random;
  const waits = new Map<string, RetryWait>();

  const retryDelay = (attempts: number, retryAfterMs: number | null) => {
    const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempts - 1));
    const backoff = ceiling / 2 + (random() * ceiling) / 2;
    return Math.max(backoff, Math.min(retryAfterMs ?? 0, RETRY_AFTER_MAX_MS));
  };

  const upload = async (
    context: PlannerReplicaAttachmentTransferContext,
    row: ReplicaAttachmentBlobRecord
  ) => {
    const { ownerId, signal } = context;
    const key = waitKey(ownerId, row.attachmentId);
    try {
      signal.throwIfAborted();
      const pathname = taskAttachmentUploadPathname({
        ownerId,
        taskId: row.taskId,
        attachmentId: row.attachmentId,
        filename: row.filename
      });
      const multipart = row.sizeBytes >= MULTIPART_THRESHOLD_BYTES;
      const outcome = await requestToken(fetcher, row, pathname, multipart, signal);
      if ("refusal" in outcome) {
        const stores = ["attachmentBlobs", "outbox", "conflicts", "tasks"] as const;
        await context.write(stores, async (tables) => {
          const current = await tables.attachmentBlobs.get([ownerId, row.attachmentId]);
          if (current?.state !== "stored") return;
          const at = now().toISOString();
          await tables.attachmentBlobs.put({
            ...current,
            needsAttention: { reason: outcome.refusal, at }
          });
          await moveRefusedAttachmentAdd(tables, current, outcome.refusal, at);
        });
        waits.delete(key);
        return;
      }
      signal.throwIfAborted();
      const uploaded = await put(pathname, row.blob, {
        access: "private",
        token: outcome.token,
        contentType: row.contentType,
        multipart,
        abortSignal: signal
      });
      await context.write(["attachmentBlobs", "outbox"], async (tables) => {
        const current = await tables.attachmentBlobs.get([ownerId, row.attachmentId]);
        if (current?.state !== "stored") return;
        await tables.attachmentBlobs.put({
          ...current,
          state: "uploaded",
          pathname: uploaded.pathname
        });
        await releaseAttachmentAdd(tables, current, uploaded.pathname);
      });
      waits.delete(key);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      const attempts = (waits.get(key)?.attempts ?? 0) + 1;
      const retryAfterMs =
        error instanceof TransientTransferFailure ? error.retryAfterMs : uploadRetryAfterMs(error);
      waits.set(key, { attempts, notBefore: monotonicNow() + retryDelay(attempts, retryAfterMs) });
    }
  };

  return async (context) => {
    const { ownerId, signal } = context;
    signal.throwIfAborted();
    await reconcileAttachmentFiles(context, now());
    const stores = ["attachmentBlobs", "tasks", "outbox"] as const;
    const { waiting, ready } = await context.read(stores, async (tables) => {
      const queued = new Set<string>();
      for (const { mutation } of await tables.outbox.where("ownerId").equals(ownerId).toArray()) {
        if (mutation.kind === "add-attachment" && mutation.pathname === null) {
          queued.add(mutation.attachmentId);
        }
      }
      const rows = await tables.attachmentBlobs.where("ownerId").equals(ownerId).toArray();
      const waiting = rows.filter(
        (row) => row.state === "stored" && !row.needsAttention && queued.has(row.attachmentId)
      );
      const ready: ReplicaAttachmentBlobRecord[] = [];
      for (const row of waiting) {
        // Only a task created here and not yet acknowledged waits. A task with no row was trashed
        // or deleted, here or elsewhere, and synced away: the route answers for it, and a 404
        // marks the file `not-found` for Review instead of leaving it waiting forever.
        const task = await tables.tasks.get([ownerId, row.taskId]);
        if (!task || task.serverTask) ready.push(row);
      }
      return { waiting, ready };
    });
    // A file that uploaded, was refused, or was removed no longer waits to retry.
    const stillWaiting = new Set(waiting.map((row) => waitKey(ownerId, row.attachmentId)));
    for (const key of waits.keys()) {
      if (key.startsWith(`${ownerId}:`) && !stillWaiting.has(key)) waits.delete(key);
    }
    const at = monotonicNow();
    const queue = ready
      .filter((row) => (waits.get(waitKey(ownerId, row.attachmentId))?.notBefore ?? 0) <= at)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const worker = async () => {
      for (let row = queue.shift(); row; row = queue.shift()) await upload(context, row);
    };
    await Promise.all(
      Array.from({ length: Math.min(ATTACHMENT_UPLOAD_CONCURRENCY, queue.length) }, worker)
    );
    const retrying = [...waits.keys()].filter((key) => stillWaiting.has(key)).length;
    if (retrying > 0) {
      throw new Error(
        retrying === 1
          ? "A file could not upload yet. It retries automatically."
          : `${retrying} files could not upload yet. They retry automatically.`
      );
    }
  };
}

function waitKey(ownerId: string, attachmentId: string) {
  return `${ownerId}:${attachmentId}`;
}

async function requestToken(
  fetcher: typeof fetch,
  row: ReplicaAttachmentBlobRecord,
  pathname: string,
  multipart: boolean,
  signal: AbortSignal
): Promise<TokenOutcome> {
  const response = await fetcher(ATTACHMENT_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "blob.generate-client-token",
      payload: {
        pathname,
        multipart,
        clientPayload: JSON.stringify({
          taskId: row.taskId,
          attachmentId: row.attachmentId,
          filename: row.filename,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes
        })
      }
    }),
    signal
  });
  if (response.ok) {
    const body = (await response.json().catch(() => null)) as { clientToken?: unknown } | null;
    if (typeof body?.clientToken !== "string") throw new TransientTransferFailure(null);
    return { token: body.clientToken };
  }
  const refusal = await tokenRefusal(response);
  if (refusal) return { refusal };
  throw new TransientTransferFailure(retryAfterMs(response.headers.get("retry-after")));
}

/**
 * ADR 0056, "Retry": a 4xx from the token route is permanent, except a sign-in the session can
 * renew (401) and the statuses that ask for a retry (408, 425, 429).
 */
async function tokenRefusal(response: Response): Promise<AttachmentTransferRefusal | null> {
  const { status } = response;
  if (status < 400 || status >= 500 || [401, 408, 425, 429].includes(status)) return null;
  if (status === 404) return "not-found";
  if (status === 403) {
    const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
    if (body?.code === "read_only") return "read-only";
  }
  return "refused";
}

/**
 * The wait a failed `put` asked for: `@vercel/blob`'s rate-limit error carries `Retry-After` as
 * `retryAfter`, in seconds.
 */
function uploadRetryAfterMs(error: unknown): number | null {
  const seconds = (error as { retryAfter?: unknown } | null)?.retryAfter;
  return typeof seconds === "number" && seconds > 0 ? seconds * 1_000 : null;
}

/** `Retry-After` as seconds or an HTTP date, in milliseconds from now. */
function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/**
 * Registers `transfer` on a page replica while the server advertises `add-attachment`, and removes
 * it while the server does not (ADR 0056, "Rollout and rollback"). With the kind off, files wait
 * on the device and a sync runs no transfer, so its details gain no "Attachments" step. Returns
 * the subscription's cleanup.
 */
export function followAttachmentUploads(
  replica: Pick<PlannerReplica, "getSnapshot" | "subscribe" | "setAttachmentTransfer">,
  transfer: PlannerReplicaAttachmentTransfer = createAttachmentTransfer()
): () => void {
  let registered = false;
  const follow = () => {
    const advertised = syncMutationKindQueueable(
      "add-attachment",
      replica.getSnapshot().syncFeatures,
      SYNC_MUTATION_GATES
    );
    if (advertised === registered) return;
    registered = advertised;
    replica.setAttachmentTransfer(advertised ? transfer : null);
  };
  follow();
  return replica.subscribe(follow);
}
