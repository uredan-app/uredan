import { describe, expect, it } from "vitest";

import {
  PLANNER_SYNC_SCHEMA_VERSION,
  parsePlannerSyncCursorAnchor,
  parsePlannerSyncProtocolRevision,
  parsePlannerSyncResponse,
  plannerSyncRequestEnvelopeSchema,
  plannerSyncRequestSchema,
  plannerSyncResponseSchema,
  SYNC_CONTINUATION_ENTITY_TASK_ID
} from "./planner-sync-protocol";

const instant = "2026-07-28T10:00:00.000Z";
const taskId = "00000000-0000-4000-8000-000000000003";
const mutationId = "00000000-0000-4000-8000-000000000001";

function syncTask(overrides: Record<string, unknown> = {}) {
  return {
    id: taskId,
    title: "Task",
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate: "2026-07-28",
    backlogWeekStart: null,
    positionKey: "0".repeat(36) + "1024",
    completedAt: null,
    rolloverCount: 0,
    revision: "4",
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

function syncResponse(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "4",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement: { state: "active", canWrite: true, writeEndsAt: null },
    ...overrides
  };
}

describe("planner sync protocol forward compatibility", () => {
  it("keeps the server's own response contract strict", () => {
    expect(plannerSyncResponseSchema.safeParse({ ...syncResponse(), extra: true }).success).toBe(
      false
    );
  });

  it("strips unknown keys at every level of a client-parsed response", () => {
    const parsed = parsePlannerSyncResponse({
      ...syncResponse({
        changes: [
          {
            kind: "upsert",
            revision: "4",
            note: "added later",
            task: syncTask({
              futureField: 1,
              labels: [{ id: "00000000-0000-4000-8000-000000000009", name: "L", hue: 3 }]
            })
          }
        ],
        results: [{ mutationId, status: "applied", revision: "4", latencyMs: 3 }],
        entitlement: { state: "active", canWrite: true, writeEndsAt: null, plan: "annual" }
      }),
      pollAfterMs: 1_000
    });

    expect(parsed.status).toBe("compatible");
    if (parsed.status !== "compatible") return;
    expect(parsed.degraded).toEqual([]);
    expect(parsed.response).not.toHaveProperty("pollAfterMs");
    expect(parsed.response.results[0]).not.toHaveProperty("latencyMs");
    expect(parsed.response.entitlement).not.toHaveProperty("plan");
    const change = parsed.response.changes[0]!;
    expect(change).not.toHaveProperty("note");
    expect(change.kind === "upsert" && change.task).not.toHaveProperty("futureField");
    expect(change.kind === "upsert" && change.task.labels[0]).not.toHaveProperty("hue");
  });

  it("degrades unknown presentation enums and reports what fell back", () => {
    const parsed = parsePlannerSyncResponse(
      syncResponse({
        changes: [
          {
            kind: "upsert",
            revision: "4",
            task: syncTask({
              origin: { kind: "linear", externalHref: "https://linear.app/x" },
              recurrenceStatus: "snoozed",
              reminder: {
                localDate: "2026-07-28",
                localTime: "09:00",
                timezone: "Europe/Zagreb",
                status: "escalated"
              }
            })
          }
        ],
        results: [
          { mutationId, status: "rejected", reason: "quota-exceeded" },
          {
            mutationId: "00000000-0000-4000-8000-000000000002",
            status: "conflict",
            reason: "merged-elsewhere",
            fields: ["title"],
            serverTask: null
          }
        ],
        entitlement: { state: "paused", canWrite: false, writeEndsAt: null }
      })
    );

    expect(parsed).toMatchObject({
      status: "compatible",
      degraded: [
        "entitlement.state",
        "result.conflict.reason",
        "result.rejected.reason",
        "task.origin",
        "task.recurrenceStatus",
        "task.reminder"
      ],
      response: {
        results: [
          { status: "rejected", reason: "invalid" },
          { status: "conflict", reason: "changed-field" }
        ],
        changes: [{ task: { origin: null, recurrenceStatus: null, reminder: null } }],
        entitlement: { state: "read_only", canWrite: false }
      }
    });
  });

  it.each([
    ["an unknown change kind", syncResponse({ changes: [{ kind: "merge", revision: "4" }] })],
    ["an unknown result status", syncResponse({ results: [{ mutationId, status: "queued" }] })],
    ["a newer schema version", syncResponse({ schemaVersion: 2 })],
    [
      "an unknown task priority",
      syncResponse({
        changes: [{ kind: "upsert", revision: "4", task: syncTask({ priority: "urgent" }) }]
      })
    ],
    ["a malformed revision", syncResponse({ cursor: "not-a-revision" })],
    ["a non-object body", "<html></html>"]
  ])("reports %s as incompatible instead of throwing", (_label, body) => {
    expect(parsePlannerSyncResponse(body)).toMatchObject({ status: "incompatible" });
  });

  it("rejects a malformed revision as a validation issue, not a thrown SyntaxError", () => {
    const parsed = plannerSyncRequestSchema.safeParse({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken: "a".repeat(64),
      cursor: "12x",
      continuation: null,
      mutations: []
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts any addressable mutation in the envelope and leaves validation per item", () => {
    const envelope = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken: "a".repeat(64),
      cursor: "4",
      continuation: null,
      mutations: [{ mutationId, kind: "restore-from-trash", futureShape: [1, 2] }]
    };
    expect(plannerSyncRequestEnvelopeSchema.parse(envelope).mutations[0]).toEqual(
      envelope.mutations[0]
    );
    expect(plannerSyncRequestSchema.safeParse(envelope).success).toBe(false);
    expect(
      plannerSyncRequestEnvelopeSchema.safeParse({
        ...envelope,
        mutations: [{ kind: "patch" }]
      }).success
    ).toBe(false);
    expect(plannerSyncRequestEnvelopeSchema.safeParse({ ...envelope, ownerId: "x" }).success).toBe(
      false
    );
  });

  it("accepts an entity continuation in both directions and rejects malformed ones", () => {
    const entityContinuation = {
      revision: "9",
      afterTaskId: SYNC_CONTINUATION_ENTITY_TASK_ID,
      afterEntity: { kind: "saved-view", id: taskId }
    };
    const envelope = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken: "a".repeat(64),
      cursor: "4",
      continuation: entityContinuation,
      mutations: []
    };
    // A release that serves no entities must still accept the request after a rollback.
    expect(plannerSyncRequestEnvelopeSchema.parse(envelope).continuation).toEqual(
      entityContinuation
    );
    expect(plannerSyncRequestSchema.parse(envelope).continuation).toEqual(entityContinuation);
    expect(
      plannerSyncResponseSchema.parse(
        syncResponse({ continuation: entityContinuation, hasMore: true })
      ).continuation
    ).toEqual(entityContinuation);
    expect(
      parsePlannerSyncResponse(syncResponse({ continuation: entityContinuation, hasMore: true }))
    ).toMatchObject({ status: "compatible", response: { continuation: entityContinuation } });

    for (const afterEntity of [
      { kind: "List", id: taskId },
      { kind: "list", id: "not-a-uuid" },
      { kind: "list", id: taskId, name: "Errands" },
      { kind: "a".repeat(41), id: taskId }
    ]) {
      expect(
        plannerSyncRequestEnvelopeSchema.safeParse({
          ...envelope,
          continuation: { ...entityContinuation, afterEntity }
        }).success
      ).toBe(false);
    }
    // A task continuation is unchanged.
    expect(
      plannerSyncRequestEnvelopeSchema.parse({
        ...envelope,
        continuation: { revision: "9", afterTaskId: taskId }
      }).continuation
    ).toEqual({ revision: "9", afterTaskId: taskId });
  });

  it("treats a missing or malformed protocol header as a legacy revision-1 client", () => {
    expect(parsePlannerSyncProtocolRevision(null)).toBe(1);
    expect(parsePlannerSyncProtocolRevision("two")).toBe(1);
    expect(parsePlannerSyncProtocolRevision("0")).toBe(1);
    expect(parsePlannerSyncProtocolRevision(" 2 ")).toBe(2);
    expect(parsePlannerSyncCursorAnchor("ABCDEF0123456789abcdef0123456789")).toBe(
      "abcdef0123456789abcdef0123456789"
    );
    expect(parsePlannerSyncCursorAnchor("short")).toBeNull();
  });
});
