CREATE TABLE "external_work_item_observations" (
	"owner_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"installation_hash" text NOT NULL,
	"relationship" text NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_work_item_observations_pk" PRIMARY KEY("owner_id","item_id","connection_id","installation_hash"),
	CONSTRAINT "external_work_item_observations_relationship_valid" CHECK ("external_work_item_observations"."relationship" in ('none', 'assigned', 'review_requested', 'author')),
	CONSTRAINT "external_work_item_observations_installation_hash_valid" CHECK ("external_work_item_observations"."installation_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "external_work_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"repository_node_id" text NOT NULL,
	"item_node_id" text NOT NULL,
	"repository_owner" text NOT NULL,
	"repository_name" text NOT NULL,
	"item_number" integer NOT NULL,
	"item_kind" text NOT NULL,
	"title" text NOT NULL,
	"lifecycle_state" text NOT NULL,
	"external_url" text NOT NULL,
	"provider_updated_at" timestamp with time zone NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_work_items_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "external_work_items_identity_unique" UNIQUE("owner_id","provider","repository_node_id","item_node_id"),
	CONSTRAINT "external_work_items_provider_valid" CHECK ("external_work_items"."provider" = 'github'),
	CONSTRAINT "external_work_items_identity_valid" CHECK (char_length("external_work_items"."repository_node_id") between 1 and 256 and char_length("external_work_items"."item_node_id") between 1 and 256),
	CONSTRAINT "external_work_items_repository_valid" CHECK (char_length(btrim("external_work_items"."repository_owner")) between 1 and 100 and char_length(btrim("external_work_items"."repository_name")) between 1 and 100),
	CONSTRAINT "external_work_items_number_valid" CHECK ("external_work_items"."item_number" between 1 and 2147483647),
	CONSTRAINT "external_work_items_kind_valid" CHECK ("external_work_items"."item_kind" in ('issue', 'pull_request')),
	CONSTRAINT "external_work_items_title_valid" CHECK (char_length(btrim("external_work_items"."title")) between 1 and 500),
	CONSTRAINT "external_work_items_lifecycle_valid" CHECK ("external_work_items"."lifecycle_state" in ('open', 'draft', 'closed', 'merged')),
	CONSTRAINT "external_work_items_url_valid" CHECK (char_length("external_work_items"."external_url") between 1 and 2048)
);
--> statement-breakpoint
CREATE TABLE "github_installation_observations" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"installation_id" text NOT NULL,
	"installation_hash" text NOT NULL,
	"account_label" text NOT NULL,
	"repository_selection" text NOT NULL,
	"repository_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'healthy' NOT NULL,
	"last_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_installation_observations_pk" PRIMARY KEY("owner_id","connection_id","installation_hash"),
	CONSTRAINT "github_installation_observations_id_valid" CHECK ("github_installation_observations"."installation_id" ~ '^[1-9][0-9]{0,19}$' and "github_installation_observations"."installation_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "github_installation_observations_label_valid" CHECK (char_length(btrim("github_installation_observations"."account_label")) between 1 and 100),
	CONSTRAINT "github_installation_observations_selection_valid" CHECK ("github_installation_observations"."repository_selection" in ('all', 'selected')),
	CONSTRAINT "github_installation_observations_count_valid" CHECK ("github_installation_observations"."repository_count" between 0 and 100000),
	CONSTRAINT "github_installation_observations_status_valid" CHECK ("github_installation_observations"."status" in ('healthy', 'pending_approval', 'stale', 'unavailable'))
);
--> statement-breakpoint
CREATE TABLE "github_webhook_deliveries" (
	"delivery_hash" text PRIMARY KEY NOT NULL,
	"event" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "github_webhook_deliveries_hash_valid" CHECK ("github_webhook_deliveries"."delivery_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "github_webhook_deliveries_event_action_valid" CHECK ("github_webhook_deliveries"."event" ~ '^[a-z_]{1,50}$' and "github_webhook_deliveries"."action" ~ '^[a-z_]{1,50}$'),
	CONSTRAINT "github_webhook_deliveries_outcome_valid" CHECK ("github_webhook_deliveries"."outcome" in ('accepted', 'ignored', 'failed')),
	CONSTRAINT "github_webhook_deliveries_expiry_valid" CHECK ("github_webhook_deliveries"."expires_at" > "github_webhook_deliveries"."created_at")
);
--> statement-breakpoint
CREATE TABLE "task_external_work_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"repository_owner" text NOT NULL,
	"repository_name" text NOT NULL,
	"item_number" integer NOT NULL,
	"item_kind" text NOT NULL,
	"lifecycle_state" text NOT NULL,
	"relationship" text NOT NULL,
	"title" text NOT NULL,
	"external_url" text NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_external_work_links_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_external_work_links_owner_task_unique" UNIQUE("owner_id","task_id"),
	CONSTRAINT "task_external_work_links_owner_item_unique" UNIQUE("owner_id","item_id"),
	CONSTRAINT "task_external_work_links_provider_valid" CHECK ("task_external_work_links"."provider" = 'github'),
	CONSTRAINT "task_external_work_links_snapshot_valid" CHECK (char_length(btrim("task_external_work_links"."repository_owner")) between 1 and 100 and char_length(btrim("task_external_work_links"."repository_name")) between 1 and 100 and "task_external_work_links"."item_number" between 1 and 2147483647 and "task_external_work_links"."item_kind" in ('issue', 'pull_request') and "task_external_work_links"."lifecycle_state" in ('open', 'draft', 'closed', 'merged') and "task_external_work_links"."relationship" in ('none', 'assigned', 'review_requested', 'author') and char_length(btrim("task_external_work_links"."title")) between 1 and 500 and char_length("task_external_work_links"."external_url") between 1 and 2048),
	CONSTRAINT "task_external_work_links_version_valid" CHECK ("task_external_work_links"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "work_source_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_subject_hash" text NOT NULL,
	"provider_subject_key_version" text NOT NULL,
	"display_login" text NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_nonce" text NOT NULL,
	"secret_auth_tag" text NOT NULL,
	"secret_key_version" text NOT NULL,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"status" text DEFAULT 'healthy' NOT NULL,
	"status_reason" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"retry_not_before" timestamp with time zone,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_source_connections_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "work_source_connections_provider_subject_unique" UNIQUE("provider","provider_subject_hash"),
	CONSTRAINT "work_source_connections_provider_valid" CHECK ("work_source_connections"."provider" = 'github'),
	CONSTRAINT "work_source_connections_subject_hash_valid" CHECK ("work_source_connections"."provider_subject_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "work_source_connections_key_versions_valid" CHECK ("work_source_connections"."provider_subject_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and "work_source_connections"."secret_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "work_source_connections_login_valid" CHECK (char_length(btrim("work_source_connections"."display_login")) between 1 and 100),
	CONSTRAINT "work_source_connections_secret_valid" CHECK (char_length("work_source_connections"."secret_ciphertext") between 16 and 32768 and "work_source_connections"."secret_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "work_source_connections"."secret_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$'),
	CONSTRAINT "work_source_connections_status_valid" CHECK ("work_source_connections"."status" in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')),
	CONSTRAINT "work_source_connections_status_reason_valid" CHECK ("work_source_connections"."status_reason" is null or "work_source_connections"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "work_source_connections_failure_count_valid" CHECK ("work_source_connections"."consecutive_failures" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "work_source_mutation_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"operation" text NOT NULL,
	"request_hash" text NOT NULL,
	"task_id" uuid,
	"item_id" uuid,
	"link_id" uuid,
	"created" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_source_mutation_receipts_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "work_source_mutation_receipts_operation_valid" CHECK ("work_source_mutation_receipts"."operation" in ('create_task', 'unlink')),
	CONSTRAINT "work_source_mutation_receipts_request_hash_valid" CHECK ("work_source_mutation_receipts"."request_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "work_source_mutation_receipts_result_valid" CHECK ("work_source_mutation_receipts"."task_id" is not null and "work_source_mutation_receipts"."item_id" is not null and ("work_source_mutation_receipts"."operation" = 'unlink' or "work_source_mutation_receipts"."link_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "external_work_item_observations" ADD CONSTRAINT "external_work_item_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_work_item_observations" ADD CONSTRAINT "external_work_item_observations_owner_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."external_work_items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_work_item_observations" ADD CONSTRAINT "external_work_item_observations_installation_fk" FOREIGN KEY ("owner_id","connection_id","installation_hash") REFERENCES "public"."github_installation_observations"("owner_id","connection_id","installation_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_work_items" ADD CONSTRAINT "external_work_items_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installation_observations" ADD CONSTRAINT "github_installation_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_installation_observations" ADD CONSTRAINT "github_installation_observations_owner_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."work_source_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD CONSTRAINT "task_external_work_links_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD CONSTRAINT "task_external_work_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD CONSTRAINT "task_external_work_links_owner_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."external_work_items"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_source_connections" ADD CONSTRAINT "work_source_connections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_source_mutation_receipts" ADD CONSTRAINT "work_source_mutation_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_work_item_observations_owner_fresh_idx" ON "external_work_item_observations" USING btree ("owner_id","stale","last_confirmed_at","item_id");--> statement-breakpoint
CREATE INDEX "external_work_items_owner_recent_idx" ON "external_work_items" USING btree ("owner_id","provider_updated_at","id");--> statement-breakpoint
CREATE INDEX "github_installation_observations_owner_idx" ON "github_installation_observations" USING btree ("owner_id","status","connection_id");--> statement-breakpoint
CREATE INDEX "github_webhook_deliveries_expiry_idx" ON "github_webhook_deliveries" USING btree ("expires_at","delivery_hash");--> statement-breakpoint
CREATE INDEX "task_external_work_links_owner_updated_idx" ON "task_external_work_links" USING btree ("owner_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "work_source_connections_owner_provider_idx" ON "work_source_connections" USING btree ("owner_id","provider","connected_at","id");--> statement-breakpoint
CREATE INDEX "work_source_mutation_receipts_created_idx" ON "work_source_mutation_receipts" USING btree ("created_at","owner_id");
