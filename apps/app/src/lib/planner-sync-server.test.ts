import { createHash } from "node:crypto";

import { alphaAccountAccess, type ApplicationAccessRecord } from "@uredan/application";
import { instantForLocalDateMinutes, TASK_TITLE_MAX_LENGTH } from "@uredan/application";
import { positionKeyFromLegacySortKey, type Task } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { serializeSyncEntitlement, serializeSyncTask } from "./planner-server";
import { PLANNER_SYNC_SERVER_ACCEPTED_REVISION, type SyncMutation } from "./planner-sync-protocol";
import {
  canonicalMutationRequestHash,
  canonicalSyncTaskProfile,
  canonicalSyncCreateInput,
  canonicalSyncSetDueInput,
  legacyMutationRequestHash,
  plannerSyncCursorAnchor,
  PlannerSyncExecutionError,
  receiptMatchesRequest,
  syncPlanner,
  type PlannerSyncContext,
  type PlannerSyncPersistence
} from "./planner-sync-server";
import { syncMutationSchema } from "./planner-sync-protocol";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const now = new Date("2026-07-28T10:00:00.000Z");
const scopeToken = "a".repeat(64);

function mutation(
  mutationId: string,
  title: string,
  clientSequence: string
): Extract<SyncMutation, { kind: "patch" }> {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "33333333-3333-4333-8333-333333333333",
    clientSequence,
    taskId,
    baseRevision: "4",
    kind: "patch",
    values: { title },
    expected: { title: "Original" }
  };
}

