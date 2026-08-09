import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";

import type {
  AdvancedLabelColorToken,
  AdvancedMutationResult,
  RecurrenceRule,
  RecurrenceTemplate,
  SavedTaskViewDefinition
} from "./advanced-task-inputs";

export const taskPriority = pgEnum("task_priority", ["none", "low", "medium", "high"]);

export const subscriptionPlan = pgEnum("subscription_plan", ["weekly_eur", "annual_eur"]);

export const billingEventState = pgEnum("billing_event_state", ["pending", "processed", "failed"]);

export const profiles = pgTable(
  "profiles",
  {
    userId: uuid("user_id").primaryKey(),
    timezone: text("timezone").notNull().default("UTC"),
    locale: text("locale").notNull().default("en"),
    colorMode: text("color_mode"),
    visualTheme: text("visual_theme"),
    workingHoursStartMinutes: integer("working_hours_start_minutes"),
    workingHoursEndMinutes: integer("working_hours_end_minutes"),
    planningIncrementMinutes: integer("planning_increment_minutes"),
    weeklyReviewCompletedWeekStart: date("weekly_review_completed_week_start", {
      mode: "string"
    }),
    trialStartedAt: timestamp("trial_started_at", {
      withTimezone: true,
      mode: "date"
    }),
    trialEndsAt: timestamp("trial_ends_at", {
      withTimezone: true,
      mode: "date"
    }),
    rolloverCheckpoint: date("rollover_checkpoint", { mode: "string" }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    check(
      "profiles_trial_window_valid",
      sql`${table.trialEndsAt} is null or (${table.trialStartedAt} is not null and ${table.trialEndsAt} > ${table.trialStartedAt})`
    )
  ]
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes"),
    plannedMinutes: integer("planned_minutes"),
    plannedStartMinutes: integer("planned_start_minutes"),
    priority: taskPriority("priority").notNull().default("none"),
    plannedDate: date("planned_date", { mode: "string" }),
    backlogWeekStart: date("backlog_week_start", { mode: "string" }),
    sortKey: doublePrecision("sort_key").notNull().default(1024),
    positionKey: text("position_key"),
    revision: bigint("revision", { mode: "bigint" }),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date"
    }),
    rolloverCount: integer("rollover_count").notNull().default(0),
    version: integer("version"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("tasks_owner_date_order_idx").on(table.ownerId, table.plannedDate, table.sortKey),
    index("tasks_owner_completion_idx").on(table.ownerId, table.completedAt),
    check("tasks_title_not_blank", sql`char_length(btrim(${table.title})) between 1 and 500`),
    check(
      "tasks_planned_minutes_valid",
      sql`${table.plannedMinutes} is null or ${table.plannedMinutes} between 1 and 1440`
    ),
    check("tasks_rollover_count_valid", sql`${table.rolloverCount} >= 0`)
  ]
);

export const taskAttachments = pgTable(
  "task_attachments",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    pathname: text("pathname").notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("task_attachments_pathname_uidx").on(table.pathname),
    index("task_attachments_owner_created_idx").on(table.ownerId, table.createdAt, table.id),
    index("task_attachments_owner_task_created_idx").on(
      table.ownerId,
      table.taskId,
      table.createdAt,
      table.id
    ),
    check(
      "task_attachments_filename_valid",
      sql`char_length(btrim(${table.filename})) between 1 and 240`
    ),
    check(
      "task_attachments_content_type_valid",
      sql`char_length(btrim(${table.contentType})) between 1 and 200`
    ),
    check("task_attachments_size_valid", sql`${table.sizeBytes} between 1 and 26214400`),
    check("task_attachments_pathname_valid", sql`char_length(${table.pathname}) between 1 and 1000`)
  ]
);

