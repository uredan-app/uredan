import { z } from "zod";

import { fingerprintOperation, type IdempotencyDigestPort } from "./idempotency";
import {
  advancedEntityIdSchema,
  compareInstants,
  dateOnlySchema,
  domainFailure,
  domainSuccess,
  entityVersionSchema,
  idempotencyKeySchema,
  instantSchema,
  localTimeSchema,
  timeZoneIdSchema,
  type AdvancedDomainResult
} from "./shared";

export const reminderTimeResolutionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("exact"),
      instant: instantSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("gap"),
      firstValidInstant: instantSchema,
      adjustedLocalDate: dateOnlySchema,
      adjustedLocalTime: localTimeSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("ambiguous"),
      earlierInstant: instantSchema,
      laterInstant: instantSchema
    })
    .strict()
    .superRefine((value, context) => {
      if (compareInstants(value.earlierInstant, value.laterInstant) >= 0) {
        context.addIssue({
          code: "custom",
          message: "The earlier ambiguous instant must precede the later instant.",
          path: ["laterInstant"]
        });
      }
    })
]);

export const resolvedReminderInstantSchema = z
  .object({
    instant: instantSchema,
    resolution: z.enum(["exact", "first_valid_after_gap", "earlier_ambiguous"])
  })
  .strict();

export type ReminderTimeResolution = z.output<typeof reminderTimeResolutionSchema>;
export type ResolvedReminderInstant = z.output<typeof resolvedReminderInstantSchema>;

export type ReminderTimeZonePort = Readonly<{
  resolveLocalDateTime(input: {
    localDate: string;
    localTime: string;
    timezone: string;
  }): ReminderTimeResolution;
}>;

export const reminderStatusSchema = z.enum(["scheduled", "suspended", "delivered", "cancelled"]);
export const reminderScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact") }).strict(),
  z
    .object({
      kind: z.literal("relative_to_due"),
      minutesBeforeDue: z.number().int().min(0).max(40_320)
    })
    .strict(),
  z
    .object({
      kind: z.literal("relative_to_planned_start"),
      minutesBeforeStart: z.number().int().min(0).max(40_320)
    })
    .strict()
]);
export const reminderCancellationReasonSchema = z.enum([
  "expired",
  "reminder_removed",
  "reminder_dismissed",
  "due_removed",
  "planned_time_removed",
  "task_completed",
  "task_trashed",
  "series_skipped",
  "series_stopped",
  "rescheduled"
]);

export const reminderSchema = z
  .object({
    id: advancedEntityIdSchema,
    taskId: advancedEntityIdSchema,
    version: entityVersionSchema,
    localDate: dateOnlySchema,
    localTime: localTimeSchema,
    timezone: timeZoneIdSchema,
    schedule: reminderScheduleSchema.optional().default({ kind: "exact" }),
    resolved: resolvedReminderInstantSchema,
    status: reminderStatusSchema,
    deliveryKey: z.string().min(16).max(256),
    deliveredAt: instantSchema.nullable(),
    suspensionReason: z.literal("read_only").nullable(),
    cancellationReason: reminderCancellationReasonSchema.nullable()
  })
  .strict()
  .superRefine((reminder, context) => {
    if ((reminder.status === "delivered") !== Boolean(reminder.deliveredAt)) {
      context.addIssue({
        code: "custom",
        message: "Delivered reminders require a delivery timestamp.",
        path: ["deliveredAt"]
      });
    }
    if ((reminder.status === "suspended") !== Boolean(reminder.suspensionReason)) {
      context.addIssue({
        code: "custom",
        message: "Only suspended reminders carry a suspension reason.",
        path: ["suspensionReason"]
      });
    }
    if ((reminder.status === "cancelled") !== Boolean(reminder.cancellationReason)) {
      context.addIssue({
        code: "custom",
        message: "Only cancelled reminders carry a cancellation reason.",
        path: ["cancellationReason"]
      });
    }
  });

