CREATE TABLE "gmail_capture_receipts" (
	"owner_id" uuid NOT NULL,
	"interaction_id" uuid NOT NULL,
	"request_digest" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"created" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_capture_receipts_pk" PRIMARY KEY("owner_id","interaction_id"),
	CONSTRAINT "gmail_capture_receipts_request_digest_valid" CHECK ("gmail_capture_receipts"."request_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "gmail_message_source_projections" (
	"owner_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"provider" text DEFAULT 'gmail' NOT NULL,
	"connection_id" uuid,
	"provider_subject_id" uuid,
	"account_label" text,
	"message_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"subject" text NOT NULL,
	"reply_to" text,
	"rfc_message_id" text,
	"references" text[] DEFAULT '{}'::text[] NOT NULL,
	"external_url" text NOT NULL,
	"backlink_state" text DEFAULT 'available' NOT NULL,
	"backlink_unavailable_reason" text,
	"captured_at" timestamp with time zone NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_message_source_projections_pk" PRIMARY KEY("owner_id","resource_id"),
	CONSTRAINT "gmail_message_source_projections_provider_valid" CHECK ("gmail_message_source_projections"."provider" = 'gmail'),
	CONSTRAINT "gmail_message_source_projections_account_valid" CHECK ("gmail_message_source_projections"."account_label" is null or char_length(btrim("gmail_message_source_projections"."account_label")) between 1 and 100),
	CONSTRAINT "gmail_message_source_projections_identity_valid" CHECK (char_length("gmail_message_source_projections"."message_id") between 1 and 512 and btrim("gmail_message_source_projections"."message_id") = "gmail_message_source_projections"."message_id" and char_length("gmail_message_source_projections"."thread_id") between 1 and 512 and btrim("gmail_message_source_projections"."thread_id") = "gmail_message_source_projections"."thread_id"),
	CONSTRAINT "gmail_message_source_projections_metadata_valid" CHECK (char_length(btrim("gmail_message_source_projections"."subject")) between 1 and 500 and "gmail_message_source_projections"."subject" !~ '[\r\n]' and ("gmail_message_source_projections"."reply_to" is null or (char_length("gmail_message_source_projections"."reply_to") between 1 and 1000 and "gmail_message_source_projections"."reply_to" !~ '[\r\n]')) and ("gmail_message_source_projections"."rfc_message_id" is null or (char_length("gmail_message_source_projections"."rfc_message_id") between 1 and 2048 and "gmail_message_source_projections"."rfc_message_id" !~ '[\r\n]')) and cardinality("gmail_message_source_projections"."references") between 0 and 50 and array_position("gmail_message_source_projections"."references", null) is null and char_length(array_to_string("gmail_message_source_projections"."references", '')) <= 25600 and array_to_string("gmail_message_source_projections"."references", '') !~ '[\r\n]'),
	CONSTRAINT "gmail_message_source_projections_url_valid" CHECK (char_length("gmail_message_source_projections"."external_url") between 1 and 2048 and "gmail_message_source_projections"."external_url" ~ '^https://mail[.]google[.]com/mail/u/[0-9]+/[?]'),
	CONSTRAINT "gmail_message_source_projections_backlink_valid" CHECK (("gmail_message_source_projections"."backlink_state" = 'available' and "gmail_message_source_projections"."backlink_unavailable_reason" is null) or ("gmail_message_source_projections"."backlink_state" = 'unavailable' and "gmail_message_source_projections"."backlink_unavailable_reason" in ('account_disconnected', 'client_unavailable', 'permission_lost', 'provider_unavailable'))),
	CONSTRAINT "gmail_message_source_projections_timestamps_valid" CHECK ("gmail_message_source_projections"."last_confirmed_at" >= "gmail_message_source_projections"."captured_at" and "gmail_message_source_projections"."updated_at" >= "gmail_message_source_projections"."created_at"),
	CONSTRAINT "gmail_message_source_projections_version_valid" CHECK ("gmail_message_source_projections"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "task_integration_source_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"relationship_mode" text DEFAULT 'created_from' NOT NULL,
	"direction_policy_version" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"detached_at" timestamp with time zone,
	"detached_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_integration_source_links_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_integration_source_links_provider_valid" CHECK ("task_integration_source_links"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "task_integration_source_links_relationship_valid" CHECK ("task_integration_source_links"."relationship_mode" in ('created_from', 'attached')),
	CONSTRAINT "task_integration_source_links_direction_valid" CHECK ("task_integration_source_links"."direction_policy_version" ~ '^[a-z][a-z0-9._-]{0,79}$'),
	CONSTRAINT "task_integration_source_links_state_valid" CHECK (("task_integration_source_links"."state" = 'active' and "task_integration_source_links"."detached_at" is null and "task_integration_source_links"."detached_reason" is null) or ("task_integration_source_links"."state" = 'detached' and "task_integration_source_links"."detached_at" is not null and "task_integration_source_links"."detached_reason" = 'user_unlinked')),
	CONSTRAINT "task_integration_source_links_version_valid" CHECK ("task_integration_source_links"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "gmail_capture_receipts" ADD CONSTRAINT "gmail_capture_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_message_source_projections" ADD CONSTRAINT "gmail_message_source_projections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_message_source_projections" ADD CONSTRAINT "gmail_message_source_projections_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_message_source_projections" ADD CONSTRAINT "gmail_message_source_projections_provider_subject_id_integration_provider_subjects_id_fk" FOREIGN KEY ("provider_subject_id") REFERENCES "public"."integration_provider_subjects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_message_source_projections" ADD CONSTRAINT "gmail_message_source_projections_resource_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_integration_source_links" ADD CONSTRAINT "task_integration_source_links_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_integration_source_links" ADD CONSTRAINT "task_integration_source_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_integration_source_links" ADD CONSTRAINT "task_integration_source_links_resource_provider_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gmail_capture_receipts_created_idx" ON "gmail_capture_receipts" USING btree ("created_at","owner_id");--> statement-breakpoint
CREATE INDEX "gmail_message_source_projections_connection_idx" ON "gmail_message_source_projections" USING btree ("owner_id","connection_id","resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_integration_source_links_owner_active_resource_uq" ON "task_integration_source_links" USING btree ("owner_id","resource_id") WHERE "task_integration_source_links"."state" = 'active';--> statement-breakpoint
CREATE INDEX "task_integration_source_links_owner_task_state_idx" ON "task_integration_source_links" USING btree ("owner_id","task_id","state","created_at","id");