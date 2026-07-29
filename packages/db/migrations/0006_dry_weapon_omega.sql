CREATE TABLE "advanced_mutation_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"operation" text NOT NULL,
	"fingerprint" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advanced_mutation_receipts_owner_key_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "advanced_mutation_receipts_key_valid" CHECK (char_length(btrim("advanced_mutation_receipts"."idempotency_key")) between 16 and 200),
	CONSTRAINT "advanced_mutation_receipts_operation_valid" CHECK (char_length(btrim("advanced_mutation_receipts"."operation")) between 3 and 100),
	CONSTRAINT "advanced_mutation_receipts_fingerprint_valid" CHECK (char_length("advanced_mutation_receipts"."fingerprint") between 16 and 256 and "advanced_mutation_receipts"."fingerprint" ~ '^[A-Za-z0-9_-]+$')
);
--> statement-breakpoint
CREATE TABLE "mutation_receipts" (
	"owner_id" uuid NOT NULL,
	"mutation_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"operation" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mutation_receipts_owner_mutation_pk" PRIMARY KEY("owner_id","mutation_id"),
	CONSTRAINT "mutation_receipts_request_hash_valid" CHECK ("mutation_receipts"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "mutation_receipts_operation_not_blank" CHECK (char_length(btrim("mutation_receipts"."operation")) between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"vapid_public_key" text NOT NULL,
	"expiration_time" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint"),
	CONSTRAINT "push_subscriptions_endpoint_valid" CHECK (char_length("push_subscriptions"."endpoint") between 20 and 4096),
	CONSTRAINT "push_subscriptions_p256dh_valid" CHECK (char_length("push_subscriptions"."p256dh") between 80 and 120),
	CONSTRAINT "push_subscriptions_auth_valid" CHECK (char_length("push_subscriptions"."auth") between 16 and 64),
	CONSTRAINT "push_subscriptions_vapid_key_valid" CHECK (char_length("push_subscriptions"."vapid_public_key") between 80 and 120)
);
--> statement-breakpoint
CREATE TABLE "reminder_push_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"reminder_id" uuid NOT NULL,
	"delivery_key" text NOT NULL,
	"subscription_id" uuid NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"accepted_at" timestamp with time zone,
	"terminal_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_push_deliveries_scope_unique" UNIQUE("owner_id","delivery_key","subscription_id"),
	CONSTRAINT "reminder_push_deliveries_attempts_valid" CHECK ("reminder_push_deliveries"."attempts" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_checklist_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"sort_key" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_checklist_items_title_not_blank" CHECK (char_length(btrim("task_checklist_items"."title")) between 1 and 500),
	CONSTRAINT "task_checklist_items_sort_key_valid" CHECK ("task_checklist_items"."sort_key" >= 1),
	CONSTRAINT "task_checklist_items_version_valid" CHECK ("task_checklist_items"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_due" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"due_time" time(0),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_fingerprint" text NOT NULL,
	"mapping_version" text NOT NULL,
	"timezone" text NOT NULL,
	"preview_version" integer NOT NULL,
	"preview_fingerprint" text NOT NULL,
	"task_count" integer NOT NULL,
	"blocking_error_count" integer NOT NULL,
	"status" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"commit_idempotency_key" text,
	"commit_fingerprint" text,
	"rollback_idempotency_key" text,
	"rollback_fingerprint" text,
	"committed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"rolled_back_at" timestamp with time zone,
	"staging_purged_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_import_batches_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_import_batches_owner_source_fingerprint_unique" UNIQUE("owner_id","source","source_fingerprint","mapping_version"),
	CONSTRAINT "task_import_batches_source_valid" CHECK ("task_import_batches"."source" in ('generic_csv', 'uredan_csv', 'todoist_csv')),
	CONSTRAINT "task_import_batches_status_valid" CHECK ("task_import_batches"."status" in ('preview_ready', 'committing', 'committed', 'cancelled', 'rolling_back', 'rolled_back')),
	CONSTRAINT "task_import_batches_version_valid" CHECK ("task_import_batches"."version" >= 1),
	CONSTRAINT "task_import_batches_preview_version_valid" CHECK ("task_import_batches"."preview_version" >= 1),
	CONSTRAINT "task_import_batches_counts_valid" CHECK ("task_import_batches"."task_count" between 0 and 5000 and "task_import_batches"."blocking_error_count" between 0 and 5000),
	CONSTRAINT "task_import_batches_commit_attempt_valid" CHECK (("task_import_batches"."commit_idempotency_key" is null) = ("task_import_batches"."commit_fingerprint" is null)),
	CONSTRAINT "task_import_batches_rollback_attempt_valid" CHECK (("task_import_batches"."rollback_idempotency_key" is null) = ("task_import_batches"."rollback_fingerprint" is null)),
	CONSTRAINT "task_import_batches_expiry_valid" CHECK ("task_import_batches"."expires_at" > "task_import_batches"."created_at")
);
--> statement-breakpoint
CREATE TABLE "task_import_created_entities" (
	"owner_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"rollback_disposition" text DEFAULT 'pending' NOT NULL,
	"rolled_back_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_import_created_entities_owner_batch_entity_pk" PRIMARY KEY("owner_id","batch_id","entity_kind","entity_id"),
	CONSTRAINT "task_import_created_entities_kind_valid" CHECK ("task_import_created_entities"."entity_kind" in ('list', 'label')),
	CONSTRAINT "task_import_created_entities_rollback_disposition_valid" CHECK ("task_import_created_entities"."rollback_disposition" in ('pending', 'archived', 'retained_in_use', 'missing'))
);
--> statement-breakpoint
CREATE TABLE "task_import_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"source_row" integer NOT NULL,
	"source_id" text,
	"status" text NOT NULL,
	"payload" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_import_rows_owner_batch_row_unique" UNIQUE("owner_id","batch_id","source_row"),
	CONSTRAINT "task_import_rows_source_row_valid" CHECK ("task_import_rows"."source_row" >= 1),
	CONSTRAINT "task_import_rows_status_valid" CHECK ("task_import_rows"."status" in ('valid', 'invalid')),
	CONSTRAINT "task_import_rows_version_valid" CHECK ("task_import_rows"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_import_tasks" (
	"owner_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"source_row" integer NOT NULL,
	"initial_version" integer NOT NULL,
	"rollback_disposition" text DEFAULT 'pending' NOT NULL,
	"rollback_task_version" integer,
	"rolled_back_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_import_tasks_owner_batch_task_pk" PRIMARY KEY("owner_id","batch_id","task_id"),
	CONSTRAINT "task_import_tasks_owner_batch_row_unique" UNIQUE("owner_id","batch_id","source_row"),
	CONSTRAINT "task_import_tasks_source_row_valid" CHECK ("task_import_tasks"."source_row" >= 1),
	CONSTRAINT "task_import_tasks_initial_version_valid" CHECK ("task_import_tasks"."initial_version" >= 1),
	CONSTRAINT "task_import_tasks_rollback_disposition_valid" CHECK ("task_import_tasks"."rollback_disposition" in ('pending', 'trashed', 'edited_exception', 'missing'))
);
--> statement-breakpoint
CREATE TABLE "task_label_assignments" (
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_label_assignments_owner_task_label_pk" PRIMARY KEY("owner_id","task_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "task_labels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"color_token" text DEFAULT 'stone' NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_labels_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_labels_owner_normalized_name_unique" UNIQUE("owner_id","normalized_name"),
	CONSTRAINT "task_labels_name_not_blank" CHECK (char_length(btrim("task_labels"."name")) between 1 and 100),
	CONSTRAINT "task_labels_normalized_name_not_blank" CHECK (char_length("task_labels"."normalized_name") between 1 and 200),
	CONSTRAINT "task_labels_color_token_valid" CHECK ("task_labels"."color_token" in ('stone', 'blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet')),
	CONSTRAINT "task_labels_version_valid" CHECK ("task_labels"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_key" double precision DEFAULT 1024 NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_lists_owner_id_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_lists_name_not_blank" CHECK (char_length(btrim("task_lists"."name")) between 1 and 100),
	CONSTRAINT "task_lists_version_valid" CHECK ("task_lists"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_organization" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"list_id" uuid,
	"sort_key" double precision DEFAULT 1024 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_recurrence_occurrences" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"anchor_date" date NOT NULL,
	"status" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_recurrence_occurrences_series_sequence_unique" UNIQUE("owner_id","series_id","sequence"),
	CONSTRAINT "task_recurrence_occurrences_sequence_valid" CHECK ("task_recurrence_occurrences"."sequence" >= 1),
	CONSTRAINT "task_recurrence_occurrences_version_valid" CHECK ("task_recurrence_occurrences"."version" >= 1),
	CONSTRAINT "task_recurrence_occurrences_status_valid" CHECK ("task_recurrence_occurrences"."status" in ('active', 'completed', 'skipped', 'trashed', 'detached')),
	CONSTRAINT "task_recurrence_occurrences_closed_valid" CHECK (("task_recurrence_occurrences"."status" = 'active' and "task_recurrence_occurrences"."closed_at" is null) or ("task_recurrence_occurrences"."status" <> 'active' and "task_recurrence_occurrences"."closed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "task_recurrence_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"status" text NOT NULL,
	"timezone" text NOT NULL,
	"anchor_kind" text NOT NULL,
	"rule" jsonb NOT NULL,
	"template" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_recurrence_series_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_recurrence_series_status_valid" CHECK ("task_recurrence_series"."status" in ('active', 'paused', 'stopped')),
	CONSTRAINT "task_recurrence_series_anchor_valid" CHECK ("task_recurrence_series"."anchor_kind" in ('planned_date', 'due_date')),
	CONSTRAINT "task_recurrence_series_version_valid" CHECK ("task_recurrence_series"."version" >= 1),
	CONSTRAINT "task_recurrence_series_timezone_not_blank" CHECK (char_length(btrim("task_recurrence_series"."timezone")) between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "task_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"schedule_version" integer NOT NULL,
	"local_date" date NOT NULL,
	"local_time" time(0) NOT NULL,
	"timezone" text NOT NULL,
	"schedule_kind" text,
	"due_offset_minutes" integer,
	"resolved_at" timestamp with time zone NOT NULL,
	"resolution" text NOT NULL,
	"status" text NOT NULL,
	"delivery_key" text NOT NULL,
	"delivered_at" timestamp with time zone,
	"suspension_reason" text,
	"cancellation_reason" text,
	"delivery_claimed_at" timestamp with time zone,
	"delivery_claim_token" uuid,
	"delivery_attempts" integer,
	"next_delivery_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_reminders_owner_task_unique" UNIQUE("owner_id","task_id"),
	CONSTRAINT "task_reminders_owner_delivery_key_unique" UNIQUE("owner_id","delivery_key"),
	CONSTRAINT "task_reminders_version_valid" CHECK ("task_reminders"."version" >= 1),
	CONSTRAINT "task_reminders_schedule_version_valid" CHECK ("task_reminders"."schedule_version" >= 1),
	CONSTRAINT "task_reminders_schedule_kind_valid" CHECK (("task_reminders"."schedule_kind" is null and "task_reminders"."due_offset_minutes" is null) or ("task_reminders"."schedule_kind" = 'exact' and "task_reminders"."due_offset_minutes" is null) or ("task_reminders"."schedule_kind" = 'relative_to_due' and "task_reminders"."due_offset_minutes" between 0 and 40320)),
	CONSTRAINT "task_reminders_resolution_valid" CHECK ("task_reminders"."resolution" in ('exact', 'first_valid_after_gap', 'earlier_ambiguous')),
	CONSTRAINT "task_reminders_status_valid" CHECK ("task_reminders"."status" in ('scheduled', 'suspended', 'delivered', 'cancelled')),
	CONSTRAINT "task_reminders_delivery_state_valid" CHECK (("task_reminders"."status" = 'delivered') = ("task_reminders"."delivered_at" is not null)),
	CONSTRAINT "task_reminders_suspension_state_valid" CHECK ((("task_reminders"."status" = 'suspended') = ("task_reminders"."suspension_reason" is not null)) and ("task_reminders"."suspension_reason" is null or "task_reminders"."suspension_reason" = 'read_only')),
	CONSTRAINT "task_reminders_cancellation_state_valid" CHECK (("task_reminders"."status" = 'cancelled') = ("task_reminders"."cancellation_reason" is not null)),
	CONSTRAINT "task_reminders_delivery_key_not_blank" CHECK (char_length("task_reminders"."delivery_key") between 16 and 256),
	CONSTRAINT "task_reminders_timezone_not_blank" CHECK (char_length(btrim("task_reminders"."timezone")) between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "task_saved_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"sort_key" double precision DEFAULT 1024 NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_saved_views_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_saved_views_owner_normalized_name_unique" UNIQUE("owner_id","normalized_name"),
	CONSTRAINT "task_saved_views_name_not_blank" CHECK (char_length(btrim("task_saved_views"."name")) between 1 and 100),
	CONSTRAINT "task_saved_views_normalized_name_not_blank" CHECK (char_length("task_saved_views"."normalized_name") between 1 and 200),
	CONSTRAINT "task_saved_views_version_valid" CHECK ("task_saved_views"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_trash" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "version" integer;--> statement-breakpoint
ALTER TABLE "advanced_mutation_receipts" ADD CONSTRAINT "advanced_mutation_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mutation_receipts" ADD CONSTRAINT "mutation_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_push_deliveries" ADD CONSTRAINT "reminder_push_deliveries_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_push_deliveries" ADD CONSTRAINT "reminder_push_deliveries_reminder_id_task_reminders_id_fk" FOREIGN KEY ("reminder_id") REFERENCES "public"."task_reminders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checklist_items" ADD CONSTRAINT "task_checklist_items_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checklist_items" ADD CONSTRAINT "task_checklist_items_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_due" ADD CONSTRAINT "task_due_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_due" ADD CONSTRAINT "task_due_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_batches" ADD CONSTRAINT "task_import_batches_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_created_entities" ADD CONSTRAINT "task_import_created_entities_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_created_entities" ADD CONSTRAINT "task_import_created_entities_owner_batch_fk" FOREIGN KEY ("owner_id","batch_id") REFERENCES "public"."task_import_batches"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_rows" ADD CONSTRAINT "task_import_rows_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_rows" ADD CONSTRAINT "task_import_rows_owner_batch_fk" FOREIGN KEY ("owner_id","batch_id") REFERENCES "public"."task_import_batches"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_tasks" ADD CONSTRAINT "task_import_tasks_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_import_tasks" ADD CONSTRAINT "task_import_tasks_owner_batch_fk" FOREIGN KEY ("owner_id","batch_id") REFERENCES "public"."task_import_batches"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_label_assignments" ADD CONSTRAINT "task_label_assignments_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_label_assignments" ADD CONSTRAINT "task_label_assignments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_label_assignments" ADD CONSTRAINT "task_label_assignments_owner_label_fk" FOREIGN KEY ("owner_id","label_id") REFERENCES "public"."task_labels"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_labels" ADD CONSTRAINT "task_labels_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_lists" ADD CONSTRAINT "task_lists_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_organization" ADD CONSTRAINT "task_organization_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_organization" ADD CONSTRAINT "task_organization_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_organization" ADD CONSTRAINT "task_organization_owner_list_fk" FOREIGN KEY ("owner_id","list_id") REFERENCES "public"."task_lists"("owner_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_recurrence_occurrences" ADD CONSTRAINT "task_recurrence_occurrences_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_recurrence_occurrences" ADD CONSTRAINT "task_recurrence_occurrences_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_recurrence_occurrences" ADD CONSTRAINT "task_recurrence_occurrences_owner_series_fk" FOREIGN KEY ("owner_id","series_id") REFERENCES "public"."task_recurrence_series"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_recurrence_series" ADD CONSTRAINT "task_recurrence_series_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_reminders" ADD CONSTRAINT "task_reminders_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_reminders" ADD CONSTRAINT "task_reminders_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_saved_views" ADD CONSTRAINT "task_saved_views_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_trash" ADD CONSTRAINT "task_trash_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_trash" ADD CONSTRAINT "task_trash_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advanced_mutation_receipts_owner_created_idx" ON "advanced_mutation_receipts" USING btree ("owner_id","created_at","idempotency_key");--> statement-breakpoint
CREATE INDEX "mutation_receipts_owner_created_idx" ON "mutation_receipts" USING btree ("owner_id","created_at","mutation_id");--> statement-breakpoint
CREATE INDEX "push_subscriptions_owner_updated_idx" ON "push_subscriptions" USING btree ("owner_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "reminder_push_deliveries_reminder_idx" ON "reminder_push_deliveries" USING btree ("owner_id","reminder_id","delivery_key");--> statement-breakpoint
CREATE INDEX "task_checklist_items_owner_task_order_idx" ON "task_checklist_items" USING btree ("owner_id","task_id","sort_key","id");--> statement-breakpoint
CREATE INDEX "task_due_owner_date_idx" ON "task_due" USING btree ("owner_id","due_date","due_time","task_id");--> statement-breakpoint
CREATE INDEX "task_import_batches_owner_status_idx" ON "task_import_batches" USING btree ("owner_id","status","updated_at","id");--> statement-breakpoint
CREATE INDEX "task_import_batches_owner_expiry_idx" ON "task_import_batches" USING btree ("owner_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "task_import_created_entities_owner_entity_idx" ON "task_import_created_entities" USING btree ("owner_id","entity_kind","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_import_rows_owner_batch_source_id_unique" ON "task_import_rows" USING btree ("owner_id","batch_id","source_id") WHERE "task_import_rows"."source_id" is not null;--> statement-breakpoint
CREATE INDEX "task_import_rows_owner_batch_status_idx" ON "task_import_rows" USING btree ("owner_id","batch_id","status","source_row");--> statement-breakpoint
CREATE INDEX "task_import_tasks_owner_task_idx" ON "task_import_tasks" USING btree ("owner_id","task_id");--> statement-breakpoint
CREATE INDEX "task_label_assignments_owner_label_task_idx" ON "task_label_assignments" USING btree ("owner_id","label_id","task_id");--> statement-breakpoint
CREATE INDEX "task_labels_owner_archive_idx" ON "task_labels" USING btree ("owner_id","archived_at","created_at","id");--> statement-breakpoint
CREATE INDEX "task_lists_owner_archive_order_idx" ON "task_lists" USING btree ("owner_id","archived_at","sort_key","id");--> statement-breakpoint
CREATE INDEX "task_organization_owner_list_order_idx" ON "task_organization" USING btree ("owner_id","list_id","sort_key","task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_recurrence_occurrences_one_active_idx" ON "task_recurrence_occurrences" USING btree ("owner_id","series_id") WHERE "task_recurrence_occurrences"."status" = 'active';--> statement-breakpoint
CREATE INDEX "task_recurrence_occurrences_owner_task_idx" ON "task_recurrence_occurrences" USING btree ("owner_id","task_id");--> statement-breakpoint
CREATE INDEX "task_recurrence_occurrences_owner_status_idx" ON "task_recurrence_occurrences" USING btree ("owner_id","status","anchor_date","task_id");--> statement-breakpoint
CREATE INDEX "task_recurrence_series_owner_status_idx" ON "task_recurrence_series" USING btree ("owner_id","status","updated_at","id");--> statement-breakpoint
CREATE INDEX "task_reminders_owner_schedule_idx" ON "task_reminders" USING btree ("owner_id","status","resolved_at","id");--> statement-breakpoint
CREATE INDEX "task_saved_views_owner_archive_order_idx" ON "task_saved_views" USING btree ("owner_id","archived_at","sort_key","id");--> statement-breakpoint
CREATE INDEX "task_trash_owner_deleted_idx" ON "task_trash" USING btree ("owner_id","deleted_at","task_id");
