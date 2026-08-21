import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createIdempotencyReceipt,
  decideIdempotency,
  fingerprintOperation
} from "../src/tasks/advanced/idempotency";
import {
  fingerprintRecurrenceCommand,
  nextRecurrenceDate,
  recurrenceCommandSchema,
  recurrencePreviewDates,
  recurrenceRuleSchema,
  recurrenceTemplateSchema,
  transitionRecurrence,
  type RecurrenceSeries
} from "../src/tasks/advanced/recurrence";
import {
  dismissReminder,
  prepareReminderDelivery,
  recordReminderDelivery,
  resumeReminder,
  setReminder,
  snoozeReminder,
  suspendReminder,
  type ReminderTimeZonePort
} from "../src/tasks/advanced/reminders";

const digest = {
  digest(value: string) {
    return createHash("sha256").update(value).digest("base64url");
  }
};

const seriesId = "11111111-1111-4111-8111-111111111111";
const occurrenceId = "22222222-2222-4222-8222-222222222222";
const nextOccurrenceId = "33333333-3333-4333-8333-333333333333";
const labelId = "44444444-4444-4444-8444-444444444444";
const reminderId = "55555555-5555-4555-8555-555555555555";

const recurrenceSeries: RecurrenceSeries = {
  id: seriesId,
  version: 3,
  status: "active",
  timezone: "Europe/Zagreb",
  anchorKind: "planned_date",
  rule: {
    kind: "daily",
    interval: 1,
    endsOn: null,
    occurrenceCount: null
  },
  template: {
    title: "Prepare the daily review",
    notes: null,
    plannedMinutes: 20,
    plannedStartMinutes: 570,
    priority: "medium",
    organization: { kind: "braindump" },
    labelIds: [labelId],
    checklistTitles: ["Read notes", "Choose priorities"],
    reminder: {
      dayOffsetFromAnchor: -1,
      localTime: "17:30"
    }
  },
  currentOccurrence: {
    id: occurrenceId,
    sequence: 8,
    anchorDate: "2026-07-01"
  }
};