export const taskAttachmentCleanup = pgTable(
  "task_attachment_cleanup",
  {
    pathname: text("pathname").primaryKey(),
    ownerId: uuid("owner_id"),
    readyAt: timestamp("ready_at", {
      withTimezone: true,
      mode: "date"
    }),
    attempts: integer("attempts").notNull().default(0),
    lastErrorCode: text("last_error_code"),
    lastAttemptAt: timestamp("last_attempt_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("task_attachment_cleanup_created_idx").on(table.createdAt, table.pathname),
    check("task_attachment_cleanup_attempts_valid", sql`${table.attempts} >= 0`),
    check(
      "task_attachment_cleanup_error_valid",
      sql`${table.lastErrorCode} is null or char_length(${table.lastErrorCode}) between 1 and 80`
    )
  ]
);

export const syncMutationReceipts = pgTable(
  "sync_mutation_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    mutationId: uuid("mutation_id").notNull(),
    clientId: uuid("client_id").notNull(),
    clientSequence: bigint("client_sequence", { mode: "bigint" }).notNull(),
    taskId: uuid("task_id").notNull(),
    mutationKind: text("mutation_kind").notNull(),
    protocolMutationKind: text("protocol_mutation_kind"),
    requestHash: text("request_hash").notNull(),
    status: text("status").notNull(),
    reason: text("reason"),
    conflictFields: text("conflict_fields")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    appliedRevision: bigint("applied_revision", { mode: "bigint" }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.mutationId],
      name: "sync_mutation_receipts_owner_mutation_pk"
    }),
    index("sync_mutation_receipts_owner_client_sequence_idx").on(
      table.ownerId,
      table.clientId,
      table.clientSequence
    ),
    check("sync_mutation_receipts_client_sequence_valid", sql`${table.clientSequence} >= 0`),
    check(
      "sync_mutation_receipts_mutation_kind_valid",
      sql`${table.mutationKind} in ('create', 'patch', 'set-completion', 'place', 'delete')`
    ),
    check("sync_mutation_receipts_request_hash_valid", sql`char_length(${table.requestHash}) = 64`),
    check(
      "sync_mutation_receipts_status_valid",
      sql`${table.status} in ('applied', 'conflict', 'rejected')`
    ),
    check(
      "sync_mutation_receipts_conflict_fields_valid",
      sql`cardinality(${table.conflictFields}) <= 10`
    ),
    check(
      "sync_mutation_receipts_applied_revision_valid",
      sql`${table.appliedRevision} is null or ${table.appliedRevision} > 0`
    )
  ]
);

export const taskChanges = pgTable(
  "task_changes",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    revision: bigint("revision", { mode: "bigint" }).notNull(),
    taskId: uuid("task_id").notNull(),
    changeKind: text("change_kind").notNull(),
    changedAt: timestamp("changed_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.revision, table.taskId],
      name: "task_changes_owner_revision_pk"
    }),
    index("task_changes_owner_task_revision_idx").on(table.ownerId, table.taskId, table.revision),
    check("task_changes_revision_valid", sql`${table.revision} > 0`),
    check("task_changes_kind_valid", sql`${table.changeKind} in ('upsert', 'delete')`)
  ]
);

export const taskLists = pgTable(
  "task_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon"),
    sortKey: doublePrecision("sort_key").notNull().default(1024),
    archivedAt: timestamp("archived_at", {
      withTimezone: true,
      mode: "date"
    }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_lists_owner_id_id_unique").on(table.ownerId, table.id),
    index("task_lists_owner_archive_order_idx").on(
      table.ownerId,
      table.archivedAt,
      table.sortKey,
      table.id
    ),
    check("task_lists_name_not_blank", sql`char_length(btrim(${table.name})) between 1 and 100`),
    check("task_lists_version_valid", sql`${table.version} >= 1`)
  ]
);

export const taskOrganization = pgTable(
  "task_organization",
  {
    taskId: uuid("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    listId: uuid("list_id"),
    sortKey: doublePrecision("sort_key").notNull().default(1024),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    foreignKey({
      columns: [table.ownerId, table.listId],
      foreignColumns: [taskLists.ownerId, taskLists.id],
      name: "task_organization_owner_list_fk"
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    index("task_organization_owner_list_order_idx").on(
      table.ownerId,
      table.listId,
      table.sortKey,
      table.taskId
    )
  ]
);

export const taskDue = pgTable(
  "task_due",
  {
    taskId: uuid("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    dueTime: time("due_time", { precision: 0 }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("task_due_owner_date_idx").on(table.ownerId, table.dueDate, table.dueTime, table.taskId)
  ]
);

export const taskTrash = pgTable(
  "task_trash",
  {
    taskId: uuid("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    deletedAt: timestamp("deleted_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("task_trash_owner_deleted_idx").on(table.ownerId, table.deletedAt, table.taskId)
  ]
);

export interface MutationReceiptResult {
  resources: Array<{
    id: string;
    version: number;
  }>;
}

export const mutationReceipts = pgTable(
  "mutation_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    mutationId: uuid("mutation_id").notNull(),
    requestHash: text("request_hash").notNull(),
    operation: text("operation").notNull(),
    result: jsonb("result").$type<MutationReceiptResult>().notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.mutationId],
      name: "mutation_receipts_owner_mutation_pk"
    }),
    index("mutation_receipts_owner_created_idx").on(
      table.ownerId,
      table.createdAt,
      table.mutationId
    ),
    check("mutation_receipts_request_hash_valid", sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "mutation_receipts_operation_not_blank",
      sql`char_length(btrim(${table.operation})) between 1 and 100`
    )
  ]
);

export const taskRecurrenceSeries = pgTable(
  "task_recurrence_series",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    status: text("status").$type<"active" | "paused" | "stopped">().notNull(),
    timezone: text("timezone").notNull(),
    anchorKind: text("anchor_kind").$type<"planned_date" | "due_date">().notNull(),
    rule: jsonb("rule").$type<RecurrenceRule>().notNull(),
    template: jsonb("template").$type<RecurrenceTemplate>().notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_recurrence_series_owner_id_unique").on(table.ownerId, table.id),
    index("task_recurrence_series_owner_status_idx").on(
      table.ownerId,
      table.status,
      table.updatedAt,
      table.id
    ),
    check(
      "task_recurrence_series_status_valid",
      sql`${table.status} in ('active', 'paused', 'stopped')`
    ),
    check(
      "task_recurrence_series_anchor_valid",
      sql`${table.anchorKind} in ('planned_date', 'due_date')`
    ),
    check("task_recurrence_series_version_valid", sql`${table.version} >= 1`),
    check(
      "task_recurrence_series_timezone_not_blank",
      sql`char_length(btrim(${table.timezone})) between 1 and 100`
    )
  ]
);

