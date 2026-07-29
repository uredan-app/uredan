import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";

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
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type SyncMutationReceipt = typeof syncMutationReceipts.$inferSelect;
export type NewSyncMutationReceipt = typeof syncMutationReceipts.$inferInsert;
export type TaskChange = typeof taskChanges.$inferSelect;
export type NewTaskChange = typeof taskChanges.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type BillingEvent = typeof billingEvents.$inferSelect;
export type RateLimit = typeof rateLimits.$inferSelect;
export type McpOAuthGrant = typeof mcpOAuthGrants.$inferSelect;
export type NewMcpOAuthGrant = typeof mcpOAuthGrants.$inferInsert;
export type McpAuditEvent = typeof mcpAuditEvents.$inferSelect;
export type NewMcpAuditEvent = typeof mcpAuditEvents.$inferInsert;
