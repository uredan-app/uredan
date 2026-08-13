import { z } from "zod";

import { dateOnlySchema, ianaTimezoneSchema } from "../schemas";

const MAX_CALENDAR_QUERY_DAYS = 28;
export const CALENDAR_PROJECTION_UTF8_BYTE_LIMIT = 2 * 1_024 * 1_024;

export const calendarProjectionEpochSchema = z
  .string()
  .max(56)
  .regex(
    /^(0|[1-9]\d{0,18}):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );

function utcDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day));
}

function inclusiveDayCount(startDate: string, endDate: string): number {
  return (utcDate(endDate).getTime() - utcDate(startDate).getTime()) / 86_400_000 + 1;
}

export const calendarEventsListInputSchema = z
  .object({
    startDate: dateOnlySchema,
    endDate: dateOnlySchema
  })
  .strict()
  .superRefine(({ startDate, endDate }, context) => {
    const days = inclusiveDayCount(startDate, endDate);
    if (days < 1 || days > MAX_CALENDAR_QUERY_DAYS) {
      context.addIssue({
        code: "custom",
        message: "A calendar event query must contain between 1 and 28 inclusive days.",
        path: ["endDate"]
      });
    }
  });

const calendarTimedIntervalSchema = z
  .object({
    kind: z.literal("timed"),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    sourceTimezone: ianaTimezoneSchema.nullable()
  })
  .strict()
  .refine(({ startsAt, endsAt }) => Date.parse(endsAt) > Date.parse(startsAt), {
    message: "A timed calendar event must end after it starts.",
    path: ["endsAt"]
  });

const calendarAllDayIntervalSchema = z
  .object({
    kind: z.literal("all_day"),
    startDate: dateOnlySchema,
    endDateExclusive: dateOnlySchema
  })
  .strict()
  .refine(({ startDate, endDateExclusive }) => utcDate(endDateExclusive) > utcDate(startDate), {
    message: "An all-day calendar event must have a later exclusive end date.",
    path: ["endDateExclusive"]
  });

export const calendarEventIntervalSchema = z.discriminatedUnion("kind", [
  calendarTimedIntervalSchema,
  calendarAllDayIntervalSchema
]);

function isSafeGoogleCalendarUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      ["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname === "/calendar/event"
    );
  } catch {
    return false;
  }
}

export const calendarExternalUrlSchema = z
  .url()
  .max(4_096)
  .refine(isSafeGoogleCalendarUrl, "Expected a supported Google Calendar event URL.");

const calendarEventSourceFields = {
  calendarLabel: z.string().trim().min(1).max(500),
  accountLabel: z.string().trim().min(1).max(320).nullable(),
  availableViaAccounts: z.number().int().min(1).max(100),
  externalUrl: calendarExternalUrlSchema.nullable()
} as const;

const calendarEventProjectionFields = {
  id: z.uuid(),
  provider: z.literal("google"),
  title: z.string().trim().min(1).max(500),
  visibility: z.enum(["details", "busy"]),
  interval: calendarEventIntervalSchema,
  source: z.object(calendarEventSourceFields).strict(),
  stale: z.boolean(),
  lastConfirmedAt: z.iso.datetime({ offset: true })
} as const;

function validateRedactedTitle(
  value: { title: string; visibility: "details" | "busy" },
  context: z.RefinementCtx
) {
  if (value.visibility === "busy" && value.title !== "Busy") {
    context.addIssue({
      code: "custom",
      message: "A redacted calendar event must use the canonical Busy title.",
      path: ["title"]
    });
  }
}

export const calendarEventProjectionSchema = z
  .object(calendarEventProjectionFields)
  .strict()
  .superRefine(validateRedactedTitle);

export const calendarEventProjectionV2Schema = z
  .object({
    ...calendarEventProjectionFields,
    availability: z.enum(["busy", "free"]),
    plannerDisposition: z.enum(["visible", "dismissed", "task_created"])
  })
  .strict()
  .superRefine(validateRedactedTitle);

