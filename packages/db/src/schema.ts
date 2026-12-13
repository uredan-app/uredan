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
    dailyCapacityMinutes: integer("daily_capacity_minutes"),
    automaticDurationEnabled: boolean("automatic_duration_enabled"),
    plannerQuickLinks: jsonb("planner_quick_links").$type<unknown>(),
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

export const dailyPlanningSessions = pgTable(
  "daily_planning_sessions",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    localDate: date("local_date", { mode: "string" }).notNull(),
    currentStep: text("current_step")
      .$type<"review" | "choose" | "estimate" | "balance" | "order">()
      .notNull()
      .default("review"),
    completedAt: timestamp("completed_at", {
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
    primaryKey({
      columns: [table.ownerId, table.localDate],
      name: "daily_planning_sessions_owner_date_pk"
    }),
    check(
      "daily_planning_sessions_step_valid",
      sql`${table.currentStep} in ('review', 'choose', 'estimate', 'balance', 'order')`
    ),
    check("daily_planning_sessions_version_valid", sql`${table.version} >= 1`),
    check(
      "daily_planning_sessions_completion_valid",
      sql`${table.completedAt} is null or ${table.completedAt} >= ${table.createdAt}`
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
    originKind: text("origin_kind").$type<"google_calendar">(),
    originUrl: text("origin_url"),
    originEventId: uuid("origin_event_id"),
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

export const taskWorkSessions = pgTable(
  "task_work_sessions",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    oauthClientId: text("oauth_client_id"),
    provider: text("provider").notNull(),
    clientName: text("client_name").notNull(),
    role: text("role").$type<"worker" | "reviewer" | "verifier">().notNull(),
    status: text("status")
      .$type<"working" | "waiting" | "completed" | "failed" | "cancelled">()
      .notNull(),
    referenceId: text("reference_id"),
    referenceUrl: text("reference_url"),
    version: integer("version").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" })
  },
  (table) => [
    index("task_work_sessions_owner_task_status_idx").on(
      table.ownerId,
      table.taskId,
      table.status,
      table.startedAt
    ),
    index("task_work_sessions_owner_client_idx").on(table.ownerId, table.oauthClientId),
    check("task_work_sessions_provider_valid", sql`${table.provider} ~ '^[a-z][a-z0-9-]{0,49}$'`),
    check(
      "task_work_sessions_client_name_valid",
      sql`char_length(btrim(${table.clientName})) between 1 and 80`
    ),
    check(
      "task_work_sessions_oauth_client_valid",
      sql`${table.oauthClientId} is null or char_length(${table.oauthClientId}) between 1 and 512`
    ),
    check(
      "task_work_sessions_role_valid",
      sql`${table.role} in ('worker', 'reviewer', 'verifier')`
    ),
    check(
      "task_work_sessions_status_valid",
      sql`${table.status} in ('working', 'waiting', 'completed', 'failed', 'cancelled')`
    ),
    check(
      "task_work_sessions_reference_id_valid",
      sql`${table.referenceId} is null or char_length(btrim(${table.referenceId})) between 1 and 500`
    ),
    check(
      "task_work_sessions_reference_url_valid",
      sql`${table.referenceUrl} is null or (char_length(${table.referenceUrl}) <= 2048 and (${table.referenceUrl} like 'https://%' or ${table.referenceUrl} like 'codex:%'))`
    ),
    check("task_work_sessions_version_valid", sql`${table.version} >= 1`),
    check(
      "task_work_sessions_finished_state_valid",
      sql`(${table.status} in ('completed', 'failed', 'cancelled')) = (${table.finishedAt} is not null)`
    )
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

/**
 * Upload tokens issued per attachment (ADR 0056, "Retry"). Each token uploads a new object under
 * `task-attachments/{owner}/{task}/{attachment}/`, and an add records one, so the daily sweep lists
 * the prefix of an attachment issued more than one token and deletes the others. Like the cleanup
 * queue it has no owner foreign key: after account deletion, the sweep still finds the prefix.
 */
export const taskAttachmentUploads = pgTable(
  "task_attachment_uploads",
  {
    ownerId: uuid("owner_id").notNull(),
    taskId: uuid("task_id").notNull(),
    attachmentId: uuid("attachment_id").notNull(),
    issuedCount: integer("issued_count").notNull().default(1),
    firstIssuedAt: timestamp("first_issued_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),
    lastIssuedAt: timestamp("last_issued_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      name: "task_attachment_uploads_pk",
      columns: [table.ownerId, table.taskId, table.attachmentId]
    }),
    index("task_attachment_uploads_last_issued_idx").on(table.lastIssuedAt),
    check("task_attachment_uploads_issued_count_valid", sql`${table.issuedCount} >= 1`)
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
    /**
     * SHA-256 of the client-sent mutation with sorted keys, computed before
     * schema defaults. Null on receipts written before canonical hashing.
     */
    canonicalRequestHash: text("canonical_request_hash"),
    /**
     * Entity kind of an entity-addressed mutation (ADR 0055), whose entity ID
     * is stored in `taskId`. Null means a task mutation. The application
     * validates the token; there is deliberately no CHECK, so a later kind
     * needs no constraint change.
     */
    entityKind: text("entity_kind"),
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

/**
 * Change log for owner-scoped entities other than tasks (ADR 0055): Lists,
 * labels, saved views, planner preferences, and trashed tasks. It shares one
 * owner revision sequence with `task_changes`, allocated under the same owner
 * advisory lock, so a transaction that touches tasks and entities writes all
 * of its rows at one revision. A separate table keeps deployed task
 * reconciliation from reading an entity `upsert` as a task tombstone.
 * `entity_kind` has no CHECK: the application validates it, so a later kind
 * needs no constraint change.
 */
export const ownerEntityChanges = pgTable(
  "owner_entity_changes",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    revision: bigint("revision", { mode: "bigint" }).notNull(),
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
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
      columns: [table.ownerId, table.revision, table.entityKind, table.entityId],
      name: "owner_entity_changes_owner_revision_pk"
    }),
    index("owner_entity_changes_owner_entity_revision_idx").on(
      table.ownerId,
      table.entityKind,
      table.entityId,
      table.revision
    ),
    check("owner_entity_changes_revision_valid", sql`${table.revision} > 0`),
    check("owner_entity_changes_kind_valid", sql`${table.changeKind} in ('upsert', 'delete')`)
  ]
);

/**
 * Per-owner sync retention state (ADR 0010, 2026-11-08 amendment). A pull
 * whose cursor is above zero but below `changeHorizonRevision` receives a
 * typed cursor reset, because superseded change rows below it may be pruned.
 * The pending checkpoint records the owner head at one instant; once it is
 * older than the retention window it becomes the next horizon.
 */
export const taskSyncRetention = pgTable(
  "task_sync_retention",
  {
    ownerId: uuid("owner_id")
      .primaryKey()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    changeHorizonRevision: bigint("change_horizon_revision", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    checkpointRevision: bigint("checkpoint_revision", { mode: "bigint" }),
    checkpointAt: timestamp("checkpoint_at", { withTimezone: true, mode: "date" }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    changesPrunedAt: timestamp("changes_pruned_at", { withTimezone: true, mode: "date" }),
    receiptsPrunedAt: timestamp("receipts_pruned_at", { withTimezone: true, mode: "date" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    index("task_sync_retention_next_run_idx").on(table.nextRunAt, table.ownerId),
    check("task_sync_retention_horizon_valid", sql`${table.changeHorizonRevision} >= 0`),
    check(
      "task_sync_retention_checkpoint_valid",
      sql`(${table.checkpointRevision} is null) = (${table.checkpointAt} is null) and (${table.checkpointRevision} is null or ${table.checkpointRevision} >= 0)`
    )
  ]
);

/**
 * Highest client sequence whose receipt was pruned, per owner and sync client.
 * A mutation without a receipt at or below this sequence was already settled
 * once, so the server answers `rejected/invalid` instead of applying it again,
 * unless its sequence is in `unreceivedSequences`: sequences at or below the
 * horizon that never had a receipt when it advanced (a discarded local capture
 * or a change set aside before upload). That list keeps the newest 512.
 */
export const syncClientReceiptHorizons = pgTable(
  "sync_client_receipt_horizons",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull(),
    prunedThroughSequence: bigint("pruned_through_sequence", { mode: "bigint" }).notNull(),
    unreceivedSequences: bigint("unreceived_sequences", { mode: "bigint" }).array(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.clientId],
      name: "sync_client_receipt_horizons_owner_client_pk"
    }),
    check("sync_client_receipt_horizons_sequence_valid", sql`${table.prunedThroughSequence} >= 0`)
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
    colorToken: text("color_token").$type<AdvancedLabelColorToken>(),
    parentListId: uuid("parent_list_id"),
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

export const taskListCustomIcons = pgTable(
  "task_list_custom_icons",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    listId: uuid("list_id").notNull(),
    contentType: text("content_type").notNull(),
    contentBase64: text("content_base64").notNull(),
    byteSize: integer("byte_size").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.listId],
      name: "task_list_custom_icons_owner_list_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.listId],
      foreignColumns: [taskLists.ownerId, taskLists.id],
      name: "task_list_custom_icons_owner_list_fk"
    }).onDelete("cascade"),
    check(
      "task_list_custom_icons_content_type_valid",
      sql`${table.contentType} in ('image/png', 'image/jpeg', 'image/webp')`
    ),
    check("task_list_custom_icons_byte_size_valid", sql`${table.byteSize} between 1 and 131072`)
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

export const taskStatusCatalogs = pgTable(
  "task_status_catalogs",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    listId: uuid("list_id"),
    inherited: boolean("inherited").notNull().default(false),
    enabled: boolean("enabled"),
    assignByDefault: boolean("assign_by_default"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("task_status_catalogs_owner_id_id_unique").on(table.ownerId, table.id),
    uniqueIndex("task_status_catalogs_owner_global_unique")
      .on(table.ownerId)
      .where(sql`${table.listId} is null`),
    uniqueIndex("task_status_catalogs_owner_list_unique")
      .on(table.ownerId, table.listId)
      .where(sql`${table.listId} is not null`),
    foreignKey({
      columns: [table.ownerId, table.listId],
      foreignColumns: [taskLists.ownerId, taskLists.id],
      name: "task_status_catalogs_owner_list_fk"
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    check("task_status_catalogs_version_valid", sql`${table.version} >= 1`),
    check(
      "task_status_catalogs_global_not_inherited",
      sql`${table.listId} is not null or ${table.inherited} = false`
    )
  ]
);

export const taskStatusDefinitions = pgTable(
  "task_status_definitions",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    catalogId: uuid("catalog_id").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    colorToken: text("color_token").$type<AdvancedLabelColorToken>().notNull(),
    category: text("category").$type<"not_started" | "in_progress" | "complete">().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("task_status_definitions_owner_id_id_unique").on(table.ownerId, table.id),
    unique("task_status_definitions_catalog_name_unique").on(table.catalogId, table.normalizedName),
    unique("task_status_definitions_catalog_position_unique").on(table.catalogId, table.position),
    foreignKey({
      columns: [table.ownerId, table.catalogId],
      foreignColumns: [taskStatusCatalogs.ownerId, taskStatusCatalogs.id],
      name: "task_status_definitions_owner_catalog_fk"
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    check(
      "task_status_definitions_name_not_blank",
      sql`char_length(btrim(${table.name})) between 1 and 100`
    ),
    check(
      "task_status_definitions_color_valid",
      sql`${table.colorToken} in ('stone', 'blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet')`
    ),
    check(
      "task_status_definitions_category_valid",
      sql`${table.category} in ('not_started', 'in_progress', 'complete')`
    ),
    check("task_status_definitions_position_valid", sql`${table.position} between 0 and 19`)
  ]
);

export const taskStatusSelections = pgTable(
  "task_status_selections",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    catalogId: uuid("catalog_id").notNull(),
    statusId: uuid("status_id").notNull(),
    lastNonCompleteStatusId: uuid("last_non_complete_status_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.taskId, table.catalogId],
      name: "task_status_selections_owner_task_catalog_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.catalogId],
      foreignColumns: [taskStatusCatalogs.ownerId, taskStatusCatalogs.id],
      name: "task_status_selections_owner_catalog_fk"
    })
      .onUpdate("cascade")
      .onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.statusId],
      foreignColumns: [taskStatusDefinitions.ownerId, taskStatusDefinitions.id],
      name: "task_status_selections_owner_status_fk"
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    foreignKey({
      columns: [table.ownerId, table.lastNonCompleteStatusId],
      foreignColumns: [taskStatusDefinitions.ownerId, taskStatusDefinitions.id],
      name: "task_status_selections_owner_last_non_complete_status_fk"
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    index("task_status_selections_owner_status_idx").on(table.ownerId, table.statusId)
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

export const taskRecurrenceExceptions = pgTable(
  "task_recurrence_exceptions",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    seriesId: uuid("series_id").notNull(),
    exceptionDate: date("exception_date", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.seriesId, table.exceptionDate],
      name: "task_recurrence_exceptions_owner_series_date_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.seriesId],
      foreignColumns: [taskRecurrenceSeries.ownerId, taskRecurrenceSeries.id],
      name: "task_recurrence_exceptions_owner_series_fk"
    }).onDelete("cascade"),
    index("task_recurrence_exceptions_owner_date_idx").on(
      table.ownerId,
      table.exceptionDate,
      table.seriesId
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
    plannedStartOffsetMinutes: integer("planned_start_offset_minutes"),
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
      | "planned_time_removed"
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
    linkedTaskId: uuid("linked_task_id"),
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
    icon: text("icon"),
    sortKey: integer("sort_key"),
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

export const taskLabelCustomIcons = pgTable(
  "task_label_custom_icons",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    labelId: uuid("label_id").notNull(),
    contentType: text("content_type").notNull(),
    contentBase64: text("content_base64").notNull(),
    byteSize: integer("byte_size").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.labelId],
      name: "task_label_custom_icons_owner_label_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.labelId],
      foreignColumns: [taskLabels.ownerId, taskLabels.id],
      name: "task_label_custom_icons_owner_label_fk"
    }).onDelete("cascade"),
    check(
      "task_label_custom_icons_content_type_valid",
      sql`${table.contentType} in ('image/png', 'image/jpeg', 'image/webp')`
    ),
    check("task_label_custom_icons_byte_size_valid", sql`${table.byteSize} between 1 and 131072`)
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

export const integrationProviderSubjects = pgTable(
  "integration_provider_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerInstance: text("provider_instance").notNull(),
    providerSubjectHash: text("provider_subject_hash").notNull(),
    providerSubjectKeyVersion: text("provider_subject_key_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_provider_subjects_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_provider_subjects_identity_unique").on(
      table.provider,
      table.providerInstance,
      table.providerSubjectHash
    ),
    index("integration_provider_subjects_owner_provider_idx").on(
      table.ownerId,
      table.provider,
      table.providerInstance,
      table.createdAt,
      table.id
    ),
    check(
      "integration_provider_subjects_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "integration_provider_subjects_instance_valid",
      sql`char_length(btrim(${table.providerInstance})) between 1 and 512`
    ),
    check(
      "integration_provider_subjects_subject_hash_valid",
      sql`${table.providerSubjectHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "integration_provider_subjects_key_version_valid",
      sql`${table.providerSubjectKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    )
  ]
);

export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    providerAccountHash: text("provider_account_hash").notNull(),
    providerAccountKeyVersion: text("provider_account_key_version").notNull(),
    grantRevision: integer("grant_revision").notNull().default(1),
    accountLabel: text("account_label").notNull(),
    grantedScopes: text("granted_scopes").array().notNull(),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretNonce: text("secret_nonce").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    secretKeyVersion: text("secret_key_version").notNull(),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    health: text("health")
      .$type<"healthy" | "degraded" | "reauthorization_required" | "revoked">()
      .notNull()
      .default("healthy"),
    state: text("state").$type<
      | "connecting"
      | "syncing"
      | "stale"
      | "paused"
      | "needs_attention"
      | "permission_required"
      | "disconnected"
    >(),
    statusReason: text("status_reason"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    retryNotBefore: timestamp("retry_not_before", { withTimezone: true, mode: "date" }),
    connectedAt: timestamp("connected_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_connections_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_connections_owner_id_subject_unique").on(
      table.ownerId,
      table.id,
      table.providerSubjectId
    ),
    unique("integration_connections_provider_subject_unique").on(table.providerSubjectId),
    foreignKey({
      columns: [table.ownerId, table.providerSubjectId],
      foreignColumns: [integrationProviderSubjects.ownerId, integrationProviderSubjects.id],
      name: "integration_connections_owner_subject_fk"
    }),
    index("integration_connections_owner_health_idx").on(
      table.ownerId,
      table.health,
      table.connectedAt,
      table.id
    ),
    index("integration_connections_secret_key_rotation_idx").on(
      table.secretKeyVersion,
      table.ownerId,
      table.id
    ),
    index("integration_connections_retry_idx").on(
      table.retryNotBefore,
      table.health,
      table.ownerId,
      table.id
    ),
    check(
      "integration_connections_account_hash_valid",
      sql`${table.providerAccountHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "integration_connections_key_versions_valid",
      sql`${table.providerAccountKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and ${table.secretKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check("integration_connections_grant_revision_valid", sql`${table.grantRevision} >= 1`),
    check(
      "integration_connections_account_label_valid",
      sql`char_length(btrim(${table.accountLabel})) between 1 and 100`
    ),
    check(
      "integration_connections_scopes_valid",
      sql`cardinality(${table.grantedScopes}) between 1 and 50 and array_position(${table.grantedScopes}, null) is null`
    ),
    check(
      "integration_connections_secret_valid",
      sql`char_length(${table.secretCiphertext}) between 16 and 32768 and ${table.secretCiphertext} ~ '^[A-Za-z0-9_-]+$' and ${table.secretNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.secretAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$'`
    ),
    check(
      "integration_connections_health_valid",
      sql`${table.health} in ('healthy', 'degraded', 'reauthorization_required', 'revoked')`
    ),
    check(
      "integration_connections_state_valid",
      sql`${table.state} is null or ${table.state} in ('connecting', 'syncing', 'stale', 'paused', 'needs_attention', 'permission_required', 'disconnected')`
    ),
    check(
      "integration_connections_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "integration_connections_failure_count_valid",
      sql`${table.consecutiveFailures} between 0 and 1000`
    )
  ]
);

export const externalDraftCommands = pgTable(
  "external_draft_commands",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    provider: text("provider").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    connectionGrantRevision: integer("connection_grant_revision").notNull(),
    taskId: uuid("task_id").notNull(),
    taskVersion: integer("task_version").notNull(),
    previewRevision: integer("preview_revision").notNull(),
    previewDigest: text("preview_digest").notNull(),
    contentDigest: text("content_digest").notNull(),
    requestDigest: text("request_digest").notNull(),
    state: text("state")
      .$type<
        "retryable_before_dispatch" | "dispatching" | "creation_uncertain" | "provider_acknowledged"
      >()
      .notNull()
      .default("retryable_before_dispatch"),
    commandCiphertext: text("command_ciphertext").notNull(),
    commandNonce: text("command_nonce").notNull(),
    commandAuthTag: text("command_auth_tag").notNull(),
    commandKeyVersion: text("command_key_version").notNull(),
    payloadExpiresAt: timestamp("payload_expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    dispatchStartedAt: timestamp("dispatch_started_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "external_draft_commands_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.providerSubjectId],
      foreignColumns: [
        integrationConnections.ownerId,
        integrationConnections.id,
        integrationConnections.providerSubjectId
      ],
      name: "external_draft_commands_connection_subject_fk"
    }).onDelete("restrict"),
    index("external_draft_commands_owner_task_idx").on(
      table.ownerId,
      table.taskId,
      table.createdAt,
      table.idempotencyKey
    ),
    index("external_draft_commands_payload_expiry_idx").on(
      table.payloadExpiresAt,
      table.state,
      table.ownerId,
      table.idempotencyKey
    ),
    check(
      "external_draft_commands_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "external_draft_commands_versions_valid",
      sql`${table.connectionGrantRevision} >= 1 and ${table.taskVersion} >= 0 and ${table.previewRevision} >= 1`
    ),
    check(
      "external_draft_commands_digests_valid",
      sql`${table.previewDigest} ~ '^[a-f0-9]{64}$' and ${table.contentDigest} ~ '^[a-f0-9]{64}$' and ${table.requestDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "external_draft_commands_state_valid",
      sql`${table.state} in ('retryable_before_dispatch', 'dispatching', 'creation_uncertain', 'provider_acknowledged')`
    ),
    check(
      "external_draft_commands_dispatch_valid",
      sql`(${table.state} = 'retryable_before_dispatch' and ${table.dispatchStartedAt} is null) or (${table.state} in ('dispatching', 'creation_uncertain', 'provider_acknowledged') and ${table.dispatchStartedAt} is not null)`
    ),
    check(
      "external_draft_commands_envelope_valid",
      sql`char_length(${table.commandCiphertext}) between 16 and 1398102 and ${table.commandCiphertext} ~ '^[A-Za-z0-9_-]+$' and ${table.commandNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.commandAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.commandKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "external_draft_commands_timestamps_valid",
      sql`${table.payloadExpiresAt} > ${table.createdAt} and ${table.updatedAt} >= ${table.createdAt} and (${table.dispatchStartedAt} is null or ${table.dispatchStartedAt} >= ${table.createdAt})`
    )
  ]
);

export const externalDraftReceipts = pgTable(
  "external_draft_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    provider: text("provider").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    connectionGrantRevision: integer("connection_grant_revision").notNull(),
    taskId: uuid("task_id").notNull(),
    taskVersion: integer("task_version").notNull(),
    previewRevision: integer("preview_revision").notNull(),
    previewDigest: text("preview_digest").notNull(),
    contentDigest: text("content_digest").notNull(),
    requestDigest: text("request_digest").notNull(),
    status: text("status").$type<"creation_uncertain" | "provider_acknowledged">().notNull(),
    providerDraftId: text("provider_draft_id"),
    providerDraftUrl: text("provider_draft_url"),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "external_draft_receipts_pk"
    }),
    index("external_draft_receipts_owner_task_idx").on(
      table.ownerId,
      table.taskId,
      table.recordedAt,
      table.idempotencyKey
    ),
    check(
      "external_draft_receipts_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "external_draft_receipts_versions_valid",
      sql`${table.connectionGrantRevision} >= 1 and ${table.taskVersion} >= 0 and ${table.previewRevision} >= 1`
    ),
    check(
      "external_draft_receipts_digests_valid",
      sql`${table.previewDigest} ~ '^[a-f0-9]{64}$' and ${table.contentDigest} ~ '^[a-f0-9]{64}$' and ${table.requestDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "external_draft_receipts_result_valid",
      sql`(${table.status} = 'creation_uncertain' and ${table.providerDraftId} is null and ${table.providerDraftUrl} is null) or (${table.status} = 'provider_acknowledged' and ${table.providerDraftId} is not null and char_length(btrim(${table.providerDraftId})) between 1 and 512 and (${table.providerDraftUrl} is null or (char_length(${table.providerDraftUrl}) between 1 and 2048 and ${table.providerDraftUrl} like 'https://%')))`
    ),
    check(
      "external_draft_receipts_timestamps_valid",
      sql`${table.recordedAt} >= ${table.createdAt}`
    )
  ]
);

export const integrationConnectionDiscoveryClaims = pgTable(
  "integration_connection_discovery_claims",
  {
    connectionId: uuid("connection_id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    claimToken: uuid("claim_token").notNull().unique(),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [integrationConnections.ownerId, integrationConnections.id],
      name: "integration_connection_discovery_claims_connection_fk"
    }).onDelete("cascade"),
    index("integration_connection_discovery_claims_expiry_idx").on(
      table.claimExpiresAt,
      table.ownerId,
      table.connectionId
    ),
    check(
      "integration_connection_discovery_claims_lease_valid",
      sql`${table.claimExpiresAt} > ${table.updatedAt}`
    )
  ]
);

export const integrationOAuthTransactions = pgTable(
  "integration_oauth_transactions",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    stateHash: text("state_hash").notNull(),
    sessionIdHash: text("session_id_hash").notNull(),
    sessionIdKeyVersion: text("session_id_key_version").notNull(),
    mode: text("mode").$type<"connect" | "reconnect">().notNull(),
    authorizationIntent: text("authorization_intent")
      .$type<"connect" | "repair_permissions">()
      .notNull(),
    expectedConnectionId: uuid("expected_connection_id"),
    expectedProviderSubjectId: uuid("expected_provider_subject_id"),
    expectedGrantRevision: integer("expected_grant_revision"),
    payloadCiphertext: text("payload_ciphertext").notNull(),
    payloadNonce: text("payload_nonce").notNull(),
    payloadAuthTag: text("payload_auth_tag").notNull(),
    payloadKeyVersion: text("payload_key_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    outcome: text("outcome").$type<
      | "connected"
      | "already_connected"
      | "wrong_account"
      | "cancelled"
      | "permission_required"
      | "unsupported_account"
      | "error"
    >(),
    resultingConnectionId: uuid("resulting_connection_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_oauth_transactions_state_hash_unique").on(table.stateHash),
    foreignKey({
      columns: [table.ownerId, table.expectedConnectionId, table.expectedProviderSubjectId],
      foreignColumns: [
        integrationConnections.ownerId,
        integrationConnections.id,
        integrationConnections.providerSubjectId
      ],
      name: "integration_oauth_transactions_expected_connection_subject_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resultingConnectionId],
      foreignColumns: [integrationConnections.ownerId, integrationConnections.id],
      name: "integration_oauth_transactions_resulting_connection_fk"
    }).onDelete("cascade"),
    index("integration_oauth_transactions_owner_expires_idx").on(
      table.ownerId,
      table.expiresAt,
      table.id
    ),
    index("integration_oauth_transactions_expiry_idx").on(table.expiresAt, table.id),
    index("integration_oauth_transactions_payload_key_rotation_idx").on(
      table.payloadKeyVersion,
      table.expiresAt,
      table.ownerId,
      table.id
    ),
    check(
      "integration_oauth_transactions_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "integration_oauth_transactions_state_hash_valid",
      sql`${table.stateHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "integration_oauth_transactions_session_hash_valid",
      sql`${table.sessionIdHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "integration_oauth_transactions_session_key_version_valid",
      sql`${table.sessionIdKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "integration_oauth_transactions_mode_valid",
      sql`${table.mode} in ('connect', 'reconnect')`
    ),
    check(
      "integration_oauth_transactions_intent_valid",
      sql`${table.authorizationIntent} in ('connect', 'repair_permissions')`
    ),
    check(
      "integration_oauth_transactions_reconnect_valid",
      sql`(${table.mode} = 'connect' and ${table.expectedConnectionId} is null and ${table.expectedProviderSubjectId} is null and ${table.expectedGrantRevision} is null) or (${table.mode} = 'reconnect' and ${table.expectedConnectionId} is not null and ${table.expectedProviderSubjectId} is not null and ${table.expectedGrantRevision} >= 1)`
    ),
    check(
      "integration_oauth_transactions_payload_valid",
      sql`char_length(${table.payloadCiphertext}) between 16 and 8192 and ${table.payloadCiphertext} ~ '^[A-Za-z0-9_-]+$' and ${table.payloadNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "integration_oauth_transactions_consumed_valid",
      sql`${table.consumedAt} is null or ${table.consumedAt} >= ${table.createdAt}`
    ),
    check(
      "integration_oauth_transactions_result_valid",
      sql`(${table.outcome} is null and ${table.resultingConnectionId} is null) or (${table.consumedAt} is not null and ${table.outcome} in ('connected', 'already_connected', 'wrong_account', 'cancelled', 'permission_required', 'unsupported_account', 'error') and ((${table.outcome} in ('connected', 'already_connected')) = (${table.resultingConnectionId} is not null)))`
    ),
    check(
      "integration_oauth_transactions_expiry_valid",
      sql`${table.expiresAt} > ${table.createdAt} and ${table.expiresAt} <= ${table.createdAt} + interval '15 minutes'`
    )
  ]
);

export const integrationSourceResources = pgTable(
  "integration_source_resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerInstance: text("provider_instance").notNull(),
    resourceType: text("resource_type").notNull(),
    immutableResourceId: text("immutable_resource_id").notNull(),
    sourceIdentityDigest: text("source_identity_digest").notNull(),
    lifecycleState: text("lifecycle_state")
      .$type<"available" | "tombstoned">()
      .notNull()
      .default("available"),
    lifecycleVersion: integer("lifecycle_version").notNull().default(1),
    tombstonedAt: timestamp("tombstoned_at", { withTimezone: true, mode: "date" }),
    tombstoneReason: text("tombstone_reason").$type<
      "provider_deleted" | "provider_transferred" | "permission_lost"
    >(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_source_resources_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_source_resources_owner_id_provider_uq").on(
      table.ownerId,
      table.id,
      table.provider
    ),
    unique("integration_source_resources_digest_unique").on(
      table.ownerId,
      table.sourceIdentityDigest
    ),
    index("integration_source_resources_owner_type_idx").on(
      table.ownerId,
      table.provider,
      table.resourceType,
      table.id
    ),
    index("integration_source_resources_tombstone_idx").on(
      table.lifecycleState,
      table.tombstonedAt,
      table.ownerId,
      table.id
    ),
    check(
      "integration_source_resources_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "integration_source_resources_instance_valid",
      sql`char_length(${table.providerInstance}) between 1 and 512 and btrim(${table.providerInstance}) = ${table.providerInstance}`
    ),
    check(
      "integration_source_resources_type_valid",
      sql`${table.resourceType} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "integration_source_resources_immutable_id_valid",
      sql`char_length(${table.immutableResourceId}) between 1 and 512 and btrim(${table.immutableResourceId}) = ${table.immutableResourceId}`
    ),
    check(
      "integration_source_resources_digest_valid",
      sql`${table.sourceIdentityDigest} ~ '^[a-f0-9]{64}$' and ${table.sourceIdentityDigest} = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('[' || pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' || pg_catalog.to_json(${table.ownerId}::uuid::text)::text || ',' || pg_catalog.to_json(${table.provider}::text)::text || ',' || pg_catalog.to_json(${table.providerInstance}::text)::text || ',' || pg_catalog.to_json(${table.resourceType}::text)::text || ',' || pg_catalog.to_json(${table.immutableResourceId}::text)::text || ']', 'UTF8')), 'hex')`
    ),
    check(
      "integration_source_resources_lifecycle_valid",
      sql`${table.lifecycleState} in ('available', 'tombstoned') and ${table.lifecycleVersion} >= 1 and ((${table.lifecycleState} = 'available' and ${table.tombstonedAt} is null and ${table.tombstoneReason} is null) or (${table.lifecycleState} = 'tombstoned' and ${table.tombstonedAt} is not null and ${table.tombstoneReason} in ('provider_deleted', 'provider_transferred', 'permission_lost')))`
    )
  ]
);

export const taskIntegrationSourceLinks = pgTable(
  "task_integration_source_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").notNull(),
    provider: text("provider").notNull(),
    relationshipMode: text("relationship_mode")
      .$type<"created_from" | "attached">()
      .notNull()
      .default("created_from"),
    directionPolicyVersion: text("direction_policy_version").notNull(),
    state: text("state").$type<"active" | "detached">().notNull().default("active"),
    detachedAt: timestamp("detached_at", { withTimezone: true, mode: "date" }),
    detachedReason: text("detached_reason").$type<"user_unlinked">(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("task_integration_source_links_owner_id_unique").on(table.ownerId, table.id),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "task_integration_source_links_resource_provider_fk"
    }).onDelete("restrict"),
    uniqueIndex("task_integration_source_links_owner_active_resource_uq")
      .on(table.ownerId, table.resourceId)
      .where(sql`${table.state} = 'active'`),
    index("task_integration_source_links_owner_task_state_idx").on(
      table.ownerId,
      table.taskId,
      table.state,
      table.createdAt,
      table.id
    ),
    check(
      "task_integration_source_links_provider_valid",
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{0,63}$'`
    ),
    check(
      "task_integration_source_links_relationship_valid",
      sql`${table.relationshipMode} in ('created_from', 'attached')`
    ),
    check(
      "task_integration_source_links_direction_valid",
      sql`${table.directionPolicyVersion} ~ '^[a-z][a-z0-9._-]{0,79}$'`
    ),
    check(
      "task_integration_source_links_state_valid",
      sql`(${table.state} = 'active' and ${table.detachedAt} is null and ${table.detachedReason} is null) or (${table.state} = 'detached' and ${table.detachedAt} is not null and ${table.detachedReason} = 'user_unlinked')`
    ),
    check("task_integration_source_links_version_valid", sql`${table.version} >= 1`)
  ]
);

// Minimal local capture evidence survives account disconnect. It contains no
// provider credential, draft, raw request, or temporary authority handle.
export const linearTaskCaptureReceipts = pgTable(
  "linear_task_capture_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestDigest: text("request_digest").notNull(),
    provider: text("provider").$type<"linear">().notNull().default("linear"),
    resourceId: uuid("resource_id").notNull(),
    taskId: uuid("task_id").notNull(),
    linkId: uuid("link_id").notNull(),
    created: boolean("created").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "linear_task_capture_receipts_pk"
    }),
    foreignKey({
      columns: [table.taskId],
      foreignColumns: [tasks.id],
      name: "linear_task_capture_receipts_task_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.linkId],
      foreignColumns: [taskIntegrationSourceLinks.ownerId, taskIntegrationSourceLinks.id],
      name: "linear_task_capture_receipts_owned_link_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "linear_task_capture_receipts_owned_resource_fk"
    }).onDelete("cascade"),
    check(
      "linear_task_capture_receipts_digest_valid",
      sql`${table.requestDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check("linear_task_capture_receipts_provider_valid", sql`${table.provider} = 'linear'`),
    index("linear_task_capture_receipts_owner_task_idx").on(table.ownerId, table.taskId)
  ]
);

// A dispatch hold is never reclaimed for another provider call. Connection and
// source identifiers are immutable snapshots, without cascading account FKs:
// disconnect must retain unknown/acknowledged outcomes for local recovery.
export const linearIssuePublications = pgTable(
  "linear_issue_publications",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    operationId: uuid("operation_id").notNull(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    taskVersion: integer("task_version").notNull(),
    connectionId: uuid("connection_id").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    viewerId: uuid("viewer_id").notNull(),
    workspaceUrlKey: text("workspace_url_key").notNull(),
    grantRevision: integer("grant_revision").notNull(),
    scopeVersion: integer("scope_version").notNull(),
    teamId: uuid("team_id").notNull(),
    projectId: uuid("project_id"),
    policyDigest: text("policy_digest").notNull(),
    catalogDigest: text("catalog_digest").notNull(),
    reviewDigest: text("review_digest").notNull(),
    contentDigest: text("content_digest").notNull(),
    requestDigest: text("request_digest").notNull(),
    conformanceDigest: text("conformance_digest").notNull(),
    reviewExpiresAt: timestamp("review_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    recoveryIssueId: uuid("recovery_issue_id"),
    state: text("state")
      .$type<
        "dispatching" | "creation_uncertain" | "provider_acknowledged" | "linked" | "not_created"
      >()
      .notNull(),
    dispatchToken: uuid("dispatch_token").notNull(),
    dispatchExpiresAt: timestamp("dispatch_expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    issueId: uuid("issue_id"),
    issueIdentifier: text("issue_identifier"),
    issueUrl: text("issue_url"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
    linkedSourceId: uuid("linked_source_id"),
    linkedAt: timestamp("linked_at", { withTimezone: true, mode: "date" }),
    nonCreationReason: text("non_creation_reason").$type<
      "request_not_sent" | "provider_rejection_confirmed"
    >(),
    nonCreationAt: timestamp("non_creation_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.operationId],
      name: "linear_issue_publications_pk"
    }),
    uniqueIndex("linear_issue_publications_pending_task_uq")
      .on(table.ownerId, table.taskId)
      .where(sql`${table.state} in ('dispatching','creation_uncertain','provider_acknowledged')`),
    uniqueIndex("linear_issue_publications_exact_issue_uq")
      .on(
        table.ownerId,
        table.workspaceId,
        sql`coalesce(${table.issueId}, ${table.recoveryIssueId})`
      )
      .where(sql`coalesce(${table.issueId}, ${table.recoveryIssueId}) is not null`),
    index("linear_issue_publications_owner_task_idx").on(
      table.ownerId,
      table.taskId,
      table.createdAt,
      table.operationId
    ),
    check(
      "linear_issue_publications_versions_valid",
      sql`${table.taskVersion} >= 0 and ${table.grantRevision} >= 1 and ${table.scopeVersion} >= 1`
    ),
    check(
      "linear_issue_publications_url_key_valid",
      sql`${table.workspaceUrlKey} ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,99}$'`
    ),
    check(
      "linear_issue_publications_digests_valid",
      sql`${table.policyDigest} ~ '^[a-f0-9]{64}$' and ${table.catalogDigest} ~ '^[a-f0-9]{64}$' and ${table.reviewDigest} ~ '^[a-f0-9]{64}$' and ${table.contentDigest} ~ '^[a-f0-9]{64}$' and ${table.requestDigest} ~ '^[a-f0-9]{64}$' and ${table.conformanceDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "linear_issue_publications_state_valid",
      sql`${table.state} in ('dispatching', 'creation_uncertain', 'provider_acknowledged', 'linked', 'not_created')`
    ),
    check(
      "linear_issue_publications_result_valid",
      sql`coalesce(
      (${table.state} in ('dispatching','creation_uncertain','not_created') and ${table.issueId} is null and ${table.issueIdentifier} is null and ${table.issueUrl} is null and ${table.acknowledgedAt} is null)
      or (${table.state} in ('provider_acknowledged','linked') and ${table.issueId} is not null and ${table.issueIdentifier} ~ '^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$' and char_length(${table.issueIdentifier}) <= 100 and char_length(${table.issueUrl}) between 1 and 2048 and ${table.issueUrl} ~ ('^https://linear[.]app/' || ${table.workspaceUrlKey} || '/issue/' || ${table.issueIdentifier} || '(/[A-Za-z0-9][A-Za-z0-9-]{0,249})?$') and ${table.acknowledgedAt} >= ${table.createdAt} and (${table.recoveryIssueId} is null or ${table.recoveryIssueId} = ${table.issueId})),false)`
    ),
    check(
      "linear_issue_publications_link_valid",
      sql`(${table.state} = 'linked' and ${table.linkedSourceId} is not null and ${table.linkedAt} is not null and ${table.linkedAt} >= ${table.acknowledgedAt}) or (${table.state} <> 'linked' and ${table.linkedSourceId} is null and ${table.linkedAt} is null)`
    ),
    check(
      "linear_issue_publications_noncreation_valid",
      sql`coalesce((${table.state} = 'not_created' and ${table.nonCreationReason} in ('request_not_sent','provider_rejection_confirmed') and ${table.nonCreationAt} >= ${table.createdAt}) or (${table.state} <> 'not_created' and ${table.nonCreationReason} is null and ${table.nonCreationAt} is null),false)`
    ),
    check(
      "linear_issue_publications_timing_valid",
      sql`${table.updatedAt} >= coalesce(${table.linkedAt}, ${table.acknowledgedAt}, ${table.nonCreationAt}, ${table.createdAt}) and ${table.reviewExpiresAt} > ${table.createdAt} and ${table.reviewExpiresAt} <= ${table.createdAt} + interval '10 minutes' and ${table.dispatchExpiresAt} = ${table.createdAt} + interval '2 minutes'`
    )
  ]
);

// Inert Linear storage. Generic resources remain the canonical identity authority;
// the writer must verify raw identity and provider subject before using these rows.
export const linearConnectionScopes = pgTable(
  "linear_connection_scopes",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    viewerId: uuid("viewer_id").notNull(),
    workspaceName: text("workspace_name").notNull(),
    workspaceUrlKey: text("workspace_url_key").notNull(),
    paused: boolean("paused"),
    selectedScope: jsonb("selected_scope")
      .$type<{
        teams: { teamId: string; projectIds: string[] | null; includeUnprojected: boolean }[];
      }>()
      .notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId],
      name: "linear_connection_scopes_pk"
    }),
    unique("linear_connection_scopes_workspace_uq").on(
      table.ownerId,
      table.connectionId,
      table.workspaceId
    ),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.providerSubjectId],
      foreignColumns: [
        integrationConnections.ownerId,
        integrationConnections.id,
        integrationConnections.providerSubjectId
      ],
      name: "linear_connection_scopes_connection_subject_fk"
    }).onDelete("cascade"),
    check(
      "linear_connection_scopes_label_valid",
      sql`char_length(btrim(${table.workspaceName})) between 1 and 100 and ${table.workspaceUrlKey} ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,99}$'`
    ),
    check(
      "linear_connection_scopes_selection_valid",
      sql`coalesce(jsonb_typeof(${table.selectedScope}) = 'object' and ${table.selectedScope} - 'teams' = '{}'::jsonb and jsonb_typeof(${table.selectedScope}->'teams') = 'array' and jsonb_array_length(${table.selectedScope}->'teams') <= 100 and octet_length(${table.selectedScope}::text) <= 65536, false)`
    ),
    check(
      "linear_connection_scopes_version_valid",
      sql`${table.version} >= 1 and ${table.updatedAt} >= ${table.createdAt}`
    )
  ]
);

