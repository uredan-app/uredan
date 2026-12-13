import { createHmac, randomUUID } from "node:crypto";

/**
 * Privacy-safe operational telemetry.
 *
 * Every field an operator can read is produced here, and this module accepts
 * only bounded machine-readable values. Customer content, identities, network
 * addresses, credentials, payment data, and provider payloads therefore cannot
 * reach a log line even when a caller passes them by mistake. Adding a field is
 * a deliberate, reviewed act: it must be added to `TELEMETRY_DETAIL_KEYS`.
 */

export const TELEMETRY_EVENTS = ["route_request", "route_request_failed"] as const;

export type TelemetryEvent = (typeof TELEMETRY_EVENTS)[number];

export const TELEMETRY_ERROR_CODES = [
  "auth_required",
  "conflict",
  "dependency_unavailable",
  "forbidden",
  "internal_error",
  "malformed_request",
  "not_found",
  "rate_limited",
  "request_too_large",
  "unsafe_request",
  "validation_failed"
] as const;

export type TelemetryErrorCode = (typeof TELEMETRY_ERROR_CODES)[number];

export const TELEMETRY_OUTCOMES = [
  "succeeded",
  "rejected",
  "rate_limited",
  "unavailable",
  "failed"
] as const;

export type TelemetryOutcome = (typeof TELEMETRY_OUTCOMES)[number];

/**
 * The complete set of optional detail keys any Uredan telemetry record may
 * carry. An unknown key is dropped and counted rather than emitted.
 */
export const TELEMETRY_DETAIL_KEYS = [
  "attempted",
  "calendarP95FreshnessSeconds",
  "idleBatch",
  "reminderClaimLatenessSeconds",
  "reminderHandoffLatenessSeconds",
  "auth",
  "database",
  "errorType",
  "expiredOAuthTransactions",
  "expiredObservations",
  "expiredUnlinkedMetadata",
  "pendingOwners",
  "pendingConnections",
  "oldestSyncSeconds",
  "oldestReconciliationSeconds",
  "backlogLimited",
  "oldestPendingSeconds",
  "deletedObjects",
  "failedObjects",
  "settledUploads",
  "sweptUploads",
  "deletedUploadObjects",
  "unmatchedUploads",
  "changedUploads",
  "failedUploads",
  "uploadBacklogLimited",
  "failed",
  "healthy",
  "job",
  "phase",
  "processed",
  "provider",
  "prunedSyncReceipts",
  "prunedTaskChanges",
  "reason",
  "scope",
  "skipped",
  "succeeded"
] as const;

export type TelemetryDetailKey = (typeof TELEMETRY_DETAIL_KEYS)[number];

export type TelemetryDetailValue = boolean | number | string | null | undefined;

export type TelemetryDetail = Partial<Record<TelemetryDetailKey, TelemetryDetailValue>>;

export interface TelemetryDeployment {
  environment: string;
  release: string | null;
  region: string | null;
}

export interface RouteTelemetryRecord {
  event: TelemetryEvent;
  requestId: string;
  route: string;
  method: string;
  status: number;
  outcome: TelemetryOutcome;
  durationMs: number;
  errorCode: TelemetryErrorCode | null;
  environment: string;
  release: string | null;
  region: string | null;
  ownerHash: string | null;
  redactedFieldCount: number;
  [key: string]: TelemetryDetailValue;
}