describe("advanced recurrence domain", () => {
  it("accepts legacy templates without a scheduled time", () => {
    const { plannedStartMinutes: _plannedStartMinutes, ...legacyTemplate } =
      recurrenceSeries.template;

    expect(recurrenceTemplateSchema.safeParse(legacyTemplate).success).toBe(true);
  });

  it("validates supported bounded rules and rejects duplicate weekdays", () => {
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "weekly",
        interval: 2,
        weekdays: [1, 3],
        endsOn: null
      }).success
    ).toBe(true);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "weekly",
        interval: 2,
        weekdays: [1, 1],
        endsOn: null
      }).success
    ).toBe(false);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "monthly",
        interval: 1,
        dayOfMonth: 32
      }).success
    ).toBe(false);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "daily",
        interval: 1,
        occurrenceCount: 1
      }).success
    ).toBe(true);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "daily",
        interval: 1,
        occurrenceCount: 0
      }).success
    ).toBe(false);
    expect(
      recurrenceRuleSchema.safeParse({
        kind: "daily",
        interval: 1,
        occurrenceCount: 10_001
      }).success
    ).toBe(false);
  });

  it("calculates fixed and completion-relative dates without UTC timezone conversion", () => {
    expect(
      nextRecurrenceDate({ kind: "daily", interval: 2, endsOn: null }, "2026-07-29", "2026-08-10")
    ).toBe("2026-08-12");
    expect(
      nextRecurrenceDate(
        { kind: "weekly", interval: 2, weekdays: [1, 3], endsOn: null },
        "2026-07-27",
        "2026-08-04"
      )
    ).toBe("2026-08-10");
    expect(
      nextRecurrenceDate(
        { kind: "monthly", interval: 1, dayOfMonth: 31, endsOn: null },
        "2026-01-31",
        "2026-02-01"
      )
    ).toBe("2026-02-28");
    expect(
      nextRecurrenceDate(
        {
          kind: "yearly",
          interval: 1,
          month: 2,
          dayOfMonth: 29,
          endsOn: null
        },
        "2024-02-29",
        "2025-01-01"
      )
    ).toBe("2025-02-28");
    expect(
      nextRecurrenceDate(
        { kind: "after_completion", intervalDays: 3, endsOn: null },
        "2026-07-29",
        "2026-07-29",
        "2026-08-02"
      )
    ).toBe("2026-08-05");
  });

  it("projects bounded authoritative planned dates without materializing tasks", () => {
    expect(recurrencePreviewDates(recurrenceSeries, "2026-07-29", 3)).toEqual([
      "2026-07-30",
      "2026-07-31",
      "2026-08-01"
    ]);
    expect(
      recurrencePreviewDates(
        {
          ...recurrenceSeries,
          rule: {
            kind: "weekly",
            interval: 1,
            weekdays: [1, 3],
            endsOn: null,
            occurrenceCount: 10
          }
        },
        "2026-07-29"
      )
    ).toEqual(["2026-08-03", "2026-08-05"]);
    expect(
      recurrencePreviewDates(
        {
          ...recurrenceSeries,
          rule: {
            kind: "monthly",
            interval: 1,
            dayOfMonth: 31,
            endsOn: "2026-09-30",
            occurrenceCount: null
          },
          currentOccurrence: {
            id: occurrenceId,
            sequence: 1,
            anchorDate: "2026-07-31"
          }
        },
        "2026-07-31",
        3
      )
    ).toEqual(["2026-08-31", "2026-09-30"]);

    expect(recurrencePreviewDates({ ...recurrenceSeries, status: "paused" }, "2026-07-29")).toEqual(
      []
    );
    expect(
      recurrencePreviewDates({ ...recurrenceSeries, anchorKind: "due_date" }, "2026-07-29")
    ).toEqual([]);
    expect(
      recurrencePreviewDates(
        {
          ...recurrenceSeries,
          rule: {
            kind: "after_completion",
            intervalDays: 1,
            endsOn: null,
            occurrenceCount: null
          }
        },
        "2026-07-29"
      )
    ).toEqual([]);
  });

  it("omits exceptional fixed dates without consuming projected occurrences", () => {
    expect(
      recurrencePreviewDates(
        {
          ...recurrenceSeries,
          exceptionDates: ["2026-07-30", "2026-08-01"]
        },
        "2026-07-29",
        3
      )
    ).toEqual(["2026-07-31", "2026-08-02", "2026-08-03"]);
  });

  it("closes one overdue occurrence and materializes exactly one future occurrence", () => {
    const command = {
      kind: "complete",
      expectedVersion: 3,
      idempotencyKey: "recurrence-command-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-07-29",
      actionLocalDate: "2026-07-29"
    };
    const result = transitionRecurrence(recurrenceSeries, command);

    expect(result).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: {
          id: occurrenceId,
          status: "completed"
        },
        nextOccurrence: {
          id: nextOccurrenceId,
          sequence: 9,
          anchorDate: "2026-07-30",
          anchorKind: "planned_date",
          task: {
            plannedStartMinutes: 570
          },
          checklistTitles: ["Read notes", "Choose priorities"],
          reminderIntent: {
            localDate: "2026-07-29",
            localTime: "17:30",
            timezone: "Europe/Zagreb"
          }
        },
        effects: [
          { kind: "cancel_occurrence_reminder", occurrenceId },
          { kind: "materialize_occurrence" }
        ]
      }
    });
    if (!result.ok) throw new Error("Expected recurrence transition success.");
    expect(result.value.series.currentOccurrence?.id).toBe(nextOccurrenceId);
    expect(result.value.series.version).toBe(4);
    expect(result.value.nextOccurrence?.task).not.toHaveProperty("completed");
  });

  it("materializes past exceptional dates without consuming the next occurrence count", () => {
    const result = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: { ...recurrenceSeries.rule, occurrenceCount: 9 }
      },
      {
        kind: "complete",
        expectedVersion: 3,
        idempotencyKey: "recurrence-exception-command-0001",
        occurrenceId,
        nextOccurrenceId,
        localToday: "2026-07-29",
        actionLocalDate: "2026-07-29"
      },
      { exceptionDates: ["2026-07-30", "2026-07-31"] }
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        nextOccurrence: {
          sequence: 9,
          anchorDate: "2026-08-01"
        }
      }
    });
  });

  it("rebases a moved fixed occurrence without changing completion-relative rules", () => {
    const movedSeries: RecurrenceSeries = {
      ...recurrenceSeries,
      currentOccurrence: {
        id: occurrenceId,
        sequence: 8,
        anchorDate: "2026-08-11"
      }
    };
    const command = {
      kind: "complete" as const,
      expectedVersion: movedSeries.version,
      idempotencyKey: "recurrence-moved-completion-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-08-11",
      actionLocalDate: "2026-08-11"
    };

    const moved = transitionRecurrence(movedSeries, command, {
      currentTaskAnchorDate: "2026-08-10",
      rebaseFromCurrentTaskAnchor: true
    });

    expect(moved).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: {
          id: occurrenceId,
          anchorDate: "2026-08-10",
          status: "completed"
        },
        nextOccurrence: {
          id: nextOccurrenceId,
          anchorDate: "2026-08-11",
          reminderIntent: {
            localDate: "2026-08-10"
          }
        }
      }
    });
    if (!moved.ok) throw new Error("Expected moved recurrence transition success.");
    expect(recurrencePreviewDates(moved.value.series, "2026-08-11", 1)).toEqual(["2026-08-12"]);

    const completionRelative = transitionRecurrence(
      {
        ...movedSeries,
        rule: {
          kind: "after_completion",
          intervalDays: 3,
          endsOn: null,
          occurrenceCount: null
        }
      },
      command,
      {
        currentTaskAnchorDate: "2026-08-10",
        rebaseFromCurrentTaskAnchor: true
      }
    );

    expect(completionRelative).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2026-08-11" },
        nextOccurrence: { anchorDate: "2026-08-14" }
      }
    });
  });

  it("preserves automatic rollover phase but honors an explicit backdate to the stored anchor", () => {
    const rolledSeries: RecurrenceSeries = {
      ...recurrenceSeries,
      rule: {
        kind: "daily",
        interval: 2,
        endsOn: null,
        occurrenceCount: null
      },
      currentOccurrence: {
        id: occurrenceId,
        sequence: 5,
        anchorDate: "2026-08-08"
      }
    };
    const command = {
      kind: "complete" as const,
      expectedVersion: rolledSeries.version,
      idempotencyKey: "recurrence-rolled-completion-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-08-11",
      actionLocalDate: "2026-08-11"
    };

    expect(
      transitionRecurrence(rolledSeries, command, {
        currentTaskAnchorDate: "2026-08-11",
        rebaseFromCurrentTaskAnchor: false
      })
    ).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2026-08-08" },
        nextOccurrence: { anchorDate: "2026-08-12" }
      }
    });

    expect(
      transitionRecurrence(
        {
          ...rolledSeries,
          rule: { ...rolledSeries.rule, interval: 1 },
          currentOccurrence: {
            id: occurrenceId,
            sequence: 5,
            anchorDate: "2026-08-10"
          }
        },
        command,
        {
          currentTaskAnchorDate: "2026-08-10",
          rebaseFromCurrentTaskAnchor: true
        }
      )
    ).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2026-08-10" },
        nextOccurrence: { anchorDate: "2026-08-11" }
      }
    });
  });

  it("uses the moved anchor as the fixed-rule phase across calendar boundaries", () => {
    const command = {
      kind: "complete" as const,
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-moved-calendar-phase-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-08-11",
      actionLocalDate: "2026-08-11"
    };
    const movedContext = {
      currentTaskAnchorDate: "2026-08-09",
      rebaseFromCurrentTaskAnchor: true
    };

    const weekly = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: {
          kind: "weekly",
          interval: 2,
          weekdays: [1],
          endsOn: null,
          occurrenceCount: null
        },
        currentOccurrence: { id: occurrenceId, sequence: 8, anchorDate: "2026-08-10" }
      },
      command,
      movedContext
    );
    expect(weekly).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2026-08-09" },
        nextOccurrence: { anchorDate: "2026-08-17" }
      }
    });

    const monthly = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: {
          kind: "monthly",
          interval: 2,
          dayOfMonth: 31,
          endsOn: null,
          occurrenceCount: null
        },
        currentOccurrence: { id: occurrenceId, sequence: 8, anchorDate: "2026-08-01" }
      },
      { ...command, localToday: "2026-08-01", actionLocalDate: "2026-08-01" },
      {
        currentTaskAnchorDate: "2026-07-31",
        rebaseFromCurrentTaskAnchor: true
      }
    );
    expect(monthly).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2026-07-31" },
        nextOccurrence: { anchorDate: "2026-09-30" }
      }
    });

    const yearly = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: {
          kind: "yearly",
          interval: 2,
          month: 2,
          dayOfMonth: 29,
          endsOn: null,
          occurrenceCount: null
        },
        currentOccurrence: { id: occurrenceId, sequence: 8, anchorDate: "2026-01-01" }
      },
      { ...command, localToday: "2026-01-01", actionLocalDate: "2026-01-01" },
      {
        currentTaskAnchorDate: "2025-12-31",
        rebaseFromCurrentTaskAnchor: true
      }
    );
    expect(yearly).toMatchObject({
      ok: true,
      value: {
        closedOccurrence: { anchorDate: "2025-12-31" },
        nextOccurrence: { anchorDate: "2027-02-28" }
      }
    });
  });

  it("applies end-date and occurrence-count limits after a moved completion", () => {
    const movedSeries: RecurrenceSeries = {
      ...recurrenceSeries,
      rule: {
        kind: "daily",
        interval: 1,
        endsOn: "2026-08-11",
        occurrenceCount: 9
      },
      currentOccurrence: { id: occurrenceId, sequence: 8, anchorDate: "2026-08-11" }
    };
    const command = {
      kind: "complete" as const,
      expectedVersion: movedSeries.version,
      idempotencyKey: "recurrence-moved-boundary-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-08-11",
      actionLocalDate: "2026-08-11"
    };
    const context = {
      currentTaskAnchorDate: "2026-08-10",
      rebaseFromCurrentTaskAnchor: true
    };

    expect(transitionRecurrence(movedSeries, command, context)).toMatchObject({
      ok: true,
      value: { nextOccurrence: { anchorDate: "2026-08-11", sequence: 9 } }
    });
    expect(
      transitionRecurrence(
        {
          ...movedSeries,
          rule: { ...movedSeries.rule, occurrenceCount: 8 }
        },
        command,
        context
      )
    ).toMatchObject({
      ok: true,
      value: { series: { status: "stopped" }, nextOccurrence: null }
    });
    expect(
      transitionRecurrence(
        {
          ...movedSeries,
          rule: { ...movedSeries.rule, endsOn: "2026-08-10" }
        },
        command,
        context
      )
    ).toMatchObject({
      ok: true,
      value: { series: { status: "stopped" }, nextOccurrence: null }
    });
  });

  it("counts the first occurrence and stops at whichever recurrence boundary is reached first", () => {
    const countLimited = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: {
          ...recurrenceSeries.rule,
          endsOn: "2026-12-31",
          occurrenceCount: recurrenceSeries.currentOccurrence!.sequence
        }
      },
      {
        kind: "complete",
        expectedVersion: recurrenceSeries.version,
        idempotencyKey: "recurrence-count-limit-0001",
        occurrenceId,
        nextOccurrenceId,
        localToday: "2026-07-29",
        actionLocalDate: "2026-07-29"
      }
    );

    expect(countLimited).toMatchObject({
      ok: true,
      value: {
        series: {
          status: "stopped",
          currentOccurrence: null
        },
        closedOccurrence: {
          id: occurrenceId,
          sequence: 8,
          status: "completed"
        },
        nextOccurrence: null,
        effects: [{ kind: "cancel_occurrence_reminder", occurrenceId }]
      }
    });

    const dateLimited = transitionRecurrence(
      {
        ...recurrenceSeries,
        rule: {
          ...recurrenceSeries.rule,
          endsOn: "2026-07-29",
          occurrenceCount: recurrenceSeries.currentOccurrence!.sequence + 1
        }
      },
      {
        kind: "complete",
        expectedVersion: recurrenceSeries.version,
        idempotencyKey: "recurrence-date-limit-0001",
        occurrenceId,
        nextOccurrenceId,
        localToday: "2026-07-29",
        actionLocalDate: "2026-07-29"
      }
    );

    expect(dateLimited).toMatchObject({
      ok: true,
      value: {
        series: {
          status: "stopped",
          currentOccurrence: null
        },
        nextOccurrence: null
      }
    });
  });

  it("uses versions for conflicts and keeps command replay identity semantic", () => {
    expect(
      transitionRecurrence(recurrenceSeries, {
        kind: "pause",
        expectedVersion: 2,
        idempotencyKey: "recurrence-command-0002"
      })
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    const first = {
      kind: "pause",
      expectedVersion: 3,
      idempotencyKey: "recurrence-command-0003"
    };
    const second = {
      ...first,
      idempotencyKey: "recurrence-command-0004"
    };
    expect(fingerprintRecurrenceCommand(first, digest)).toBe(
      fingerprintRecurrenceCommand(second, digest)
    );
  });

  it("updates future occurrence defaults without rewriting the current task", () => {
    const template = {
      ...recurrenceSeries.template,
      title: "Updated future review",
      checklistTitles: ["Open notes"]
    };
    const result = transitionRecurrence(recurrenceSeries, {
      kind: "update_template",
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-template-0001",
      template
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        series: {
          version: 4,
          template
        },
        closedOccurrence: null,
        nextOccurrence: null,
        effects: []
      }
    });
    expect(recurrenceSeries.template.title).toBe("Prepare the daily review");
  });

  it("applies template edits to this occurrence, future occurrences, or both without history effects", () => {
    const template = {
      ...recurrenceSeries.template,
      title: "Scoped recurring review",
      checklistTitles: ["Review the scope"]
    };

    const thisOccurrence = transitionRecurrence(recurrenceSeries, {
      kind: "update_template",
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-template-this-0001",
      template,
      scope: "this",
      expectedOccurrenceVersion: 11
    });
    expect(thisOccurrence).toMatchObject({
      ok: true,
      value: {
        series: {
          version: 4,
          template: recurrenceSeries.template
        },
        effects: [
          {
            kind: "apply_template_to_current",
            occurrenceId,
            expectedOccurrenceVersion: 11,
            template
          }
        ]
      }
    });

    const futureOccurrences = transitionRecurrence(recurrenceSeries, {
      kind: "update_template",
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-template-future-0001",
      template,
      scope: "future"
    });
    expect(futureOccurrences).toMatchObject({
      ok: true,
      value: {
        series: {
          version: 4,
          template
        },
        effects: []
      }
    });

    const allOccurrences = transitionRecurrence(recurrenceSeries, {
      kind: "update_template",
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-template-all-0001",
      template,
      scope: "all",
      expectedOccurrenceVersion: 11
    });
    expect(allOccurrences).toMatchObject({
      ok: true,
      value: {
        series: {
          version: 4,
          template
        },
        effects: [
          {
            kind: "apply_template_to_current",
            occurrenceId,
            expectedOccurrenceVersion: 11,
            template
          }
        ]
      }
    });
    if (!allOccurrences.ok) throw new Error("Expected all-scope recurrence update success.");
    expect(allOccurrences.value.effects).toHaveLength(1);
    expect(allOccurrences.value.effects[0]).not.toHaveProperty("historicalOccurrenceId");
  });

  it("requires the current occurrence version for this and all template edits", () => {
    const command = {
      kind: "update_template",
      expectedVersion: recurrenceSeries.version,
      idempotencyKey: "recurrence-template-scope-validation-0001",
      template: recurrenceSeries.template
    };

    expect(recurrenceCommandSchema.safeParse({ ...command, scope: "future" }).success).toBe(true);
    expect(recurrenceCommandSchema.safeParse({ ...command, scope: "this" }).success).toBe(false);
    expect(recurrenceCommandSchema.safeParse({ ...command, scope: "all" }).success).toBe(false);
  });

  it("undoes only the immediately preceding stop or skip transition", () => {
    const stopped = transitionRecurrence(recurrenceSeries, {
      kind: "stop",
      expectedVersion: 3,
      idempotencyKey: "recurrence-stop-0001"
    });
    if (!stopped.ok) throw new Error("Expected stop success.");
    expect(
      transitionRecurrence(stopped.value.series, {
        kind: "undo_stop",
        expectedVersion: 4,
        idempotencyKey: "recurrence-stop-undo-0001",
        occurrence: recurrenceSeries.currentOccurrence!
      })
    ).toMatchObject({
      ok: true,
      value: {
        series: {
          status: "active",
          currentOccurrence: { id: occurrenceId },
          version: 5
        },
        effects: [{ kind: "reattach_current_occurrence" }]
      }
    });

    const skipped = transitionRecurrence(recurrenceSeries, {
      kind: "skip",
      expectedVersion: 3,
      idempotencyKey: "recurrence-skip-0001",
      occurrenceId,
      nextOccurrenceId,
      localToday: "2026-07-29",
      actionLocalDate: "2026-07-29"
    });
    if (!skipped.ok) throw new Error("Expected skip success.");
    expect(
      transitionRecurrence(skipped.value.series, {
        kind: "undo_skip",
        expectedVersion: 4,
        idempotencyKey: "recurrence-skip-undo-0001",
        previousOccurrence: recurrenceSeries.currentOccurrence!,
        generatedOccurrenceId: nextOccurrenceId
      })
    ).toMatchObject({
      ok: true,
      value: {
        series: {
          status: "active",
          currentOccurrence: { id: occurrenceId },
          version: 5
        },
        effects: [{ kind: "undo_skipped_occurrence", generatedOccurrenceId: nextOccurrenceId }]
      }
    });
  });

  it("reopens only the completed occurrence immediately before the current one", () => {
    expect(
      transitionRecurrence(
        {
          ...recurrenceSeries,
          status: "paused",
          currentOccurrence: {
            id: nextOccurrenceId,
            sequence: recurrenceSeries.currentOccurrence!.sequence + 1,
            anchorDate: "2026-07-02"
          }
        },
        {
          kind: "reopen_completed",
          expectedVersion: recurrenceSeries.version,
          idempotencyKey: "recurrence-completion-reopen-0001",
          previousOccurrence: recurrenceSeries.currentOccurrence!,
          generatedOccurrenceId: nextOccurrenceId,
          expectedOccurrenceVersion: 4
        }
      )
    ).toMatchObject({
      ok: true,
      value: {
        series: {
          status: "paused",
          currentOccurrence: { id: occurrenceId, sequence: 8 },
          version: recurrenceSeries.version + 1
        },
        effects: [
          {
            kind: "reopen_completed_occurrence",
            generatedOccurrenceId: nextOccurrenceId,
            expectedOccurrenceVersion: 4
          }
        ]
      }
    });
  });

  it("rejects reopening after the recurrence advances beyond the following occurrence", () => {
    expect(
      transitionRecurrence(
        {
          ...recurrenceSeries,
          currentOccurrence: {
            id: nextOccurrenceId,
            sequence: recurrenceSeries.currentOccurrence!.sequence + 2,
            anchorDate: "2026-07-03"
          }
        },
        {
          kind: "reopen_completed",
          expectedVersion: recurrenceSeries.version,
          idempotencyKey: "recurrence-completion-reopen-stale-0001",
          previousOccurrence: recurrenceSeries.currentOccurrence!,
          generatedOccurrenceId: nextOccurrenceId,
          expectedOccurrenceVersion: 4
        }
      )
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_STATE" }
    });
  });
});