export const taskRecurrenceOccurrences = pgTable(
  "task_recurrence_occurrences",
  {
    taskId: uuid("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    seriesId: uuid("series_id").notNull(),
    sequence: integer("sequence").notNull(),
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    status: text("status")
      .$type<"active" | "completed" | "skipped" | "trashed" | "detached">()
      .notNull(),
    version: integer("version").notNull().default(1),
    closedAt: timestamp("closed_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    foreignKey({
      columns: [table.ownerId, table.seriesId],
      foreignColumns: [taskRecurrenceSeries.ownerId, taskRecurrenceSeries.id],
      name: "task_recurrence_occurrences_owner_series_fk"
    }).onDelete("cascade"),
    unique("task_recurrence_occurrences_series_sequence_unique").on(
      table.ownerId,
      table.seriesId,
      table.sequence
    ),
    uniqueIndex("task_recurrence_occurrences_one_active_idx")
      .on(table.ownerId, table.seriesId)
      .where(sql`${table.status} = 'active'`),
    index("task_recurrence_occurrences_owner_task_idx").on(table.ownerId, table.taskId),
    index("task_recurrence_occurrences_owner_status_idx").on(
      table.ownerId,
      table.status,
      table.anchorDate,
      table.taskId
    ),
    check("task_recurrence_occurrences_sequence_valid", sql`${table.sequence} >= 1`),
    check("task_recurrence_occurrences_version_valid", sql`${table.version} >= 1`),
    check(
      "task_recurrence_occurrences_status_valid",
      sql`${table.status} in ('active', 'completed', 'skipped', 'trashed', 'detached')`
    ),
    check(
      "task_recurrence_occurrences_closed_valid",
      sql`(${table.status} = 'active' and ${table.closedAt} is null) or (${table.status} <> 'active' and ${table.closedAt} is not null)`
    )
  ]
);