describe("planner sync server", () => {
  it("keeps the saved timezone for canonical reconnect mutations", () => {
    const profile = canonicalSyncTaskProfile("Europe/Zagreb");

    expect(profile.timezone).toBe("Europe/Zagreb");
    expect(instantForLocalDateMinutes("2026-08-30", 12 * 60, profile.timezone).toISOString()).toBe(
      "2026-08-30T10:00:00.000Z"
    );
  });

  it("validates reconnect creates through the canonical task policy with a stable ID", () => {
    const create: Extract<SyncMutation, { kind: "create" }> = {
      schemaVersion: 1,
      mutationId: "44444444-4444-4444-8444-444444444444",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "1",
      taskId,
      baseRevision: null,
      kind: "create",
      task: {
        id: taskId,
        title: "Offline capture",
        notes: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null,
        dueDate: null,
        dueTime: null,
        positionKey: "0000000000000000000000001024000000000000"
      }
    };

    expect(canonicalSyncCreateInput(create)).toMatchObject({
      mutationId: create.mutationId,
      taskId,
      title: "Offline capture",
      organization: { kind: "braindump" },
      placement: { kind: "none" },
      due: null
    });
    expect(
      canonicalSyncCreateInput({
        ...create,
        task: {
          ...create.task,
          dueDate: "2026-08-03",
          dueTime: "09:30"
        }
      })
    ).toMatchObject({ due: { date: "2026-08-03", time: "09:30" } });
    expect(
      canonicalSyncCreateInput({
        ...create,
        task: { ...create.task, title: "x".repeat(TASK_TITLE_MAX_LENGTH + 1) }
      })
    ).toBeNull();
  });

  it("shapes a reconnect due-date patch the way the canonical set-due contract expects", () => {
    const mutationId = "44444444-4444-4444-8444-444444444444";

    expect(
      canonicalSyncSetDueInput({
        mutationId,
        taskId,
        expectedVersion: 3,
        dueDate: "2026-09-08",
        dueTime: null
      })
    ).toEqual({
      mutationId,
      taskId,
      expectedVersion: 3,
      due: { date: "2026-09-08", time: null }
    });
    expect(
      canonicalSyncSetDueInput({
        mutationId,
        taskId,
        expectedVersion: 3,
        dueDate: "2026-09-08",
        dueTime: "09:30"
      })
    ).toEqual({
      mutationId,
      taskId,
      expectedVersion: 3,
      due: { date: "2026-09-08", time: "09:30" }
    });
  });

  it("serializes database-only sync fields without using timestamps as revisions", () => {
    const task: Task = {
      id: taskId,
      ownerId,
      title: "Plan offline",
      notes: null,
      originKind: null,
      originUrl: null,
      originEventId: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      sortKey: 1024,
      positionKey: "0000000000000000000000001024000000000000",
      completedAt: new Date("2026-07-28T09:00:00.000Z"),
      rolloverCount: 2,
      version: null,
      revision: 17n,
      createdAt: new Date("2026-07-27T08:00:00.000Z"),
      updatedAt: new Date("2026-07-28T09:00:00.000Z")
    };

    expect(serializeSyncTask(task)).toEqual({
      id: taskId,
      parentTaskId: null,
      title: "Plan offline",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      positionKey: "0000000000000000000000001024000000000000",
      completedAt: "2026-07-28T09:00:00.000Z",
      rolloverCount: 2,
      version: 0,
      listId: null,
      organizationSortKey: null,
      dueDate: null,
      dueTime: null,
      checklistProgress: null,
      checklistPlannedMinutes: null,
      checklistItems: [],
      labels: [],
      workSessions: [],
      recurrenceStatus: null,
      reminder: null,
      attachmentPreview: null,
      origin: null,
      revision: "17",
      createdAt: "2026-07-27T08:00:00.000Z",
      updatedAt: "2026-07-28T09:00:00.000Z"
    });
  });

  it("normalizes a legacy position key after sync reconciliation", () => {
    const task: Task = {
      id: taskId,
      ownerId,
      title: "Plan offline",
      notes: null,
      originKind: null,
      originUrl: null,
      originEventId: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null,
      sortKey: 2048,
      positionKey: null,
      completedAt: null,
      rolloverCount: 0,
      version: null,
      revision: 18n,
      createdAt: new Date("2026-07-27T08:00:00.000Z"),
      updatedAt: new Date("2026-07-28T09:00:00.000Z")
    };

    expect(serializeSyncTask(task).positionKey).toBe(positionKeyFromLegacySortKey(task.sortKey));
  });

  it("refuses to serialize a task whose sync revision has not been reconciled", () => {
    const task: Task = {
      id: taskId,
      ownerId,
      title: "Plan offline",
      notes: null,
      originKind: null,
      originUrl: null,
      originEventId: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null,
      sortKey: 1024,
      positionKey: null,
      completedAt: null,
      rolloverCount: 0,
      version: null,
      revision: null,
      createdAt: new Date("2026-07-27T08:00:00.000Z"),
      updatedAt: new Date("2026-07-28T09:00:00.000Z")
    };

    expect(() => serializeSyncTask(task)).toThrow(
      "Task sync metadata was not reconciled before serialization."
    );
  });

  it("serializes unlimited alpha access without a payment expiry", () => {
    const entitlement: ApplicationAccessRecord = alphaAccountAccess("UTC");
    expect(serializeSyncEntitlement(entitlement)).toEqual({
      state: "active",
      canWrite: true,
      writeEndsAt: null
    });
  });

  it("processes permanent mutation outcomes independently before pulling changes", async () => {
    const first = mutation("44444444-4444-4444-8444-444444444444", "First", "1");
    const second = mutation("55555555-5555-4555-8555-555555555555", "Second", "2");
    const applyMutation = vi
      .fn<PlannerSyncPersistence["applyMutation"]>()
      .mockResolvedValueOnce({
        mutationId: first.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["title"],
        serverTask: null
      })
      .mockResolvedValueOnce({
        mutationId: second.mutationId,
        status: "rejected",
        reason: "read-only"
      });
    const pullChanges = vi.fn<PlannerSyncPersistence["pullChanges"]>().mockResolvedValue({
      changes: [
        {
          kind: "delete",
          revision: "9",
          taskId
        }
      ],
      cursor: "9",
      continuation: null,
      hasMore: false
    });
    const persistence: PlannerSyncPersistence = {
      applyMutation,
      settleInvalidMutation: vi.fn(),
      pullChanges
    };
    const context: PlannerSyncContext = {
      ownerId,
      entitlement: {
        state: "expired",
        canWrite: false,
        writeEndsAt: now.toISOString()
      },
      now,
      localToday: "2026-07-30"
    };

    const response = await syncPlanner(
      context,
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [first, second]
      },
      persistence
    );

    expect(applyMutation).toHaveBeenNthCalledWith(1, {
      ownerId,
      mutation: first,
      rawMutation: first,
      canWrite: false,
      now
    });
    expect(applyMutation).toHaveBeenNthCalledWith(2, {
      ownerId,
      mutation: second,
      rawMutation: second,
      canWrite: false,
      now
    });
    expect(pullChanges).toHaveBeenCalledWith({
      ownerId,
      cursor: "8",
      cursorAnchor: null,
      continuation: null,
      recurrencePreviewToday: "2026-07-30"
    });
    expect(response.cursorAnchor).toBeNull();
    expect(response.response).toEqual({
      schemaVersion: 1,
      results: [
        {
          mutationId: first.mutationId,
          status: "conflict",
          reason: "changed-field",
          fields: ["title"],
          serverTask: null
        },
        {
          mutationId: second.mutationId,
          status: "rejected",
          reason: "read-only"
        }
      ],
      changes: [{ kind: "delete", revision: "9", taskId }],
      cursor: "9",
      continuation: null,
      hasMore: false,
      serverNow: now.toISOString(),
      entitlement: context.entitlement
    });
  });

  it("annotates unexpected adapter failures with only the mutation position and kind", async () => {
    const queuedMutation = mutation(
      "44444444-4444-4444-8444-444444444444",
      "Private task title",
      "1"
    );
    const cause = new Error("Private database detail");
    const persistence: PlannerSyncPersistence = {
      applyMutation: vi.fn().mockRejectedValue(cause),
      settleInvalidMutation: vi.fn(),
      pullChanges: vi.fn()
    };

    const failure = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-30"
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "4",
        continuation: null,
        mutations: [queuedMutation]
      },
      persistence
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PlannerSyncExecutionError);
    if (!(failure instanceof PlannerSyncExecutionError)) {
      throw new Error("Expected a planner sync execution failure.");
    }
    expect(failure).toMatchObject({
      name: "PlannerSyncExecutionError",
      message: "Planner synchronization failed.",
      phase: "mutation",
      mutationIndex: 0,
      mutationKind: "patch",
      cause
    });
    expect(failure.message).not.toContain(queuedMutation.taskId);
    expect(failure.message).not.toContain(queuedMutation.values.title);
    expect(persistence.pullChanges).not.toHaveBeenCalled();
  });

  it("passes a pull admission rejection through unwrapped, and a pull failure wrapped", async () => {
    class LimitError extends Error {}
    const limit = new LimitError("Too many pulls.");
    const persistence: PlannerSyncPersistence = {
      applyMutation: vi.fn(),
      settleInvalidMutation: vi.fn(),
      pullChanges: vi.fn(async ({ admitCostlyPull }) => {
        await admitCostlyPull?.();
        throw new Error("unreachable");
      })
    };
    const context = {
      ownerId,
      entitlement: { state: "active" as const, canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-07-30"
    };
    const request = {
      schemaVersion: 1 as const,
      scopeToken,
      cursor: "4",
      continuation: null,
      mutations: []
    };

    await expect(
      syncPlanner(
        { ...context, admitCostlyPull: vi.fn().mockRejectedValue(limit) },
        request,
        persistence
      )
    ).rejects.toBe(limit);
    // Without a hook the same pull fails as an ordinary pull failure.
    await expect(syncPlanner(context, request, persistence)).rejects.toBeInstanceOf(
      PlannerSyncExecutionError
    );
  });

  it("performs a pull without requiring a writable entitlement", async () => {
    const persistence: PlannerSyncPersistence = {
      applyMutation: vi.fn(),
      settleInvalidMutation: vi.fn(),
      pullChanges: vi.fn().mockResolvedValue({
        changes: [],
        cursor: "12",
        continuation: null,
        hasMore: false
      })
    };

    const response = await syncPlanner(
      {
        ownerId,
        entitlement: {
          state: "read_only",
          canWrite: false,
          writeEndsAt: null
        },
        now,
        localToday: "2026-07-30"
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "12",
        continuation: null,
        mutations: []
      },
      persistence
    );

    expect(persistence.applyMutation).not.toHaveBeenCalled();
    expect(persistence.pullChanges).toHaveBeenCalledWith({
      ownerId,
      cursor: "12",
      cursorAnchor: null,
      continuation: null,
      recurrencePreviewToday: "2026-07-30"
    });
    expect(response.response.entitlement).toEqual({
      state: "read_only",
      canWrite: false,
      writeEndsAt: null
    });
  });

  it("settles an invalid item on its own while valid neighbours still apply", async () => {
    const valid = mutation("44444444-4444-4444-8444-444444444444", "Valid", "1");
    const unknownKind = {
      ...mutation("55555555-5555-4555-8555-555555555555", "Newer", "2"),
      kind: "restore-from-trash"
    };
    const malformed = {
      ...mutation("66666666-6666-4666-8666-666666666666", "", "3")
    };
    const timeline = {
      ...mutation("77777777-7777-4777-8777-777777777777", "Timeline", "4"),
      values: { plannedStartMinutes: 545 },
      expected: {}
    };
    const applyMutation = vi.fn<PlannerSyncPersistence["applyMutation"]>(async (input) => ({
      mutationId: input.mutation.mutationId,
      status: "applied",
      revision: "9"
    }));
    const settleInvalidMutation = vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
      async ({ rawMutation }) => ({
        mutationId: rawMutation.mutationId,
        status: "rejected",
        reason: "invalid"
      })
    );
    const persistence: PlannerSyncPersistence = {
      applyMutation,
      settleInvalidMutation,
      pullChanges: vi.fn().mockResolvedValue({
        changes: [],
        cursor: "9",
        continuation: null,
        hasMore: false
      })
    };

    const { response } = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28"
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [valid, unknownKind, malformed, timeline]
      },
      persistence
    );

    expect(response.results).toEqual([
      { mutationId: valid.mutationId, status: "applied", revision: "9" },
      { mutationId: unknownKind.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: malformed.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: timeline.mutationId, status: "applied", revision: "9" }
    ]);
    expect(settleInvalidMutation.mock.calls.map(([input]) => input.rawMutation)).toEqual([
      unknownKind,
      malformed
    ]);
    // A pre-timeline replica's patch is normalized, but its receipt hash uses what it sent.
    expect(applyMutation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({ expected: { plannedStartMinutes: null } }),
        rawMutation: timeline
      })
    );
  });

  it("annotates an invalid item's settlement failure without guessing its kind", async () => {
    const persistence: PlannerSyncPersistence = {
      applyMutation: vi.fn(),
      settleInvalidMutation: vi.fn().mockRejectedValue(new Error("Private detail")),
      pullChanges: vi.fn()
    };

    const failure = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28"
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [{ mutationId: "44444444-4444-4444-8444-444444444444", kind: "unknown" }]
      },
      persistence
    ).catch((error: unknown) => error);

    expect(failure).toMatchObject({ phase: "mutation", mutationIndex: 0, mutationKind: null });
  });
});