export const setReminderCommandSchema = z
  .object({
    reminderId: advancedEntityIdSchema,
    taskId: advancedEntityIdSchema,
    expectedVersion: entityVersionSchema.nullable(),
    idempotencyKey: idempotencyKeySchema,
    localDate: dateOnlySchema,
    localTime: localTimeSchema,
    timezone: timeZoneIdSchema,
    schedule: reminderScheduleSchema.optional().default({ kind: "exact" })
  })
  .strict();

const reminderTransitionCommandSchema = z
  .object({
    expectedVersion: entityVersionSchema,
    idempotencyKey: idempotencyKeySchema
  })
  .strict();

export const cancelReminderCommandSchema = reminderTransitionCommandSchema
  .extend({
    reason: reminderCancellationReasonSchema.exclude(["expired", "rescheduled"])
  })
  .strict();

export const resumeReminderCommandSchema = reminderTransitionCommandSchema
  .extend({
    now: instantSchema
  })
  .strict();

export const snoozeReminderCommandSchema = reminderTransitionCommandSchema
  .extend({
    localDate: dateOnlySchema,
    localTime: localTimeSchema,
    timezone: timeZoneIdSchema
  })
  .strict();

export const dismissReminderCommandSchema = reminderTransitionCommandSchema;

export const prepareReminderDeliveryInputSchema = z
  .object({
    scheduleVersion: entityVersionSchema,
    now: instantSchema
  })
  .strict();

export const recordReminderDeliveryInputSchema = z
  .object({
    scheduleVersion: entityVersionSchema,
    deliveryKey: z.string().min(16).max(256),
    deliveredAt: instantSchema
  })
  .strict();

export type Reminder = z.output<typeof reminderSchema>;
export type SetReminderCommand = z.output<typeof setReminderCommandSchema>;
export type SnoozeReminderCommand = z.output<typeof snoozeReminderCommandSchema>;

export type ReminderScheduleEffect =
  | Readonly<{
      kind: "cancel_schedule";
      reminderId: string;
      scheduleVersion: number;
      deliveryKey: string;
    }>
  | Readonly<{
      kind: "schedule";
      reminderId: string;
      taskId: string;
      scheduleVersion: number;
      instant: string;
      deliveryKey: string;
    }>;

export type ReminderTransition = Readonly<{
  reminder: Reminder;
  effects: readonly ReminderScheduleEffect[];
}>;

export type ReminderDeliveryPreparation =
  | Readonly<{
      kind: "deliver";
      delivery: {
        reminderId: string;
        taskId: string;
        scheduleVersion: number;
        deliveryKey: string;
        notification: {
          title: "Uredan reminder";
          body: "Open Uredan to review your reminder.";
        };
      };
    }>
  | Readonly<{
      kind: "skip";
      reason: "not_scheduled" | "stale_schedule" | "not_due";
    }>;

function resolveReminder(
  input: {
    localDate: string;
    localTime: string;
    timezone: string;
  },
  timezone: ReminderTimeZonePort
): ResolvedReminderInstant {
  const resolution = reminderTimeResolutionSchema.parse(timezone.resolveLocalDateTime(input));
  switch (resolution.kind) {
    case "exact":
      return { instant: resolution.instant, resolution: "exact" };
    case "gap":
      return {
        instant: resolution.firstValidInstant,
        resolution: "first_valid_after_gap"
      };
    case "ambiguous":
      return {
        instant: resolution.earlierInstant,
        resolution: "earlier_ambiguous"
      };
  }
}

function scheduleEffect(reminder: Reminder): ReminderScheduleEffect {
  return {
    kind: "schedule",
    reminderId: reminder.id,
    taskId: reminder.taskId,
    scheduleVersion: reminder.version,
    instant: reminder.resolved.instant,
    deliveryKey: reminder.deliveryKey
  };
}

