import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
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
    userId: text("user_id").primaryKey(),
    timezone: text("timezone").notNull().default("UTC"),
    locale: text("locale").notNull().default("en"),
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
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.userId, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes"),
    plannedMinutes: integer("planned_minutes"),
    priority: taskPriority("priority").notNull().default("none"),
    plannedDate: date("planned_date", { mode: "string" }),
    sortKey: doublePrecision("sort_key").notNull().default(1024),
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

export const subscriptions = pgTable(
  "subscriptions",
  {
    ownerId: text("owner_id")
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

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type BillingEvent = typeof billingEvents.$inferSelect;