export interface RouteTelemetryInput {
  route: string;
  method: string;
  requestId: string;
  status: number;
  durationMs: number;
  errorCode?: TelemetryErrorCode | null;
  ownerId?: string | null;
  detail?: TelemetryDetail;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const ROUTE_PATTERN = /^\/[A-Za-z0-9/_.:[\]-]{0,127}$/;
const METHOD_PATTERN = /^[A-Z]{3,7}$/;
const RELEASE_PATTERN = /^[0-9a-f]{7}$/;
const REGION_PATTERN = /^[a-z]{2,4}[0-9]{1,2}$/;
const ENVIRONMENTS = new Set(["development", "preview", "production", "test"]);

/** A bounded machine token: no whitespace, punctuation runs, or free text. */
const SAFE_TOKEN_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/**
 * Value shapes that must never appear even under an allowlisted key. Each one
 * corresponds to a category the observability contract forbids.
 */
const FORBIDDEN_VALUE_PATTERNS: readonly RegExp[] = [
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // raw identity
  /@/, // email address
  /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/, // IPv4 address
  /:[0-9a-f]{0,4}:/i, // IPv6 address
  /:\/\//, // connection string or URL
  /^[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\./, // signed token
  /^[0-9]{12,19}$/ // payment account number
];

const MAINTENANCE_COUNTER_MAXIMUM: Readonly<Record<string, number>> = {
  calendarP95FreshnessSeconds: 2147483647,
  reminderClaimLatenessSeconds: 2147483647,
  reminderHandoffLatenessSeconds: 2147483647,
  expiredOAuthTransactions: 400,
  expiredObservations: 400,
  expiredUnlinkedMetadata: 400,
  pendingOwners: 1000,
  pendingConnections: 1000,
  oldestSyncSeconds: 2147483647,
  oldestReconciliationSeconds: 2147483647,
  oldestPendingSeconds: 2147483647,
  prunedTaskChanges: 2_000_000,
  prunedSyncReceipts: 2_000_000,
  // The daily task attachment cleanup (ADR 0056): its queue and its retried-upload sweep.
  deletedObjects: 1_000,
  failedObjects: 1_000,
  settledUploads: 2_000_000,
  sweptUploads: 1_000,
  deletedUploadObjects: 100_000,
  unmatchedUploads: 1_000,
  changedUploads: 1_000,
  failedUploads: 1_000
};

const DETAIL_KEYS = new Set<string>(TELEMETRY_DETAIL_KEYS);
const ERROR_CODES = new Set<string>(TELEMETRY_ERROR_CODES);

const ERROR_NAME_CODES: Readonly<Record<string, TelemetryErrorCode>> = {
  PlannerAuthenticationError: "auth_required",
  PlannerReadOnlyError: "forbidden",
  RateLimitExceededError: "rate_limited",
  RateLimitUnavailableError: "dependency_unavailable",
  SyntaxError: "malformed_request",
  TaskConflictError: "conflict",
  TaskNotFoundError: "not_found",
  UnsafeRequestError: "unsafe_request",
  ZodError: "validation_failed"
};

const STATUS_CODES: ReadonlyArray<readonly [number, TelemetryErrorCode]> = [
  [400, "validation_failed"],
  [401, "auth_required"],
  [403, "forbidden"],
  [404, "not_found"],
  [409, "conflict"],
  [413, "request_too_large"],
  [429, "rate_limited"],
  [503, "dependency_unavailable"]
];

/**
 * Maps a thrown value to the stable code an operator and an alert query use.
 * Error names are matched instead of classes so telemetry stays free of
 * database and application imports.
 */
export function telemetryErrorCode(error: unknown, status: number): TelemetryErrorCode | null {
  if (error instanceof Error) {
    const mapped = ERROR_NAME_CODES[error.name];
    if (mapped) return mapped;
  }
  return statusErrorCode(status);
}

export function statusErrorCode(status: number): TelemetryErrorCode | null {
  if (status < 400) return null;
  const mapped = STATUS_CODES.find(([code]) => code === status);
  if (mapped) return mapped[1];
  return status >= 500 ? "internal_error" : "validation_failed";
}

export function telemetryOutcome(status: number): TelemetryOutcome {
  if (status < 400) return "succeeded";
  if (status === 429) return "rate_limited";
  if (status === 503) return "unavailable";
  return status >= 500 ? "failed" : "rejected";
}

/**
 * Propagates an inbound correlation ID when it is a bounded token, falls back
 * to Vercel's request ID, and otherwise generates one. A caller-supplied value
 * is never trusted beyond this shape, so it cannot smuggle content into logs.
 */
export function resolveRequestId(request: Request): string {
  for (const header of ["x-request-id", "x-vercel-id"]) {
    const value = request.headers.get(header)?.trim();
    if (value && REQUEST_ID_PATTERN.test(value)) return value;
  }
  return randomUUID();
}

export function telemetryDeployment(
  environment: NodeJS.ProcessEnv = process.env
): TelemetryDeployment {
  const configured = environment.VERCEL_ENV?.trim() ?? environment.NODE_ENV?.trim() ?? "";
  const release = environment.VERCEL_GIT_COMMIT_SHA?.trim().slice(0, 7).toLowerCase() ?? "";
  const region = environment.VERCEL_REGION?.trim().toLowerCase() ?? "";
  return {
    environment: ENVIRONMENTS.has(configured) ? configured : "unknown",
    release: RELEASE_PATTERN.test(release) ? release : null,
    region: REGION_PATTERN.test(region) ? region : null
  };
}

/**
 * Correlates records for one owner without storing the identity. The hash is
 * omitted rather than degraded when no secret is configured, so a raw owner ID
 * can never reach a log line.
 */
export function telemetryOwnerHash(
  ownerId: string | null | undefined,
  secret = process.env.RATE_LIMIT_SECRET
): string | null {
  if (!ownerId || !secret || secret.length < 32) return null;
  return createHmac("sha256", secret)
    .update("uredan-telemetry-owner")
    .update("\0")
    .update(ownerId)
    .digest("hex")
    .slice(0, 16);
}

function safeValue(value: TelemetryDetailValue): TelemetryDetailValue | undefined {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : undefined;
  }
  if (typeof value !== "string") return undefined;
  if (!SAFE_TOKEN_PATTERN.test(value)) return undefined;
  return FORBIDDEN_VALUE_PATTERNS.some((pattern) => pattern.test(value)) ? undefined : value;
}

export interface SanitizedTelemetryDetail {
  detail: Record<string, TelemetryDetailValue>;
  redactedFieldCount: number;
}

export function sanitizeTelemetryDetail(
  detail: TelemetryDetail | undefined
): SanitizedTelemetryDetail {
  const sanitized: Record<string, TelemetryDetailValue> = {};
  let redactedFieldCount = 0;

  for (const [key, value] of Object.entries(detail ?? {})) {
    if (value === undefined) continue;
    if (!DETAIL_KEYS.has(key)) {
      redactedFieldCount += 1;
      continue;
    }
    const maximum = MAINTENANCE_COUNTER_MAXIMUM[key];
    if (
      (maximum !== undefined &&
        (typeof value !== "number" ||
          !Number.isSafeInteger(value) ||
          value < 0 ||
          value > maximum)) ||
      ((key === "backlogLimited" || key === "idleBatch" || key === "uploadBacklogLimited") &&
        typeof value !== "boolean")
    ) {
      redactedFieldCount += 1;
      continue;
    }
    const accepted = safeValue(value as TelemetryDetailValue);
    if (accepted === undefined) {
      redactedFieldCount += 1;
      continue;
    }
    sanitized[key] = accepted;
  }

  return { detail: sanitized, redactedFieldCount };
}

export function buildRouteTelemetryRecord(input: RouteTelemetryInput): RouteTelemetryRecord {
  const status = Number.isSafeInteger(input.status) ? input.status : 500;
  const requestId = REQUEST_ID_PATTERN.test(input.requestId) ? input.requestId : "unknown";
  const route = ROUTE_PATTERN.test(input.route) ? input.route : "unknown";
  const method = METHOD_PATTERN.test(input.method) ? input.method : "UNKNOWN";
  const durationMs = Number.isFinite(input.durationMs)
    ? Math.max(0, Math.round(input.durationMs))
    : 0;
  const errorCode =
    input.errorCode && ERROR_CODES.has(input.errorCode) ? input.errorCode : statusErrorCode(status);
  const { detail, redactedFieldCount } = sanitizeTelemetryDetail(input.detail);

  return {
    event: "route_request",
    requestId,
    route,
    method,
    status,
    outcome: telemetryOutcome(status),
    durationMs,
    errorCode,
    ...telemetryDeployment(),
    ownerHash: telemetryOwnerHash(input.ownerId),
    redactedFieldCount,
    ...detail
  };
}

export function recordRouteTelemetry(input: RouteTelemetryInput): RouteTelemetryRecord {
  const record = buildRouteTelemetryRecord(input);
  if (record.outcome === "failed" || record.outcome === "unavailable") {
    console.error(record.event, record);
  } else if (record.outcome === "succeeded") {
    console.info(record.event, record);
  } else {
    console.warn(record.event, record);
  }
  return record;
}

export function recordDueWorkWakeupFailure(
  job: import("./due-work-wakeup").DueWorkJob,
  phase: "read" | "checkpoint" | "signal"
): void {
  console.warn("due_work_wakeup_failed", { event: "due_work_wakeup_failed", job, phase });
}