export const linearCredentialRefreshClaims = pgTable(
  "linear_credential_refresh_claims",
  {
    ownerId: uuid("owner_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    grantRevision: integer("grant_revision").notNull(),
    credentialDigest: text("credential_digest").notNull(),
    claimToken: uuid("claim_token").notNull(),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    firstDispatchedAt: timestamp("first_dispatched_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    replayExpiresAt: timestamp("replay_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId],
      name: "linear_credential_refresh_claims_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [integrationConnections.ownerId, integrationConnections.id],
      name: "linear_credential_refresh_claims_connection_fk"
    }).onDelete("cascade"),
    check(
      "linear_credential_refresh_claims_fence_valid",
      sql`${table.grantRevision} >= 1 and ${table.credentialDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "linear_credential_refresh_claims_timing_valid",
      sql`${table.claimExpiresAt} <= ${table.replayExpiresAt} and ${table.replayExpiresAt} = ${table.firstDispatchedAt} + interval '25 minutes' and ${table.updatedAt} >= ${table.firstDispatchedAt}`
    )
  ]
);

export const linearMaintenanceOwners = pgTable(
  "linear_maintenance_owners",
  {
    ownerId: uuid("owner_id")
      .primaryKey()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    pendingSince: timestamp("pending_since", { withTimezone: true, mode: "date" }).notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    claimToken: uuid("claim_token"),
    claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true, mode: "date" })
  },
  (table) => [
    index("linear_maintenance_owners_attempt_idx").on(table.lastAttemptAt, table.ownerId),
    index("linear_maintenance_owners_pending_idx").on(table.pendingSince, table.ownerId),
    check(
      "linear_maintenance_owners_claim_valid",
      sql`(${table.claimToken} is null and ${table.claimExpiresAt} is null) or (${table.claimToken} is not null and ${table.claimExpiresAt} is not null and ${table.claimExpiresAt} > ${table.lastAttemptAt} and ${table.claimExpiresAt} <= ${table.lastAttemptAt} + interval '2 minutes')`
    )
  ]
);

export const linearConnectionSyncStates = pgTable(
  "linear_connection_sync_states",
  {
    ownerId: uuid("owner_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    grantRevision: integer("grant_revision").notNull(),
    scopeVersion: integer("scope_version").notNull(),
    version: integer("version").notNull().default(1),
    watermark: timestamp("watermark", { withTimezone: true, mode: "date" }),
    completeReconciledAt: timestamp("complete_reconciled_at", { withTimezone: true, mode: "date" }),
    linkedCursor: uuid("linked_cursor"),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId],
      name: "linear_connection_sync_states_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [integrationConnections.ownerId, integrationConnections.id],
      name: "linear_connection_sync_states_connection_fk"
    }).onDelete("cascade"),
    index("linear_connection_sync_states_due_idx").on(
      table.nextSyncAt,
      table.lastAttemptAt,
      table.ownerId,
      table.connectionId
    ),
    check(
      "linear_connection_sync_states_revisions_valid",
      sql`${table.grantRevision} >= 1 and ${table.scopeVersion} >= 1 and ${table.version} >= 1`
    ),
    check(
      "linear_connection_sync_states_times_valid",
      sql`(${table.watermark} is null or ${table.watermark} <= ${table.updatedAt}) and (${table.completeReconciledAt} is null or ${table.completeReconciledAt} <= ${table.updatedAt}) and ${table.lastAttemptAt} <= ${table.updatedAt} and ${table.nextSyncAt} <= ${table.updatedAt} + interval '15 minutes'`
    )
  ]
);

export const linearSourceMetadata = pgTable(
  "linear_source_metadata",
  {
    resourceId: uuid("resource_id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"linear">().notNull().default("linear"),
    workspaceId: uuid("workspace_id").notNull(),
    resourceKind: text("resource_kind").$type<"issue" | "project">().notNull(),
    title: text("title").notNull(),
    identifier: text("identifier"),
    externalUrl: text("external_url").notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("linear_source_metadata_owner_resource_uq").on(table.ownerId, table.resourceId),
    unique("linear_source_metadata_observation_uq").on(
      table.ownerId,
      table.resourceId,
      table.workspaceId,
      table.resourceKind
    ),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "linear_source_metadata_resource_provider_fk"
    }).onDelete("cascade"),
    check("linear_source_metadata_provider_valid", sql`${table.provider} = 'linear'`),
    check("linear_source_metadata_kind_valid", sql`${table.resourceKind} in ('issue', 'project')`),
    check(
      "linear_source_metadata_display_valid",
      sql`char_length(btrim(${table.title})) between 1 and 500 and (${table.identifier} is null or char_length(btrim(${table.identifier})) between 1 and 100)`
    ),
    check(
      "linear_source_metadata_url_valid",
      sql`char_length(${table.externalUrl}) <= 2048 and ((${table.resourceKind} = 'issue' and ${table.externalUrl} ~ '^https://linear\\.app/[A-Za-z0-9][A-Za-z0-9-]{0,99}/issue/[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*(/[A-Za-z0-9][A-Za-z0-9-]{0,249})?$') or (${table.resourceKind} = 'project' and ${table.externalUrl} ~ '^https://linear\\.app/[A-Za-z0-9][A-Za-z0-9-]{0,99}/project/[A-Za-z0-9][A-Za-z0-9-]{0,249}(/overview)?$'))`
    ),
    check(
      "linear_source_metadata_version_valid",
      sql`${table.version} >= 1 and ${table.updatedAt} >= ${table.createdAt}`
    )
  ]
);

export const linearWorkObservations = pgTable(
  "linear_work_observations",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    resourceId: uuid("resource_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    resourceKind: text("resource_kind").$type<"issue" | "project">().notNull(),
    confirmedGrantRevision: integer("confirmed_grant_revision").notNull(),
    scopeVersion: integer("scope_version").notNull(),
    projection: jsonb("projection").$type<unknown>().notNull(),
    providerUpdatedAt: timestamp("provider_updated_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    retentionExpiresAt: timestamp("retention_expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    stale: boolean("stale").notNull().default(false),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId, table.resourceId],
      name: "linear_work_observations_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.workspaceId],
      foreignColumns: [
        linearConnectionScopes.ownerId,
        linearConnectionScopes.connectionId,
        linearConnectionScopes.workspaceId
      ],
      name: "linear_work_observations_connection_workspace_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.workspaceId, table.resourceKind],
      foreignColumns: [
        linearSourceMetadata.ownerId,
        linearSourceMetadata.resourceId,
        linearSourceMetadata.workspaceId,
        linearSourceMetadata.resourceKind
      ],
      name: "linear_work_observations_resource_workspace_fk"
    }).onDelete("cascade"),
    index("linear_work_observations_retention_idx").on(
      table.retentionExpiresAt,
      table.ownerId,
      table.resourceId
    ),
    check(
      "linear_work_observations_fences_valid",
      sql`${table.confirmedGrantRevision} >= 1 and ${table.scopeVersion} >= 1 and ${table.version} >= 1`
    ),
    check(
      "linear_work_observations_projection_valid",
      sql`coalesce(jsonb_typeof(${table.projection}) = 'object' and octet_length(${table.projection}::text) <= 65536 and ${table.projection} - array['identity', 'title', 'identifier', 'workspace', 'teams', 'project', 'parentId', 'parentIdentifier', 'providerState', 'relationships', 'priority', 'estimate', 'dueDate', 'startDate', 'targetDate', 'externalUrl', 'archivedAt', 'providerUpdatedAt', 'lastConfirmedAt']::text[] = '{}'::jsonb and ${table.projection}->'identity'->>'provider' = 'linear' and ${table.projection}->'identity'->>'providerInstanceId' = ${table.workspaceId}::text and ${table.projection}->'identity'->>'resourceType' = ${table.resourceKind}, false)`
    ),
    check(
      "linear_work_observations_retention_valid",
      sql`${table.retentionExpiresAt} = ${table.lastConfirmedAt} + interval '7 days'`
    ),
    check(
      "linear_work_observations_timestamps_valid",
      sql`${table.updatedAt} >= ${table.createdAt}`
    )
  ]
);

export const gmailMessageSourceProjections = pgTable(
  "gmail_message_source_projections",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").notNull(),
    provider: text("provider").$type<"gmail">().notNull().default("gmail"),
    connectionId: uuid("connection_id").references(() => integrationConnections.id, {
      onDelete: "set null"
    }),
    providerSubjectId: uuid("provider_subject_id").references(
      () => integrationProviderSubjects.id,
      {
        onDelete: "set null"
      }
    ),
    accountLabel: text("account_label"),
    messageId: text("message_id").notNull(),
    threadId: text("thread_id").notNull(),
    subject: text("subject").notNull(),
    replyTo: text("reply_to"),
    rfcMessageId: text("rfc_message_id"),
    references: text("references")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    externalUrl: text("external_url").notNull(),
    backlinkState: text("backlink_state")
      .$type<"available" | "unavailable">()
      .notNull()
      .default("available"),
    backlinkUnavailableReason: text("backlink_unavailable_reason").$type<
      "account_disconnected" | "client_unavailable" | "permission_lost" | "provider_unavailable"
    >(),
    capturedAt: timestamp("captured_at", { withTimezone: true, mode: "date" }).notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.resourceId],
      name: "gmail_message_source_projections_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "gmail_message_source_projections_resource_fk"
    }).onDelete("cascade"),
    index("gmail_message_source_projections_connection_idx").on(
      table.ownerId,
      table.connectionId,
      table.resourceId
    ),
    check("gmail_message_source_projections_provider_valid", sql`${table.provider} = 'gmail'`),
    check(
      "gmail_message_source_projections_account_valid",
      sql`${table.accountLabel} is null or char_length(btrim(${table.accountLabel})) between 1 and 100`
    ),
    check(
      "gmail_message_source_projections_identity_valid",
      sql`char_length(${table.messageId}) between 1 and 512 and btrim(${table.messageId}) = ${table.messageId} and char_length(${table.threadId}) between 1 and 512 and btrim(${table.threadId}) = ${table.threadId}`
    ),
    check(
      "gmail_message_source_projections_metadata_valid",
      sql`char_length(btrim(${table.subject})) between 1 and 500 and ${table.subject} !~ '[\\r\\n]' and (${table.replyTo} is null or (char_length(${table.replyTo}) between 1 and 1000 and ${table.replyTo} !~ '[\\r\\n]')) and (${table.rfcMessageId} is null or (char_length(${table.rfcMessageId}) between 1 and 2048 and ${table.rfcMessageId} !~ '[\\r\\n]')) and cardinality(${table.references}) between 0 and 50 and array_position(${table.references}, null) is null and char_length(array_to_string(${table.references}, '')) <= 25600 and array_to_string(${table.references}, '') !~ '[\\r\\n]'`
    ),
    check(
      "gmail_message_source_projections_url_valid",
      sql`char_length(${table.externalUrl}) between 1 and 2048 and ${table.externalUrl} ~ '^https://mail[.]google[.]com/mail/u/[0-9]+/[?]'`
    ),
    check(
      "gmail_message_source_projections_backlink_valid",
      sql`(${table.backlinkState} = 'available' and ${table.backlinkUnavailableReason} is null) or (${table.backlinkState} = 'unavailable' and ${table.backlinkUnavailableReason} in ('account_disconnected', 'client_unavailable', 'permission_lost', 'provider_unavailable'))`
    ),
    check(
      "gmail_message_source_projections_timestamps_valid",
      sql`${table.lastConfirmedAt} >= ${table.capturedAt} and ${table.updatedAt} >= ${table.createdAt}`
    ),
    check("gmail_message_source_projections_version_valid", sql`${table.version} >= 1`)
  ]
);

export const gmailCaptureReceipts = pgTable(
  "gmail_capture_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    interactionId: uuid("interaction_id").notNull(),
    requestDigest: text("request_digest").notNull(),
    connectionId: uuid("connection_id").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    taskId: uuid("task_id").notNull(),
    resourceId: uuid("resource_id").notNull(),
    linkId: uuid("link_id").notNull(),
    created: boolean("created").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.interactionId],
      name: "gmail_capture_receipts_pk"
    }),
    index("gmail_capture_receipts_created_idx").on(table.createdAt, table.ownerId),
    check(
      "gmail_capture_receipts_request_digest_valid",
      sql`${table.requestDigest} ~ '^[a-f0-9]{64}$'`
    )
  ]
);

export const integrationSourceMutationReceipts = pgTable(
  "integration_source_mutation_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    operation: text("operation").$type<"detach">().notNull(),
    requestHash: text("request_hash").notNull(),
    taskId: uuid("task_id").notNull(),
    linkId: uuid("link_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "integration_source_mutation_receipts_pk"
    }),
    index("integration_source_mutation_receipts_created_idx").on(table.createdAt, table.ownerId),
    check(
      "integration_source_mutation_receipts_operation_valid",
      sql`${table.operation} = 'detach'`
    ),
    check(
      "integration_source_mutation_receipts_request_hash_valid",
      sql`${table.requestHash} ~ '^[a-f0-9]{64}$'`
    )
  ]
);

export const integrationResourceObservations = pgTable(
  "integration_resource_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    provider: text("provider").notNull(),
    resourceId: uuid("resource_id").notNull(),
    parentResourceId: uuid("parent_resource_id"),
    label: text("label").notNull(),
    selected: boolean("selected").notNull().default(false),
    providerAvailable: boolean("provider_available").notNull().default(true),
    confirmedGrantRevision: integer("confirmed_grant_revision").notNull(),
    health: text("health")
      .$type<"healthy" | "degraded" | "reauthorization_required" | "revoked">()
      .notNull()
      .default("healthy"),
    state: text("state").$type<
      | "connecting"
      | "syncing"
      | "stale"
      | "paused"
      | "needs_attention"
      | "permission_required"
      | "disconnected"
    >(),
    statusReason: text("status_reason"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    retryNotBefore: timestamp("retry_not_before", { withTimezone: true, mode: "date" }),
    version: integer("version").notNull().default(1),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_resource_observations_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_resource_observations_owner_conn_resource_uq").on(
      table.ownerId,
      table.connectionId,
      table.provider,
      table.resourceId
    ),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.providerSubjectId],
      foreignColumns: [
        integrationConnections.ownerId,
        integrationConnections.id,
        integrationConnections.providerSubjectId
      ],
      name: "integration_resource_observations_connection_subject_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "integration_resource_observations_resource_provider_fk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.provider, table.parentResourceId],
      foreignColumns: [table.ownerId, table.connectionId, table.provider, table.resourceId],
      name: "integration_resource_observations_connection_parent_fk"
    }),
    index("integration_resource_observations_owner_selection_idx").on(
      table.ownerId,
      table.selected,
      table.providerAvailable,
      table.connectionId,
      table.resourceId
    ),
    index("integration_resource_observations_connection_parent_idx").on(
      table.ownerId,
      table.connectionId,
      table.parentResourceId,
      table.resourceId
    ),
    index("integration_resource_observations_retry_idx").on(
      table.retryNotBefore,
      table.health,
      table.ownerId,
      table.connectionId,
      table.resourceId
    ),
    check(
      "integration_resource_observations_provider_valid",
      sql`${table.provider} = 'azure_devops'`
    ),
    check(
      "integration_resource_observations_label_valid",
      sql`char_length(btrim(${table.label})) between 1 and 220`
    ),
    check(
      "integration_resource_observations_grant_revision_valid",
      sql`${table.confirmedGrantRevision} >= 1`
    ),
    check(
      "integration_resource_observations_health_valid",
      sql`${table.health} in ('healthy', 'degraded', 'reauthorization_required', 'revoked')`
    ),
    check(
      "integration_resource_observations_state_valid",
      sql`${table.state} is null or ${table.state} in ('connecting', 'syncing', 'stale', 'paused', 'needs_attention', 'permission_required', 'disconnected')`
    ),
    check(
      "integration_resource_observations_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "integration_resource_observations_failure_count_valid",
      sql`${table.consecutiveFailures} between 0 and 1000`
    ),
    check("integration_resource_observations_version_valid", sql`${table.version} >= 1`)
  ]
);

export const integrationResourceDiscoveryOmissions = pgTable(
  "integration_resource_discovery_omissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    provider: text("provider").notNull(),
    parentResourceId: uuid("parent_resource_id").notNull(),
    omittedResourceType: text("omitted_resource_type").$type<"repository">().notNull(),
    confirmedGrantRevision: integer("confirmed_grant_revision").notNull(),
    statusReason: text("status_reason")
      .$type<"permission_required" | "provider_unavailable">()
      .notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_resource_discovery_omissions_scope_uq").on(
      table.ownerId,
      table.connectionId,
      table.provider,
      table.parentResourceId,
      table.omittedResourceType
    ),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.provider, table.parentResourceId],
      foreignColumns: [
        integrationResourceObservations.ownerId,
        integrationResourceObservations.connectionId,
        integrationResourceObservations.provider,
        integrationResourceObservations.resourceId
      ],
      name: "integration_resource_discovery_omissions_parent_fk"
    }).onDelete("cascade"),
    index("integration_resource_discovery_omissions_connection_idx").on(
      table.ownerId,
      table.connectionId,
      table.provider,
      table.parentResourceId
    ),
    check(
      "integration_resource_discovery_omissions_provider_valid",
      sql`${table.provider} = 'azure_devops'`
    ),
    check(
      "integration_resource_discovery_omissions_type_valid",
      sql`${table.omittedResourceType} = 'repository'`
    ),
    check(
      "integration_resource_discovery_omissions_revision_valid",
      sql`${table.confirmedGrantRevision} >= 1`
    ),
    check(
      "integration_resource_discovery_omissions_reason_valid",
      sql`${table.statusReason} in ('permission_required', 'provider_unavailable')`
    )
  ]
);

export const integrationItemCollections = pgTable(
  "integration_item_collections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    providerSubjectId: uuid("provider_subject_id").notNull(),
    provider: text("provider").notNull(),
    providerInstance: text("provider_instance").notNull(),
    scopeResourceId: uuid("scope_resource_id").notNull(),
    scopeResourceType: text("scope_resource_type").$type<"project" | "repository">().notNull(),
    itemKind: text("item_kind").$type<"work_item" | "pull_request">().notNull(),
    confirmedGrantRevision: integer("confirmed_grant_revision").notNull(),
    scopeObservationVersion: integer("scope_observation_version").notNull(),
    parentObservationVersion: integer("parent_observation_version").notNull(),
    rootObservationVersion: integer("root_observation_version"),
    setDigest: text("set_digest").notNull(),
    generation: integer("generation").notNull().default(1),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_item_collections_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_item_collections_observation_fk_unique").on(
      table.ownerId,
      table.id,
      table.connectionId,
      table.provider,
      table.providerInstance,
      table.itemKind
    ),
    unique("integration_item_collections_scope_unique").on(
      table.ownerId,
      table.connectionId,
      table.provider,
      table.scopeResourceId,
      table.itemKind
    ),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.providerSubjectId],
      foreignColumns: [
        integrationConnections.ownerId,
        integrationConnections.id,
        integrationConnections.providerSubjectId
      ],
      name: "integration_item_collections_connection_subject_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.scopeResourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "integration_item_collections_scope_identity_fk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.provider, table.scopeResourceId],
      foreignColumns: [
        integrationResourceObservations.ownerId,
        integrationResourceObservations.connectionId,
        integrationResourceObservations.provider,
        integrationResourceObservations.resourceId
      ],
      name: "integration_item_collections_scope_observation_fk"
    }).onDelete("cascade"),
    index("integration_item_collections_owner_fresh_idx").on(
      table.ownerId,
      table.lastConfirmedAt,
      table.connectionId,
      table.id
    ),
    check("integration_item_collections_provider_valid", sql`${table.provider} = 'azure_devops'`),
    check(
      "integration_item_collections_instance_valid",
      sql`${table.providerInstance} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`
    ),
    check(
      "integration_item_collections_scope_valid",
      sql`(${table.itemKind} = 'work_item' and ${table.scopeResourceType} = 'project') or (${table.itemKind} = 'pull_request' and ${table.scopeResourceType} = 'repository')`
    ),
    check("integration_item_collections_grant_valid", sql`${table.confirmedGrantRevision} >= 1`),
    check(
      "integration_item_collections_scope_versions_valid",
      sql`${table.scopeObservationVersion} >= 1 and ${table.parentObservationVersion} >= 1 and ((${table.itemKind} = 'work_item' and ${table.rootObservationVersion} is null) or (${table.itemKind} = 'pull_request' and ${table.rootObservationVersion} >= 1))`
    ),
    check(
      "integration_item_collections_set_digest_valid",
      sql`${table.setDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "integration_item_collections_version_valid",
      sql`${table.generation} >= 1 and ${table.updatedAt} >= ${table.createdAt}`
    )
  ]
);

