import { z } from "zod";

import { taskOrganizationSchema, taskPrioritySchema } from "../schemas";
import { fingerprintOperation, type IdempotencyDigestPort } from "./idempotency";
import {
  addDateOnlyDays,
  advancedEntityIdSchema,
  compareDateOnly,
  dateOnlySchema,
  domainFailure,
  domainSuccess,
  entityVersionSchema,
  idempotencyKeySchema,
  localTimeSchema,
  normalizedTaskTitleSchema,
  timeZoneIdSchema,
  uniqueValues,
  type AdvancedDomainResult
} from "./shared";

const recurrenceEndSchema = dateOnlySchema.nullable().optional().default(null);
const recurrenceOccurrenceCountSchema = z
  .number()
  .int()
  .min(1)
  .max(10_000)
  .nullable()
  .optional()
  .default(null);

export const recurrenceRuleSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("daily"),
      interval: z.number().int().min(1).max(365),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("weekly"),
      interval: z.number().int().min(1).max(52),
      weekdays: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .refine(uniqueValues, "Weekdays must be unique."),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("monthly"),
      interval: z.number().int().min(1).max(120),
      dayOfMonth: z.number().int().min(1).max(31),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("yearly"),
      interval: z.number().int().min(1).max(100),
      month: z.number().int().min(1).max(12),
      dayOfMonth: z.number().int().min(1).max(31),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("after_completion"),
      intervalDays: z.number().int().min(1).max(3650),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict()
]);

export const recurrenceAnchorKindSchema = z.enum(["planned_date", "due_date"]);
export const recurrenceEditScopeSchema = z.enum(["this", "future", "all"]);

export const recurrenceReminderTemplateSchema = z
  .object({
    dayOffsetFromAnchor: z.number().int().min(-365).max(365),
    localTime: localTimeSchema
  })
  .strict();

export const recurrenceTemplateSchema = z
  .object({
    title: normalizedTaskTitleSchema,
    notes: z.string().max(10_000).nullable(),
    plannedMinutes: z.number().int().min(1).max(1440).nullable(),
    plannedStartMinutes: z.number().int().min(0).max(1439).nullable().optional(),
    priority: taskPrioritySchema,
    organization: taskOrganizationSchema,
    labelIds: z
      .array(advancedEntityIdSchema)
      .max(100)
      .refine(uniqueValues, "Label IDs must be unique."),
    checklistTitles: z.array(z.string().trim().min(1).max(500)).max(100),
    reminder: recurrenceReminderTemplateSchema.nullable()
  })
  .strict();

export const recurrenceOccurrenceSchema = z
  .object({
    id: advancedEntityIdSchema,
    sequence: z.number().int().positive(),
    anchorDate: dateOnlySchema
  })
  .strict();

export const recurrenceSeriesSchema = z
  .object({
    id: advancedEntityIdSchema,
    version: entityVersionSchema,
    status: z.enum(["active", "paused", "stopped"]),
    timezone: timeZoneIdSchema,
    anchorKind: recurrenceAnchorKindSchema,
    rule: recurrenceRuleSchema,
    template: recurrenceTemplateSchema,
    currentOccurrence: recurrenceOccurrenceSchema.nullable()
  })
  .strict()
  .superRefine((series, context) => {
    if (series.status !== "stopped" && !series.currentOccurrence) {
      context.addIssue({
        code: "custom",
        message: "An active or paused series must have a current occurrence.",
        path: ["currentOccurrence"]
      });
    }
  });

const recurrenceCommandBase = {
  expectedVersion: entityVersionSchema,
  idempotencyKey: idempotencyKeySchema
};

