/**
 * Typed sync failures. The replica classifies transport outcomes by class, not
 * by matching error messages, and every message here is safe to show.
 */
export class PlannerSyncRequestError extends Error {
  /** The queued mutation the server identified, highlighted in queue review. */
  readonly mutationId: string | null;

  constructor(message: string, mutationId: string | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = "PlannerSyncRequestError";
    this.mutationId = mutationId;
  }
}

/** Network loss, 5xx, 429, or 503: the same request may succeed later. */
export class PlannerSyncTransientError extends PlannerSyncRequestError {
  readonly status: number | null;
  /** Server-directed delay from `Retry-After`, in milliseconds. */
  readonly retryAfterMs: number | null;

  constructor(input: {
    message: string;
    status?: number | null;
    retryAfterMs?: number | null;
    mutationId?: string | null;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.mutationId ?? null,
      input.cause === undefined ? undefined : { cause: input.cause }
    );
    this.name = "PlannerSyncTransientError";
    this.status = input.status ?? null;
    this.retryAfterMs = input.retryAfterMs ?? null;
  }
}

/** A permanent request-level refusal; retrying the same request will not help. */
export class PlannerSyncRejectedError extends PlannerSyncRequestError {
  readonly status: number;

  constructor(status: number, mutationId: string | null = null) {
    super(`Planner sync was rejected (${status}).`, mutationId);
    this.name = "PlannerSyncRejectedError";
    this.status = status;
  }
}

/** The server no longer recognizes this replica's cursor, for example after a restore. */
export class PlannerSyncCursorResetError extends PlannerSyncRequestError {
  constructor() {
    super("The synced planner changed. Refreshing this device's copy.");
    this.name = "PlannerSyncCursorResetError";
  }
}

/** This tab's code is too old for the server or its response. Reloading is safe. */
export class PlannerSyncUpdateRequiredError extends PlannerSyncRequestError {
  constructor() {
    super("Uredan was updated. Reload to keep syncing; your changes are saved on this device.");
    this.name = "PlannerSyncUpdateRequiredError";
  }
}

/** Parses `Retry-After` as delta-seconds or an HTTP date; returns milliseconds. */
export function retryAfterMilliseconds(value: string | null, now: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed) * 1_000;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now);
}