export const integrationItemObservations = pgTable(
  "integration_item_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    collectionId: uuid("collection_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    provider: text("provider").notNull(),
    providerInstance: text("provider_instance").notNull(),
    itemResourceId: uuid("item_resource_id").notNull(),
    itemKind: text("item_kind").$type<"work_item" | "pull_request">().notNull(),
    sourceNumber: integer("source_number").notNull(),
    title: text("title").notNull(),
    providerTypeLabel: text("provider_type_label").notNull(),
    providerStateLabel: text("provider_state_label").notNull(),
    providerStateCategory: text("provider_state_category")
      .$type<
        "proposed" | "in_progress" | "resolved" | "completed" | "removed" | "active" | "abandoned"
      >()
      .notNull(),
    lifecycleState: text("lifecycle_state")
      .$type<"open" | "draft" | "closed" | "merged">()
      .notNull(),
    relationship: text("relationship")
      .$type<"none" | "assigned" | "review_requested" | "author">()
      .notNull(),
    externalUrl: text("external_url").notNull(),
    revision: text("revision").notNull(),
    projectionDigest: text("projection_digest").notNull(),
    providerCreatedAt: timestamp("provider_created_at", { withTimezone: true, mode: "date" }),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true, mode: "date" }),
    providerClosedAt: timestamp("provider_closed_at", { withTimezone: true, mode: "date" }),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    retentionExpiresAt: timestamp("retention_expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    stale: boolean("stale").notNull().default(false),
    availableForCapture: boolean("available_for_capture").notNull().default(false),
    collectionGeneration: integer("collection_generation").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("integration_item_observations_owner_id_unique").on(table.ownerId, table.id),
    unique("integration_item_observations_owner_item_unique").on(
      table.ownerId,
      table.connectionId,
      table.provider,
      table.itemResourceId
    ),
    foreignKey({
      columns: [
        table.ownerId,
        table.collectionId,
        table.connectionId,
        table.provider,
        table.providerInstance,
        table.itemKind
      ],
      foreignColumns: [
        integrationItemCollections.ownerId,
        integrationItemCollections.id,
        integrationItemCollections.connectionId,
        integrationItemCollections.provider,
        integrationItemCollections.providerInstance,
        integrationItemCollections.itemKind
      ],
      name: "integration_item_observations_collection_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.itemResourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "integration_item_observations_item_identity_fk"
    }),
    index("integration_item_observations_available_idx").on(
      table.ownerId,
      table.availableForCapture,
      table.stale,
      table.lastConfirmedAt,
      table.id
    ),
    index("integration_item_observations_retention_idx").on(
      table.retentionExpiresAt,
      table.stale,
      table.ownerId,
      table.id
    ),
    check("integration_item_observations_provider_valid", sql`${table.provider} = 'azure_devops'`),
    check(
      "integration_item_observations_instance_valid",
      sql`${table.providerInstance} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`
    ),
    check(
      "integration_item_observations_display_valid",
      sql`char_length(btrim(${table.title})) between 1 and 500 and char_length(btrim(${table.providerTypeLabel})) between 1 and 128 and char_length(btrim(${table.providerStateLabel})) between 1 and 128`
    ),
    check(
      "integration_item_observations_relationship_valid",
      sql`(${table.itemKind} = 'work_item' and ${table.relationship} in ('none', 'assigned', 'author')) or (${table.itemKind} = 'pull_request' and ${table.relationship} in ('none', 'review_requested', 'author'))`
    ),
    check(
      "integration_item_observations_state_valid",
      sql`(${table.itemKind} = 'work_item' and ((${table.providerStateCategory} in ('proposed', 'in_progress', 'resolved') and ${table.lifecycleState} = 'open') or (${table.providerStateCategory} in ('completed', 'removed') and ${table.lifecycleState} = 'closed'))) or (${table.itemKind} = 'pull_request' and ((${table.providerStateCategory} = 'active' and ${table.lifecycleState} in ('open', 'draft')) or (${table.providerStateCategory} = 'completed' and ${table.lifecycleState} = 'merged') or (${table.providerStateCategory} = 'abandoned' and ${table.lifecycleState} = 'closed')))`
    ),
    check(
      "integration_item_observations_capture_valid",
      sql`not ${table.availableForCapture} or (not ${table.stale} and ${table.lifecycleState} in ('open', 'draft'))`
    ),
    check(
      "integration_item_observations_revision_valid",
      sql`(${table.itemKind} = 'work_item' and case when ${table.revision} ~ '^rev:[1-9][0-9]{0,9}$' then substring(${table.revision} from 5)::bigint between 1 and 2147483647 else false end) or (${table.itemKind} = 'pull_request' and ${table.revision} = ${table.projectionDigest})`
    ),
    check(
      "integration_item_observations_digest_valid",
      sql`${table.projectionDigest} ~ '^sha256:[a-f0-9]{64}$'`
    ),
    check(
      "integration_item_observations_url_valid",
      sql`char_length(${table.externalUrl}) between 1 and 2048 and ${table.externalUrl} ~ '^https://'`
    ),
    check(
      "integration_item_observations_retention_valid",
      sql`${table.retentionExpiresAt} = ${table.lastConfirmedAt} + interval '7 days'`
    ),
    check(
      "integration_item_observations_version_valid",
      sql`${table.collectionGeneration} >= 1 and ${table.version} >= 1 and ${table.updatedAt} >= ${table.createdAt}`
    )
  ]
);