export const recurrenceCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.enum(["complete", "skip", "trash"]),
      ...recurrenceCommandBase,
      occurrenceId: advancedEntityIdSchema,
      nextOccurrenceId: advancedEntityIdSchema,
      localToday: dateOnlySchema,
      actionLocalDate: dateOnlySchema
    })
    .strict(),
  z.object({ kind: z.literal("pause"), ...recurrenceCommandBase }).strict(),
  z.object({ kind: z.literal("resume"), ...recurrenceCommandBase }).strict(),
  z.object({ kind: z.literal("stop"), ...recurrenceCommandBase }).strict(),
  z
    .object({
      kind: z.literal("undo_stop"),
      ...recurrenceCommandBase,
      occurrence: recurrenceOccurrenceSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("undo_skip"),
      ...recurrenceCommandBase,
      previousOccurrence: recurrenceOccurrenceSchema,
      generatedOccurrenceId: advancedEntityIdSchema.nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal("reopen_completed"),
      ...recurrenceCommandBase,
      previousOccurrence: recurrenceOccurrenceSchema,
      generatedOccurrenceId: advancedEntityIdSchema,
      expectedOccurrenceVersion: entityVersionSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("update_rule"),
      ...recurrenceCommandBase,
      rule: recurrenceRuleSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("update_template"),
      ...recurrenceCommandBase,
      template: recurrenceTemplateSchema,
      scope: recurrenceEditScopeSchema.optional().default("future"),
      expectedOccurrenceVersion: entityVersionSchema.nullable().optional().default(null)
    })
    .strict()
    .superRefine((command, context) => {
      if (
        (command.scope === "this" || command.scope === "all") &&
        command.expectedOccurrenceVersion === null
      ) {
        context.addIssue({
          code: "custom",
          message: "This-task and all-task edits require the current occurrence version.",
          path: ["expectedOccurrenceVersion"]
        });
      }
    })
]);

const recurrenceTransitionContextSchema = z
  .object({
    currentTaskAnchorDate: dateOnlySchema.nullable().optional().default(null),
    rebaseFromCurrentTaskAnchor: z.boolean().optional().default(false),
    exceptionDates: z
      .array(dateOnlySchema)
      .max(366)
      .refine(uniqueValues, "Recurrence exception dates must be unique.")
      .optional()
      .default([])
  })
  .strict();

export const materializedRecurringOccurrenceSchema = recurrenceOccurrenceSchema
  .extend({
    anchorKind: recurrenceAnchorKindSchema,
    task: recurrenceTemplateSchema.omit({
      checklistTitles: true,
      reminder: true
    }),
    checklistTitles: z.array(z.string().trim().min(1).max(500)).max(100),
    reminderIntent: z
      .object({
        localDate: dateOnlySchema,
        localTime: localTimeSchema,
        timezone: timeZoneIdSchema
      })
      .strict()
      .nullable()
  })
  .strict();

export type RecurrenceRule = z.output<typeof recurrenceRuleSchema>;
export type RecurrenceSeries = z.output<typeof recurrenceSeriesSchema>;
export type RecurrenceCommand = z.output<typeof recurrenceCommandSchema>;
export type RecurrenceTransitionContext = z.input<typeof recurrenceTransitionContextSchema>;
export type MaterializedRecurringOccurrence = z.output<
  typeof materializedRecurringOccurrenceSchema
>;

export const RECURRENCE_PREVIEW_LIMIT = 28;
export const RECURRENCE_EXCEPTION_LIMIT = 366;
export const recurrencePreviewDatesSchema = z.array(dateOnlySchema).max(RECURRENCE_PREVIEW_LIMIT);
export const recurrenceExceptionDatesSchema = z
  .array(dateOnlySchema)
  .max(RECURRENCE_EXCEPTION_LIMIT)
  .refine(uniqueValues, "Recurrence exception dates must be unique.");
const recurrencePreviewSourceSchema = z.object({
  status: z.enum(["active", "paused", "stopped"]),
  anchorKind: recurrenceAnchorKindSchema,
  rule: recurrenceRuleSchema,
  currentOccurrence: recurrenceOccurrenceSchema.nullable(),
  exceptionDates: recurrenceExceptionDatesSchema.optional().default([])
});