export const taskReminders = pgTable(
  "task_reminders",
  {
    id: uuid("id").primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    scheduleVersion: integer("schedule_version").notNull(),
    localDate: date("local_date", { mode: "string" }).notNull(),
    localTime: time("local_time", { precision: 0 }).notNull(),
    timezone: text("timezone").notNull(),
    scheduleKind: text("schedule_kind").$type<"exact" | "relative_to_due">(),
    dueOffsetMinutes: integer("due_offset_minutes"),
    resolvedAt: timestamp("resolved_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    resolution: text("resolution")
      .$type<"exact" | "first_valid_after_gap" | "earlier_ambiguous">()
      .notNull(),
    status: text("status").$type<"scheduled" | "suspended" | "delivered" | "cancelled">().notNull(),
    deliveryKey: text("delivery_key").notNull(),
    deliveredAt: timestamp("delivered_at", {
      withTimezone: true,
      mode: "date"
    }),
    suspensionReason: text("suspension_reason").$type<"read_only">(),
    cancellationReason: text("cancellation_reason").$type<
      | "expired"
      | "reminder_removed"
      | "reminder_dismissed"
      | "due_removed"
      | "task_completed"
      | "task_trashed"
      | "series_skipped"
      | "series_stopped"
      | "rescheduled"
    >(),
    deliveryClaimedAt: timestamp("delivery_claimed_at", {
      withTimezone: true,
      mode: "date"
    }),
    deliveryClaimToken: uuid("delivery_claim_token"),
    deliveryAttempts: integer("delivery_attempts"),
    nextDeliveryAttemptAt: timestamp("next_delivery_attempt_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_reminders_owner_task_unique").on(table.ownerId, table.taskId),
    unique("task_reminders_owner_delivery_key_unique").on(table.ownerId, table.deliveryKey),
    index("task_reminders_owner_schedule_idx").on(
      table.ownerId,
      table.status,
      table.resolvedAt,
      table.id
    ),
    index("task_reminders_due_schedule_idx").on(table.status, table.resolvedAt, table.id),
    check("task_reminders_version_valid", sql`${table.version} >= 1`),
    check("task_reminders_schedule_version_valid", sql`${table.scheduleVersion} >= 1`),
    check(
      "task_reminders_schedule_kind_valid",
      sql`(${table.scheduleKind} is null and ${table.dueOffsetMinutes} is null) or (${table.scheduleKind} = 'exact' and ${table.dueOffsetMinutes} is null) or (${table.scheduleKind} = 'relative_to_due' and ${table.dueOffsetMinutes} between 0 and 40320)`
    ),
    check(
      "task_reminders_resolution_valid",
      sql`${table.resolution} in ('exact', 'first_valid_after_gap', 'earlier_ambiguous')`
    ),
    check(
      "task_reminders_status_valid",
      sql`${table.status} in ('scheduled', 'suspended', 'delivered', 'cancelled')`
    ),
    check(
      "task_reminders_delivery_state_valid",
      sql`(${table.status} = 'delivered') = (${table.deliveredAt} is not null)`
    ),
    check(
      "task_reminders_suspension_state_valid",
      sql`((${table.status} = 'suspended') = (${table.suspensionReason} is not null)) and (${table.suspensionReason} is null or ${table.suspensionReason} = 'read_only')`
    ),
    check(
      "task_reminders_cancellation_state_valid",
      sql`(${table.status} = 'cancelled') = (${table.cancellationReason} is not null)`
    ),
    check(
      "task_reminders_delivery_key_not_blank",
      sql`char_length(${table.deliveryKey}) between 16 and 256`
    ),
    check(
      "task_reminders_timezone_not_blank",
      sql`char_length(btrim(${table.timezone})) between 1 and 100`
    )
  ]
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    vapidPublicKey: text("vapid_public_key").notNull(),
    expirationTime: timestamp("expiration_time", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("push_subscriptions_endpoint_unique").on(table.endpoint),
    index("push_subscriptions_owner_updated_idx").on(table.ownerId, table.updatedAt, table.id),
    check(
      "push_subscriptions_endpoint_valid",
      sql`char_length(${table.endpoint}) between 20 and 4096`
    ),
    check("push_subscriptions_p256dh_valid", sql`char_length(${table.p256dh}) between 80 and 120`),
    check("push_subscriptions_auth_valid", sql`char_length(${table.auth}) between 16 and 64`),
    check(
      "push_subscriptions_vapid_key_valid",
      sql`char_length(${table.vapidPublicKey}) between 80 and 120`
    )
  ]
);

export const reminderPushDeliveries = pgTable(
  "reminder_push_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    reminderId: uuid("reminder_id")
      .notNull()
      .references(() => taskReminders.id, { onDelete: "cascade" }),
    deliveryKey: text("delivery_key").notNull(),
    subscriptionId: uuid("subscription_id").notNull(),
    attempts: integer("attempts").notNull().default(1),
    acceptedAt: timestamp("accepted_at", {
      withTimezone: true,
      mode: "date"
    }),
    terminalAt: timestamp("terminal_at", {
      withTimezone: true,
      mode: "date"
    }),
    lastAttemptAt: timestamp("last_attempt_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("reminder_push_deliveries_scope_unique").on(
      table.ownerId,
      table.deliveryKey,
      table.subscriptionId
    ),
    index("reminder_push_deliveries_reminder_idx").on(
      table.ownerId,
      table.reminderId,
      table.deliveryKey
    ),
    check("reminder_push_deliveries_attempts_valid", sql`${table.attempts} >= 1`)
  ]
);

export const taskChecklistItems = pgTable(
  "task_checklist_items",
  {
    id: uuid("id").primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    title: text("title").notNull(),
    completed: boolean("completed").notNull().default(false),
    sortKey: integer("sort_key").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("task_checklist_items_owner_task_order_idx").on(
      table.ownerId,
      table.taskId,
      table.sortKey,
      table.id
    ),
    check(
      "task_checklist_items_title_not_blank",
      sql`char_length(btrim(${table.title})) between 1 and 500`
    ),
    check("task_checklist_items_sort_key_valid", sql`${table.sortKey} >= 1`),
    check("task_checklist_items_version_valid", sql`${table.version} >= 1`)
  ]
);

