CREATE TABLE "integration_item_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_instance" text NOT NULL,
	"scope_resource_id" uuid NOT NULL,
	"scope_resource_type" text NOT NULL,
	"item_kind" text NOT NULL,
	"confirmed_grant_revision" integer NOT NULL,
	"scope_observation_version" integer NOT NULL,
	"parent_observation_version" integer NOT NULL,
	"root_observation_version" integer,
	"set_digest" text NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_item_collections_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_item_collections_observation_fk_unique" UNIQUE("owner_id","id","connection_id","provider","provider_instance","item_kind"),
	CONSTRAINT "integration_item_collections_scope_unique" UNIQUE("owner_id","connection_id","provider","scope_resource_id","item_kind"),
	CONSTRAINT "integration_item_collections_provider_valid" CHECK ("integration_item_collections"."provider" = 'azure_devops'),
	CONSTRAINT "integration_item_collections_instance_valid" CHECK ("integration_item_collections"."provider_instance" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
	CONSTRAINT "integration_item_collections_scope_valid" CHECK (("integration_item_collections"."item_kind" = 'work_item' and "integration_item_collections"."scope_resource_type" = 'project') or ("integration_item_collections"."item_kind" = 'pull_request' and "integration_item_collections"."scope_resource_type" = 'repository')),
	CONSTRAINT "integration_item_collections_grant_valid" CHECK ("integration_item_collections"."confirmed_grant_revision" >= 1),
	CONSTRAINT "integration_item_collections_scope_versions_valid" CHECK ("integration_item_collections"."scope_observation_version" >= 1 and "integration_item_collections"."parent_observation_version" >= 1 and (("integration_item_collections"."item_kind" = 'work_item' and "integration_item_collections"."root_observation_version" is null) or ("integration_item_collections"."item_kind" = 'pull_request' and "integration_item_collections"."root_observation_version" >= 1))),
	CONSTRAINT "integration_item_collections_set_digest_valid" CHECK ("integration_item_collections"."set_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "integration_item_collections_version_valid" CHECK ("integration_item_collections"."generation" >= 1 and "integration_item_collections"."updated_at" >= "integration_item_collections"."created_at")
);
--> statement-breakpoint
CREATE TABLE "integration_item_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"collection_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_instance" text NOT NULL,
	"item_resource_id" uuid NOT NULL,
	"item_kind" text NOT NULL,
	"source_number" integer NOT NULL,
	"title" text NOT NULL,
	"provider_type_label" text NOT NULL,
	"provider_state_label" text NOT NULL,
	"provider_state_category" text NOT NULL,
	"lifecycle_state" text NOT NULL,
	"relationship" text NOT NULL,
	"external_url" text NOT NULL,
	"revision" text NOT NULL,
	"projection_digest" text NOT NULL,
	"provider_created_at" timestamp with time zone,
	"provider_updated_at" timestamp with time zone,
	"provider_closed_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"retention_expires_at" timestamp with time zone NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"available_for_capture" boolean DEFAULT false NOT NULL,
	"collection_generation" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_item_observations_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_item_observations_owner_item_unique" UNIQUE("owner_id","connection_id","provider","item_resource_id"),
	CONSTRAINT "integration_item_observations_provider_valid" CHECK ("integration_item_observations"."provider" = 'azure_devops'),
	CONSTRAINT "integration_item_observations_instance_valid" CHECK ("integration_item_observations"."provider_instance" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
	CONSTRAINT "integration_item_observations_display_valid" CHECK (char_length(btrim("integration_item_observations"."title")) between 1 and 500 and char_length(btrim("integration_item_observations"."provider_type_label")) between 1 and 128 and char_length(btrim("integration_item_observations"."provider_state_label")) between 1 and 128),
	CONSTRAINT "integration_item_observations_relationship_valid" CHECK (("integration_item_observations"."item_kind" = 'work_item' and "integration_item_observations"."relationship" in ('none', 'assigned', 'author')) or ("integration_item_observations"."item_kind" = 'pull_request' and "integration_item_observations"."relationship" in ('none', 'review_requested', 'author'))),
	CONSTRAINT "integration_item_observations_state_valid" CHECK (("integration_item_observations"."item_kind" = 'work_item' and (("integration_item_observations"."provider_state_category" in ('proposed', 'in_progress', 'resolved') and "integration_item_observations"."lifecycle_state" = 'open') or ("integration_item_observations"."provider_state_category" in ('completed', 'removed') and "integration_item_observations"."lifecycle_state" = 'closed'))) or ("integration_item_observations"."item_kind" = 'pull_request' and (("integration_item_observations"."provider_state_category" = 'active' and "integration_item_observations"."lifecycle_state" in ('open', 'draft')) or ("integration_item_observations"."provider_state_category" = 'completed' and "integration_item_observations"."lifecycle_state" = 'merged') or ("integration_item_observations"."provider_state_category" = 'abandoned' and "integration_item_observations"."lifecycle_state" = 'closed')))),
	CONSTRAINT "integration_item_observations_capture_valid" CHECK (not "integration_item_observations"."available_for_capture" or (not "integration_item_observations"."stale" and "integration_item_observations"."lifecycle_state" in ('open', 'draft'))),
	CONSTRAINT "integration_item_observations_revision_valid" CHECK (("integration_item_observations"."item_kind" = 'work_item' and case when "integration_item_observations"."revision" ~ '^rev:[1-9][0-9]{0,9}$' then substring("integration_item_observations"."revision" from 5)::bigint between 1 and 2147483647 else false end) or ("integration_item_observations"."item_kind" = 'pull_request' and "integration_item_observations"."revision" = "integration_item_observations"."projection_digest")),
	CONSTRAINT "integration_item_observations_digest_valid" CHECK ("integration_item_observations"."projection_digest" ~ '^sha256:[a-f0-9]{64}$'),
	CONSTRAINT "integration_item_observations_url_valid" CHECK (char_length("integration_item_observations"."external_url") between 1 and 2048 and "integration_item_observations"."external_url" ~ '^https://'),
	CONSTRAINT "integration_item_observations_retention_valid" CHECK ("integration_item_observations"."retention_expires_at" = "integration_item_observations"."last_confirmed_at" + interval '7 days'),
	CONSTRAINT "integration_item_observations_version_valid" CHECK ("integration_item_observations"."collection_generation" >= 1 and "integration_item_observations"."version" >= 1 and "integration_item_observations"."updated_at" >= "integration_item_observations"."created_at")
);
--> statement-breakpoint
ALTER TABLE "integration_item_collections" ADD CONSTRAINT "integration_item_collections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_collections" ADD CONSTRAINT "integration_item_collections_connection_subject_fk" FOREIGN KEY ("owner_id","connection_id","provider_subject_id") REFERENCES "public"."integration_connections"("owner_id","id","provider_subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_collections" ADD CONSTRAINT "integration_item_collections_scope_identity_fk" FOREIGN KEY ("owner_id","scope_resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_collections" ADD CONSTRAINT "integration_item_collections_scope_observation_fk" FOREIGN KEY ("owner_id","connection_id","provider","scope_resource_id") REFERENCES "public"."integration_resource_observations"("owner_id","connection_id","provider","resource_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_observations" ADD CONSTRAINT "integration_item_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_observations" ADD CONSTRAINT "integration_item_observations_collection_fk" FOREIGN KEY ("owner_id","collection_id","connection_id","provider","provider_instance","item_kind") REFERENCES "public"."integration_item_collections"("owner_id","id","connection_id","provider","provider_instance","item_kind") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_item_observations" ADD CONSTRAINT "integration_item_observations_item_identity_fk" FOREIGN KEY ("owner_id","item_resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_item_collections_owner_fresh_idx" ON "integration_item_collections" USING btree ("owner_id","last_confirmed_at","connection_id","id");--> statement-breakpoint
CREATE INDEX "integration_item_observations_available_idx" ON "integration_item_observations" USING btree ("owner_id","available_for_capture","stale","last_confirmed_at","id");--> statement-breakpoint
CREATE INDEX "integration_item_observations_retention_idx" ON "integration_item_observations" USING btree ("retention_expires_at","stale","owner_id","id");