export const calendarEventProjectionV3Schema = z
  .object({
    ...calendarEventProjectionFields,
    source: z
      .object({
        ...calendarEventSourceFields,
        calendarColor: z.string().regex(/^#[0-9A-F]{6}$/)
      })
      .strict(),
    availability: z.enum(["busy", "free"]),
    plannerDisposition: z.enum(["visible", "dismissed", "task_created"])
  })
  .strict()
  .superRefine(validateRedactedTitle);

export const calendarEventsListOutputSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    events: z.array(calendarEventProjectionSchema).max(5_000)
  })
  .strict();

export const calendarEventsListV2OutputSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    events: z.array(calendarEventProjectionV2Schema).max(5_000)
  })
  .strict();

export const calendarEventsListV3OutputSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    events: z.array(calendarEventProjectionV3Schema).max(5_000)
  })
  .strict();

const calendarMutationIdSchema = z.uuid();
const calendarEventIdSchema = z.uuid();

export const calendarEventPlannerVisibilityInputSchema = z
  .object({
    mutationId: calendarMutationIdSchema,
    eventId: calendarEventIdSchema,
    visible: z.boolean()
  })
  .strict();

export const calendarEventPlannerVisibilityOutputSchema = z
  .object({
    eventId: calendarEventIdSchema,
    plannerDisposition: z.enum(["visible", "dismissed"])
  })
  .strict();

export const calendarEventCreateTaskInputSchema = z
  .object({
    mutationId: calendarMutationIdSchema,
    eventId: calendarEventIdSchema,
    plannedDate: dateOnlySchema
  })
  .strict();

export const calendarEventCreateTaskOutputSchema = z
  .object({
    eventId: calendarEventIdSchema,
    plannerDisposition: z.literal("task_created"),
    taskId: z.uuid()
  })
  .strict();

export const calendarCapabilitySchemasById = {
  "calendar.events.list": {
    input: calendarEventsListInputSchema,
    output: calendarEventsListOutputSchema
  },
  "calendar.events.list_v2": {
    input: calendarEventsListInputSchema,
    output: calendarEventsListV2OutputSchema
  },
  "calendar.events.list_v3": {
    input: calendarEventsListInputSchema,
    output: calendarEventsListV3OutputSchema
  },
  "calendar.events.set_planner_visibility": {
    input: calendarEventPlannerVisibilityInputSchema,
    output: calendarEventPlannerVisibilityOutputSchema
  },
  "calendar.events.create_task": {
    input: calendarEventCreateTaskInputSchema,
    output: calendarEventCreateTaskOutputSchema
  }
} as const;

export type CalendarEventsListInput = z.output<typeof calendarEventsListInputSchema>;
export type CalendarEventInterval = z.output<typeof calendarEventIntervalSchema>;
export type CalendarEventProjection = z.output<typeof calendarEventProjectionSchema>;
export type CalendarEventProjectionV2 = z.output<typeof calendarEventProjectionV2Schema>;
export type CalendarEventProjectionV3 = z.output<typeof calendarEventProjectionV3Schema>;
export type CalendarEventsListOutput = z.output<typeof calendarEventsListOutputSchema>;
export type CalendarEventsListV2Output = z.output<typeof calendarEventsListV2OutputSchema>;
export type CalendarEventsListV3Output = z.output<typeof calendarEventsListV3OutputSchema>;
export type CalendarEventPlannerVisibilityInput = z.output<
  typeof calendarEventPlannerVisibilityInputSchema
>;
export type CalendarEventPlannerVisibilityOutput = z.output<
  typeof calendarEventPlannerVisibilityOutputSchema
>;
export type CalendarEventCreateTaskInput = z.output<typeof calendarEventCreateTaskInputSchema>;
export type CalendarEventCreateTaskOutput = z.output<typeof calendarEventCreateTaskOutputSchema>;
export type CalendarCapabilityId = keyof typeof calendarCapabilitySchemasById;
