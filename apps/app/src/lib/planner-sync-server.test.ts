import type { Entitlement } from "@uredan/billing";
import { instantForLocalDateMinutes, TASK_TITLE_MAX_LENGTH } from "@uredan/application";
import { positionKeyFromLegacySortKey, type Task } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { serializeSyncEntitlement, serializeSyncTask } from "./planner-server";
import type { SyncMutation } from "./planner-sync-protocol";
import {
  canonicalSyncTaskProfile,
  canonicalSyncCreateInput,
  canonicalSyncSetDueInput,
  PlannerSyncExecutionError,
  syncPlanner,
  type PlannerSyncContext,
  type PlannerSyncPersistence
} from "./planner-sync-server";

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

  it("maps authoritative entitlement expiry to the offline write boundary", () => {
    const entitlement: Entitlement = {
      state: "past_due_grace",
      canRead: true,
      canWrite: true,
      plan: "weekly_eur",
      reason: "payment_grace",
      expiresAt: now,
      millisecondsRemaining: 1
    };

    expect(serializeSyncEntitlement(entitlement)).toEqual({
      state: "past_due",
      canWrite: true,
      writeEndsAt: now.toISOString()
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
    const persistence: PlannerSyncPersistence = { applyMutation, pullChanges };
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
      canWrite: false,
      now
    });
    expect(applyMutation).toHaveBeenNthCalledWith(2, {
      ownerId,
      mutation: second,
      canWrite: false,
      now
    });
    expect(pullChanges).toHaveBeenCalledWith({
      ownerId,
      cursor: "8",
      continuation: null,
      recurrencePreviewToday: "2026-07-30"
    });
    expect(response).toEqual({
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

  it("performs a pull without requiring a writable entitlement", async () => {
    const persistence: PlannerSyncPersistence = {
      applyMutation: vi.fn(),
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
      continuation: null,
      recurrencePreviewToday: "2026-07-30"
    });
    expect(response.entitlement).toEqual({
      state: "read_only",
      canWrite: false,
      writeEndsAt: null
    });
  });
});
