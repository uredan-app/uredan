CREATE TYPE "public"."task_priority" AS ENUM ('none', 'low', 'medium', 'high');
--> statement-breakpoint
CREATE TYPE "public"."subscription_plan" AS ENUM ('weekly_eur', 'annual_eur');
--> statement-breakpoint
CREATE TYPE "public"."billing_event_state" AS ENUM ('pending', 'processed', 'failed');
--> statement-breakpoint
CREATE TABLE "profiles" (
  "user_id" text PRIMARY KEY NOT NULL,
  "timezone" text DEFAULT 'UTC' NOT NULL,
  "locale" text DEFAULT 'en' NOT NULL,
  "trial_started_at" timestamp with time zone,
  "trial_ends_at" timestamp with time zone,
  "rollover_checkpoint" date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "profiles_trial_window_valid"
    CHECK (
      "trial_ends_at" IS NULL
      OR ("trial_started_at" IS NOT NULL AND "trial_ends_at" > "trial_started_at")
    )
);
--> statement-breakpoint
ALTER TABLE "profiles"
  ADD CONSTRAINT "profiles_user_id_neon_auth_user_id_fk"
  FOREIGN KEY ("user_id")
  REFERENCES "neon_auth"."user"("id")
  ON DELETE CASCADE;
--> statement-breakpoint
CREATE TABLE "tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "owner_id" text NOT NULL,
  "title" text NOT NULL,
  "notes" text,
  "planned_minutes" integer,
  "priority" "task_priority" DEFAULT 'none' NOT NULL,
  "planned_date" date,
  "sort_key" double precision DEFAULT 1024 NOT NULL,
  "completed_at" timestamp with time zone,
  "rollover_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tasks_title_not_blank"
    CHECK (char_length(btrim("title")) BETWEEN 1 AND 500),
  CONSTRAINT "tasks_planned_minutes_valid"
    CHECK ("planned_minutes" IS NULL OR "planned_minutes" BETWEEN 1 AND 1440),
  CONSTRAINT "tasks_rollover_count_valid" CHECK ("rollover_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
  "owner_id" text PRIMARY KEY NOT NULL,
  "stripe_customer_id" text,
  "stripe_subscription_id" text,
  "plan" "subscription_plan",
  "provider_status" text DEFAULT 'none' NOT NULL,
  "current_period_end" timestamp with time zone,
  "cancel_at_period_end" boolean DEFAULT false NOT NULL,
  "past_due_since" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "event_type" text NOT NULL,
  "state" "billing_event_state" DEFAULT 'pending' NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "processed_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_owner_id_profiles_user_id_fk"
  FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id")
  ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_owner_id_profiles_user_id_fk"
  FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id")
  ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX "tasks_owner_date_order_idx"
  ON "tasks" USING btree ("owner_id", "planned_date", "sort_key");
--> statement-breakpoint
CREATE INDEX "tasks_owner_completion_idx"
  ON "tasks" USING btree ("owner_id", "completed_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_stripe_customer_idx"
  ON "subscriptions" USING btree ("stripe_customer_id")
  WHERE "stripe_customer_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_stripe_subscription_idx"
  ON "subscriptions" USING btree ("stripe_subscription_id")
  WHERE "stripe_subscription_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "billing_events_state_idx"
  ON "billing_events" USING btree ("state", "created_at");