describe("planner sync receipt hashing", () => {
  const raw = {
    schemaVersion: 1,
    mutationId: "44444444-4444-4444-8444-444444444444",
    clientId: "33333333-3333-4333-8333-333333333333",
    clientSequence: "7",
    taskId,
    baseRevision: "4",
    kind: "patch",
    values: { plannedStartMinutes: 545 },
    expected: {}
  };

  it("hashes what the client sent, independent of key order and parse defaults", () => {
    const reordered = Object.fromEntries(Object.entries(raw).reverse());
    const parsed = syncMutationSchema.parse(raw);

    expect(canonicalMutationRequestHash(reordered)).toBe(canonicalMutationRequestHash(raw));
    expect(canonicalMutationRequestHash({ ...raw, ignored: undefined })).toBe(
      canonicalMutationRequestHash(raw)
    );
    // Parsing adds `expected.plannedStartMinutes: null`; the canonical hash does not see it.
    expect(canonicalMutationRequestHash(parsed)).not.toBe(canonicalMutationRequestHash(raw));
    expect(canonicalMutationRequestHash({ ...raw, values: { plannedStartMinutes: 550 } })).not.toBe(
      canonicalMutationRequestHash(raw)
    );
    expect(canonicalMutationRequestHash(raw)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("matches a duplicate across a schema change once a canonical hash is stored", () => {
    const canonical = canonicalMutationRequestHash(raw);
    const receipt = { requestHash: "a".repeat(64), canonicalRequestHash: canonical };

    // A later schema may parse the same intent differently or reject it; the
    // canonical comparison still recognizes the same client request.
    expect(receiptMatchesRequest(receipt, { canonical, legacy: "b".repeat(64) })).toBe(true);
    expect(receiptMatchesRequest(receipt, { canonical, legacy: null })).toBe(true);
    expect(
      receiptMatchesRequest(receipt, {
        canonical: canonicalMutationRequestHash({ ...raw, clientSequence: "8" }),
        legacy: "b".repeat(64)
      })
    ).toBe(false);
  });

  it("matches an applied mutation whose wire form changed but whose parsed effect did not", () => {
    const parsed = syncMutationSchema.parse(raw);
    // Stored by this build: the canonical hash of the raw form plus the legacy hash.
    const receipt = {
      requestHash: legacyMutationRequestHash(parsed),
      canonicalRequestHash: canonicalMutationRequestHash(raw)
    };
    // A later build uploads the normalized form, so only the legacy hash agrees.
    const replay = {
      canonical: canonicalMutationRequestHash(parsed),
      legacy: legacyMutationRequestHash(syncMutationSchema.parse(parsed))
    };

    expect(replay.canonical).not.toBe(receipt.canonicalRequestHash);
    expect(receiptMatchesRequest(receipt, replay)).toBe(true);
  });

  it("keeps matching receipts stored under the legacy parsed-mutation hash", () => {
    const legacy = legacyMutationRequestHash(syncMutationSchema.parse(raw));
    const legacyReceipt = { requestHash: legacy, canonicalRequestHash: null };

    expect(
      receiptMatchesRequest(legacyReceipt, {
        canonical: canonicalMutationRequestHash(raw),
        legacy
      })
    ).toBe(true);
    expect(
      receiptMatchesRequest(legacyReceipt, {
        canonical: canonicalMutationRequestHash(raw),
        legacy: null
      })
    ).toBe(false);
  });

  it("anchors a cursor to the exact change recorded at its revision", () => {
    const change = {
      revision: 12n,
      taskId,
      changeKind: "upsert",
      changedAt: new Date("2026-07-28T10:00:00.000Z")
    };
    const anchor = plannerSyncCursorAnchor(change);

    expect(anchor).toMatch(/^[a-f0-9]{32}$/);
    expect(plannerSyncCursorAnchor({ ...change })).toBe(anchor);
    expect(
      plannerSyncCursorAnchor({ ...change, changedAt: new Date("2026-08-01T00:00:00.000Z") })
    ).not.toBe(anchor);
    expect(plannerSyncCursorAnchor({ ...change, taskId: ownerId })).not.toBe(anchor);
  });

  it("keeps every stored task anchor and gives an entity-only revision its own (ADR 0055)", () => {
    const changedAt = new Date("2026-07-28T10:00:00.000Z");
    const taskAnchor = plannerSyncCursorAnchor({
      revision: 12n,
      taskId,
      changeKind: "upsert",
      changedAt
    });
    // The task format predates entity changes; browsers store these anchors.
    expect(taskAnchor).toBe(
      createHash("sha256")
        .update(`uredan-sync-cursor:v1:12:${taskId}:upsert:${changedAt.toISOString()}`)
        .digest("hex")
        .slice(0, 32)
    );

    const entity = {
      revision: 12n,
      entityKind: "list",
      entityId: taskId,
      changeKind: "upsert",
      changedAt
    };
    const entityAnchor = plannerSyncCursorAnchor(entity);
    expect(entityAnchor).toMatch(/^[a-f0-9]{32}$/);
    // The same ID as a task, or as another kind, is another change.
    expect(entityAnchor).not.toBe(taskAnchor);
    expect(plannerSyncCursorAnchor({ ...entity, entityKind: "label" })).not.toBe(entityAnchor);
    expect(plannerSyncCursorAnchor({ ...entity, changeKind: "delete" })).not.toBe(entityAnchor);
    expect(plannerSyncCursorAnchor({ ...entity })).toBe(entityAnchor);
  });
});

describe("planner sync with a client newer than the server", () => {
  const otherTaskId = "88888888-8888-4888-8888-888888888888";

  function persistenceFor(results: { deferInvalid: boolean }) {
    const applyMutation = vi.fn<PlannerSyncPersistence["applyMutation"]>(async (input) => ({
      mutationId: input.mutation.mutationId,
      status: "applied",
      revision: "9"
    }));
    const settleInvalidMutation = vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
      async ({ rawMutation, deferWithoutReceipt }) =>
        results.deferInvalid && deferWithoutReceipt
          ? null
          : { mutationId: rawMutation.mutationId, status: "rejected", reason: "invalid" }
    );
    const persistence: PlannerSyncPersistence = {
      applyMutation,
      settleInvalidMutation,
      pullChanges: vi.fn().mockResolvedValue({
        changes: [],
        cursor: "9",
        continuation: null,
        hasMore: false
      })
    };
    return { applyMutation, settleInvalidMutation, persistence };
  }

  function batch() {
    const newerKind = {
      ...mutation("44444444-4444-4444-8444-444444444444", "Restored", "1"),
      kind: "restore-from-trash"
    };
    const sameTaskLater = mutation("55555555-5555-4555-8555-555555555555", "After restore", "2");
    const otherTask = {
      ...mutation("66666666-6666-4666-8666-666666666666", "Elsewhere", "3"),
      taskId: otherTaskId
    };
    return { newerKind, sameTaskLater, otherTask };
  }

  it("leaves a newer client's unreadable mutation and its task's later changes unsettled", async () => {
    const { applyMutation, settleInvalidMutation, persistence } = persistenceFor({
      deferInvalid: true
    });
    const { newerKind, sameTaskLater, otherTask } = batch();

    const { response } = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28",
        // Newer than every revision this server accepts.
        clientRevision: PLANNER_SYNC_SERVER_ACCEPTED_REVISION + 1
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [newerKind, sameTaskLater, otherTask]
      },
      persistence
    );

    expect(settleInvalidMutation).toHaveBeenCalledWith(
      expect.objectContaining({ rawMutation: newerKind, deferWithoutReceipt: true })
    );
    // The same task's later change waits too, so the task's queue stays in order.
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      otherTask.mutationId
    ]);
    expect(response.results).toEqual([
      { mutationId: otherTask.mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("holds back a newer client's assignments to a List or label whose create waits", async () => {
    const { applyMutation, settleInvalidMutation, persistence } = persistenceFor({
      deferInvalid: true
    });
    const listId = "99999999-9999-4999-8999-999999999991";
    const labelId = "99999999-9999-4999-8999-999999999992";
    const otherListId = "99999999-9999-4999-8999-999999999993";
    const entityBase = {
      schemaVersion: 1,
      clientId: "33333333-3333-4333-8333-333333333333",
      baseRevision: null
    };
    // A revision-3 entity create this release cannot read, and a later edit of it: kinds no
    // build registers, since this release registers the List kinds (Track B step B1).
    const listCreate = {
      ...entityBase,
      mutationId: "a0000000-0000-4000-8000-000000000001",
      clientSequence: "1",
      entityKind: "list",
      entityId: listId,
      kind: "list-future-create",
      values: { name: "Errands" }
    };
    const listRename = {
      ...entityBase,
      mutationId: "a0000000-0000-4000-8000-000000000002",
      clientSequence: "2",
      entityKind: "list",
      entityId: listId,
      baseRevision: "4",
      kind: "list-future-update",
      values: { name: "Weekend errands" },
      expected: { name: "Errands" }
    };
    const labelCreate = {
      ...entityBase,
      mutationId: "a0000000-0000-4000-8000-000000000003",
      clientSequence: "3",
      entityKind: "label",
      entityId: labelId,
      kind: "label-future-create",
      values: { name: "Calls" }
    };
    const taskBase = {
      schemaVersion: 1,
      clientId: "33333333-3333-4333-8333-333333333333",
      taskId,
      baseRevision: "4"
    };
    const assignWaitingList = {
      ...taskBase,
      mutationId: "a0000000-0000-4000-8000-000000000004",
      clientSequence: "4",
      kind: "assign-list",
      listId,
      previousListId: null,
      expectedListVersion: 1
    };
    // Later changes of that task wait too, to keep its order.
    const sameTaskLater = {
      ...mutation("a0000000-0000-4000-8000-000000000005", "After assignment", "5")
    };
    const labelOtherTask = {
      ...taskBase,
      taskId: otherTaskId,
      mutationId: "a0000000-0000-4000-8000-000000000006",
      clientSequence: "6",
      kind: "set-labels",
      labels: [{ id: labelId, name: "Calls" }],
      previousLabelIds: []
    };
    const independent = {
      ...taskBase,
      taskId: "77777777-7777-4777-8777-777777777777",
      mutationId: "a0000000-0000-4000-8000-000000000007",
      clientSequence: "7",
      kind: "assign-list",
      listId: otherListId,
      previousListId: null,
      expectedListVersion: 2
    };

    const { response } = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28",
        // Newer than every revision this server accepts.
        clientRevision: PLANNER_SYNC_SERVER_ACCEPTED_REVISION + 1
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [
          listCreate,
          listRename,
          labelCreate,
          assignWaitingList,
          sameTaskLater,
          labelOtherTask,
          independent
        ]
      },
      persistence
    );

    // Only the first mutation of each waiting entity is offered; its later edit waits unseen.
    expect(settleInvalidMutation.mock.calls.map(([input]) => input.rawMutation.mutationId)).toEqual(
      [listCreate.mutationId, labelCreate.mutationId]
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      independent.mutationId
    ]);
    expect(response.results).toEqual([
      { mutationId: independent.mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("holds Track C's kinds until UREDAN_SYNC_MUTATION_KINDS lists them", async () => {
    const statusId = "99999999-9999-4999-8999-99999999999a";
    const setStatus = {
      schemaVersion: 1,
      mutationId: "c0000000-0000-4000-8000-000000000001",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "1",
      taskId,
      baseRevision: "4",
      kind: "set-status",
      catalogId: "99999999-9999-4999-8999-99999999999b",
      statusId,
      previousStatusId: null,
      expectedCategory: "in_progress",
      status: {
        id: statusId,
        name: "Doing",
        colorToken: "amber",
        category: "in_progress",
        isDefault: false,
        position: 1
      }
    };
    const setListLabels = {
      schemaVersion: 1,
      mutationId: "c0000000-0000-4000-8000-000000000002",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "2",
      taskId: otherTaskId,
      baseRevision: "4",
      kind: "set-list-labels",
      listId: "99999999-9999-4999-8999-99999999999c",
      labels: [],
      previousLabelIds: []
    };
    const run = async (enabledMutationKinds: string[]) => {
      const { applyMutation, settleInvalidMutation, persistence } = persistenceFor({
        deferInvalid: false
      });
      const { response } = await syncPlanner(
        {
          ownerId,
          entitlement: { state: "active", canWrite: true, writeEndsAt: null },
          now,
          localToday: "2026-07-28",
          clientRevision: PLANNER_SYNC_SERVER_ACCEPTED_REVISION,
          enabledMutationKinds
        },
        {
          schemaVersion: 1,
          scopeToken,
          cursor: "8",
          continuation: null,
          mutations: [setStatus, setListLabels]
        },
        persistence
      );
      expect(settleInvalidMutation).not.toHaveBeenCalled();
      return {
        applied: applyMutation.mock.calls.map(([input]) => input.mutation.kind),
        results: response.results
      };
    };

    // A revision-3 client learns each held change is deferred, with no receipt and no conflict.
    expect(await run([])).toEqual({
      applied: [],
      results: [setStatus, setListLabels].map(({ mutationId }) => ({
        mutationId,
        status: "deferred",
        reason: "gate-closed"
      }))
    });
    expect((await run(["set-status"])).applied).toEqual(["set-status"]);
    expect((await run(["set-status", "set-list-labels"])).applied).toEqual([
      "set-status",
      "set-list-labels"
    ]);
  });

  it("holds back a List-label assignment whose List or label create waits", async () => {
    const { applyMutation, settleInvalidMutation, persistence } = persistenceFor({
      deferInvalid: true
    });
    const listId = "99999999-9999-4999-8999-999999999994";
    const labelId = "99999999-9999-4999-8999-999999999995";
    const readyListId = "99999999-9999-4999-8999-999999999996";
    const readyLabelId = "99999999-9999-4999-8999-999999999997";
    const entityBase = {
      schemaVersion: 1,
      clientId: "33333333-3333-4333-8333-333333333333",
      baseRevision: null
    };
    // A List create and a List-scoped label create this release cannot read.
    const listCreate = {
      ...entityBase,
      mutationId: "b0000000-0000-4000-8000-000000000001",
      clientSequence: "1",
      entityKind: "list",
      entityId: listId,
      kind: "list-future-create",
      values: { name: "Errands" }
    };
    const labelCreate = {
      ...entityBase,
      mutationId: "b0000000-0000-4000-8000-000000000002",
      clientSequence: "2",
      entityKind: "label",
      entityId: labelId,
      kind: "label-future-create",
      values: { name: "Calls", listId: readyListId }
    };
    const taskBase = {
      schemaVersion: 1,
      clientId: "33333333-3333-4333-8333-333333333333",
      baseRevision: "4",
      kind: "set-list-labels",
      previousLabelIds: []
    };
    const inWaitingList = {
      ...taskBase,
      taskId,
      mutationId: "b0000000-0000-4000-8000-000000000003",
      clientSequence: "3",
      listId,
      labels: []
    };
    const withWaitingLabel = {
      ...taskBase,
      taskId: otherTaskId,
      mutationId: "b0000000-0000-4000-8000-000000000004",
      clientSequence: "4",
      listId: readyListId,
      labels: [
        { id: readyLabelId, name: "Design" },
        { id: labelId, name: "Calls" }
      ]
    };
    const independent = {
      ...taskBase,
      taskId: "77777777-7777-4777-8777-777777777777",
      mutationId: "b0000000-0000-4000-8000-000000000005",
      clientSequence: "5",
      listId: readyListId,
      labels: [{ id: readyLabelId, name: "Design" }]
    };

    const { response } = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28",
        clientRevision: PLANNER_SYNC_SERVER_ACCEPTED_REVISION + 1,
        enabledMutationKinds: ["set-list-labels"]
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [listCreate, labelCreate, inWaitingList, withWaitingLabel, independent]
      },
      persistence
    );

    expect(settleInvalidMutation.mock.calls.map(([input]) => input.rawMutation.mutationId)).toEqual(
      [listCreate.mutationId, labelCreate.mutationId]
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      independent.mutationId
    ]);
    expect(response.results).toEqual([
      { mutationId: independent.mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("refuses to send an entity continuation to a client that parses continuations strictly", async () => {
    const { persistence } = persistenceFor({ deferInvalid: false });
    vi.mocked(persistence.pullChanges).mockResolvedValue({
      changes: [],
      cursor: "8",
      continuation: {
        revision: "9",
        afterTaskId: "00000000-0000-0000-0000-000000000000",
        afterEntity: { kind: "list", id: taskId }
      },
      hasMore: true
    });
    const request = {
      schemaVersion: 1 as const,
      scopeToken,
      cursor: "8",
      continuation: null,
      mutations: []
    };
    const context = {
      ownerId,
      entitlement: { state: "active" as const, canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-07-28"
    };

    await expect(
      syncPlanner({ ...context, clientRevision: 2 }, request, persistence)
    ).rejects.toMatchObject({
      name: "PlannerSyncExecutionError",
      phase: "response"
    });
    const { response } = await syncPlanner({ ...context, clientRevision: 3 }, request, persistence);
    expect(response.continuation).toEqual({
      revision: "9",
      afterTaskId: "00000000-0000-0000-0000-000000000000",
      afterEntity: { kind: "list", id: taskId }
    });
  });

  it("still settles an invalid mutation permanently for a client at or below the server", async () => {
    const { settleInvalidMutation, persistence } = persistenceFor({ deferInvalid: true });
    const { newerKind, sameTaskLater } = batch();

    const { response } = await syncPlanner(
      {
        ownerId,
        entitlement: { state: "active", canWrite: true, writeEndsAt: null },
        now,
        localToday: "2026-07-28",
        clientRevision: 2
      },
      {
        schemaVersion: 1,
        scopeToken,
        cursor: "8",
        continuation: null,
        mutations: [newerKind, sameTaskLater]
      },
      persistence
    );

    expect(settleInvalidMutation).toHaveBeenCalledWith(
      expect.objectContaining({ deferWithoutReceipt: false })
    );
    expect(response.results.map(({ status }) => status)).toEqual(["rejected", "applied"]);
  });
});
