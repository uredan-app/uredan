import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildRouteTelemetryRecord,
  recordRouteTelemetry,
  resolveRequestId,
  sanitizeTelemetryDetail,
  statusErrorCode,
  telemetryDeployment,
  telemetryErrorCode,
  telemetryOutcome,
  telemetryOwnerHash,
  TELEMETRY_DETAIL_KEYS,
  type TelemetryDetail
} from "./telemetry";

const SECRET = "telemetry-secret-value-with-enough-entropy";
const previousEnvironment = { ...process.env };

function restoreEnvironment(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in previousEnvironment)) delete process.env[key];
  }
  Object.assign(process.env, previousEnvironment);
}

afterEach(restoreEnvironment);

describe("request correlation", () => {
  it("propagates a bounded inbound correlation ID", () => {
    const request = new Request("https://app.uredan.example/api/health", {
      headers: { "x-request-id": "iad1::abc-123.456" }
    });

    expect(resolveRequestId(request)).toBe("iad1::abc-123.456");
  });

  it("falls back to the platform request ID", () => {
    const request = new Request("https://app.uredan.example/api/health", {
      headers: { "x-vercel-id": "iad1::xyz-1700000000000-abcdef" }
    });

    expect(resolveRequestId(request)).toBe("iad1::xyz-1700000000000-abcdef");
  });

  it("generates an ID instead of trusting a caller-supplied value with content", () => {
    const request = new Request("https://app.uredan.example/api/health", {
      headers: { "x-request-id": "Buy milk and call Ana about the invoice" }
    });

    const requestId = resolveRequestId(request);

    expect(requestId).not.toContain("Buy milk");
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects an oversized correlation ID", () => {
    const request = new Request("https://app.uredan.example/api/health", {
      headers: { "x-request-id": "a".repeat(129) }
    });

    expect(resolveRequestId(request)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("deployment fields", () => {
  it("reports the deployment environment, release, and region", () => {
    expect(
      telemetryDeployment({
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        VERCEL_GIT_COMMIT_SHA: "0123abcdef0123abcdef",
        VERCEL_REGION: "iad1"
      })
    ).toEqual({ environment: "production", release: "0123abc", region: "iad1" });
  });

  it("omits deployment values that do not match their expected shape", () => {
    expect(
      telemetryDeployment({
        NODE_ENV: "production",
        VERCEL_ENV: "staging",
        VERCEL_GIT_COMMIT_SHA: "not-a-sha",
        VERCEL_REGION: "somewhere the operator typed"
      })
    ).toEqual({ environment: "unknown", release: null, region: null });
  });
});

describe("owner correlation", () => {
  it("correlates an owner as a stable keyed hash", () => {
    const first = telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6b", SECRET);
    const second = telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6b", SECRET);

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(first).not.toContain("0198c2f4");
  });

  it("distinguishes owners", () => {
    expect(telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6b", SECRET)).not.toBe(
      telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6c", SECRET)
    );
  });

  it("omits the field instead of falling back to the raw identity", () => {
    expect(telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6b", undefined)).toBeNull();
    expect(telemetryOwnerHash("0198c2f4-0000-7000-8000-1c2d3e4f5a6b", "too-short")).toBeNull();
  });
});

describe("redaction", () => {
  it("drops every key that is not registered in the allowlist", () => {
    const detail = {
      taskTitle: "Call the clinic about test results",
      notes: "Ana's private note",
      ownerId: "0198c2f4-0000-7000-8000-1c2d3e4f5a6b",
      email: "person@example.com",
      ipAddress: "203.0.113.7",
      cookie: "__Secure-neon-auth.session=abc",
      authorization: "Bearer abc.def.ghi",
      databaseUrl: "postgresql://user:password@db.example/uredan",
      cardNumber: "4242424242424242",
      webhookBody: '{"id":"evt_123","object":"event"}'
    } as unknown as TelemetryDetail;

    const { detail: sanitized, redactedFieldCount } = sanitizeTelemetryDetail(detail);

    expect(sanitized).toEqual({});
    expect(redactedFieldCount).toBe(10);
    expect(JSON.stringify(sanitized)).not.toContain("clinic");
  });

  it("drops a sensitive value even under an allowlisted key", () => {
    const { detail, redactedFieldCount } = sanitizeTelemetryDetail({
      reason: "postgresql://user:password@db.example/uredan",
      provider: "person@example.com",
      scope: "0198c2f4-0000-7000-8000-1c2d3e4f5a6b",
      job: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.dBjftJeZ4CVPmB92K27uhbUJU1p1r",
      phase: "Rescheduled the dentist appointment"
    });

    expect(detail).toEqual({});
    expect(redactedFieldCount).toBe(5);
  });

  it("allows bounded wakeup counters and rejects sensitive or invalid scheduler measurements", () => {
    expect(
      sanitizeTelemetryDetail({
        idleBatch: false,
        reminderClaimLatenessSeconds: 30,
        reminderHandoffLatenessSeconds: -1,
        calendarP95FreshnessSeconds: "private event title"
      })
    ).toEqual({
      detail: { idleBatch: false, reminderClaimLatenessSeconds: 30 },
      redactedFieldCount: 2
    });
  });

  it("keeps bounded machine values", () => {
    const { detail, redactedFieldCount } = sanitizeTelemetryDetail({
      reason: "missing_challenge",
      provider: "github",
      job: "deliver-reminders",
      database: "ok",
      healthy: false,
      failed: 2,
      succeeded: 0,
      skipped: null
    });

    expect(detail).toEqual({
      reason: "missing_challenge",
      provider: "github",
      job: "deliver-reminders",
      database: "ok",
      healthy: false,
      failed: 2,
      succeeded: 0,
      skipped: null
    });
    expect(redactedFieldCount).toBe(0);
  });

  it("drops a value that is not a safe integer", () => {
    const { detail, redactedFieldCount } = sanitizeTelemetryDetail({
      failed: Number.NaN,
      succeeded: 1.5
    });

    expect(detail).toEqual({});
    expect(redactedFieldCount).toBe(2);
  });

  it("never lets a detail key shadow a correlation field", () => {
    const reserved = new Set([
      "event",
      "requestId",
      "route",
      "method",
      "status",
      "outcome",
      "durationMs",
      "errorCode",
      "environment",
      "release",
      "region",
      "ownerHash",
      "redactedFieldCount"
    ]);

    for (const key of TELEMETRY_DETAIL_KEYS) {
      expect(reserved.has(key)).toBe(false);
    }
  });
});

describe("stable error codes", () => {
  it("maps known failures to a stable code", () => {
    const conflict = new Error("conflict");
    conflict.name = "TaskConflictError";
    const validation = new Error("invalid");
    validation.name = "ZodError";

    expect(telemetryErrorCode(conflict, 409)).toBe("conflict");
    expect(telemetryErrorCode(validation, 400)).toBe("validation_failed");
  });

  it("falls back to the response status for an unrecognized failure", () => {
    expect(telemetryErrorCode(new Error("boom"), 500)).toBe("internal_error");
    expect(telemetryErrorCode("not an error", 503)).toBe("dependency_unavailable");
  });

  it("records no code for a successful response", () => {
    expect(statusErrorCode(200)).toBeNull();
    expect(telemetryOutcome(200)).toBe("succeeded");
    expect(telemetryOutcome(404)).toBe("rejected");
    expect(telemetryOutcome(429)).toBe("rate_limited");
    expect(telemetryOutcome(503)).toBe("unavailable");
    expect(telemetryOutcome(500)).toBe("failed");
  });
});

describe("route records", () => {
  beforeEach(() => {
    process.env.RATE_LIMIT_SECRET = SECRET;
    process.env.VERCEL_ENV = "production";
    process.env.VERCEL_GIT_COMMIT_SHA = "0123abcdef";
    process.env.VERCEL_REGION = "iad1";
  });

  it("builds one correlated, content-free record", () => {
    const record = buildRouteTelemetryRecord({
      route: "/api/health/ready",
      method: "GET",
      requestId: "iad1::abc",
      status: 503,
      durationMs: 41.6,
      ownerId: "0198c2f4-0000-7000-8000-1c2d3e4f5a6b",
      detail: { database: "unavailable", auth: "ok", healthy: false }
    });

    expect(record).toMatchObject({
      event: "route_request",
      requestId: "iad1::abc",
      route: "/api/health/ready",
      method: "GET",
      status: 503,
      outcome: "unavailable",
      durationMs: 42,
      errorCode: "dependency_unavailable",
      environment: "production",
      release: "0123abc",
      region: "iad1",
      database: "unavailable",
      auth: "ok",
      healthy: false,
      redactedFieldCount: 0
    });
    expect(record.ownerHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("replaces an unusable route, method, or status", () => {
    const record = buildRouteTelemetryRecord({
      route: "Buy milk",
      method: "get",
      requestId: "not a request id",
      status: Number.NaN,
      durationMs: Number.POSITIVE_INFINITY
    });

    expect(record).toMatchObject({
      route: "unknown",
      method: "UNKNOWN",
      requestId: "unknown",
      status: 500,
      durationMs: 0,
      errorCode: "internal_error"
    });
  });

  it("escalates the log level with the outcome", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const emit = (status: number) =>
      recordRouteTelemetry({
        route: "/api/tasks",
        method: "GET",
        requestId: "iad1::abc",
        status,
        durationMs: 1
      });

    emit(200);
    emit(429);
    emit(500);

    expect(info).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify([...error.mock.calls, ...warn.mock.calls, ...info.mock.calls])).toContain(
      "route_request"
    );

    error.mockRestore();
    warn.mockRestore();
    info.mockRestore();
  });
});

describe("Linear retention telemetry privacy", () => {
  it("accepts aggregate counters and drops raw identities/content under the new keys", () => {
    expect(
      sanitizeTelemetryDetail({
        expiredOAuthTransactions: 4,
        expiredObservations: 2,
        expiredUnlinkedMetadata: 1,
        pendingOwners: 3,
        backlogLimited: false,
        oldestPendingSeconds: 600
      })
    ).toEqual({
      detail: {
        expiredOAuthTransactions: 4,
        expiredObservations: 2,
        expiredUnlinkedMetadata: 1,
        pendingOwners: 3,
        backlogLimited: false,
        oldestPendingSeconds: 600
      },
      redactedFieldCount: 0
    });
    const value = sanitizeTelemetryDetail({
      expiredOAuthTransactions: "91000000-0000-4000-8000-000000000001",
      expiredObservations: "https://linear.app/private/issue/LIN-1",
      expiredUnlinkedMetadata: "private task notes",
      pendingOwners: "owner@example.test",
      oldestPendingSeconds: 1.5
    });
    expect(value.detail).toEqual({});
    expect(value.redactedFieldCount).toBe(5);
  });
});

it("retention fields cannot carry safe-looking tokens or out-of-bound values", () => {
  expect(
    sanitizeTelemetryDetail({
      expiredOAuthTransactions: "SecretTokenABC",
      expiredObservations: 401,
      expiredUnlinkedMetadata: -1,
      pendingOwners: 1001,
      oldestPendingSeconds: 2147483648,
      backlogLimited: "false"
    })
  ).toEqual({ detail: {}, redactedFieldCount: 6 });
});

describe("sync retention telemetry privacy", () => {
  it("accepts bounded aggregate prune counters", () => {
    expect(
      sanitizeTelemetryDetail({
        prunedTaskChanges: 1200,
        prunedSyncReceipts: 0,
        pendingOwners: 12,
        backlogLimited: true
      })
    ).toEqual({
      detail: {
        prunedTaskChanges: 1200,
        prunedSyncReceipts: 0,
        pendingOwners: 12,
        backlogLimited: true
      },
      redactedFieldCount: 0
    });
  });

  it("drops identities, tokens, fractions and out-of-bound prune counts", () => {
    expect(
      sanitizeTelemetryDetail({
        prunedTaskChanges: "91000000-0000-4000-8000-000000000001",
        prunedSyncReceipts: "SecretTokenABC"
      })
    ).toEqual({ detail: {}, redactedFieldCount: 2 });
    expect(
      sanitizeTelemetryDetail({
        prunedTaskChanges: 2_000_001,
        prunedSyncReceipts: -1
      })
    ).toEqual({ detail: {}, redactedFieldCount: 2 });
    expect(sanitizeTelemetryDetail({ prunedTaskChanges: 1.5 })).toEqual({
      detail: {},
      redactedFieldCount: 1
    });
  });
});

describe("task attachment cleanup telemetry privacy", () => {
  const counts = {
    deletedObjects: 100,
    failedObjects: 0,
    backlogLimited: true,
    settledUploads: 1_200,
    sweptUploads: 50,
    deletedUploadObjects: 73,
    unmatchedUploads: 0,
    changedUploads: 1,
    failedUploads: 2,
    uploadBacklogLimited: false
  };

  it("accepts the cleanup queue's and the retried-upload sweep's bounded counts", () => {
    expect(sanitizeTelemetryDetail(counts)).toEqual({ detail: counts, redactedFieldCount: 0 });
  });

  it("drops pathnames, identities, fractions, and out-of-bound counts", () => {
    expect(
      sanitizeTelemetryDetail({
        deletedObjects: "task-attachments/91000000-0000-4000-8000-000000000001/receipt.pdf",
        settledUploads: "91000000-0000-4000-8000-000000000001",
        sweptUploads: 1.5,
        unmatchedUploads: -1
      })
    ).toEqual({ detail: {}, redactedFieldCount: 4 });
    expect(
      sanitizeTelemetryDetail({
        deletedObjects: 1_001,
        failedObjects: 1_001,
        settledUploads: 2_000_001,
        sweptUploads: 1_001,
        deletedUploadObjects: 100_001,
        unmatchedUploads: 1_001,
        changedUploads: 1_001,
        failedUploads: 1_001
      })
    ).toEqual({ detail: {}, redactedFieldCount: 8 });
    expect(sanitizeTelemetryDetail({ uploadBacklogLimited: "true" })).toEqual({
      detail: {},
      redactedFieldCount: 1
    });
  });
});

describe("Linear reconciliation telemetry privacy", () => {
  it("allows bounded numeric freshness signals", () => {
    expect(
      sanitizeTelemetryDetail({
        pendingConnections: 4,
        oldestSyncSeconds: 600,
        oldestReconciliationSeconds: 7200
      })
    ).toEqual({
      detail: { pendingConnections: 4, oldestSyncSeconds: 600, oldestReconciliationSeconds: 7200 },
      redactedFieldCount: 0
    });
  });
  it.each([
    "SecretTokenABC",
    "private issue title",
    "a1000000-0000-4000-8000-000000000001",
    "https://linear.app/private",
    -1,
    1.5,
    2147483648
  ])("drops identities, content and invalid numeric values under every freshness key", (value) => {
    expect(
      sanitizeTelemetryDetail({
        pendingConnections: value,
        oldestSyncSeconds: value,
        oldestReconciliationSeconds: value
      })
    ).toEqual({ detail: {}, redactedFieldCount: 3 });
  });
  it("enforces the connection count bound", () => {
    expect(sanitizeTelemetryDetail({ pendingConnections: 1001 })).toEqual({
      detail: {},
      redactedFieldCount: 1
    });
  });
});
