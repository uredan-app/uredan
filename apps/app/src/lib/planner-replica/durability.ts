import type { ReplicaOutboxRecord } from "./storage";

/**
 * Storage failure classification for replica writes. A failed write commits
 * nothing (each write is one IndexedDB transaction), so these errors replace the
 * browser's raw message with one that says what happened and that changes already
 * saved on the device are kept.
 */
export type PlannerReplicaStorageFailureCode = "quota" | "closed" | "superseded" | "storage";

export const PLANNER_REPLICA_STORAGE_MESSAGES: Record<PlannerReplicaStorageFailureCode, string> = {
  quota:
    "This device is out of storage space for Uredan. Free up space so new changes can be saved. Changes already saved here are kept.",
  closed:
    "Reload this page to keep saving changes. Uredan was updated, or its saved data changed, in another tab or window.",
  superseded:
    "A newer version of Uredan is open in another tab. Reload this page to keep saving changes. Changes already saved here are kept.",
  storage:
    "This browser could not save the change. Changes already saved here are kept. Reload and try again."
};

export const PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE =
  "Uredan is waiting for older Uredan tabs to close so it can finish updating. Reload or close them.";

export class PlannerReplicaStorageError extends Error {
  readonly code: PlannerReplicaStorageFailureCode;

  constructor(code: PlannerReplicaStorageFailureCode, options: { cause?: unknown } = {}) {
    super(
      PLANNER_REPLICA_STORAGE_MESSAGES[code],
      options.cause === undefined ? undefined : { cause: options.cause }
    );
    this.name = "PlannerReplicaStorageError";
    this.code = code;
  }
}

const QUOTA_ERROR_NAMES = new Set(["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED"]);
// Only a real schema version change means "reload". A closed connection or invalid
// state is usually transient: Dexie reopens it, and the next write succeeds.
const CLOSED_ERROR_NAMES = new Set(["VersionError"]);
const STORAGE_ERROR_NAMES = new Set([
  "AbortError",
  "DatabaseClosedError",
  "InvalidStateError",
  "DataCloneError",
  "NotReadableError",
  "OpenFailedError",
  "TimeoutError",
  "TransactionInactiveError",
  "UnknownError"
]);

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current && typeof current === "object" && chain.length < 6 && !chain.includes(current)) {
    chain.push(current);
    const candidate = current as { inner?: unknown; cause?: unknown };
    current = candidate.inner ?? candidate.cause;
  }
  return chain;
}

function errorName(error: unknown): string | null {
  return error &&
    typeof error === "object" &&
    typeof (error as { name?: unknown }).name === "string"
    ? (error as { name: string }).name
    : null;
}

/**
 * Returns the storage failure behind an IndexedDB or Dexie error, or null for a
 * domain error such as a missing task or a read-only planner. Dexie wraps the
 * browser's DOMException in `inner`.
 */
export function classifyPlannerReplicaStorageFailure(
  error: unknown
): PlannerReplicaStorageFailureCode | null {
  if (error instanceof PlannerReplicaStorageError) return error.code;
  const chain = errorChain(error);
  const names = chain.map(errorName);
  if (
    names.some((name) => name !== null && QUOTA_ERROR_NAMES.has(name)) ||
    chain.some((entry) => entry instanceof Error && "code" in entry && entry.code === 22)
  ) {
    return "quota";
  }
  if (names.some((name) => name !== null && CLOSED_ERROR_NAMES.has(name))) return "closed";
  if (names.some((name) => name !== null && STORAGE_ERROR_NAMES.has(name))) return "storage";
  return null;
}

export function toPlannerReplicaStorageError(error: unknown): PlannerReplicaStorageError | null {
  if (error instanceof PlannerReplicaStorageError) return error;
  const code = classifyPlannerReplicaStorageFailure(error);
  return code ? new PlannerReplicaStorageError(code, { cause: error }) : null;
}

/** Queued changes older than this, on storage the browser may evict, trigger a warning. */
export const STALE_OUTBOX_WARNING_MS = 3 * 24 * 60 * 60_000;

export const STALE_OUTBOX_WARNING_MESSAGE =
  "Some changes have waited more than 3 days on this device. Go online and open Uredan so they can sync before the browser clears unsynced data.";

export function staleOutboxWarning(
  outbox: readonly Pick<ReplicaOutboxRecord, "createdAt">[],
  now: Date,
  persisted: boolean | null
): string | null {
  if (persisted === true || outbox.length === 0) return null;
  const oldest = Math.min(...outbox.map(({ createdAt }) => Date.parse(createdAt)));
  if (!Number.isFinite(oldest)) return null;
  return now.getTime() - oldest > STALE_OUTBOX_WARNING_MS ? STALE_OUTBOX_WARNING_MESSAGE : null;
}