export const taskLabels = pgTable(
  "task_labels",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    listId: uuid("list_id"),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    colorToken: text("color_token").$type<AdvancedLabelColorToken>().notNull().default("stone"),
    archivedAt: timestamp("archived_at", {
      withTimezone: true,
      mode: "date"
    }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_labels_owner_id_unique").on(table.ownerId, table.id),
    unique("task_labels_owner_normalized_name_unique").on(table.ownerId, table.normalizedName),
    index("task_labels_owner_archive_idx").on(
      table.ownerId,
      table.archivedAt,
      table.createdAt,
      table.id
    ),
    check("task_labels_name_not_blank", sql`char_length(btrim(${table.name})) between 1 and 100`),
    check(
      "task_labels_normalized_name_not_blank",
      sql`char_length(${table.normalizedName}) between 1 and 200`
    ),
    check(
      "task_labels_color_token_valid",
      sql`${table.colorToken} in ('stone', 'blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet')`
    ),
    check("task_labels_version_valid", sql`${table.version} >= 1`)
  ]
);

export const taskLabelAssignments = pgTable(
  "task_label_assignments",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    labelId: uuid("label_id").notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.taskId, table.labelId],
      name: "task_label_assignments_owner_task_label_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.labelId],
      foreignColumns: [taskLabels.ownerId, taskLabels.id],
      name: "task_label_assignments_owner_label_fk"
    }).onDelete("cascade"),
    index("task_label_assignments_owner_label_task_idx").on(
      table.ownerId,
      table.labelId,
      table.taskId
    )
  ]
);

export const taskSavedViews = pgTable(
  "task_saved_views",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    definition: jsonb("definition").$type<SavedTaskViewDefinition>().notNull(),
    sortKey: doublePrecision("sort_key").notNull().default(1024),
    archivedAt: timestamp("archived_at", {
      withTimezone: true,
      mode: "date"
    }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_saved_views_owner_id_unique").on(table.ownerId, table.id),
    unique("task_saved_views_owner_normalized_name_unique").on(table.ownerId, table.normalizedName),
    index("task_saved_views_owner_archive_order_idx").on(
      table.ownerId,
      table.archivedAt,
      table.sortKey,
      table.id
    ),
    check(
      "task_saved_views_name_not_blank",
      sql`char_length(btrim(${table.name})) between 1 and 100`
    ),
    check(
      "task_saved_views_normalized_name_not_blank",
      sql`char_length(${table.normalizedName}) between 1 and 200`
    ),
    check("task_saved_views_version_valid", sql`${table.version} >= 1`)
  ]
);

export const advancedMutationReceipts = pgTable(
  "advanced_mutation_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    operation: text("operation").notNull(),
    fingerprint: text("fingerprint").notNull(),
    result: jsonb("result").$type<AdvancedMutationResult>().notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "advanced_mutation_receipts_owner_key_pk"
    }),
    index("advanced_mutation_receipts_owner_created_idx").on(
      table.ownerId,
      table.createdAt,
      table.idempotencyKey
    ),
    check(
      "advanced_mutation_receipts_key_valid",
      sql`char_length(btrim(${table.idempotencyKey})) between 16 and 200`
    ),
    check(
      "advanced_mutation_receipts_operation_valid",
      sql`char_length(btrim(${table.operation})) between 3 and 100`
    ),
    check(
      "advanced_mutation_receipts_fingerprint_valid",
      sql`char_length(${table.fingerprint}) between 16 and 256 and ${table.fingerprint} ~ '^[A-Za-z0-9_-]+$'`
    )
  ]
);

