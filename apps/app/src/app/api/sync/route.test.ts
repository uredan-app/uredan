import type * as PlannerServerModule from "@/lib/planner-server";
import type * as PlannerSyncServerModule from "@/lib/planner-sync-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadablePlannerContextForSession: vi.fn(),
  getViewerSession: vi.fn(),
  syncPlanner: vi.fn()
}));

vi.mock("@/lib/planner-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerServerModule>();
  return {
    ...original,
    getReadablePlannerContextForSession: routeMocks.getReadablePlannerContextForSession
  };
});

vi.mock("@/lib/planner-sync-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerSyncServerModule>();
  return {
    ...original,
    syncPlanner: routeMocks.syncPlanner
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: routeMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: routeMocks.getViewerSession,
    isMockAuthMode: () => false
  };
});

import { RateLimitExceededError } from "@/lib/rate-limit";
import { PlannerSyncCursorError, PlannerSyncExecutionError } from "@/lib/planner-sync-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";

import { POST } from "./route";

const routeUrl = "https://app.uredan.example/api/sync";
const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const labelId = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-07-28T10:00:00.000Z");
const scopeSecret = "planner-sync-route-test-secret-at-least-32-characters";
const sessionId = "session-1";
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, scopeSecret);

function syncRequest(body: unknown, origin: string | null = "https://app.uredan.example"): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  return new Request(routeUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      schemaVersion: 1,
      scopeToken,
      continuation: null,
      ...(body as object)
    })
  });
}

function patchMutation() {
  return {
    schemaVersion: 1,
    mutationId: "33333333-3333-4333-8333-333333333333",
    clientId: "44444444-4444-4444-8444-444444444444",
    clientSequence: "1",
    taskId,
    baseRevision: "1",
    kind: "patch",
    values: { title: "Changed" },
    expected: { title: "Original" }
  };
}

function setLabelsMutation() {
  const base = patchMutation();
  return {
    schemaVersion: base.schemaVersion,
    mutationId: base.mutationId,
    clientId: base.clientId,
    clientSequence: base.clientSequence,
    taskId: base.taskId,
    baseRevision: base.baseRevision,
    kind: "set-labels",
    labels: [{ id: labelId, name: "Private label name" }],
    previousLabelIds: []
  };
}

function syncOutcome(response: unknown, cursorAnchor: string | null = null) {
  return { response, cursorAnchor };
}