// Local Azure DevOps capture evidence. It holds no credential, provider
// payload, or source content; the source snapshot below carries provenance.
export const azureDevOpsTaskCaptureReceipts = pgTable(
  "azure_devops_task_capture_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestDigest: text("request_digest").notNull(),
    provider: text("provider").$type<"azure_devops">().notNull().default("azure_devops"),
    resourceId: uuid("resource_id").notNull(),
    taskId: uuid("task_id").notNull(),
    linkId: uuid("link_id").notNull(),
    created: boolean("created").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "azure_devops_task_capture_receipts_pk"
    }),
    foreignKey({
      columns: [table.taskId],
      foreignColumns: [tasks.id],
      name: "azure_devops_task_capture_receipts_task_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.linkId],
      foreignColumns: [taskIntegrationSourceLinks.ownerId, taskIntegrationSourceLinks.id],
      name: "azure_devops_task_capture_receipts_owned_link_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "azure_devops_task_capture_receipts_owned_resource_fk"
    }).onDelete("cascade"),
    check(
      "azure_devops_task_capture_receipts_digest_valid",
      sql`${table.requestDigest} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "azure_devops_task_capture_receipts_provider_valid",
      sql`${table.provider} = 'azure_devops'`
    ),
    index("azure_devops_task_capture_receipts_owner_task_idx").on(table.ownerId, table.taskId)
  ]
);

// Bounded provenance for a captured Azure DevOps item. Connection-scoped
// observations cascade on disconnect; this snapshot keeps a linked task's
// source understandable until the link is released and retention purges it.
export const azureDevOpsTaskSourceSnapshots = pgTable(
  "azure_devops_task_source_snapshots",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").notNull(),
    provider: text("provider").$type<"azure_devops">().notNull().default("azure_devops"),
    itemKind: text("item_kind").$type<"work_item" | "pull_request">().notNull(),
    sourceNumber: integer("source_number").notNull(),
    title: text("title").notNull(),
    typeLabel: text("type_label").notNull(),
    stateLabel: text("state_label").notNull(),
    organizationLabel: text("organization_label").notNull(),
    projectLabel: text("project_label").notNull(),
    repositoryLabel: text("repository_label"),
    externalUrl: text("external_url").notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.resourceId],
      name: "azure_devops_task_source_snapshots_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.resourceId, table.provider],
      foreignColumns: [
        integrationSourceResources.ownerId,
        integrationSourceResources.id,
        integrationSourceResources.provider
      ],
      name: "azure_devops_task_source_snapshots_resource_fk"
    }).onDelete("cascade"),
    check(
      "azure_devops_task_source_snapshots_shape_valid",
      sql`${table.provider} = 'azure_devops' and ${table.itemKind} in ('work_item', 'pull_request') and ${table.sourceNumber} > 0 and ((${table.itemKind} = 'work_item' and ${table.repositoryLabel} is null) or (${table.itemKind} = 'pull_request' and ${table.repositoryLabel} is not null))`
    ),
    check(
      "azure_devops_task_source_snapshots_text_valid",
      sql`char_length(${table.title}) between 1 and 500 and char_length(${table.typeLabel}) between 1 and 128 and char_length(${table.stateLabel}) between 1 and 128 and char_length(${table.organizationLabel}) between 1 and 220 and char_length(${table.projectLabel}) between 1 and 220 and (${table.repositoryLabel} is null or char_length(${table.repositoryLabel}) between 1 and 220) and char_length(${table.externalUrl}) between 1 and 2048 and ${table.externalUrl} ~ '^https://'`
    )
  ]
);

// Scheduling state for Azure DevOps item polling. It is separate from the
// connection's health so one failing scope never blocks Settings changes, and
// it contains only bounded counters and static reasons.
export const azureDevOpsWorkSyncStates = pgTable(
  "azure_devops_work_sync_states",
  {
    ownerId: uuid("owner_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    grantRevision: integer("grant_revision").notNull(),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true, mode: "date" }).notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true, mode: "date" }).notNull(),
    lastCompletedAt: timestamp("last_completed_at", { withTimezone: true, mode: "date" }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    failedScopes: integer("failed_scopes").notNull().default(0),
    outcome: text("outcome").$type<"confirmed" | "partial" | "deferred" | "failed">().notNull(),
    statusReason: text("status_reason"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId],
      name: "azure_devops_work_sync_states_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [integrationConnections.ownerId, integrationConnections.id],
      name: "azure_devops_work_sync_states_connection_fk"
    }).onDelete("cascade"),
    index("azure_devops_work_sync_states_due_idx").on(
      table.nextSyncAt,
      table.ownerId,
      table.connectionId
    ),
    check(
      "azure_devops_work_sync_states_counts_valid",
      sql`${table.grantRevision} >= 1 and ${table.consecutiveFailures} between 0 and 1000 and ${table.failedScopes} between 0 and 1000`
    ),
    check(
      "azure_devops_work_sync_states_outcome_valid",
      sql`${table.outcome} in ('confirmed', 'partial', 'deferred', 'failed') and (${table.statusReason} is null or ${table.statusReason} ~ '^[a-z][a-z0-9_]{0,63}$')`
    ),
    check(
      "azure_devops_work_sync_states_times_valid",
      sql`${table.lastAttemptAt} <= ${table.updatedAt} and (${table.lastCompletedAt} is null or ${table.lastCompletedAt} <= ${table.updatedAt}) and ${table.nextSyncAt} <= ${table.updatedAt} + interval '1 day'`
    )
  ]
);

export const workSourceConnections = pgTable(
  "work_source_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"github">().notNull(),
    providerInstance: text("provider_instance"),
    providerSubjectId: uuid("provider_subject_id"),
    providerSubjectHash: text("provider_subject_hash").notNull(),
    providerSubjectKeyVersion: text("provider_subject_key_version").notNull(),
    displayLogin: text("display_login").notNull(),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretNonce: text("secret_nonce").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    secretKeyVersion: text("secret_key_version").notNull(),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    status: text("status")
      .$type<"healthy" | "syncing" | "stale" | "needs_reconnect" | "unavailable">()
      .notNull()
      .default("healthy"),
    statusReason: text("status_reason"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    retryNotBefore: timestamp("retry_not_before", { withTimezone: true, mode: "date" }),
    webhookRefreshRequestedAt: timestamp("webhook_refresh_requested_at", {
      withTimezone: true,
      mode: "date"
    }),
    webhookRefreshUrgent: boolean("webhook_refresh_urgent"),
    connectedAt: timestamp("connected_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("work_source_connections_owner_id_unique").on(table.ownerId, table.id),
    unique("work_source_connections_provider_subject_unique").on(
      table.provider,
      table.providerSubjectHash
    ),
    index("work_source_connections_owner_provider_idx").on(
      table.ownerId,
      table.provider,
      table.connectedAt,
      table.id
    ),
    check("work_source_connections_provider_valid", sql`${table.provider} = 'github'`),
    check(
      "work_source_connections_subject_hash_valid",
      sql`${table.providerSubjectHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "work_source_connections_key_versions_valid",
      sql`${table.providerSubjectKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and ${table.secretKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "work_source_connections_login_valid",
      sql`char_length(btrim(${table.displayLogin})) between 1 and 100`
    ),
    check(
      "work_source_connections_secret_valid",
      sql`char_length(${table.secretCiphertext}) between 16 and 32768 and ${table.secretNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.secretAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$'`
    ),
    check(
      "work_source_connections_status_valid",
      sql`${table.status} in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')`
    ),
    check(
      "work_source_connections_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "work_source_connections_failure_count_valid",
      sql`${table.consecutiveFailures} between 0 and 1000`
    )
  ]
);