export type RecurrenceEffect =
  | Readonly<{
      kind: "cancel_occurrence_reminder";
      occurrenceId: string;
    }>
  | Readonly<{
      kind: "materialize_occurrence";
      occurrence: MaterializedRecurringOccurrence;
    }>
  | Readonly<{
      kind: "detach_current_occurrence";
      occurrenceId: string;
    }>
  | Readonly<{
      kind: "reattach_current_occurrence";
      occurrence: NonNullable<RecurrenceSeries["currentOccurrence"]>;
    }>
  | Readonly<{
      kind: "apply_template_to_current";
      occurrenceId: string;
      expectedOccurrenceVersion: number;
      template: RecurrenceSeries["template"];
    }>
  | Readonly<{
      kind: "undo_skipped_occurrence";
      previousOccurrence: NonNullable<RecurrenceSeries["currentOccurrence"]>;
      generatedOccurrenceId: string | null;
    }>
  | Readonly<{
      kind: "reopen_completed_occurrence";
      previousOccurrence: NonNullable<RecurrenceSeries["currentOccurrence"]>;
      generatedOccurrenceId: string;
      expectedOccurrenceVersion: number;
    }>;

export type RecurrenceTransition = Readonly<{
  series: RecurrenceSeries;
  closedOccurrence: Readonly<{
    id: string;
    sequence: number;
    anchorDate: string;
    status: "completed" | "skipped" | "trashed";
  }> | null;
  nextOccurrence: MaterializedRecurringOccurrence | null;
  effects: readonly RecurrenceEffect[];
}>;

type DateParts = Readonly<{ year: number; month: number; day: number }>;

