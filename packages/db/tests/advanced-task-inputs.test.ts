import { describe, expect, it } from "vitest";

import {
  persistTaskReminderInputSchema,
  persistRecurrenceTransitionInputSchema,
  recurrenceRuleSchema,
  savedTaskViewDefinitionSchema,
  stageImportBatchInputSchema
} from "../src";

const batchId = "10000000-0000-4000-8000-000000000001";

describe("advanced task persistence contracts", () => {
  it("keeps recurrence rules bounded and weekly selections unique", () => {
    expect(
      recurrenceRuleSchema.parse({
        kind: "monthly",
        interval: 1,
        dayOfMonth: 31,
        endsOn: null
      })
    ).toEqual({
      kind: "monthly",
      interval: 1,
      dayOfMonth: 31,
      endsOn: null,
      occurrenceCount: null
    });
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "weekly",
        interval: 1,
        weekdays: [1, 1],
        endsOn: null
      }).success
    ).toBe(false);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "daily",
        interval: 1,
        endsOn: null,
        occurrenceCount: 0
      }).success
    ).toBe(false);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "daily",
        interval: 1,
        endsOn: null,
        occurrenceCount: 10_001
      }).success
    ).toBe(false);
  });

  it("requires reminder delivery state and schedule versions to agree", () => {
    const reminder = {
      id: "20000000-0000-4000-8000-000000000002",
      taskId: "30000000-0000-4000-8000-000000000003",
      version: 2,
      scheduleVersion: 2,
      localDate: "2026-08-10",
      localTime: "09:30",
      timezone: "Europe/Zagreb",
      resolvedAt: new Date("2026-08-10T07:30:00.000Z"),
      resolution: "exact",
      status: "scheduled",
      deliveryKey: "reminder-key-v2-0001",
      deliveredAt: null,
      suspensionReason: null,
      cancellationReason: null
    };

    expect(persistTaskReminderInputSchema.parse(reminder)).toEqual({
      ...reminder,
      scheduleKind: "exact",
      dueOffsetMinutes: null,
      plannedStartOffsetMinutes: null
    });
    expect(
      persistTaskReminderInputSchema.safeParse({
        ...reminder,
        scheduleVersion: 1
      }).success
    ).toBe(false);
    expect(
      persistTaskReminderInputSchema.safeParse({
        ...reminder,
        scheduleKind: "relative_to_due",
        dueOffsetMinutes: null
      }).success
    ).toBe(false);
    expect(
      persistTaskReminderInputSchema.safeParse({
        ...reminder,
        scheduleKind: "exact",
        dueOffsetMinutes: 60
      }).success
    ).toBe(false);
    expect(
      persistTaskReminderInputSchema.safeParse({
        ...reminder,
        status: "delivered"
      }).success
    ).toBe(false);
  });

  it("validates exact occurrence state for recurrence Undo persistence", () => {
    const shared = {
      expectedVersion: 4,
      status: "active" as const,
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date" as const,
      rule: { kind: "daily" as const, interval: 1, endsOn: null },
      template: {
        title: "Review",
        notes: null,
        plannedMinutes: null,
        priority: "none" as const,
        organization: { kind: "braindump" as const },
        labelIds: [],
        checklistTitles: [],
        reminder: null
      }
    };
    const previous = {
      taskId: "20000000-0000-4000-8000-000000000002",
      sequence: 7,
      anchorDate: "2026-08-10"
    };
    expect(
      persistRecurrenceTransitionInputSchema.parse({
        ...shared,
        occurrence: { kind: "reattach", occurrence: previous }
      })
    ).toMatchObject({ occurrence: { kind: "reattach", occurrence: previous } });
    expect(
      persistRecurrenceTransitionInputSchema.parse({
        ...shared,
        occurrence: {
          kind: "undo_close",
          previous,
          generatedTaskId: "30000000-0000-4000-8000-000000000003"
        }
      })
    ).toMatchObject({ occurrence: { kind: "undo_close", previous } });
    expect(
      persistRecurrenceTransitionInputSchema.parse({
        ...shared,
        status: "paused",
        occurrence: {
          kind: "reopen_completed",
          previous,
          generatedTaskId: "30000000-0000-4000-8000-000000000003"
        }
      })
    ).toMatchObject({
      status: "paused",
      occurrence: { kind: "reopen_completed", previous }
    });
  });

  it("stores only validated saved-view operators and one filter per field", () => {
    const definition = {
      base: "all",
      filters: [
        {
          field: "due_date",
          operator: "between",
          date: "2026-08-10",
          through: "2026-08-12"
        },
        {
          field: "priority",
          values: ["high"]
        }
      ],
      sort: "due_asc"
    };

    expect(savedTaskViewDefinitionSchema.parse(definition)).toEqual(definition);
    expect(
      savedTaskViewDefinitionSchema.safeParse({
        ...definition,
        filters: [
          { field: "priority", values: ["high"] },
          { field: "priority", values: ["low"] }
        ]
      }).success
    ).toBe(false);
  });

  it("accepts bounded validated import rows and rejects non-JSON staged content", () => {
    const preview = {
      id: batchId,
      source: "uredan_csv",
      sourceFingerprint: "source_fingerprint_0001",
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      previewVersion: 1,
      previewFingerprint: "preview_fingerprint_01",
      taskCount: 1,
      blockingErrorCount: 0,
      expiresAt: new Date("2026-08-11T08:00:00.000Z"),
      rows: [
        {
          sourceRow: 1,
          sourceId: "source-1",
          status: "valid",
          payload: {
            status: "valid",
            sourceRow: 1,
            row: { title: "Imported task" }
          }
        }
      ]
    };

    expect(stageImportBatchInputSchema.parse(preview)).toEqual(preview);
    expect(
      stageImportBatchInputSchema.safeParse({
        ...preview,
        source: "generic_csv",
        mappingVersion: "v2"
      }).success
    ).toBe(true);
    expect(
      stageImportBatchInputSchema.safeParse({
        ...preview,
        rows: [
          {
            ...preview.rows[0],
            payload: { parsedAt: new Date() }
          }
        ]
      }).success
    ).toBe(false);
  });
});