describe("advanced idempotency domain", () => {
  it("canonicalizes payload order and distinguishes replay from key reuse", () => {
    const firstFingerprint = fingerprintOperation(
      "tasks.checklist.add",
      { title: "First", values: { b: 2, a: 1 } },
      digest
    );
    const secondFingerprint = fingerprintOperation(
      "tasks.checklist.add",
      { values: { a: 1, b: 2 }, title: "First" },
      digest
    );
    expect(firstFingerprint).toBe(secondFingerprint);

    const request = {
      key: "idempotency-key-0001",
      operation: "tasks.checklist.add",
      fingerprint: firstFingerprint
    };
    expect(decideIdempotency(request, null)).toMatchObject({ kind: "apply" });
    const receipt = createIdempotencyReceipt(request, { itemId: occurrenceId });
    expect(decideIdempotency(request, receipt)).toEqual({ kind: "replay", receipt });
    expect(
      decideIdempotency(
        {
          ...request,
          fingerprint: "differentFingerprint000000"
        },
        receipt
      )
    ).toMatchObject({ kind: "conflict", key: request.key });
  });
});

describe("advanced reminder domain", () => {
  it("rejects a resolved instant that is not in the authoritative future", () => {
    const timezone: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "exact",
        instant: "2026-07-29T08:00:00.000Z"
      })
    };
    expect(
      setReminder(
        null,
        {
          reminderId,
          taskId: occurrenceId,
          expectedVersion: null,
          idempotencyKey: "reminder-command-past",
          localDate: "2026-07-29",
          localTime: "10:00",
          timezone: "Europe/Zagreb"
        },
        timezone,
        "2026-07-29T08:00:00.000Z"
      )
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT" }
    });
  });

  it("preserves a due-relative schedule descriptor alongside its resolved wall time", () => {
    const timezone: ReminderTimeZonePort = {
      resolveLocalDateTime: (input) => {
        expect(input).toMatchObject({
          localDate: "2026-07-29",
          localTime: "09:00",
          timezone: "Europe/Zagreb"
        });
        return {
          kind: "exact",
          instant: "2026-07-29T07:00:00.000Z"
        };
      }
    };

    expect(
      setReminder(
        null,
        {
          reminderId,
          taskId: occurrenceId,
          expectedVersion: null,
          idempotencyKey: "reminder-relative-command-0001",
          localDate: "2026-07-29",
          localTime: "09:00",
          timezone: "Europe/Zagreb",
          schedule: {
            kind: "relative_to_due",
            minutesBeforeDue: 60
          }
        },
        timezone,
        "2026-07-29T06:00:00.000Z"
      )
    ).toMatchObject({
      ok: true,
      value: {
        reminder: {
          localDate: "2026-07-29",
          localTime: "09:00",
          schedule: {
            kind: "relative_to_due",
            minutesBeforeDue: 60
          },
          resolved: {
            instant: "2026-07-29T07:00:00.000Z"
          }
        },
        effects: [
          {
            kind: "schedule",
            instant: "2026-07-29T07:00:00.000Z"
          }
        ]
      }
    });
  });

  it("delegates timezone resolution and selects the ADR-defined DST instant", () => {
    const gapPort: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "gap",
        firstValidInstant: "2026-03-29T01:00:00.000Z",
        adjustedLocalDate: "2026-03-29",
        adjustedLocalTime: "03:00"
      })
    };
    const gap = setReminder(
      null,
      {
        reminderId,
        taskId: occurrenceId,
        expectedVersion: null,
        idempotencyKey: "reminder-command-0001",
        localDate: "2026-03-29",
        localTime: "02:30",
        timezone: "Europe/Zagreb"
      },
      gapPort
    );
    expect(gap).toMatchObject({
      ok: true,
      value: {
        reminder: {
          resolved: {
            instant: "2026-03-29T01:00:00.000Z",
            resolution: "first_valid_after_gap"
          }
        },
        effects: [{ kind: "schedule" }]
      }
    });

    const ambiguousPort: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "ambiguous",
        earlierInstant: "2026-10-25T00:30:00.000Z",
        laterInstant: "2026-10-25T01:30:00.000Z"
      })
    };
    const ambiguous = setReminder(
      null,
      {
        reminderId,
        taskId: occurrenceId,
        expectedVersion: null,
        idempotencyKey: "reminder-command-0002",
        localDate: "2026-10-25",
        localTime: "02:30",
        timezone: "Europe/Zagreb"
      },
      ambiguousPort
    );
    expect(ambiguous).toMatchObject({
      ok: true,
      value: {
        reminder: {
          resolved: {
            instant: "2026-10-25T00:30:00.000Z",
            resolution: "earlier_ambiguous"
          }
        }
      }
    });
  });

  it("returns external schedule/delivery effects and deduplicates delivery recording", () => {
    const timezone: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "exact",
        instant: "2026-07-29T08:00:00.000Z"
      })
    };
    const scheduled = setReminder(
      null,
      {
        reminderId,
        taskId: occurrenceId,
        expectedVersion: null,
        idempotencyKey: "reminder-command-0003",
        localDate: "2026-07-29",
        localTime: "10:00",
        timezone: "Europe/Zagreb"
      },
      timezone
    );
    if (!scheduled.ok) throw new Error("Expected reminder scheduling success.");

    const delivery = prepareReminderDelivery(scheduled.value.reminder, {
      scheduleVersion: 1,
      now: "2026-07-29T08:00:00.000Z"
    });
    expect(delivery).toMatchObject({
      kind: "deliver",
      delivery: {
        deliveryKey: `${reminderId}:v1`,
        notification: {
          title: "Uredan reminder",
          body: "Open Uredan to review your reminder."
        }
      }
    });
    if (delivery.kind !== "deliver") throw new Error("Expected a delivery effect.");

    const recorded = recordReminderDelivery(scheduled.value.reminder, {
      scheduleVersion: 1,
      deliveryKey: delivery.delivery.deliveryKey,
      deliveredAt: "2026-07-29T08:00:01.000Z"
    });
    expect(recorded).toMatchObject({ ok: true, value: { replayed: false } });
    if (!recorded.ok) throw new Error("Expected delivery recording success.");
    expect(
      recordReminderDelivery(recorded.value.reminder, {
        scheduleVersion: 1,
        deliveryKey: delivery.delivery.deliveryKey,
        deliveredAt: "2026-07-29T08:00:02.000Z"
      })
    ).toMatchObject({ ok: true, value: { replayed: true } });
  });

  it("snoozes and dismisses only delivered reminders", () => {
    const initialTimezone: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "exact",
        instant: "2026-07-29T08:00:00.000Z"
      })
    };
    const scheduled = setReminder(
      null,
      {
        reminderId,
        taskId: occurrenceId,
        expectedVersion: null,
        idempotencyKey: "reminder-delivery-command-0001",
        localDate: "2026-07-29",
        localTime: "10:00",
        timezone: "Europe/Zagreb",
        schedule: {
          kind: "relative_to_due",
          minutesBeforeDue: 30
        }
      },
      initialTimezone
    );
    if (!scheduled.ok) throw new Error("Expected reminder scheduling success.");

    const delivered = recordReminderDelivery(scheduled.value.reminder, {
      scheduleVersion: 1,
      deliveryKey: `${reminderId}:v1`,
      deliveredAt: "2026-07-29T08:00:01.000Z"
    });
    if (!delivered.ok) throw new Error("Expected reminder delivery recording success.");

    const snoozeTimezone: ReminderTimeZonePort = {
      resolveLocalDateTime: (input) => {
        expect(input).toMatchObject({
          localDate: "2026-07-29",
          localTime: "10:10",
          timezone: "Europe/Zagreb"
        });
        return {
          kind: "exact",
          instant: "2026-07-29T08:10:00.000Z"
        };
      }
    };
    expect(
      snoozeReminder(
        delivered.value.reminder,
        {
          expectedVersion: 1,
          idempotencyKey: "reminder-snooze-command-0001",
          localDate: "2026-07-29",
          localTime: "10:10",
          timezone: "Europe/Zagreb"
        },
        snoozeTimezone,
        "2026-07-29T08:00:01.000Z"
      )
    ).toMatchObject({
      ok: true,
      value: {
        reminder: {
          version: 2,
          status: "scheduled",
          schedule: { kind: "exact" },
          deliveredAt: null,
          cancellationReason: null,
          deliveryKey: `${reminderId}:v2`
        },
        effects: [
          {
            kind: "schedule",
            scheduleVersion: 2,
            instant: "2026-07-29T08:10:00.000Z"
          }
        ]
      }
    });

    expect(
      snoozeReminder(
        scheduled.value.reminder,
        {
          expectedVersion: 1,
          idempotencyKey: "reminder-snooze-invalid-0001",
          localDate: "2026-07-29",
          localTime: "10:10",
          timezone: "Europe/Zagreb"
        },
        snoozeTimezone,
        "2026-07-29T08:00:01.000Z"
      )
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_STATE" }
    });

    expect(
      dismissReminder(delivered.value.reminder, {
        expectedVersion: 1,
        idempotencyKey: "reminder-dismiss-command-0001"
      })
    ).toMatchObject({
      ok: true,
      value: {
        reminder: {
          version: 2,
          status: "cancelled",
          deliveredAt: null,
          cancellationReason: "reminder_dismissed",
          deliveryKey: `${reminderId}:v2`
        },
        effects: []
      }
    });

    expect(
      dismissReminder(scheduled.value.reminder, {
        expectedVersion: 1,
        idempotencyKey: "reminder-dismiss-invalid-0001"
      })
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_STATE" }
    });
  });

  it("suspends read-only delivery and never replays a reminder that expired", () => {
    const timezone: ReminderTimeZonePort = {
      resolveLocalDateTime: () => ({
        kind: "exact",
        instant: "2026-07-29T08:00:00.000Z"
      })
    };
    const scheduled = setReminder(
      null,
      {
        reminderId,
        taskId: occurrenceId,
        expectedVersion: null,
        idempotencyKey: "reminder-command-0004",
        localDate: "2026-07-29",
        localTime: "10:00",
        timezone: "Europe/Zagreb"
      },
      timezone
    );
    if (!scheduled.ok) throw new Error("Expected reminder scheduling success.");
    const suspended = suspendReminder(scheduled.value.reminder, {
      expectedVersion: 1,
      idempotencyKey: "reminder-command-0005"
    });
    expect(suspended).toMatchObject({
      ok: true,
      value: {
        reminder: { status: "suspended", suspensionReason: "read_only" },
        effects: [{ kind: "cancel_schedule" }]
      }
    });
    if (!suspended.ok) throw new Error("Expected reminder suspension success.");

    expect(
      resumeReminder(suspended.value.reminder, {
        expectedVersion: 2,
        idempotencyKey: "reminder-command-0006",
        now: "2026-07-30T08:00:00.000Z"
      })
    ).toMatchObject({
      ok: true,
      value: {
        reminder: {
          status: "cancelled",
          cancellationReason: "expired"
        },
        effects: []
      }
    });
  });
});