export const taskImportBatches = pgTable(
  "task_import_batches",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    source: text("source").$type<"generic_csv" | "uredan_csv" | "todoist_csv">().notNull(),
    sourceFingerprint: text("source_fingerprint").notNull(),
    mappingVersion: text("mapping_version").notNull(),
    timezone: text("timezone").notNull(),
    previewVersion: integer("preview_version").notNull(),
    previewFingerprint: text("preview_fingerprint").notNull(),
    taskCount: integer("task_count").notNull(),
    blockingErrorCount: integer("blocking_error_count").notNull(),
    status: text("status")
      .$type<
        "preview_ready" | "committing" | "committed" | "cancelled" | "rolling_back" | "rolled_back"
      >()
      .notNull(),
    version: integer("version").notNull().default(1),
    commitIdempotencyKey: text("commit_idempotency_key"),
    commitFingerprint: text("commit_fingerprint"),
    rollbackIdempotencyKey: text("rollback_idempotency_key"),
    rollbackFingerprint: text("rollback_fingerprint"),
    committedAt: timestamp("committed_at", {
      withTimezone: true,
      mode: "date"
    }),
    cancelledAt: timestamp("cancelled_at", {
      withTimezone: true,
      mode: "date"
    }),
    rolledBackAt: timestamp("rolled_back_at", {
      withTimezone: true,
      mode: "date"
    }),
    stagingPurgedAt: timestamp("staging_purged_at", {
      withTimezone: true,
      mode: "date"
    }),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    unique("task_import_batches_owner_id_unique").on(table.ownerId, table.id),
    unique("task_import_batches_owner_source_fingerprint_unique").on(
      table.ownerId,
      table.source,
      table.sourceFingerprint,
      table.mappingVersion
    ),
    index("task_import_batches_owner_status_idx").on(
      table.ownerId,
      table.status,
      table.updatedAt,
      table.id
    ),
    index("task_import_batches_owner_expiry_idx").on(table.ownerId, table.expiresAt, table.id),
    check(
      "task_import_batches_source_valid",
      sql`${table.source} in ('generic_csv', 'uredan_csv', 'todoist_csv')`
    ),
    check(
      "task_import_batches_status_valid",
      sql`${table.status} in ('preview_ready', 'committing', 'committed', 'cancelled', 'rolling_back', 'rolled_back')`
    ),
    check("task_import_batches_version_valid", sql`${table.version} >= 1`),
    check("task_import_batches_preview_version_valid", sql`${table.previewVersion} >= 1`),
    check(
      "task_import_batches_counts_valid",
      sql`${table.taskCount} between 0 and 5000 and ${table.blockingErrorCount} between 0 and 5000`
    ),
    check(
      "task_import_batches_commit_attempt_valid",
      sql`(${table.commitIdempotencyKey} is null) = (${table.commitFingerprint} is null)`
    ),
    check(
      "task_import_batches_rollback_attempt_valid",
      sql`(${table.rollbackIdempotencyKey} is null) = (${table.rollbackFingerprint} is null)`
    ),
    check("task_import_batches_expiry_valid", sql`${table.expiresAt} > ${table.createdAt}`)
  ]
);

export const taskImportRows = pgTable(
  "task_import_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    batchId: uuid("batch_id").notNull(),
    sourceRow: integer("source_row").notNull(),
    sourceId: text("source_id"),
    status: text("status").$type<"valid" | "invalid">().notNull(),
    payload: jsonb("payload").$type<unknown>().notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    foreignKey({
      columns: [table.ownerId, table.batchId],
      foreignColumns: [taskImportBatches.ownerId, taskImportBatches.id],
      name: "task_import_rows_owner_batch_fk"
    }).onDelete("cascade"),
    unique("task_import_rows_owner_batch_row_unique").on(
      table.ownerId,
      table.batchId,
      table.sourceRow
    ),
    uniqueIndex("task_import_rows_owner_batch_source_id_unique")
      .on(table.ownerId, table.batchId, table.sourceId)
      .where(sql`${table.sourceId} is not null`),
    index("task_import_rows_owner_batch_status_idx").on(
      table.ownerId,
      table.batchId,
      table.status,
      table.sourceRow
    ),
    check("task_import_rows_source_row_valid", sql`${table.sourceRow} >= 1`),
    check("task_import_rows_status_valid", sql`${table.status} in ('valid', 'invalid')`),
    check("task_import_rows_version_valid", sql`${table.version} >= 1`)
  ]
);

export const taskImportTasks = pgTable(
  "task_import_tasks",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    batchId: uuid("batch_id").notNull(),
    // Immutable import provenance must outlive a hard-deleted task so rollback
    // can report the authoritative `missing` disposition.
    taskId: uuid("task_id").notNull(),
    sourceRow: integer("source_row").notNull(),
    initialVersion: integer("initial_version").notNull(),
    rollbackDisposition: text("rollback_disposition")
      .$type<"pending" | "trashed" | "edited_exception" | "missing">()
      .notNull()
      .default("pending"),
    rollbackTaskVersion: integer("rollback_task_version"),
    rolledBackAt: timestamp("rolled_back_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.batchId, table.taskId],
      name: "task_import_tasks_owner_batch_task_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.batchId],
      foreignColumns: [taskImportBatches.ownerId, taskImportBatches.id],
      name: "task_import_tasks_owner_batch_fk"
    }).onDelete("cascade"),
    unique("task_import_tasks_owner_batch_row_unique").on(
      table.ownerId,
      table.batchId,
      table.sourceRow
    ),
    index("task_import_tasks_owner_task_idx").on(table.ownerId, table.taskId),
    check("task_import_tasks_source_row_valid", sql`${table.sourceRow} >= 1`),
    check("task_import_tasks_initial_version_valid", sql`${table.initialVersion} >= 1`),
    check(
      "task_import_tasks_rollback_disposition_valid",
      sql`${table.rollbackDisposition} in ('pending', 'trashed', 'edited_exception', 'missing')`
    )
  ]
);

