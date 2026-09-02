import { describe, expect, it } from "vitest";

import {
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncRequestSchema,
  syncTaskSchema
} from "./planner-sync-protocol";

const scopeToken = "a".repeat(64);

describe("planner sync protocol", () => {
  it("accepts a bounded semantic patch with an expected base", () => {
    const parsed = plannerSyncRequestSchema.parse({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "0",
      continuation: null,
      mutations: [
        {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: "00000000-0000-4000-8000-000000000001",
          clientId: "00000000-0000-4000-8000-000000000002",
          clientSequence: "1",
          taskId: "00000000-0000-4000-8000-000000000003",
          baseRevision: "4",
          kind: "patch",
          values: { title: "Changed title" },
          expected: { title: "Original title" }
        }
      ]
    });

    expect(parsed.mutations[0]?.kind).toBe("patch");
  });

  it("accepts independent due, List, and label mutations", () => {
    const base = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      mutationId: "00000000-0000-4000-8000-000000000001",
      clientId: "00000000-0000-4000-8000-000000000002",
      clientSequence: "1",
      taskId: "00000000-0000-4000-8000-000000000003",
      baseRevision: "4"
    } as const;
    const request = (mutation: Record<string, unknown>) => ({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "4",
      continuation: null,
      mutations: [{ ...base, ...mutation }]
    });

    expect(
      plannerSyncRequestSchema.parse(
        request({
          kind: "patch",
          values: { dueDate: "2026-08-12", dueTime: "09:30" },
          expected: { dueDate: null, dueTime: null }
        })
      ).mutations[0]
    ).toMatchObject({ kind: "patch", values: { dueDate: "2026-08-12", dueTime: "09:30" } });
    expect(
      plannerSyncRequestSchema.parse(
        request({
          kind: "assign-list",
          listId: "00000000-0000-4000-8000-000000000004",
          previousListId: null,
          expectedListVersion: 2
        })
      ).mutations[0]
    ).toMatchObject({ kind: "assign-list", expectedListVersion: 2 });
    expect(
      plannerSyncRequestSchema.parse(
        request({
          kind: "set-labels",
          labels: [{ id: "00000000-0000-4000-8000-000000000005", name: "Focus" }],
          previousLabelIds: []
        })
      ).mutations[0]
    ).toMatchObject({ kind: "set-labels", labels: [{ name: "Focus" }] });

    expect(() =>
      plannerSyncRequestSchema.parse(
        request({
          kind: "patch",
          values: { dueDate: "2026-08-12", priority: "high" },
          expected: { dueDate: null, priority: "none" }
        })
      )
    ).toThrow();
  });

  it("accepts an independent minute-precise timeline patch and rejects mixed edits", () => {
    const timelinePatch = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      mutationId: "00000000-0000-4000-8000-000000000001",
      clientId: "00000000-0000-4000-8000-000000000002",
      clientSequence: "1",
      taskId: "00000000-0000-4000-8000-000000000003",
      baseRevision: "4",
      kind: "patch",
      values: { plannedStartMinutes: 545 },
      expected: { plannedStartMinutes: 540 }
    };

    expect(
      plannerSyncRequestSchema.parse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: "4",
        continuation: null,
        mutations: [timelinePatch]
      }).mutations[0]
    ).toMatchObject({ values: { plannedStartMinutes: 545 } });
    expect(() =>
      plannerSyncRequestSchema.parse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: "4",
        continuation: null,
        mutations: [
          {
            ...timelinePatch,
            values: { plannedStartMinutes: 545, title: "Mixed edit" },
            expected: { plannedStartMinutes: 540, title: "Original" }
          }
        ]
      })
    ).toThrow();
    expect(
      plannerSyncRequestSchema.safeParse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: "4",
        continuation: null,
        mutations: [
          {
            ...timelinePatch,
            values: { plannedStartMinutes: 546 }
          }
        ]
      }).success
    ).toBe(true);
  });

  it("accepts one bounded completed Timeline correction", () => {
    const correction = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      mutationId: "00000000-0000-4000-8000-000000000001",
      clientId: "00000000-0000-4000-8000-000000000002",
      clientSequence: "1",
      taskId: "00000000-0000-4000-8000-000000000003",
      baseRevision: "4",
      kind: "correct-completed-timeline",
      plannedStartMinutes: 600,
      plannedMinutes: 45,
      completedAt: "2026-08-12T08:45:00.000Z",
      previousPlannedStartMinutes: 540,
      previousPlannedMinutes: 30,
      previousCompletedAt: "2026-08-12T07:30:00.000Z"
    };
    const request = (mutation: Record<string, unknown>) => ({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "4",
      continuation: null,
      mutations: [mutation]
    });

    expect(plannerSyncRequestSchema.parse(request(correction)).mutations[0]).toMatchObject({
      kind: "correct-completed-timeline",
      plannedStartMinutes: 600,
      plannedMinutes: 45
    });
    expect(
      plannerSyncRequestSchema.safeParse(
        request({ ...correction, plannedStartMinutes: 1420, plannedMinutes: 30 })
      ).success
    ).toBe(false);
  });

  it("normalizes a missing timeline base from a pre-timeline cached task", () => {
    const parsed = plannerSyncRequestSchema.parse({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "4",
      continuation: null,
      mutations: [
        {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: "00000000-0000-4000-8000-000000000001",
          clientId: "00000000-0000-4000-8000-000000000002",
          clientSequence: "1",
          taskId: "00000000-0000-4000-8000-000000000003",
          baseRevision: "4",
          kind: "patch",
          values: { plannedStartMinutes: 545 },
          expected: {}
        }
      ]
    });

    expect(parsed.mutations[0]).toMatchObject({
      kind: "patch",
      values: { plannedStartMinutes: 545 },
      expected: { plannedStartMinutes: null }
    });
  });

  it("accepts a synchronized task on the five-minute timeline grid", () => {
    expect(
      syncTaskSchema.parse({
        id: "00000000-0000-4000-8000-000000000003",
        title: "Five-minute task",
        notes: null,
        plannedMinutes: 30,
        plannedStartMinutes: 935,
        priority: "none",
        plannedDate: "2026-08-06",
        backlogWeekStart: null,
        positionKey: "0000000000000000000000001024000000000000",
        completedAt: null,
        rolloverCount: 0,
        revision: "4",
        createdAt: "2026-08-06T10:00:00.000Z",
        updatedAt: "2026-08-06T10:00:00.000Z"
      })
    ).toMatchObject({ plannedStartMinutes: 935 });
  });

  it("preserves optional checklist parent context in synchronized tasks", () => {
    const parentTaskId = "00000000-0000-4000-8000-000000000004";
    expect(
      syncTaskSchema.parse({
        id: "00000000-0000-4000-8000-000000000003",
        parentTaskId,
        title: "Checklist child",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null,
        positionKey: "0000000000000000000000001024000000000000",
        completedAt: null,
        rolloverCount: 0,
        revision: "4",
        createdAt: "2026-08-06T10:00:00.000Z",
        updatedAt: "2026-08-06T10:00:00.000Z"
      })
    ).toMatchObject({ parentTaskId });
  });

  it("accepts read-only Google Calendar task provenance in synchronized tasks", () => {
    expect(
      syncTaskSchema.parse({
        id: "00000000-0000-4000-8000-000000000003",
        title: "Calendar task",
        notes: null,
        plannedMinutes: 30,
        plannedStartMinutes: 600,
        priority: "none",
        plannedDate: "2026-08-06",
        backlogWeekStart: null,
        positionKey: "0000000000000000000000001024000000000000",
        completedAt: null,
        rolloverCount: 0,
        origin: {
          kind: "google_calendar",
          externalHref: "https://calendar.google.com/calendar/event?eid=calendar-task"
        },
        revision: "4",
        createdAt: "2026-08-06T10:00:00.000Z",
        updatedAt: "2026-08-06T10:00:00.000Z"
      })
    ).toMatchObject({
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=calendar-task"
      }
    });
  });

  it("accepts retained Gmail source presentation without message or thread identifiers", () => {
    const parsed = syncTaskSchema.parse({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Gmail task",
      notes: null,
      plannedMinutes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey: "0000000000000000000000001024000000000000",
      completedAt: null,
      rolloverCount: 0,
      origin: {
        kind: "gmail",
        linkId: "00000000-0000-4000-8000-000000000004",
        externalHref: null,
        accountLabel: "work@example.com",
        connectionState: "disconnected",
        sourceState: "unavailable",
        draftThreadAvailable: false,
        capturedAt: "2026-09-02T08:15:00.000Z",
        lastConfirmedAt: "2026-09-02T08:15:00.000Z",
        linkVersion: 2
      },
      revision: "4",
      createdAt: "2026-09-02T08:15:00.000Z",
      updatedAt: "2026-09-02T08:15:00.000Z"
    });

    expect(parsed.origin).toEqual({
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000004",
      externalHref: null,
      accountLabel: "work@example.com",
      connectionState: "disconnected",
      sourceState: "unavailable",
      draftThreadAvailable: false,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 2
    });
    expect(parsed.origin).not.toHaveProperty("messageId");
    expect(parsed.origin).not.toHaveProperty("threadId");
  });

  it("rejects a patch without the expected value for every changed field", () => {
    expect(() =>
      plannerSyncRequestSchema.parse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: null,
        continuation: null,
        mutations: [
          {
            schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
            mutationId: "00000000-0000-4000-8000-000000000001",
            clientId: "00000000-0000-4000-8000-000000000002",
            clientSequence: "1",
            taskId: "00000000-0000-4000-8000-000000000003",
            baseRevision: "4",
            kind: "patch",
            values: { notes: "Changed" },
            expected: {}
          }
        ]
      })
    ).toThrow();
  });

  it("never accepts an owner identifier", () => {
    expect(() =>
      plannerSyncRequestSchema.parse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: null,
        continuation: null,
        mutations: [],
        ownerId: "00000000-0000-4000-8000-000000000004"
      })
    ).toThrow();
  });

  it("accepts mutually exclusive weekly backlog placement", () => {
    const parsed = plannerSyncRequestSchema.parse({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "0",
      continuation: null,
      mutations: [
        {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: "00000000-0000-4000-8000-000000000001",
          clientId: "00000000-0000-4000-8000-000000000002",
          clientSequence: "1",
          taskId: "00000000-0000-4000-8000-000000000003",
          baseRevision: "4",
          kind: "place",
          plannedDate: null,
          backlogWeekStart: "2026-07-27",
          positionKey: "0000000000000000000000001024000000000000",
          previousPlannedDate: "2026-07-28",
          previousBacklogWeekStart: null,
          previousPositionKey: "0000000000000000000000002048000000000000",
          beforeId: null,
          afterId: null
        }
      ]
    });

    expect(parsed.mutations[0]).toMatchObject({
      kind: "place",
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
    expect(
      syncTaskSchema.parse({
        id: "00000000-0000-4000-8000-000000000003",
        title: "Weekly task",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: "2026-07-27",
        positionKey: "0000000000000000000000001024000000000000",
        completedAt: null,
        rolloverCount: 0,
        revision: "4",
        createdAt: "2026-07-28T10:00:00.000Z",
        updatedAt: "2026-07-28T10:00:00.000Z"
      })
    ).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
  });

  it("rejects overlapping or non-Monday weekly backlog placement", () => {
    const placeMutation = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      mutationId: "00000000-0000-4000-8000-000000000001",
      clientId: "00000000-0000-4000-8000-000000000002",
      clientSequence: "1",
      taskId: "00000000-0000-4000-8000-000000000003",
      baseRevision: "4",
      kind: "place",
      plannedDate: "2026-07-28",
      backlogWeekStart: "2026-07-27",
      positionKey: "0000000000000000000000001024000000000000",
      previousPlannedDate: null,
      previousBacklogWeekStart: null,
      previousPositionKey: "0000000000000000000000002048000000000000",
      beforeId: null,
      afterId: null
    };
    const request = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken,
      cursor: "0",
      continuation: null,
      mutations: [placeMutation]
    };

    expect(plannerSyncRequestSchema.safeParse(request).success).toBe(false);
    expect(
      plannerSyncRequestSchema.safeParse({
        ...request,
        mutations: [
          {
            ...placeMutation,
            plannedDate: null,
            backlogWeekStart: "2026-07-28"
          }
        ]
      }).success
    ).toBe(false);
    expect(
      plannerSyncRequestSchema.safeParse({
        ...request,
        mutations: [
          {
            ...placeMutation,
            plannedDate: null,
            backlogWeekStart: "2026-07-27",
            previousPlannedDate: "2026-07-28",
            previousBacklogWeekStart: "2026-07-27"
          }
        ]
      }).success
    ).toBe(false);
    expect(
      plannerSyncRequestSchema.safeParse({
        ...request,
        mutations: [
          {
            schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
            mutationId: placeMutation.mutationId,
            clientId: placeMutation.clientId,
            clientSequence: placeMutation.clientSequence,
            taskId: placeMutation.taskId,
            baseRevision: null,
            kind: "create",
            task: {
              id: placeMutation.taskId,
              title: "Invalid create",
              notes: null,
              plannedMinutes: null,
              priority: "none",
              plannedDate: "2026-07-28",
              backlogWeekStart: "2026-07-27",
              positionKey: placeMutation.positionKey
            }
          }
        ]
      }).success
    ).toBe(false);
    expect(
      syncTaskSchema.safeParse({
        id: placeMutation.taskId,
        title: "Invalid server task",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: "2026-07-27",
        positionKey: placeMutation.positionKey,
        completedAt: null,
        rolloverCount: 0,
        revision: "4",
        createdAt: "2026-07-28T10:00:00.000Z",
        updatedAt: "2026-07-28T10:00:00.000Z"
      }).success
    ).toBe(false);
  });

  it("bounds revisions and client sequences to PostgreSQL signed BIGINT", () => {
    expect(
      plannerSyncRequestSchema.safeParse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: "9223372036854775807",
        continuation: null,
        mutations: []
      }).success
    ).toBe(true);
    expect(
      plannerSyncRequestSchema.safeParse({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken,
        cursor: "9223372036854775808",
        continuation: null,
        mutations: []
      }).success
    ).toBe(false);
  });
});