function cancelEffect(reminder: Reminder): ReminderScheduleEffect {
  return {
    kind: "cancel_schedule",
    reminderId: reminder.id,
    scheduleVersion: reminder.version,
    deliveryKey: reminder.deliveryKey
  };
}

export function fingerprintSetReminderCommand(
  commandValue: unknown,
  digest: IdempotencyDigestPort
): string {
  const command = setReminderCommandSchema.parse(commandValue);
  const { idempotencyKey: _idempotencyKey, ...semanticCommand } = command;
  return fingerprintOperation("tasks.reminder.set", semanticCommand, digest);
}

export function setReminder(
  currentValue: unknown | null,
  commandValue: unknown,
  timezone: ReminderTimeZonePort,
  nowValue?: unknown
): AdvancedDomainResult<ReminderTransition> {
  const current = currentValue === null ? null : reminderSchema.parse(currentValue);
  const command = setReminderCommandSchema.parse(commandValue);

  if (!current && command.expectedVersion !== null) {
    return domainFailure("CONFLICT", "A new reminder cannot have an existing version.");
  }
  if (
    current &&
    (current.id !== command.reminderId ||
      current.taskId !== command.taskId ||
      current.version !== command.expectedVersion)
  ) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }

  const version = (current?.version ?? 0) + 1;
  const resolved = resolveReminder(command, timezone);
  if (
    nowValue !== undefined &&
    compareInstants(resolved.instant, instantSchema.parse(nowValue)) <= 0
  ) {
    return domainFailure("INVALID_INPUT", "A reminder must be scheduled in the future.");
  }
  const reminder = reminderSchema.parse({
    id: command.reminderId,
    taskId: command.taskId,
    version,
    localDate: command.localDate,
    localTime: command.localTime,
    timezone: command.timezone,
    schedule: command.schedule,
    resolved,
    status: "scheduled",
    deliveryKey: `${command.reminderId}:v${version}`,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null
  });
  const effects: ReminderScheduleEffect[] = [];
  if (current && current.status === "scheduled") effects.push(cancelEffect(current));
  effects.push(scheduleEffect(reminder));
  return domainSuccess({ reminder, effects });
}

export function suspendReminder(
  reminderValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = reminderTransitionCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status !== "scheduled") {
    return domainFailure("INVALID_STATE", "Only a scheduled reminder can be suspended.");
  }

  return domainSuccess({
    reminder: reminderSchema.parse({
      ...reminder,
      version: reminder.version + 1,
      status: "suspended",
      deliveryKey: `${reminder.id}:v${reminder.version + 1}`,
      suspensionReason: "read_only"
    }),
    effects: [cancelEffect(reminder)]
  });
}

export function resumeReminder(
  reminderValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = resumeReminderCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status !== "suspended") {
    return domainFailure("INVALID_STATE", "Only a suspended reminder can be resumed.");
  }

  const version = reminder.version + 1;
  if (compareInstants(reminder.resolved.instant, command.now) <= 0) {
    return domainSuccess({
      reminder: reminderSchema.parse({
        ...reminder,
        version,
        status: "cancelled",
        deliveryKey: `${reminder.id}:v${version}`,
        suspensionReason: null,
        cancellationReason: "expired"
      }),
      effects: []
    });
  }

  const resumed = reminderSchema.parse({
    ...reminder,
    version,
    status: "scheduled",
    deliveryKey: `${reminder.id}:v${version}`,
    suspensionReason: null
  });
  return domainSuccess({ reminder: resumed, effects: [scheduleEffect(resumed)] });
}

export function cancelReminder(
  reminderValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = cancelReminderCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status === "cancelled") {
    return domainFailure("INVALID_STATE", "The reminder is already cancelled.");
  }

  const cancelled = reminderSchema.parse({
    ...reminder,
    version: reminder.version + 1,
    status: "cancelled",
    deliveryKey: `${reminder.id}:v${reminder.version + 1}`,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: command.reason
  });
  return domainSuccess({
    reminder: cancelled,
    effects: reminder.status === "scheduled" ? [cancelEffect(reminder)] : []
  });
}