export const taskImportCreatedEntities = pgTable(
  "task_import_created_entities",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    batchId: uuid("batch_id").notNull(),
    entityKind: text("entity_kind").$type<"list" | "label">().notNull(),
    entityId: uuid("entity_id").notNull(),
    rollbackDisposition: text("rollback_disposition")
      .$type<"pending" | "archived" | "retained_in_use" | "missing">()
      .notNull()
      .default("pending"),
    rolledBackAt: timestamp("rolled_back_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.batchId, table.entityKind, table.entityId],
      name: "task_import_created_entities_owner_batch_entity_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.batchId],
      foreignColumns: [taskImportBatches.ownerId, taskImportBatches.id],
      name: "task_import_created_entities_owner_batch_fk"
    }).onDelete("cascade"),
    index("task_import_created_entities_owner_entity_idx").on(
      table.ownerId,
      table.entityKind,
      table.entityId
    ),
    check("task_import_created_entities_kind_valid", sql`${table.entityKind} in ('list', 'label')`),
    check(
      "task_import_created_entities_rollback_disposition_valid",
      sql`${table.rollbackDisposition} in ('pending', 'archived', 'retained_in_use', 'missing')`
    )
  ]
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    ownerId: uuid("owner_id")
      .primaryKey()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    plan: subscriptionPlan("plan"),
    providerStatus: text("provider_status").notNull().default("none"),
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
      mode: "date"
    }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    pastDueSince: timestamp("past_due_since", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("subscriptions_stripe_customer_idx").on(table.stripeCustomerId),
    uniqueIndex("subscriptions_stripe_subscription_idx").on(table.stripeSubscriptionId)
  ]
);

export const billingEvents = pgTable(
  "billing_events",
  {
    eventId: text("event_id").primaryKey(),
    eventType: text("event_type").notNull(),
    state: billingEventState("state").notNull().default("pending"),
    occurredAt: timestamp("occurred_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    processedAt: timestamp("processed_at", {
      withTimezone: true,
      mode: "date"
    }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [index("billing_events_state_idx").on(table.state, table.createdAt)]
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    scope: text("scope").notNull(),
    keyHash: text("key_hash").notNull(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    requestCount: integer("request_count").notNull().default(1),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.scope, table.keyHash],
      name: "rate_limits_scope_key_hash_pk"
    }),
    index("rate_limits_expires_at_idx").on(table.expiresAt),
    check("rate_limits_scope_not_blank", sql`char_length(btrim(${table.scope})) between 1 and 100`),
    check("rate_limits_key_hash_valid", sql`char_length(${table.keyHash}) = 64`),
    check("rate_limits_request_count_valid", sql`${table.requestCount} >= 1`),
    check("rate_limits_window_valid", sql`${table.expiresAt} > ${table.windowStartedAt}`)
  ]
);

export const mcpOAuthGrants = pgTable(
  "mcp_oauth_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    tokenSubjectHash: text("token_subject_hash").notNull(),
    clientId: text("client_id").notNull(),
    sessionIdHash: text("session_id_hash").notNull(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    connectedAt: timestamp("connected_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", {
      withTimezone: true,
      mode: "date"
    }),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("mcp_oauth_grants_owner_session_idx").on(table.ownerId, table.sessionIdHash),
    index("mcp_oauth_grants_owner_revoked_connected_idx").on(
      table.ownerId,
      table.revokedAt,
      table.connectedAt
    ),
    check("mcp_oauth_grants_subject_hash_valid", sql`${table.tokenSubjectHash} ~ '^[a-f0-9]{64}$'`),
    check(
      "mcp_oauth_grants_client_id_valid",
      sql`char_length(btrim(${table.clientId})) between 1 and 512`
    ),
    check("mcp_oauth_grants_session_hash_valid", sql`${table.sessionIdHash} ~ '^[a-f0-9]{64}$'`),
    check("mcp_oauth_grants_scopes_valid", sql`cardinality(${table.scopes}) <= 32`),
    check("mcp_oauth_grants_last_used_valid", sql`${table.lastUsedAt} >= ${table.connectedAt}`),
    check(
      "mcp_oauth_grants_revoked_at_valid",
      sql`${table.revokedAt} is null or ${table.revokedAt} >= ${table.connectedAt}`
    )
  ]
);

