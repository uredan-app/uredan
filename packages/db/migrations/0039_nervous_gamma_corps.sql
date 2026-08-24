CREATE TABLE "integration_resource_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"parent_resource_id" uuid,
	"label" text NOT NULL,
	"selected" boolean DEFAULT false NOT NULL,
	"provider_available" boolean DEFAULT true NOT NULL,
	"confirmed_grant_revision" integer NOT NULL,
	"health" text DEFAULT 'healthy' NOT NULL,
	"state" text,
	"status_reason" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"retry_not_before" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_resource_observations_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_resource_observations_owner_conn_resource_uq" UNIQUE("owner_id","connection_id","provider","resource_id"),
	CONSTRAINT "integration_resource_observations_provider_valid" CHECK ("integration_resource_observations"."provider" = 'azure_devops'),
	CONSTRAINT "integration_resource_observations_label_valid" CHECK (char_length(btrim("integration_resource_observations"."label")) between 1 and 220),
	CONSTRAINT "integration_resource_observations_grant_revision_valid" CHECK ("integration_resource_observations"."confirmed_grant_revision" >= 1),
	CONSTRAINT "integration_resource_observations_health_valid" CHECK ("integration_resource_observations"."health" in ('healthy', 'degraded', 'reauthorization_required', 'revoked')),
	CONSTRAINT "integration_resource_observations_state_valid" CHECK ("integration_resource_observations"."state" is null or "integration_resource_observations"."state" in ('connecting', 'syncing', 'stale', 'paused', 'needs_attention', 'permission_required', 'disconnected')),
	CONSTRAINT "integration_resource_observations_status_reason_valid" CHECK ("integration_resource_observations"."status_reason" is null or "integration_resource_observations"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "integration_resource_observations_failure_count_valid" CHECK ("integration_resource_observations"."consecutive_failures" between 0 and 1000),
	CONSTRAINT "integration_resource_observations_version_valid" CHECK ("integration_resource_observations"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "integration_source_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_instance" text NOT NULL,
	"resource_type" text NOT NULL,
	"immutable_resource_id" text NOT NULL,
	"source_identity_digest" text NOT NULL,
	"lifecycle_state" text DEFAULT 'available' NOT NULL,
	"lifecycle_version" integer DEFAULT 1 NOT NULL,
	"tombstoned_at" timestamp with time zone,
	"tombstone_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_source_resources_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_source_resources_owner_id_provider_uq" UNIQUE("owner_id","id","provider"),
	CONSTRAINT "integration_source_resources_digest_unique" UNIQUE("owner_id","source_identity_digest"),
	CONSTRAINT "integration_source_resources_provider_valid" CHECK ("integration_source_resources"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "integration_source_resources_instance_valid" CHECK (char_length("integration_source_resources"."provider_instance") between 1 and 512 and btrim("integration_source_resources"."provider_instance") = "integration_source_resources"."provider_instance"),
	CONSTRAINT "integration_source_resources_type_valid" CHECK ("integration_source_resources"."resource_type" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "integration_source_resources_immutable_id_valid" CHECK (char_length("integration_source_resources"."immutable_resource_id") between 1 and 512 and btrim("integration_source_resources"."immutable_resource_id") = "integration_source_resources"."immutable_resource_id"),
	CONSTRAINT "integration_source_resources_digest_valid" CHECK ("integration_source_resources"."source_identity_digest" ~ '^[a-f0-9]{64}$' and "integration_source_resources"."source_identity_digest" = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('[' || pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' || pg_catalog.to_json("integration_source_resources"."owner_id"::uuid::text)::text || ',' || pg_catalog.to_json("integration_source_resources"."provider"::text)::text || ',' || pg_catalog.to_json("integration_source_resources"."provider_instance"::text)::text || ',' || pg_catalog.to_json("integration_source_resources"."resource_type"::text)::text || ',' || pg_catalog.to_json("integration_source_resources"."immutable_resource_id"::text)::text || ']', 'UTF8')), 'hex')),
	CONSTRAINT "integration_source_resources_lifecycle_valid" CHECK ("integration_source_resources"."lifecycle_state" in ('available', 'tombstoned') and "integration_source_resources"."lifecycle_version" >= 1 and (("integration_source_resources"."lifecycle_state" = 'available' and "integration_source_resources"."tombstoned_at" is null and "integration_source_resources"."tombstone_reason" is null) or ("integration_source_resources"."lifecycle_state" = 'tombstoned' and "integration_source_resources"."tombstoned_at" is not null and "integration_source_resources"."tombstone_reason" in ('provider_deleted', 'provider_transferred', 'permission_lost'))))
);
--> statement-breakpoint
ALTER TABLE "integration_resource_observations" ADD CONSTRAINT "integration_resource_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_resource_observations" ADD CONSTRAINT "integration_resource_observations_connection_subject_fk" FOREIGN KEY ("owner_id","connection_id","provider_subject_id") REFERENCES "public"."integration_connections"("owner_id","id","provider_subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_resource_observations" ADD CONSTRAINT "integration_resource_observations_resource_provider_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_resource_observations" ADD CONSTRAINT "integration_resource_observations_connection_parent_fk" FOREIGN KEY ("owner_id","connection_id","provider","parent_resource_id") REFERENCES "public"."integration_resource_observations"("owner_id","connection_id","provider","resource_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_source_resources" ADD CONSTRAINT "integration_source_resources_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_resource_observations_owner_selection_idx" ON "integration_resource_observations" USING btree ("owner_id","selected","provider_available","connection_id","resource_id");--> statement-breakpoint
CREATE INDEX "integration_resource_observations_connection_parent_idx" ON "integration_resource_observations" USING btree ("owner_id","connection_id","parent_resource_id","resource_id");--> statement-breakpoint
CREATE INDEX "integration_resource_observations_retry_idx" ON "integration_resource_observations" USING btree ("retry_not_before","health","owner_id","connection_id","resource_id");--> statement-breakpoint
CREATE INDEX "integration_source_resources_owner_type_idx" ON "integration_source_resources" USING btree ("owner_id","provider","resource_type","id");--> statement-breakpoint
CREATE INDEX "integration_source_resources_tombstone_idx" ON "integration_source_resources" USING btree ("lifecycle_state","tombstoned_at","owner_id","id");