function dateParts(value: string): DateParts {
  const [year, month, day] = dateOnlySchema.parse(value).split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

function formatDate(year: number, month: number, day: number): string {
  return [
    year.toString().padStart(4, "0"),
    month.toString().padStart(2, "0"),
    day.toString().padStart(2, "0")
  ].join("-");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function mondayOfWeek(value: string): string {
  const parsed = dateOnlySchema.parse(value);
  const { year, month, day } = dateParts(parsed);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
  return addDateOnlyDays(parsed, 1 - weekday);
}

function weekday(value: string): number {
  const { year, month, day } = dateParts(value);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
}

function monthIndex(value: DateParts): number {
  return value.year * 12 + value.month - 1;
}

function monthFromIndex(value: number): Readonly<{ year: number; month: number }> {
  return {
    year: Math.floor(value / 12),
    month: (value % 12) + 1
  };
}

function nextDaily(
  rule: Extract<RecurrenceRule, { kind: "daily" }>,
  anchor: string,
  after: string
) {
  const elapsed = Math.max(
    0,
    Math.floor((Date.parse(`${after}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000)
  );
  const steps = Math.floor(elapsed / rule.interval) + 1;
  return addDateOnlyDays(anchor, steps * rule.interval);
}

function nextWeekly(
  rule: Extract<RecurrenceRule, { kind: "weekly" }>,
  anchor: string,
  after: string
): string {
  const phaseMonday = mondayOfWeek(anchor);
  let candidate = addDateOnlyDays(after, 1);
  const maximumChecks = rule.interval * 7 + 7;

  for (let attempt = 0; attempt <= maximumChecks; attempt += 1) {
    const candidateMonday = mondayOfWeek(candidate);
    const weeksFromPhase =
      (Date.parse(`${candidateMonday}T00:00:00Z`) - Date.parse(`${phaseMonday}T00:00:00Z`)) /
      (7 * 86_400_000);
    if (
      weeksFromPhase >= 0 &&
      weeksFromPhase % rule.interval === 0 &&
      rule.weekdays.includes(weekday(candidate))
    ) {
      return candidate;
    }
    candidate = addDateOnlyDays(candidate, 1);
  }

  throw new RangeError("A weekly recurrence candidate could not be resolved.");
}

function nextMonthly(
  rule: Extract<RecurrenceRule, { kind: "monthly" }>,
  anchor: string,
  after: string
): string {
  const base = monthIndex(dateParts(anchor));
  const threshold = dateParts(after);
  const thresholdIndex = monthIndex(threshold);
  const elapsed = Math.max(0, thresholdIndex - base);
  let cycles = Math.ceil(elapsed / rule.interval);

  for (;;) {
    const target = monthFromIndex(base + cycles * rule.interval);
    const candidate = formatDate(
      target.year,
      target.month,
      Math.min(rule.dayOfMonth, daysInMonth(target.year, target.month))
    );
    if (compareDateOnly(candidate, after) > 0) return candidate;
    cycles += 1;
  }
}

function nextYearly(
  rule: Extract<RecurrenceRule, { kind: "yearly" }>,
  anchor: string,
  after: string
): string {
  const anchorYear = dateParts(anchor).year;
  const thresholdYear = dateParts(after).year;
  let cycles = Math.max(0, Math.ceil((thresholdYear - anchorYear) / rule.interval));

  for (;;) {
    const year = anchorYear + cycles * rule.interval;
    const candidate = formatDate(
      year,
      rule.month,
      Math.min(rule.dayOfMonth, daysInMonth(year, rule.month))
    );
    if (compareDateOnly(candidate, after) > 0) return candidate;
    cycles += 1;
  }
}

export function nextRecurrenceDate(
  ruleValue: unknown,
  currentAnchorDate: string,
  strictlyAfterDate: string,
  completionLocalDate?: string
): string | null {
  const rule = recurrenceRuleSchema.parse(ruleValue);
  const anchor = dateOnlySchema.parse(currentAnchorDate);
  const threshold = dateOnlySchema.parse(strictlyAfterDate);

  let next: string;
  switch (rule.kind) {
    case "daily":
      next = nextDaily(rule, anchor, threshold);
      break;
    case "weekly":
      next = nextWeekly(rule, anchor, threshold);
      break;
    case "monthly":
      next = nextMonthly(rule, anchor, threshold);
      break;
    case "yearly":
      next = nextYearly(rule, anchor, threshold);
      break;
    case "after_completion":
      next = addDateOnlyDays(dateOnlySchema.parse(completionLocalDate), rule.intervalDays);
      break;
  }

  return rule.endsOn && compareDateOnly(next, rule.endsOn) > 0 ? null : next;
}

export function nextIncludedRecurrenceDate(
  ruleValue: unknown,
  currentAnchorDate: string,
  strictlyAfterDate: string,
  completionLocalDate?: string,
  exceptionDatesValue: unknown = []
): string | null {
  const rule = recurrenceRuleSchema.parse(ruleValue);
  const exceptionDates = recurrenceExceptionDatesSchema.parse(exceptionDatesValue);
  const excluded = new Set(exceptionDates);
  let threshold = dateOnlySchema.parse(strictlyAfterDate);

  if (rule.kind === "after_completion") {
    const next = nextRecurrenceDate(rule, currentAnchorDate, threshold, completionLocalDate);
    return next && !excluded.has(next) ? next : null;
  }

  for (let attempt = 0; attempt <= exceptionDates.length; attempt += 1) {
    const next = nextRecurrenceDate(rule, currentAnchorDate, threshold, completionLocalDate);
    if (!next || !excluded.has(next)) return next;
    threshold = next;
  }

  return null;
}

export function recurrencePreviewDates(
  seriesValue: unknown,
  localTodayValue: string,
  limit = RECURRENCE_PREVIEW_LIMIT
): string[] {
  const series = recurrencePreviewSourceSchema.parse(seriesValue);
  const localToday = dateOnlySchema.parse(localTodayValue);
  const boundedLimit = Math.max(0, Math.min(RECURRENCE_PREVIEW_LIMIT, Math.floor(limit)));
  const occurrence = series.currentOccurrence;

  if (
    boundedLimit === 0 ||
    series.status !== "active" ||
    series.anchorKind !== "planned_date" ||
    !occurrence ||
    series.rule.kind === "after_completion"
  ) {
    return [];
  }

  const remainingOccurrences =
    series.rule.occurrenceCount === null
      ? boundedLimit
      : Math.max(0, series.rule.occurrenceCount - occurrence.sequence);
  const previewCount = Math.min(boundedLimit, remainingOccurrences);
  const dates: string[] = [];
  let threshold =
    compareDateOnly(localToday, occurrence.anchorDate) > 0 ? localToday : occurrence.anchorDate;

  while (dates.length < previewCount) {
    const next = nextIncludedRecurrenceDate(
      series.rule,
      occurrence.anchorDate,
      threshold,
      undefined,
      series.exceptionDates
    );
    if (!next) break;
    dates.push(next);
    threshold = next;
  }

  return recurrencePreviewDatesSchema.parse(dates);
}

function materializeOccurrence(
  series: RecurrenceSeries,
  id: string,
  sequence: number,
  anchorDate: string
): MaterializedRecurringOccurrence {
  const { checklistTitles, reminder, ...task } = series.template;
  return materializedRecurringOccurrenceSchema.parse({
    id,
    sequence,
    anchorDate,
    anchorKind: series.anchorKind,
    task,
    checklistTitles,
    reminderIntent: reminder
      ? {
          localDate: addDateOnlyDays(anchorDate, reminder.dayOffsetFromAnchor),
          localTime: reminder.localTime,
          timezone: series.timezone
        }
      : null
  });
}

export function fingerprintRecurrenceCommand(
  commandValue: unknown,
  digest: IdempotencyDigestPort
): string {
  const command = recurrenceCommandSchema.parse(commandValue);
  const { idempotencyKey: _idempotencyKey, ...semanticCommand } = command;
  return fingerprintOperation("tasks.recurrence.transition", semanticCommand, digest);
}

export function transitionRecurrence(
  seriesValue: unknown,
  commandValue: unknown,
  contextValue: RecurrenceTransitionContext = {}
): AdvancedDomainResult<RecurrenceTransition> {
  const series = recurrenceSeriesSchema.parse(seriesValue);
  const command = recurrenceCommandSchema.parse(commandValue);
  const context = recurrenceTransitionContextSchema.parse(contextValue);

  if (command.expectedVersion !== series.version) {
    return domainFailure("CONFLICT", "The recurrence series has changed.", {
      expectedVersion: command.expectedVersion,
      actualVersion: series.version
    });
  }

  if (command.kind === "update_rule" || command.kind === "update_template") {
    if (series.status === "stopped") {
      return domainFailure("INVALID_STATE", "A stopped recurrence series cannot be changed.");
    }
    const appliesToCurrent =
      command.kind === "update_template" && (command.scope === "this" || command.scope === "all");
    if (appliesToCurrent && !series.currentOccurrence) {
      return domainFailure("INVALID_STATE", "The recurring task has no active occurrence.");
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        ...(command.kind === "update_rule"
          ? { rule: command.rule }
          : command.scope === "this"
            ? {}
            : { template: command.template }),
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects:
        command.kind === "update_template" &&
        appliesToCurrent &&
        series.currentOccurrence &&
        command.expectedOccurrenceVersion !== null
          ? [
              {
                kind: "apply_template_to_current" as const,
                occurrenceId: series.currentOccurrence.id,
                expectedOccurrenceVersion: command.expectedOccurrenceVersion,
                template: command.template
              }
            ]
          : []
    });
  }

  if (command.kind === "pause") {
    if (series.status !== "active") {
      return domainFailure("INVALID_STATE", "Only an active recurrence series can be paused.");
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        status: "paused",
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: []
    });
  }

  if (command.kind === "resume") {
    if (series.status !== "paused") {
      return domainFailure("INVALID_STATE", "Only a paused recurrence series can be resumed.");
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        status: "active",
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: []
    });
  }

  if (command.kind === "stop") {
    if (series.status === "stopped") {
      return domainFailure("INVALID_STATE", "The recurrence series is already stopped.");
    }
    const occurrenceId = series.currentOccurrence?.id;
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        status: "stopped",
        currentOccurrence: null,
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: occurrenceId ? [{ kind: "detach_current_occurrence" as const, occurrenceId }] : []
    });
  }

  if (command.kind === "undo_stop") {
    if (series.status !== "stopped" || series.currentOccurrence !== null) {
      return domainFailure("INVALID_STATE", "Only the last stopped series change can be undone.");
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        status: "active",
        currentOccurrence: command.occurrence,
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: [
        {
          kind: "reattach_current_occurrence" as const,
          occurrence: command.occurrence
        }
      ]
    });
  }

  if (command.kind === "undo_skip") {
    const generatedOccurrenceMatches =
      command.generatedOccurrenceId === null
        ? series.status === "stopped" && series.currentOccurrence === null
        : series.status === "active" &&
          series.currentOccurrence?.id === command.generatedOccurrenceId;
    if (
      !generatedOccurrenceMatches ||
      (series.currentOccurrence &&
        command.previousOccurrence.sequence + 1 !== series.currentOccurrence.sequence)
    ) {
      return domainFailure("INVALID_STATE", "Only the last skipped occurrence can be undone.");
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        status: "active",
        currentOccurrence: command.previousOccurrence,
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: [
        {
          kind: "undo_skipped_occurrence" as const,
          previousOccurrence: command.previousOccurrence,
          generatedOccurrenceId: command.generatedOccurrenceId
        }
      ]
    });
  }

  if (command.kind === "reopen_completed") {
    if (
      (series.status !== "active" && series.status !== "paused") ||
      !series.currentOccurrence ||
      series.currentOccurrence.id !== command.generatedOccurrenceId ||
      command.previousOccurrence.sequence + 1 !== series.currentOccurrence.sequence
    ) {
      return domainFailure(
        "INVALID_STATE",
        "Only the immediately previous completed occurrence can be reopened."
      );
    }
    return domainSuccess({
      series: recurrenceSeriesSchema.parse({
        ...series,
        currentOccurrence: command.previousOccurrence,
        version: series.version + 1
      }),
      closedOccurrence: null,
      nextOccurrence: null,
      effects: [
        {
          kind: "reopen_completed_occurrence" as const,
          previousOccurrence: command.previousOccurrence,
          generatedOccurrenceId: command.generatedOccurrenceId,
          expectedOccurrenceVersion: command.expectedOccurrenceVersion
        }
      ]
    });
  }

  if (series.status !== "active" || !series.currentOccurrence) {
    return domainFailure(
      "INVALID_STATE",
      "Only the current occurrence of an active series can be closed."
    );
  }
  if (command.occurrenceId !== series.currentOccurrence.id) {
    return domainFailure("CONFLICT", "The recurrence occurrence is no longer current.");
  }
  if (command.nextOccurrenceId === command.occurrenceId) {
    return domainFailure("CONFLICT", "The next occurrence must have a distinct ID.");
  }

  const movedTaskAnchor =
    command.kind === "complete" &&
    series.rule.kind !== "after_completion" &&
    context.rebaseFromCurrentTaskAnchor &&
    context.currentTaskAnchorDate !== null
      ? context.currentTaskAnchorDate
      : null;
  const calculationAnchor = movedTaskAnchor ?? series.currentOccurrence.anchorDate;
  const fixedThreshold = movedTaskAnchor
    ? calculationAnchor
    : compareDateOnly(command.localToday, series.currentOccurrence.anchorDate) > 0
      ? command.localToday
      : series.currentOccurrence.anchorDate;
  const occurrenceLimitReached =
    series.rule.occurrenceCount !== null &&
    series.currentOccurrence.sequence >= series.rule.occurrenceCount;
  const nextAnchorDate = occurrenceLimitReached
    ? null
    : nextIncludedRecurrenceDate(
        series.rule,
        calculationAnchor,
        fixedThreshold,
        command.actionLocalDate,
        context.exceptionDates
      );
  const nextOccurrence = nextAnchorDate
    ? materializeOccurrence(
        series,
        command.nextOccurrenceId,
        series.currentOccurrence.sequence + 1,
        nextAnchorDate
      )
    : null;
  const closedOccurrence = {
    ...series.currentOccurrence,
    anchorDate: calculationAnchor,
    status:
      command.kind === "complete"
        ? ("completed" as const)
        : command.kind === "skip"
          ? ("skipped" as const)
          : ("trashed" as const)
  };
  const nextSeries = recurrenceSeriesSchema.parse({
    ...series,
    status: nextOccurrence ? "active" : "stopped",
    currentOccurrence: nextOccurrence
      ? {
          id: nextOccurrence.id,
          sequence: nextOccurrence.sequence,
          anchorDate: nextOccurrence.anchorDate
        }
      : null,
    version: series.version + 1
  });
  const effects: RecurrenceEffect[] = [
    {
      kind: "cancel_occurrence_reminder",
      occurrenceId: series.currentOccurrence.id
    }
  ];
  if (nextOccurrence) effects.push({ kind: "materialize_occurrence", occurrence: nextOccurrence });

  return domainSuccess({
    series: nextSeries,
    closedOccurrence,
    nextOccurrence,
    effects
  });
}