export const mcpAuditEvents = pgTable(
  "mcp_audit_events",
  {
    requestId: uuid("request_id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    clientIdHash: text("client_id_hash").notNull(),
    tool: text("tool").notNull(),
    category: text("category").$type<"read" | "write" | "delete">().notNull(),
    outcome: text("outcome")
      .$type<"started" | "succeeded" | "denied" | "failed">()
      .notNull()
      .default("started"),
    reason: text("reason"),
    startedAt: timestamp("started_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "date"
    }),
    durationMs: integer("duration_ms")
  },
  (table) => [
    index("mcp_audit_events_owner_started_idx").on(table.ownerId, table.startedAt),
    index("mcp_audit_events_outcome_started_idx").on(table.outcome, table.startedAt),
    check("mcp_audit_events_client_hash_valid", sql`${table.clientIdHash} ~ '^[a-f0-9]{64}$'`),
    check("mcp_audit_events_tool_valid", sql`${table.tool} ~ '^[a-z][a-z0-9_.-]{0,99}$'`),
    check("mcp_audit_events_category_valid", sql`${table.category} in ('read', 'write', 'delete')`),
    check(
      "mcp_audit_events_outcome_valid",
      sql`${table.outcome} in ('started', 'succeeded', 'denied', 'failed')`
    ),
    check(
      "mcp_audit_events_reason_valid",
      sql`${table.reason} is null or ${table.reason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "mcp_audit_events_terminal_valid",
      sql`(
        ${table.outcome} = 'started'
        and ${table.reason} is null
        and ${table.finishedAt} is null
        and ${table.durationMs} is null
      ) or (
        ${table.outcome} = 'succeeded'
        and ${table.reason} is null
        and ${table.finishedAt} is not null
        and ${table.durationMs} is not null
      ) or (
        ${table.outcome} in ('denied', 'failed')
        and ${table.reason} is not null
        and ${table.finishedAt} is not null
        and ${table.durationMs} is not null
      )`
    ),
    check(
      "mcp_audit_events_duration_valid",
      sql`${table.durationMs} is null or ${table.durationMs} >= 0`
    ),
    check(
      "mcp_audit_events_finished_at_valid",
      sql`${table.finishedAt} is null or ${table.finishedAt} >= ${table.startedAt}`
    )
  ]
);

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;
type TaskRow = typeof tasks.$inferSelect;
export type Task = Omit<TaskRow, "version"> & {
  version?: TaskRow["version"];
};
export type NewTask = typeof tasks.$inferInsert;
export type TaskAttachment = typeof taskAttachments.$inferSelect;
export type NewTaskAttachment = typeof taskAttachments.$inferInsert;
export type TaskAttachmentCleanup = typeof taskAttachmentCleanup.$inferSelect;
export type SyncMutationReceipt = typeof syncMutationReceipts.$inferSelect;
export type NewSyncMutationReceipt = typeof syncMutationReceipts.$inferInsert;
export type TaskChange = typeof taskChanges.$inferSelect;
export type NewTaskChange = typeof taskChanges.$inferInsert;
export type TaskList = typeof taskLists.$inferSelect;
export type NewTaskList = typeof taskLists.$inferInsert;
export type TaskOrganization = typeof taskOrganization.$inferSelect;
export type TaskDue = typeof taskDue.$inferSelect;
export type TaskTrash = typeof taskTrash.$inferSelect;
export type MutationReceipt = typeof mutationReceipts.$inferSelect;
export type TaskRecurrenceSeries = typeof taskRecurrenceSeries.$inferSelect;
export type TaskRecurrenceOccurrence = typeof taskRecurrenceOccurrences.$inferSelect;
export type TaskReminder = typeof taskReminders.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type ReminderPushDelivery = typeof reminderPushDeliveries.$inferSelect;
export type TaskChecklistItem = typeof taskChecklistItems.$inferSelect;
export type TaskLabel = typeof taskLabels.$inferSelect;
export type TaskLabelAssignment = typeof taskLabelAssignments.$inferSelect;
export type TaskSavedView = typeof taskSavedViews.$inferSelect;
export type AdvancedMutationReceipt = typeof advancedMutationReceipts.$inferSelect;
export type TaskImportBatch = typeof taskImportBatches.$inferSelect;
export type TaskImportRow = typeof taskImportRows.$inferSelect;
export type TaskImportTask = typeof taskImportTasks.$inferSelect;
export type TaskImportCreatedEntity = typeof taskImportCreatedEntities.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type BillingEvent = typeof billingEvents.$inferSelect;
export type RateLimit = typeof rateLimits.$inferSelect;
export type McpOAuthGrant = typeof mcpOAuthGrants.$inferSelect;
export type NewMcpOAuthGrant = typeof mcpOAuthGrants.$inferInsert;
export type McpAuditEvent = typeof mcpAuditEvents.$inferSelect;
export type NewMcpAuditEvent = typeof mcpAuditEvents.$inferInsert;