export function snoozeReminder(
  reminderValue: unknown,
  commandValue: unknown,
  timezone: ReminderTimeZonePort,
  nowValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = snoozeReminderCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status !== "delivered") {
    return domainFailure("INVALID_STATE", "Only a delivered reminder can be snoozed.");
  }

  return setReminder(
    reminder,
    {
      reminderId: reminder.id,
      taskId: reminder.taskId,
      expectedVersion: command.expectedVersion,
      idempotencyKey: command.idempotencyKey,
      localDate: command.localDate,
      localTime: command.localTime,
      timezone: command.timezone,
      schedule: { kind: "exact" }
    },
    timezone,
    nowValue
  );
}

export function dismissReminder(
  reminderValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = dismissReminderCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status !== "delivered") {
    return domainFailure("INVALID_STATE", "Only a delivered reminder can be dismissed.");
  }

  return domainSuccess({
    reminder: reminderSchema.parse({
      ...reminder,
      version: reminder.version + 1,
      status: "cancelled",
      deliveryKey: `${reminder.id}:v${reminder.version + 1}`,
      deliveredAt: null,
      suspensionReason: null,
      cancellationReason: "reminder_dismissed"
    }),
    effects: []
  });
}

export function expireReminder(
  reminderValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ReminderTransition> {
  const reminder = reminderSchema.parse(reminderValue);
  const command = reminderTransitionCommandSchema.parse(commandValue);
  if (reminder.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The reminder has changed.");
  }
  if (reminder.status !== "scheduled") {
    return domainFailure("INVALID_STATE", "Only a scheduled reminder can expire.");
  }
  const expired = reminderSchema.parse({
    ...reminder,
    version: reminder.version + 1,
    status: "cancelled",
    deliveryKey: `${reminder.id}:v${reminder.version + 1}`,
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: "expired"
  });
  return domainSuccess({ reminder: expired, effects: [cancelEffect(reminder)] });
}

export function prepareReminderDelivery(
  reminderValue: unknown,
  inputValue: unknown
): ReminderDeliveryPreparation {
  const reminder = reminderSchema.parse(reminderValue);
  const input = prepareReminderDeliveryInputSchema.parse(inputValue);
  if (reminder.status !== "scheduled") return { kind: "skip", reason: "not_scheduled" };
  if (reminder.version !== input.scheduleVersion) {
    return { kind: "skip", reason: "stale_schedule" };
  }
  if (compareInstants(reminder.resolved.instant, input.now) > 0) {
    return { kind: "skip", reason: "not_due" };
  }

  return {
    kind: "deliver",
    delivery: {
      reminderId: reminder.id,
      taskId: reminder.taskId,
      scheduleVersion: reminder.version,
      deliveryKey: reminder.deliveryKey,
      notification: {
        title: "Uredan reminder",
        body: "Open Uredan to review your reminder."
      }
    }
  };
}

export function recordReminderDelivery(
  reminderValue: unknown,
  inputValue: unknown
): AdvancedDomainResult<Readonly<{ reminder: Reminder; replayed: boolean }>> {
  const reminder = reminderSchema.parse(reminderValue);
  const input = recordReminderDeliveryInputSchema.parse(inputValue);

  if (
    reminder.status === "delivered" &&
    reminder.version === input.scheduleVersion &&
    reminder.deliveryKey === input.deliveryKey
  ) {
    return domainSuccess({ reminder, replayed: true });
  }
  if (
    reminder.status !== "scheduled" ||
    reminder.version !== input.scheduleVersion ||
    reminder.deliveryKey !== input.deliveryKey
  ) {
    return domainFailure("CONFLICT", "The reminder delivery claim is stale.");
  }

  return domainSuccess({
    reminder: reminderSchema.parse({
      ...reminder,
      status: "delivered",
      deliveredAt: input.deliveredAt
    }),
    replayed: false
  });
}