export const githubInstallationObservations = pgTable(
  "github_installation_observations",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    installationId: text("installation_id").notNull(),
    installationHash: text("installation_hash").notNull(),
    accountLabel: text("account_label").notNull(),
    repositorySelection: text("repository_selection").$type<"all" | "selected">().notNull(),
    repositoryCount: integer("repository_count").notNull().default(0),
    status: text("status")
      .$type<"healthy" | "pending_approval" | "stale" | "unavailable">()
      .notNull()
      .default("healthy"),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId, table.installationHash],
      name: "github_installation_observations_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [workSourceConnections.ownerId, workSourceConnections.id],
      name: "github_installation_observations_owner_connection_fk"
    }).onDelete("cascade"),
    index("github_installation_observations_owner_idx").on(
      table.ownerId,
      table.status,
      table.connectionId
    ),
    check(
      "github_installation_observations_id_valid",
      sql`${table.installationId} ~ '^[1-9][0-9]{0,19}$' and ${table.installationHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "github_installation_observations_label_valid",
      sql`char_length(btrim(${table.accountLabel})) between 1 and 100`
    ),
    check(
      "github_installation_observations_selection_valid",
      sql`${table.repositorySelection} in ('all', 'selected')`
    ),
    check(
      "github_installation_observations_count_valid",
      sql`${table.repositoryCount} between 0 and 100000`
    ),
    check(
      "github_installation_observations_status_valid",
      sql`${table.status} in ('healthy', 'pending_approval', 'stale', 'unavailable')`
    )
  ]
);

export const externalWorkItems = pgTable(
  "external_work_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"github">().notNull(),
    providerInstance: text("provider_instance"),
    resourceType: text("resource_type"),
    providerResourceId: text("provider_resource_id"),
    repositoryNodeId: text("repository_node_id").notNull(),
    itemNodeId: text("item_node_id").notNull(),
    repositoryOwner: text("repository_owner").notNull(),
    repositoryName: text("repository_name").notNull(),
    itemNumber: integer("item_number").notNull(),
    itemKind: text("item_kind").$type<"issue" | "pull_request" | "discussion">().notNull(),
    title: text("title").notNull(),
    lifecycleState: text("lifecycle_state")
      .$type<"open" | "draft" | "closed" | "merged">()
      .notNull(),
    externalUrl: text("external_url").notNull(),
    providerUpdatedAt: timestamp("provider_updated_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    identityRepairAttemptedAt: timestamp("identity_repair_attempted_at", {
      withTimezone: true,
      mode: "date"
    }),
    stale: boolean("stale").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("external_work_items_owner_id_unique").on(table.ownerId, table.id),
    unique("external_work_items_identity_unique").on(
      table.ownerId,
      table.provider,
      table.repositoryNodeId,
      table.itemNodeId
    ),
    index("external_work_items_owner_recent_idx").on(
      table.ownerId,
      table.providerUpdatedAt,
      table.id
    ),
    check("external_work_items_provider_valid", sql`${table.provider} = 'github'`),
    check(
      "external_work_items_identity_valid",
      sql`char_length(${table.repositoryNodeId}) between 1 and 256 and char_length(${table.itemNodeId}) between 1 and 256`
    ),
    check(
      "external_work_items_repository_valid",
      sql`char_length(btrim(${table.repositoryOwner})) between 1 and 100 and char_length(btrim(${table.repositoryName})) between 1 and 100`
    ),
    check("external_work_items_number_valid", sql`${table.itemNumber} between 1 and 2147483647`),
    check(
      "external_work_items_kind_valid",
      sql`${table.itemKind} in ('issue', 'pull_request', 'discussion')`
    ),
    check(
      "external_work_items_title_valid",
      sql`char_length(btrim(${table.title})) between 1 and 500`
    ),
    check(
      "external_work_items_lifecycle_valid",
      sql`${table.lifecycleState} in ('open', 'draft', 'closed', 'merged')`
    ),
    check(
      "external_work_items_url_valid",
      sql`char_length(${table.externalUrl}) between 1 and 2048`
    )
  ]
);

export const externalWorkItemObservations = pgTable(
  "external_work_item_observations",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    installationHash: text("installation_hash").notNull(),
    relationship: text("relationship")
      .$type<"none" | "assigned" | "review_requested" | "author">()
      .notNull(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    stale: boolean("stale").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.itemId, table.connectionId, table.installationHash],
      name: "external_work_item_observations_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.itemId],
      foreignColumns: [externalWorkItems.ownerId, externalWorkItems.id],
      name: "external_work_item_observations_owner_item_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.installationHash],
      foreignColumns: [
        githubInstallationObservations.ownerId,
        githubInstallationObservations.connectionId,
        githubInstallationObservations.installationHash
      ],
      name: "external_work_item_observations_installation_fk"
    }).onDelete("cascade"),
    index("external_work_item_observations_owner_fresh_idx").on(
      table.ownerId,
      table.stale,
      table.lastConfirmedAt,
      table.itemId
    ),
    check(
      "external_work_item_observations_relationship_valid",
      sql`${table.relationship} in ('none', 'assigned', 'review_requested', 'author')`
    ),
    check(
      "external_work_item_observations_installation_hash_valid",
      sql`${table.installationHash} ~ '^[a-f0-9]{64}$'`
    )
  ]
);

export const taskExternalWorkLinks = pgTable(
  "task_external_work_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull(),
    provider: text("provider").$type<"github">().notNull(),
    providerInstance: text("provider_instance"),
    resourceType: text("resource_type"),
    providerResourceId: text("provider_resource_id"),
    sourceIdentityDigest: text("source_identity_digest"),
    repositoryOwner: text("repository_owner").notNull(),
    repositoryName: text("repository_name").notNull(),
    itemNumber: integer("item_number").notNull(),
    itemKind: text("item_kind").$type<"issue" | "pull_request" | "discussion">().notNull(),
    lifecycleState: text("lifecycle_state")
      .$type<"open" | "draft" | "closed" | "merged">()
      .notNull(),
    relationship: text("relationship")
      .$type<"none" | "assigned" | "review_requested" | "author">()
      .notNull(),
    title: text("title").notNull(),
    externalUrl: text("external_url").notNull(),
    stale: boolean("stale").notNull().default(false),
    state: text("state").$type<"active" | "detached">(),
    relationshipMode: text("relationship_mode").$type<"created_from" | "attached">(),
    directionPolicyVersion: text("direction_policy_version"),
    detachedAt: timestamp("detached_at", { withTimezone: true, mode: "date" }),
    detachedReason: text("detached_reason"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("task_external_work_links_owner_id_unique").on(table.ownerId, table.id),
    unique("task_external_work_links_owner_task_unique").on(table.ownerId, table.taskId),
    unique("task_external_work_links_owner_item_unique").on(table.ownerId, table.itemId),
    foreignKey({
      columns: [table.ownerId, table.itemId],
      foreignColumns: [externalWorkItems.ownerId, externalWorkItems.id],
      name: "task_external_work_links_owner_item_fk"
    }).onDelete("restrict"),
    index("task_external_work_links_owner_updated_idx").on(
      table.ownerId,
      table.updatedAt,
      table.id
    ),
    check("task_external_work_links_provider_valid", sql`${table.provider} = 'github'`),
    check(
      "task_external_work_links_snapshot_valid",
      sql`char_length(btrim(${table.repositoryOwner})) between 1 and 100 and char_length(btrim(${table.repositoryName})) between 1 and 100 and ${table.itemNumber} between 1 and 2147483647 and ${table.itemKind} in ('issue', 'pull_request', 'discussion') and ${table.lifecycleState} in ('open', 'draft', 'closed', 'merged') and ${table.relationship} in ('none', 'assigned', 'review_requested', 'author') and char_length(btrim(${table.title})) between 1 and 500 and char_length(${table.externalUrl}) between 1 and 2048`
    ),
    check("task_external_work_links_version_valid", sql`${table.version} >= 1`)
  ]
);

export const workSourceMutationReceipts = pgTable(
  "work_source_mutation_receipts",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    operation: text("operation").$type<"create_task" | "unlink">().notNull(),
    requestHash: text("request_hash").notNull(),
    taskId: uuid("task_id"),
    itemId: uuid("item_id"),
    linkId: uuid("link_id"),
    created: boolean("created").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.idempotencyKey],
      name: "work_source_mutation_receipts_pk"
    }),
    index("work_source_mutation_receipts_created_idx").on(table.createdAt, table.ownerId),
    check(
      "work_source_mutation_receipts_operation_valid",
      sql`${table.operation} in ('create_task', 'unlink')`
    ),
    check(
      "work_source_mutation_receipts_request_hash_valid",
      sql`${table.requestHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "work_source_mutation_receipts_result_valid",
      sql`${table.taskId} is not null and ${table.itemId} is not null and (${table.operation} = 'unlink' or ${table.linkId} is not null)`
    )
  ]
);