describe("planner sync route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("RATE_LIMIT_SECRET", scopeSecret);
    const session = {
      user: {
        id: ownerId,
        email: "owner@example.com",
        name: "Owner",
        image: null
      },
      session: { id: sessionId, expiresAt: null }
    };
    routeMocks.getViewerSession.mockResolvedValue(session);
    routeMocks.getReadablePlannerContextForSession.mockResolvedValue({
      session,
      entitlement: {
        state: "read_only",
        canRead: true,
        canWrite: false,
        plan: null,
        reason: "trial_expired",
        expiresAt: now,
        millisecondsRemaining: 0
      },
      now
    });
    routeMocks.syncPlanner.mockResolvedValue(
      syncOutcome({
        schemaVersion: 1,
        results: [],
        changes: [],
        cursor: "8",
        continuation: null,
        hasMore: false,
        serverNow: now.toISOString(),
        entitlement: {
          state: "read_only",
          canWrite: false,
          writeEndsAt: now.toISOString()
        }
      })
    );
  });

  it("keeps an empty pull readable in read-only mode without consuming mutation quota", async () => {
    const response = await POST(syncRequest({ cursor: "7", mutations: [] }));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    // The pull limit is only consumed if the pull does real work; the mocked
    // sync answered without asking.
    expect(routeMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      {
        ownerId,
        entitlement: {
          state: "read_only",
          canWrite: false,
          writeEndsAt: now.toISOString()
        },
        now,
        cursorAnchor: null,
        clientRevision: 1,
        admitCostlyPull: expect.any(Function)
      },
      { schemaVersion: 1, scopeToken, cursor: "7", continuation: null, mutations: [] }
    );
  });

  it("passes a well-formed cursor anchor through and returns the new one as a header", async () => {
    const anchor = "0123456789abcdef0123456789abcdef";
    routeMocks.syncPlanner.mockResolvedValue(
      syncOutcome(
        {
          schemaVersion: 1,
          results: [],
          changes: [],
          cursor: "8",
          continuation: null,
          hasMore: false,
          serverNow: now.toISOString(),
          entitlement: { state: "read_only", canWrite: false, writeEndsAt: now.toISOString() }
        },
        "fedcba9876543210fedcba9876543210"
      )
    );
    const request = syncRequest({ cursor: "7", mutations: [] });
    request.headers.set("x-uredan-sync-cursor-anchor", anchor);
    const malformed = syncRequest({ cursor: "7", mutations: [] });
    malformed.headers.set("x-uredan-sync-cursor-anchor", "not-an-anchor");

    const response = await POST(request);
    await POST(malformed);

    expect(response.headers.get("x-uredan-sync-cursor-anchor")).toBe(
      "fedcba9876543210fedcba9876543210"
    );
    expect(response.headers.get("x-uredan-sync-server")).toBe("3");
    // Anchors travel in headers so revision-1 strict response parsers never see them.
    expect(await response.json()).not.toHaveProperty("cursorAnchor");
    expect(routeMocks.syncPlanner).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ cursorAnchor: anchor }),
      expect.anything()
    );
    expect(routeMocks.syncPlanner).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursorAnchor: null }),
      expect.anything()
    );
  });

  it("rate-limits a non-empty mutation batch by the authenticated owner", async () => {
    routeMocks.enforceRateLimit.mockRejectedValue(new RateLimitExceededError(17));

    const response = await POST(
      syncRequest({
        cursor: "0",
        mutations: [patchMutation()]
      })
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("17");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        policy: expect.objectContaining({ scope: "task-mutation" })
      })
    );
    expect(routeMocks.getReadablePlannerContextForSession).not.toHaveBeenCalled();
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("rate-limits costly pulls, not up-to-date polls, by the authenticated owner", async () => {
    routeMocks.enforceRateLimit.mockRejectedValue(new RateLimitExceededError(9));
    // The sync server asks for admission only when the pull does real work.
    routeMocks.syncPlanner.mockImplementationOnce(
      async (context: { admitCostlyPull?: () => Promise<void> }) => {
        await context.admitCostlyPull?.();
        throw new Error("The admission check should have rejected this pull.");
      }
    );

    const response = await POST(syncRequest({ cursor: "7", mutations: [] }));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("9");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        policy: expect.objectContaining({ scope: "task-sync-pull", limit: 240 })
      })
    );
  });

  it("does not ask an upload to pass the pull limit as well", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    await POST(syncRequest({ cursor: "7", mutations: [patchMutation()] }));
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      expect.objectContaining({ admitCostlyPull: undefined }),
      expect.anything()
    );
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ policy: expect.objectContaining({ scope: "task-mutation" }) })
    );
  });

  it("accepts a timeline mutation queued by a pre-timeline browser replica", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    const response = await POST(
      syncRequest({
        cursor: "1",
        mutations: [
          {
            ...patchMutation(),
            values: { plannedStartMinutes: 545 },
            expected: {}
          }
        ]
      })
    );

    expect(response.status).toBe(200);
    // The route forwards the item as sent; `syncPlanner` normalizes and hashes it.
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        mutations: [
          expect.objectContaining({
            values: { plannedStartMinutes: 545 },
            expected: {}
          })
        ]
      })
    );
    expect(console.warn).not.toHaveBeenCalledWith(
      "planner_sync_mutation_invalid",
      expect.anything()
    );
  });

  it("forwards an unknown newer mutation kind for a per-item rejection", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    const info = vi.mocked(console.info);
    const response = await POST(
      syncRequest({
        cursor: "1",
        mutations: [
          patchMutation(),
          {
            ...patchMutation(),
            mutationId: "66666666-6666-4666-8666-666666666666",
            kind: "restore-from-trash"
          }
        ]
      })
    );

    expect(response.status).toBe(200);
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        mutations: [
          expect.objectContaining({ kind: "patch" }),
          expect.objectContaining({ kind: "restore-from-trash" })
        ]
      })
    );
    expect(info).toHaveBeenCalledWith(
      "planner_sync_completed",
      expect.objectContaining({ mutationKinds: { patch: 1, unknown: 1 } })
    );
  });

  it("tells sync the client's protocol revision and logs mutations left unsettled", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    const newer = {
      ...patchMutation(),
      mutationId: "66666666-6666-4666-8666-666666666666",
      kind: "restore-from-trash"
    };
    routeMocks.syncPlanner.mockResolvedValue(
      syncOutcome({
        schemaVersion: 1,
        results: [{ mutationId: patchMutation().mutationId, status: "applied", revision: "2" }],
        changes: [],
        cursor: "2",
        continuation: null,
        hasMore: false,
        serverNow: now.toISOString(),
        entitlement: { state: "active", canWrite: true, writeEndsAt: null }
      })
    );
    const request = syncRequest({ cursor: "1", mutations: [patchMutation(), newer] });
    request.headers.set("x-uredan-sync-client", "3");

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      expect.objectContaining({ clientRevision: 3 }),
      expect.anything()
    );
    expect(console.info).toHaveBeenCalledWith(
      "planner_sync_completed",
      expect.objectContaining({ clientRevision: 3, deferredMutationCount: 1 })
    );
  });

  it("gives a revision-3 sync the mutation switches it advertises, and earlier clients none", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "patch,not-a-kind");
    const request = syncRequest({ cursor: "1", mutations: [] });
    request.headers.set("x-uredan-sync-client", "3");

    const response = await POST(request);

    expect(response.status).toBe(200);
    // Only kinds gated by the mutation switch are read from it; none is registered yet.
    expect(routeMocks.syncPlanner).toHaveBeenCalledWith(
      expect.objectContaining({ clientRevision: 3, enabledMutationKinds: [] }),
      expect.anything()
    );
    // Every revision-2 kind stays advertised, in registry order.
    expect(response.headers.get("x-uredan-sync-features")).toBe(
      [
        "v1",
        ...[
          "create",
          "patch",
          "set-completion",
          "correct-completed-timeline",
          "place",
          "assign-list",
          "set-labels",
          "delete"
        ].map((kind) => `mutation:${kind}`)
      ].join(", ")
    );

    routeMocks.syncPlanner.mockClear();
    await POST(syncRequest({ cursor: "1", mutations: [] }));
    expect(routeMocks.syncPlanner.mock.calls[0]?.[0]).not.toHaveProperty("enabledMutationKinds");
  });

  it("still refuses a mutation without an addressable mutation ID", async () => {
    const response = await POST(
      syncRequest({
        cursor: "1",
        mutations: [{ ...patchMutation(), mutationId: "not-a-uuid" }]
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("answers an unknown cursor with a typed reset and the server protocol revision", async () => {
    routeMocks.syncPlanner.mockRejectedValue(new PlannerSyncCursorError());
    const request = syncRequest({ cursor: "99", mutations: [] });
    request.headers.set("x-uredan-sync-client", "2");

    const response = await POST(request);

    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-uredan-sync-server")).toBe("3");
    expect(await response.json()).toEqual({
      error: "The synchronization cursor is not valid for this planner.",
      code: "cursor-reset"
    });
    expect(console.info).toHaveBeenCalledWith(
      "planner_sync_cursor_reset",
      expect.objectContaining({ event: "planner_sync_cursor_reset", clientRevision: 2 })
    );
  });

  it("rejects cross-origin requests before reading authentication state", async () => {
    const response = await POST(syncRequest({ cursor: null, mutations: [] }, null));

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getViewerSession).not.toHaveBeenCalled();
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("requires a server-validated session", async () => {
    routeMocks.getViewerSession.mockResolvedValue(null);

    const response = await POST(syncRequest({ cursor: null, mutations: [] }));

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.getReadablePlannerContextForSession).not.toHaveBeenCalled();
  });

  it("rejects a stale page bound to another planner owner", async () => {
    const response = await POST(
      syncRequest({
        scopeToken: createPlannerSyncScopeToken(
          "99999999-9999-4999-8999-999999999999",
          sessionId,
          scopeSecret
        ),
        cursor: "0",
        mutations: [patchMutation()]
      })
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(routeMocks.getReadablePlannerContextForSession).not.toHaveBeenCalled();
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("rejects a stale page from an earlier authenticated session", async () => {
    const response = await POST(
      syncRequest({
        scopeToken: createPlannerSyncScopeToken(ownerId, "session-before-sign-out", scopeSecret),
        cursor: "0",
        mutations: [patchMutation()]
      })
    );

    expect(response.status).toBe(409);
    expect(routeMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("rejects oversized sync bodies before parsing or applying them", async () => {
    const response = await POST(
      syncRequest({
        cursor: null,
        mutations: [],
        padding: "x".repeat(400 * 1024)
      })
    );

    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("rejects owner identifiers and malformed JSON with no-store responses", async () => {
    const ownerResponse = await POST(
      syncRequest({
        cursor: null,
        mutations: [],
        ownerId
      })
    );
    const malformedResponse = await POST(
      new Request(routeUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.uredan.example"
        },
        body: "{not-json"
      })
    );

    expect(ownerResponse.status).toBe(400);
    expect(ownerResponse.headers.get("cache-control")).toBe("no-store");
    expect(malformedResponse.status).toBe(400);
    expect(malformedResponse.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("logs a malformed mutation a closed gate holds as held, never as invalid", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    const warn = vi.mocked(console.warn);
    const malformed = { ...patchMutation(), values: { title: "x".repeat(600) } };
    routeMocks.syncPlanner.mockResolvedValueOnce({
      ...syncOutcome({
        schemaVersion: 1,
        results: [],
        changes: [],
        cursor: "8",
        continuation: null,
        hasMore: false,
        serverNow: now.toISOString(),
        entitlement: { state: "read_only", canWrite: false, writeEndsAt: now.toISOString() }
      }),
      gateHeldMutationIndexes: [0]
    });

    const response = await POST(syncRequest({ cursor: "7", mutations: [malformed] }));

    expect(response.status).toBe(200);
    expect(warn).not.toHaveBeenCalledWith("planner_sync_mutation_invalid", expect.anything());
    expect(console.info).toHaveBeenCalledWith(
      "planner_sync_completed",
      expect.objectContaining({ gateHeldMutationCount: 1, mutationCount: 1 })
    );
  });

  it("settles an invalid mutation per item and logs only its validation codes and paths", async () => {
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    const warn = vi.mocked(console.warn);
    const privateInvalidTitle = `Private invalid title ${"x".repeat(500)}`;
    const response = await POST(
      syncRequest({
        cursor: "7",
        mutations: [
          {
            ...patchMutation(),
            values: { title: privateInvalidTitle }
          }
        ]
      })
    );

    expect(response.status).toBe(200);
    expect(routeMocks.syncPlanner).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("planner_sync_mutation_invalid", {
      event: "planner_sync_mutation_invalid",
      requestId: null,
      phase: "mutation",
      clientRevision: 1,
      mutationCount: 1,
      mutationKinds: { patch: 1 },
      invalidMutationIndexes: [0],
      validationIssueCount: 1,
      validationIssueCodes: { too_big: 1 },
      validationIssuePaths: ["mutations.0.values.title"]
    });
    const serializedLog = JSON.stringify(warn.mock.calls);
    expect(serializedLog).not.toContain(privateInvalidTitle);
    expect(serializedLog).not.toContain(taskId);
    expect(serializedLog).not.toContain(ownerId);
    expect(serializedLog).not.toContain(scopeToken);
  });

  it("still logs request-envelope validation without the rejected values", async () => {
    const warn = vi.mocked(console.warn);
    const response = await POST(
      syncRequest({ cursor: "not-a-revision", mutations: [patchMutation()] })
    );

    expect(response.status).toBe(400);
    expect(warn).toHaveBeenCalledWith(
      "planner_sync_validation_failed",
      expect.objectContaining({
        phase: "parse",
        validationIssuePaths: ["cursor"]
      })
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("not-a-revision");
    expect(routeMocks.syncPlanner).not.toHaveBeenCalled();
  });

  it("logs aggregate mutation outcomes without task or account data", async () => {
    const info = vi.mocked(console.info);
    routeMocks.syncPlanner.mockResolvedValue(
      syncOutcome({
        schemaVersion: 1,
        results: [
          {
            mutationId: "33333333-3333-4333-8333-333333333333",
            status: "conflict",
            reason: "changed-field",
            fields: ["title"],
            serverTask: {
              id: taskId,
              title: "Private server title"
            }
          }
        ],
        changes: [],
        cursor: "8",
        continuation: null,
        hasMore: false,
        serverNow: now.toISOString(),
        entitlement: {
          state: "read_only",
          canWrite: false,
          writeEndsAt: now.toISOString()
        }
      })
    );

    const response = await POST(
      syncRequest({
        cursor: "7",
        mutations: [setLabelsMutation()]
      })
    );

    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledWith("planner_sync_completed", {
      event: "planner_sync_completed",
      requestId: null,
      durationMs: expect.any(Number),
      clientRevision: 1,
      mutationCount: 1,
      mutationKinds: { "set-labels": 1 },
      deferredMutationCount: 0,
      resultStatuses: { conflict: 1 },
      resultReasons: { "changed-field": 1 },
      changeCount: 0,
      hasMore: false,
      gateHeldMutationCount: 0
    });
    const serializedLog = JSON.stringify(info.mock.calls);
    expect(serializedLog).not.toContain("Private server title");
    expect(serializedLog).not.toContain(taskId);
    expect(serializedLog).not.toContain(labelId);
    expect(serializedLog).not.toContain("Private label name");
    expect(serializedLog).not.toContain(ownerId);
    expect(serializedLog).not.toContain(scopeToken);
  });

  it("logs a safe mutation failure classification and redacts the underlying error", async () => {
    const error = vi.mocked(console.error);
    const cause = Object.assign(new Error("Private task title leaked into a database query"), {
      code: "23514",
      constraint: "sync_mutation_receipts_mutation_kind_valid",
      params: ["Private task title"]
    });
    routeMocks.syncPlanner.mockRejectedValue(
      new PlannerSyncExecutionError({
        cause,
        phase: "mutation",
        mutationIndex: 0,
        mutationKind: "set-labels"
      })
    );

    const response = await POST(
      syncRequest({
        cursor: "7",
        mutations: [setLabelsMutation()]
      })
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Planner sync could not complete.",
      failure: { phase: "mutation", mutationId: setLabelsMutation().mutationId }
    });
    expect(error).toHaveBeenCalledWith("planner_sync_failed", {
      event: "planner_sync_failed",
      requestId: null,
      phase: "sync",
      durationMs: expect.any(Number),
      clientRevision: 1,
      mutationCount: 1,
      mutationKinds: { "set-labels": 1 },
      status: 500,
      syncPhase: "mutation",
      mutationIndex: 0,
      mutationKind: "set-labels",
      errorType: "Error",
      errorCode: "23514",
      constraint: "sync_mutation_receipts_mutation_kind_valid"
    });
    const serializedLog = JSON.stringify(error.mock.calls);
    expect(serializedLog).not.toContain("Private task title");
    expect(serializedLog).not.toContain(taskId);
    expect(serializedLog).not.toContain(labelId);
    expect(serializedLog).not.toContain("Private label name");
    expect(serializedLog).not.toContain(ownerId);
    expect(serializedLog).not.toContain(scopeToken);
  });

  it.each([
    { phase: "pull" as const, mutationIndex: null },
    { phase: "response" as const, mutationIndex: null },
    { phase: "mutation" as const, mutationIndex: 100 }
  ])("does not identify an unrelated mutation for %j", async ({ phase, mutationIndex }) => {
    routeMocks.syncPlanner.mockRejectedValue(
      new PlannerSyncExecutionError({
        cause: new Error("Private internals"),
        phase,
        mutationIndex: mutationIndex ?? undefined,
        mutationKind: undefined
      })
    );
    const response = await POST(syncRequest({ cursor: "7", mutations: [setLabelsMutation()] }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).not.toHaveProperty("failure");
    expect(JSON.stringify(body)).not.toContain("Private internals");
  });
});