export const githubWebhookDeliveries = pgTable(
  "github_webhook_deliveries",
  {
    deliveryHash: text("delivery_hash").primaryKey(),
    event: text("event").notNull(),
    action: text("action").notNull(),
    outcome: text("outcome").$type<"accepted" | "ignored" | "failed">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull()
  },
  (table) => [
    index("github_webhook_deliveries_expiry_idx").on(table.expiresAt, table.deliveryHash),
    check("github_webhook_deliveries_hash_valid", sql`${table.deliveryHash} ~ '^[a-f0-9]{64}$'`),
    check(
      "github_webhook_deliveries_event_action_valid",
      sql`${table.event} ~ '^[a-z_]{1,50}$' and ${table.action} ~ '^[a-z_]{1,50}$'`
    ),
    check(
      "github_webhook_deliveries_outcome_valid",
      sql`${table.outcome} in ('accepted', 'ignored', 'failed')`
    ),
    check("github_webhook_deliveries_expiry_valid", sql`${table.expiresAt} > ${table.createdAt}`)
  ]
);

export const calendarProjectionStates = pgTable(
  "calendar_projection_states",
  {
    ownerId: uuid("owner_id")
      .primaryKey()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    projectionGeneration: bigint("projection_generation", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    projectionEpoch: uuid("projection_epoch").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    check("calendar_projection_states_generation_valid", sql`${table.projectionGeneration} >= 0`)
  ]
);

export const calendarAccountDeletionFences = pgTable(
  "calendar_account_deletion_fences",
  {
    ownerId: uuid("owner_id")
      .primaryKey()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    claimToken: uuid("claim_token").notNull(),
    claimExpiresAt: timestamp("claim_expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    check(
      "calendar_account_deletion_fences_lease_valid",
      sql`${table.claimExpiresAt} > ${table.updatedAt}`
    )
  ]
);

export const calendarProviderSubjectQuarantines = pgTable(
  "calendar_provider_subject_quarantines",
  {
    provider: text("provider").$type<"google">().notNull(),
    providerSubjectHash: text("provider_subject_hash").notNull(),
    providerSubjectKeyVersion: text("provider_subject_key_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.provider, table.providerSubjectHash],
      name: "calendar_provider_subject_quarantines_pk"
    }),
    index("calendar_provider_subject_quarantines_expiry_idx").on(
      table.expiresAt,
      table.provider,
      table.providerSubjectHash,
      table.providerSubjectKeyVersion
    ),
    check(
      "calendar_provider_subject_quarantines_provider_valid",
      sql`${table.provider} = 'google'`
    ),
    check(
      "calendar_provider_subject_quarantines_subject_hash_valid",
      sql`${table.providerSubjectHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_provider_subject_quarantines_subject_key_version_valid",
      sql`${table.providerSubjectKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "calendar_provider_subject_quarantines_expiry_valid",
      sql`${table.expiresAt} > ${table.createdAt}`
    )
  ]
);

export const calendarConnections = pgTable(
  "calendar_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"google">().notNull(),
    providerSubjectHash: text("provider_subject_hash").notNull(),
    providerSubjectKeyVersion: text("provider_subject_key_version").notNull(),
    accountLabel: text("account_label").notNull(),
    grantedScopes: text("granted_scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretNonce: text("secret_nonce").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    secretKeyVersion: text("secret_key_version").notNull(),
    status: text("status")
      .$type<"healthy" | "syncing" | "stale" | "needs_reconnect" | "unavailable">()
      .notNull()
      .default("healthy"),
    statusReason: text("status_reason"),
    connectedAt: timestamp("connected_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    lastDiscoveredAt: timestamp("last_discovered_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("calendar_connections_owner_id_unique").on(table.ownerId, table.id),
    unique("calendar_connections_provider_subject_unique").on(
      table.provider,
      table.providerSubjectHash
    ),
    index("calendar_connections_owner_provider_idx").on(
      table.ownerId,
      table.provider,
      table.connectedAt,
      table.id
    ),
    index("calendar_connections_discovery_idx").on(
      table.lastDiscoveredAt,
      table.connectedAt,
      table.id
    ),
    index("calendar_connections_subject_key_version_idx").on(
      table.providerSubjectKeyVersion,
      table.ownerId,
      table.id
    ),
    index("calendar_connections_secret_key_rotation_idx").on(
      table.secretKeyVersion,
      table.ownerId,
      table.id
    ),
    check("calendar_connections_provider_valid", sql`${table.provider} = 'google'`),
    check(
      "calendar_connections_subject_hash_valid",
      sql`${table.providerSubjectHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_connections_subject_key_version_valid",
      sql`${table.providerSubjectKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "calendar_connections_account_label_valid",
      sql`char_length(btrim(${table.accountLabel})) between 1 and 320`
    ),
    check(
      "calendar_connections_scopes_valid",
      sql`cardinality(${table.grantedScopes}) between 1 and 16`
    ),
    check(
      "calendar_connections_secret_ciphertext_valid",
      sql`char_length(${table.secretCiphertext}) between 16 and 32768`
    ),
    check(
      "calendar_connections_secret_nonce_valid",
      sql`${table.secretNonce} ~ '^[A-Za-z0-9_-]{16,128}$'`
    ),
    check(
      "calendar_connections_secret_auth_tag_valid",
      sql`${table.secretAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$'`
    ),
    check(
      "calendar_connections_secret_key_version_valid",
      sql`${table.secretKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "calendar_connections_status_valid",
      sql`${table.status} in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')`
    ),
    check(
      "calendar_connections_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    )
  ]
);

export const calendarConnectionCalendars = pgTable(
  "calendar_connection_calendars",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    externalCalendarId: text("external_calendar_id").notNull(),
    externalCalendarHash: text("external_calendar_hash").notNull(),
    label: text("label").notNull(),
    providerColor: text("provider_color"),
    displayLabel: text("display_label"),
    displayColor: text("display_color"),
    timezone: text("timezone").notNull(),
    accessRole: text("access_role")
      .$type<"freeBusyReader" | "reader" | "writer" | "owner">()
      .notNull(),
    primary: boolean("primary").notNull().default(false),
    selected: boolean("selected").notNull().default(false),
    status: text("status")
      .$type<"healthy" | "syncing" | "stale" | "needs_reconnect" | "unavailable">()
      .notNull()
      .default("healthy"),
    statusReason: text("status_reason"),
    syncToken: text("sync_token"),
    queryFingerprint: text("query_fingerprint"),
    activeCohortId: uuid("active_cohort_id"),
    pendingCohortId: uuid("pending_cohort_id"),
    syncClaimToken: uuid("sync_claim_token"),
    syncClaimExpiresAt: timestamp("sync_claim_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    retryCount: integer("retry_count").notNull().default(0),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true, mode: "date" }),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.connectionId, table.externalCalendarHash],
      name: "calendar_connection_calendars_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.connectionId],
      foreignColumns: [calendarConnections.ownerId, calendarConnections.id],
      name: "calendar_connection_calendars_owner_connection_fk"
    }).onDelete("cascade"),
    index("calendar_connection_calendars_owner_selected_idx").on(
      table.ownerId,
      table.selected,
      table.connectionId,
      table.externalCalendarHash
    ),
    index("calendar_connection_calendars_sync_due_idx").on(
      table.selected,
      table.nextSyncAt,
      table.syncClaimExpiresAt,
      table.ownerId,
      table.connectionId
    ),
    index("calendar_connection_calendars_retention_idx")
      .on(table.lastConfirmedAt, table.ownerId, table.connectionId, table.externalCalendarHash)
      .where(sql`${table.activeCohortId} is not null`),
    check(
      "calendar_connection_calendars_external_id_valid",
      sql`char_length(${table.externalCalendarId}) between 1 and 2048`
    ),
    check(
      "calendar_connection_calendars_external_hash_valid",
      sql`${table.externalCalendarHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_connection_calendars_label_valid",
      sql`char_length(btrim(${table.label})) between 1 and 500`
    ),
    check(
      "calendar_connection_calendars_timezone_valid",
      sql`char_length(btrim(${table.timezone})) between 1 and 100`
    ),
    check(
      "calendar_connection_calendars_access_role_valid",
      sql`${table.accessRole} in ('freeBusyReader', 'reader', 'writer', 'owner')`
    ),
    check(
      "calendar_connection_calendars_selection_valid",
      sql`not ${table.selected} or ${table.accessRole} <> 'freeBusyReader'`
    ),
    check(
      "calendar_connection_calendars_status_valid",
      sql`${table.status} in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')`
    ),
    check(
      "calendar_connection_calendars_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "calendar_connection_calendars_query_fingerprint_valid",
      sql`${table.queryFingerprint} is null or ${table.queryFingerprint} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_connection_calendars_cohorts_distinct",
      sql`${table.activeCohortId} is null or ${table.pendingCohortId} is null or ${table.activeCohortId} <> ${table.pendingCohortId}`
    ),
    check("calendar_connection_calendars_retry_count_valid", sql`${table.retryCount} >= 0`)
  ]
);

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"google">().notNull(),
    externalCalendarId: text("external_calendar_id").notNull(),
    externalCalendarHash: text("external_calendar_hash").notNull(),
    externalEventId: text("external_event_id").notNull(),
    externalEventHash: text("external_event_hash").notNull(),
    instanceKey: text("instance_key").notNull(),
    instanceHash: text("instance_hash").notNull(),
    recurrenceSeriesId: text("recurrence_series_id"),
    originalStart: text("original_start"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("calendar_events_owner_id_unique").on(table.ownerId, table.id),
    unique("calendar_events_external_identity_unique").on(
      table.ownerId,
      table.provider,
      table.externalCalendarHash,
      table.externalEventHash,
      table.instanceHash
    ),
    index("calendar_events_owner_calendar_idx").on(
      table.ownerId,
      table.provider,
      table.externalCalendarHash,
      table.id
    ),
    check("calendar_events_provider_valid", sql`${table.provider} = 'google'`),
    check(
      "calendar_events_external_calendar_id_valid",
      sql`char_length(${table.externalCalendarId}) between 1 and 2048`
    ),
    check(
      "calendar_events_external_event_id_valid",
      sql`char_length(${table.externalEventId}) between 1 and 2048`
    ),
    check(
      "calendar_events_instance_key_valid",
      sql`char_length(${table.instanceKey}) between 1 and 1024`
    ),
    check(
      "calendar_events_hashes_valid",
      sql`${table.externalCalendarHash} ~ '^[a-f0-9]{64}$' and ${table.externalEventHash} ~ '^[a-f0-9]{64}$' and ${table.instanceHash} ~ '^[a-f0-9]{64}$'`
    )
  ]
);

export const calendarEventObservations = pgTable(
  "calendar_event_observations",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    externalCalendarHash: text("external_calendar_hash").notNull(),
    cohortId: uuid("cohort_id").notNull(),
    title: text("title").notNull(),
    visibility: text("visibility").$type<"details" | "busy">().notNull(),
    availability: text("availability").$type<"busy" | "free">(),
    intervalKind: text("interval_kind").$type<"timed" | "all_day">(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }),
    startDate: date("start_date", { mode: "string" }),
    endDateExclusive: date("end_date_exclusive", { mode: "string" }),
    sourceTimezone: text("source_timezone"),
    externalUrl: text("external_url"),
    status: text("status").$type<"confirmed" | "cancelled">().notNull(),
    stale: boolean("stale").notNull().default(false),
    providerEtag: text("provider_etag"),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true, mode: "date" }),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
    tombstoneExpiresAt: timestamp("tombstone_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.eventId, table.connectionId, table.cohortId],
      name: "calendar_event_observations_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.eventId],
      foreignColumns: [calendarEvents.ownerId, calendarEvents.id],
      name: "calendar_event_observations_owner_event_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.externalCalendarHash],
      foreignColumns: [
        calendarConnectionCalendars.ownerId,
        calendarConnectionCalendars.connectionId,
        calendarConnectionCalendars.externalCalendarHash
      ],
      name: "calendar_event_observations_owner_calendar_fk"
    }).onDelete("cascade"),
    index("calendar_event_observations_owner_window_idx").on(
      table.ownerId,
      table.status,
      table.startsAt,
      table.startDate,
      table.eventId
    ),
    index("calendar_event_observations_cohort_idx").on(
      table.ownerId,
      table.connectionId,
      table.externalCalendarHash,
      table.cohortId
    ),
    index("calendar_event_observations_retention_idx").on(
      table.lastConfirmedAt,
      table.ownerId,
      table.eventId,
      table.connectionId,
      table.cohortId
    ),
    index("calendar_event_observations_tombstone_expiry_idx").on(
      table.tombstoneExpiresAt,
      table.ownerId,
      table.eventId,
      table.connectionId,
      table.cohortId
    ),
    index("calendar_event_observations_replaced_cohort_idx").on(
      table.updatedAt,
      table.ownerId,
      table.eventId,
      table.connectionId,
      table.cohortId
    ),
    check(
      "calendar_event_observations_title_valid",
      sql`char_length(btrim(${table.title})) between 1 and 500`
    ),
    check(
      "calendar_event_observations_visibility_valid",
      sql`${table.visibility} in ('details', 'busy') and (${table.visibility} <> 'busy' or ${table.title} = 'Busy')`
    ),
    check(
      "calendar_event_observations_interval_valid",
      sql`(${table.status} = 'cancelled' and ${table.intervalKind} is null and ${table.startsAt} is null and ${table.endsAt} is null and ${table.startDate} is null and ${table.endDateExclusive} is null) or (${table.intervalKind} = 'timed' and ${table.startsAt} is not null and ${table.endsAt} > ${table.startsAt} and ${table.startDate} is null and ${table.endDateExclusive} is null) or (${table.intervalKind} = 'all_day' and ${table.startsAt} is null and ${table.endsAt} is null and ${table.startDate} is not null and ${table.endDateExclusive} > ${table.startDate})`
    ),
    check(
      "calendar_event_observations_status_valid",
      sql`${table.status} in ('confirmed', 'cancelled')`
    ),
    check(
      "calendar_event_observations_tombstone_valid",
      sql`(${table.status} = 'cancelled') = (${table.tombstoneExpiresAt} is not null)`
    ),
    check(
      "calendar_event_observations_timezone_valid",
      sql`${table.sourceTimezone} is null or char_length(btrim(${table.sourceTimezone})) between 1 and 100`
    ),
    check(
      "calendar_event_observations_external_url_valid",
      sql`${table.externalUrl} is null or char_length(${table.externalUrl}) between 1 and 4096`
    )
  ]
);

export const calendarEventPlannerStates = pgTable(
  "calendar_event_planner_states",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    disposition: text("disposition").$type<"dismissed" | "task_created">().notNull(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({
      columns: [table.ownerId, table.eventId],
      name: "calendar_event_planner_states_pk"
    }),
    foreignKey({
      columns: [table.ownerId, table.eventId],
      foreignColumns: [calendarEvents.ownerId, calendarEvents.id],
      name: "calendar_event_planner_states_owner_event_fk"
    }).onDelete("cascade"),
    index("calendar_event_planner_states_owner_disposition_idx").on(
      table.ownerId,
      table.disposition,
      table.eventId
    ),
    check(
      "calendar_event_planner_states_disposition_valid",
      sql`(${table.disposition} = 'dismissed' and ${table.taskId} is null) or (${table.disposition} = 'task_created' and ${table.taskId} is not null)`
    )
  ]
);

export const calendarWatchChannels = pgTable(
  "calendar_watch_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    externalCalendarHash: text("external_calendar_hash").notNull(),
    providerChannelId: text("provider_channel_id").notNull(),
    providerResourceId: text("provider_resource_id").notNull(),
    providerResourceUri: text("provider_resource_uri").notNull(),
    channelTokenHash: text("channel_token_hash").notNull(),
    state: text("state").$type<"active" | "renewing" | "stopping">().notNull(),
    renewalClaimToken: uuid("renewal_claim_token"),
    renewalClaimExpiresAt: timestamp("renewal_claim_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    renewalRetryAt: timestamp("renewal_retry_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("calendar_watch_channels_provider_channel_unique").on(table.providerChannelId),
    foreignKey({
      columns: [table.ownerId, table.connectionId, table.externalCalendarHash],
      foreignColumns: [
        calendarConnectionCalendars.ownerId,
        calendarConnectionCalendars.connectionId,
        calendarConnectionCalendars.externalCalendarHash
      ],
      name: "calendar_watch_channels_owner_calendar_fk"
    }).onDelete("cascade"),
    index("calendar_watch_channels_renewal_idx").on(
      table.state,
      table.expiresAt,
      table.renewalRetryAt,
      table.renewalClaimExpiresAt,
      table.ownerId,
      table.connectionId
    ),
    index("calendar_watch_channels_expiry_idx").on(
      table.expiresAt,
      table.state,
      table.renewalClaimExpiresAt,
      table.id
    ),
    check(
      "calendar_watch_channels_provider_channel_valid",
      sql`char_length(${table.providerChannelId}) between 16 and 256`
    ),
    check(
      "calendar_watch_channels_resource_id_valid",
      sql`char_length(${table.providerResourceId}) between 1 and 1024`
    ),
    check(
      "calendar_watch_channels_resource_uri_valid",
      sql`char_length(${table.providerResourceUri}) between 1 and 4096`
    ),
    check(
      "calendar_watch_channels_token_hash_valid",
      sql`${table.channelTokenHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_watch_channels_state_valid",
      sql`${table.state} in ('active', 'renewing', 'stopping')`
    ),
    check(
      "calendar_watch_channels_renewal_claim_valid",
      sql`(${table.state} = 'renewing') = (${table.renewalClaimToken} is not null and ${table.renewalClaimExpiresAt} is not null)`
    )
  ]
);

export const calendarOAuthTransactions = pgTable(
  "calendar_oauth_transactions",
  {
    id: uuid("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    provider: text("provider").$type<"google">().notNull(),
    stateHash: text("state_hash").notNull(),
    sessionIdHash: text("session_id_hash").notNull(),
    sessionIdKeyVersion: text("session_id_key_version").notNull(),
    mode: text("mode").$type<"connect" | "reconnect">().notNull(),
    expectedConnectionId: uuid("expected_connection_id"),
    expectedSubjectHash: text("expected_subject_hash"),
    expectedSubjectKeyVersion: text("expected_subject_key_version"),
    payloadCiphertext: text("payload_ciphertext").notNull(),
    payloadNonce: text("payload_nonce").notNull(),
    payloadAuthTag: text("payload_auth_tag").notNull(),
    payloadKeyVersion: text("payload_key_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    outcome: text("outcome").$type<
      "connected" | "already_connected" | "wrong_account" | "cancelled" | "error"
    >(),
    resultingConnectionId: uuid("resulting_connection_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("calendar_oauth_transactions_state_hash_unique").on(table.stateHash),
    foreignKey({
      columns: [table.ownerId, table.expectedConnectionId],
      foreignColumns: [calendarConnections.ownerId, calendarConnections.id],
      name: "calendar_oauth_transactions_expected_connection_fk"
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.ownerId, table.resultingConnectionId],
      foreignColumns: [calendarConnections.ownerId, calendarConnections.id],
      name: "calendar_oauth_transactions_resulting_connection_fk"
    }).onDelete("cascade"),
    index("calendar_oauth_transactions_owner_expires_idx").on(
      table.ownerId,
      table.expiresAt,
      table.id
    ),
    index("calendar_oauth_transactions_expiry_idx").on(table.expiresAt, table.id),
    index("calendar_oauth_transactions_payload_key_rotation_idx").on(
      table.payloadKeyVersion,
      table.expiresAt,
      table.ownerId,
      table.id
    ),
    check("calendar_oauth_transactions_provider_valid", sql`${table.provider} = 'google'`),
    check(
      "calendar_oauth_transactions_state_hash_valid",
      sql`${table.stateHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_oauth_transactions_session_hash_valid",
      sql`${table.sessionIdHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_oauth_transactions_session_key_version_valid",
      sql`${table.sessionIdKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check("calendar_oauth_transactions_mode_valid", sql`${table.mode} in ('connect', 'reconnect')`),
    check(
      "calendar_oauth_transactions_reconnect_valid",
      sql`(${table.mode} = 'connect' and ${table.expectedConnectionId} is null and ${table.expectedSubjectHash} is null and ${table.expectedSubjectKeyVersion} is null) or (${table.mode} = 'reconnect' and ${table.expectedConnectionId} is not null and ${table.expectedSubjectHash} is not null and ${table.expectedSubjectKeyVersion} is not null)`
    ),
    check(
      "calendar_oauth_transactions_expected_subject_valid",
      sql`(${table.expectedSubjectHash} is null and ${table.expectedSubjectKeyVersion} is null) or (${table.expectedSubjectHash} ~ '^[a-f0-9]{64}$' and ${table.expectedSubjectKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$')`
    ),
    check(
      "calendar_oauth_transactions_payload_valid",
      sql`char_length(${table.payloadCiphertext}) between 16 and 8192 and ${table.payloadNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "calendar_oauth_transactions_consumed_valid",
      sql`${table.consumedAt} is null or ${table.consumedAt} >= ${table.createdAt}`
    ),
    check(
      "calendar_oauth_transactions_result_valid",
      sql`(${table.outcome} is null and ${table.resultingConnectionId} is null) or (${table.consumedAt} is not null and ${table.outcome} in ('connected', 'already_connected', 'wrong_account', 'cancelled', 'error') and ((${table.outcome} in ('connected', 'already_connected')) = (${table.resultingConnectionId} is not null)))`
    ),
    check("calendar_oauth_transactions_expiry_valid", sql`${table.expiresAt} > ${table.createdAt}`)
  ]
);

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;
export type DailyPlanningSession = typeof dailyPlanningSessions.$inferSelect;
type TaskRow = typeof tasks.$inferSelect;
export type Task = Omit<TaskRow, "version"> & {
  version?: TaskRow["version"];
};
export type NewTask = typeof tasks.$inferInsert;
export type TaskWorkSession = typeof taskWorkSessions.$inferSelect;
export type NewTaskWorkSession = typeof taskWorkSessions.$inferInsert;
export type TaskAttachment = typeof taskAttachments.$inferSelect;
export type NewTaskAttachment = typeof taskAttachments.$inferInsert;
export type TaskAttachmentCleanup = typeof taskAttachmentCleanup.$inferSelect;
export type SyncMutationReceipt = typeof syncMutationReceipts.$inferSelect;
export type NewSyncMutationReceipt = typeof syncMutationReceipts.$inferInsert;
export type TaskChange = typeof taskChanges.$inferSelect;
export type NewTaskChange = typeof taskChanges.$inferInsert;
export type OwnerEntityChange = typeof ownerEntityChanges.$inferSelect;
export type NewOwnerEntityChange = typeof ownerEntityChanges.$inferInsert;
export type TaskList = typeof taskLists.$inferSelect;
export type NewTaskList = typeof taskLists.$inferInsert;
export type TaskListCustomIcon = typeof taskListCustomIcons.$inferSelect;
export type TaskOrganization = typeof taskOrganization.$inferSelect;
export type TaskStatusCatalog = typeof taskStatusCatalogs.$inferSelect;
export type TaskStatusDefinition = typeof taskStatusDefinitions.$inferSelect;
export type TaskStatusSelection = typeof taskStatusSelections.$inferSelect;
export type TaskDue = typeof taskDue.$inferSelect;
export type TaskTrash = typeof taskTrash.$inferSelect;
export type MutationReceipt = typeof mutationReceipts.$inferSelect;
export type TaskRecurrenceSeries = typeof taskRecurrenceSeries.$inferSelect;
export type TaskRecurrenceException = typeof taskRecurrenceExceptions.$inferSelect;
export type TaskRecurrenceOccurrence = typeof taskRecurrenceOccurrences.$inferSelect;
export type TaskReminder = typeof taskReminders.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type ReminderPushDelivery = typeof reminderPushDeliveries.$inferSelect;
export type TaskChecklistItem = typeof taskChecklistItems.$inferSelect;
export type TaskLabel = typeof taskLabels.$inferSelect;
export type TaskLabelCustomIcon = typeof taskLabelCustomIcons.$inferSelect;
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
export type WorkSourceConnection = typeof workSourceConnections.$inferSelect;
export type IntegrationConnection = typeof integrationConnections.$inferSelect;
export type ExternalDraftCommand = typeof externalDraftCommands.$inferSelect;
export type ExternalDraftReceipt = typeof externalDraftReceipts.$inferSelect;
export type LinearIssuePublication = typeof linearIssuePublications.$inferSelect;
export type IntegrationConnectionDiscoveryClaimRow =
  typeof integrationConnectionDiscoveryClaims.$inferSelect;
export type IntegrationOAuthTransaction = typeof integrationOAuthTransactions.$inferSelect;
export type IntegrationSourceResource = typeof integrationSourceResources.$inferSelect;
export type IntegrationResourceObservation = typeof integrationResourceObservations.$inferSelect;
export type IntegrationResourceDiscoveryOmission =
  typeof integrationResourceDiscoveryOmissions.$inferSelect;
export type IntegrationItemCollection = typeof integrationItemCollections.$inferSelect;
export type IntegrationItemObservation = typeof integrationItemObservations.$inferSelect;
export type AzureDevOpsWorkSyncState = typeof azureDevOpsWorkSyncStates.$inferSelect;
export type AzureDevOpsTaskSourceSnapshot = typeof azureDevOpsTaskSourceSnapshots.$inferSelect;
export type GithubInstallationObservation = typeof githubInstallationObservations.$inferSelect;
export type ExternalWorkItem = typeof externalWorkItems.$inferSelect;
export type ExternalWorkItemObservation = typeof externalWorkItemObservations.$inferSelect;
export type TaskExternalWorkLink = typeof taskExternalWorkLinks.$inferSelect;
export type WorkSourceMutationReceipt = typeof workSourceMutationReceipts.$inferSelect;
export type GithubWebhookDelivery = typeof githubWebhookDeliveries.$inferSelect;
export type CalendarConnection = typeof calendarConnections.$inferSelect;
export type NewCalendarConnection = typeof calendarConnections.$inferInsert;
export type CalendarConnectionCalendar = typeof calendarConnectionCalendars.$inferSelect;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type CalendarEventObservation = typeof calendarEventObservations.$inferSelect;
export type CalendarEventPlannerState = typeof calendarEventPlannerStates.$inferSelect;
export type CalendarWatchChannel = typeof calendarWatchChannels.$inferSelect;
export type CalendarOAuthTransaction = typeof calendarOAuthTransactions.$inferSelect;
export type CalendarProjectionState = typeof calendarProjectionStates.$inferSelect;
export type CalendarAccountDeletionFence = typeof calendarAccountDeletionFences.$inferSelect;
export type CalendarProviderSubjectQuarantine =
  typeof calendarProviderSubjectQuarantines.$inferSelect;

/**
 * One shared Slack app installation (ADR 0049). It is deliberately not owned
 * by a Uredan owner: the bot credential belongs to the workspace or Enterprise
 * installation and is never copied into an owner's connection. Browser reads
 * always reach it through an owner-scoped `slack_user_bindings` row; only
 * signed provider deliveries resolve it by its keyed installation hash.
 */
export const slackInstallations = pgTable(
  "slack_installations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    installationHash: text("installation_hash").notNull(),
    installationKeyVersion: text("installation_key_version").notNull(),
    isEnterpriseInstall: boolean("is_enterprise_install").notNull(),
    workspaceLabel: text("workspace_label").notNull(),
    grantedScopes: text("granted_scopes").array().notNull(),
    grantRevision: integer("grant_revision").notNull().default(1),
    secretCiphertext: text("secret_ciphertext"),
    secretNonce: text("secret_nonce"),
    secretAuthTag: text("secret_auth_tag"),
    secretKeyVersion: text("secret_key_version"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date"
    }),
    health: text("health")
      .$type<"healthy" | "degraded" | "reauthorization_required" | "revoked">()
      .notNull()
      .default("healthy"),
    state: text("state").$type<"connecting" | "permission_required" | "stale" | "disconnected">(),
    statusReason: text("status_reason"),
    installedAt: timestamp("installed_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("slack_installations_installation_hash_unique").on(table.installationHash),
    index("slack_installations_secret_key_rotation_idx").on(table.secretKeyVersion, table.id),
    check(
      "slack_installations_installation_hash_valid",
      sql`${table.installationHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "slack_installations_key_versions_valid",
      sql`${table.installationKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and (${table.secretKeyVersion} is null or ${table.secretKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$')`
    ),
    check(
      "slack_installations_workspace_label_valid",
      sql`char_length(btrim(${table.workspaceLabel})) between 1 and 100`
    ),
    check(
      "slack_installations_scopes_valid",
      sql`cardinality(${table.grantedScopes}) between 0 and 4 and array_position(${table.grantedScopes}, null) is null and ${table.grantedScopes} <@ array['commands', 'app_mentions:read', 'chat:write', 'lists:write']::text[]`
    ),
    check("slack_installations_grant_revision_valid", sql`${table.grantRevision} >= 1`),
    check(
      "slack_installations_secret_valid",
      sql`(${table.secretCiphertext} is null and ${table.secretNonce} is null and ${table.secretAuthTag} is null and ${table.secretKeyVersion} is null) or (char_length(${table.secretCiphertext}) between 16 and 32768 and ${table.secretCiphertext} ~ '^[A-Za-z0-9_-]+$' and ${table.secretNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.secretAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.secretKeyVersion} is not null)`
    ),
    check(
      "slack_installations_health_valid",
      sql`${table.health} in ('healthy', 'degraded', 'reauthorization_required', 'revoked')`
    ),
    check(
      "slack_installations_state_valid",
      sql`${table.state} is null or ${table.state} in ('connecting', 'permission_required', 'stale', 'disconnected')`
    ),
    check(
      "slack_installations_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "slack_installations_revocation_valid",
      sql`(${table.health} = 'revoked') = (${table.revokedAt} is not null) and (${table.revokedAt} is null or ${table.secretCiphertext} is null)`
    )
  ]
);

/**
 * One Slack user in one installation, bound to exactly one Uredan owner. A
 * Slack user can hold at most one active binding per installation.
 */
export const slackUserBindings = pgTable(
  "slack_user_bindings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    installationId: uuid("installation_id")
      .notNull()
      .references(() => slackInstallations.id, { onDelete: "restrict" }),
    slackUserHash: text("slack_user_hash").notNull(),
    slackUserKeyVersion: text("slack_user_key_version").notNull(),
    health: text("health")
      .$type<"healthy" | "degraded" | "reauthorization_required" | "revoked">()
      .notNull()
      .default("healthy"),
    statusReason: text("status_reason"),
    lastAction: text("last_action").$type<"linked" | "reconnected">().notNull(),
    lastActionAt: timestamp("last_action_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    linkedAt: timestamp("linked_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("slack_user_bindings_owner_id_unique").on(table.ownerId, table.id),
    uniqueIndex("slack_user_bindings_active_user_unique")
      .on(table.installationId, table.slackUserHash)
      .where(sql`${table.revokedAt} is null`),
    index("slack_user_bindings_owner_idx").on(table.ownerId, table.linkedAt, table.id),
    index("slack_user_bindings_installation_idx").on(table.installationId, table.revokedAt),
    check(
      "slack_user_bindings_user_hash_valid",
      sql`${table.slackUserHash} ~ '^[a-f0-9]{64}$' and ${table.slackUserKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "slack_user_bindings_health_valid",
      sql`${table.health} in ('healthy', 'degraded', 'reauthorization_required', 'revoked')`
    ),
    check(
      "slack_user_bindings_status_reason_valid",
      sql`${table.statusReason} is null or ${table.statusReason} ~ '^[a-z0-9][a-z0-9._-]{0,79}$'`
    ),
    check(
      "slack_user_bindings_last_action_valid",
      sql`${table.lastAction} in ('linked', 'reconnected')`
    ),
    check(
      "slack_user_bindings_revocation_valid",
      sql`(${table.health} = 'revoked') = (${table.revokedAt} is not null)`
    )
  ]
);

/**
 * Session-bound Slack OAuth handoffs. Only hashes and an encrypted nonce
 * payload are stored, for at most 15 minutes.
 */
export const slackOAuthTransactions = pgTable(
  "slack_oauth_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    purpose: text("purpose").$type<"install" | "link" | "reconnect">().notNull(),
    stateHash: text("state_hash").notNull(),
    sessionIdHash: text("session_id_hash").notNull(),
    sessionIdKeyVersion: text("session_id_key_version").notNull(),
    expectedBindingId: uuid("expected_binding_id"),
    payloadCiphertext: text("payload_ciphertext").notNull(),
    payloadNonce: text("payload_nonce").notNull(),
    payloadAuthTag: text("payload_auth_tag").notNull(),
    payloadKeyVersion: text("payload_key_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow()
  },
  (table) => [
    unique("slack_oauth_transactions_state_hash_unique").on(table.stateHash),
    foreignKey({
      columns: [table.ownerId, table.expectedBindingId],
      foreignColumns: [slackUserBindings.ownerId, slackUserBindings.id],
      name: "slack_oauth_transactions_expected_binding_fk"
    }).onDelete("cascade"),
    index("slack_oauth_transactions_owner_expires_idx").on(
      table.ownerId,
      table.expiresAt,
      table.id
    ),
    index("slack_oauth_transactions_expiry_idx").on(table.expiresAt, table.id),
    check(
      "slack_oauth_transactions_purpose_valid",
      sql`(${table.purpose} in ('install', 'link') and ${table.expectedBindingId} is null) or (${table.purpose} = 'reconnect' and ${table.expectedBindingId} is not null)`
    ),
    check(
      "slack_oauth_transactions_hashes_valid",
      sql`${table.stateHash} ~ '^[a-f0-9]{64}$' and ${table.sessionIdHash} ~ '^[a-f0-9]{64}$' and ${table.sessionIdKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "slack_oauth_transactions_payload_valid",
      sql`char_length(${table.payloadCiphertext}) between 16 and 8192 and ${table.payloadCiphertext} ~ '^[A-Za-z0-9_-]+$' and ${table.payloadNonce} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadAuthTag} ~ '^[A-Za-z0-9_-]{16,128}$' and ${table.payloadKeyVersion} ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'`
    ),
    check(
      "slack_oauth_transactions_expiry_valid",
      sql`${table.expiresAt} > ${table.createdAt} and ${table.expiresAt} <= ${table.createdAt} + interval '15 minutes' and (${table.consumedAt} is null or ${table.consumedAt} >= ${table.createdAt})`
    )
  ]
);

export type SlackInstallationRow = typeof slackInstallations.$inferSelect;
export type SlackUserBindingRow = typeof slackUserBindings.$inferSelect;
export type SlackOAuthTransactionRow = typeof slackOAuthTransactions.$inferSelect;
