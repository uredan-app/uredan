CREATE TABLE "linear_connection_scopes" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"viewer_id" uuid NOT NULL,
	"workspace_name" text NOT NULL,
	"workspace_url_key" text NOT NULL,
	"selected_scope" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_connection_scopes_pk" PRIMARY KEY("owner_id","connection_id"),
	CONSTRAINT "linear_connection_scopes_workspace_uq" UNIQUE("owner_id","connection_id","workspace_id"),
	CONSTRAINT "linear_connection_scopes_label_valid" CHECK (char_length(btrim("linear_connection_scopes"."workspace_name")) between 1 and 100 and "linear_connection_scopes"."workspace_url_key" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,99}$'),
	CONSTRAINT "linear_connection_scopes_selection_valid" CHECK (coalesce(jsonb_typeof("linear_connection_scopes"."selected_scope") = 'object' and "linear_connection_scopes"."selected_scope" - 'teams' = '{}'::jsonb and jsonb_typeof("linear_connection_scopes"."selected_scope"->'teams') = 'array' and jsonb_array_length("linear_connection_scopes"."selected_scope"->'teams') <= 100 and octet_length("linear_connection_scopes"."selected_scope"::text) <= 65536, false)),
	CONSTRAINT "linear_connection_scopes_version_valid" CHECK ("linear_connection_scopes"."version" >= 1 and "linear_connection_scopes"."updated_at" >= "linear_connection_scopes"."created_at")
);
--> statement-breakpoint
CREATE TABLE "linear_source_metadata" (
	"resource_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text DEFAULT 'linear' NOT NULL,
	"workspace_id" uuid NOT NULL,
	"resource_kind" text NOT NULL,
	"title" text NOT NULL,
	"identifier" text,
	"external_url" text NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_source_metadata_owner_resource_uq" UNIQUE("owner_id","resource_id"),
	CONSTRAINT "linear_source_metadata_observation_uq" UNIQUE("owner_id","resource_id","workspace_id","resource_kind"),
	CONSTRAINT "linear_source_metadata_provider_valid" CHECK ("linear_source_metadata"."provider" = 'linear'),
	CONSTRAINT "linear_source_metadata_kind_valid" CHECK ("linear_source_metadata"."resource_kind" in ('issue', 'project')),
	CONSTRAINT "linear_source_metadata_display_valid" CHECK (char_length(btrim("linear_source_metadata"."title")) between 1 and 500 and ("linear_source_metadata"."identifier" is null or char_length(btrim("linear_source_metadata"."identifier")) between 1 and 100)),
	CONSTRAINT "linear_source_metadata_url_valid" CHECK (char_length("linear_source_metadata"."external_url") <= 2048 and (("linear_source_metadata"."resource_kind" = 'issue' and "linear_source_metadata"."external_url" ~ '^https://linear\.app/[A-Za-z0-9][A-Za-z0-9-]{0,99}/issue/[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*(/[A-Za-z0-9][A-Za-z0-9-]{0,249})?$') or ("linear_source_metadata"."resource_kind" = 'project' and "linear_source_metadata"."external_url" ~ '^https://linear\.app/[A-Za-z0-9][A-Za-z0-9-]{0,99}/project/[A-Za-z0-9][A-Za-z0-9-]{0,249}(/overview)?$'))),
	CONSTRAINT "linear_source_metadata_version_valid" CHECK ("linear_source_metadata"."version" >= 1 and "linear_source_metadata"."updated_at" >= "linear_source_metadata"."created_at")
);
--> statement-breakpoint
CREATE TABLE "linear_work_observations" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"resource_kind" text NOT NULL,
	"confirmed_grant_revision" integer NOT NULL,
	"scope_version" integer NOT NULL,
	"projection" jsonb NOT NULL,
	"provider_updated_at" timestamp with time zone NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"retention_expires_at" timestamp with time zone NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_work_observations_pk" PRIMARY KEY("owner_id","connection_id","resource_id"),
	CONSTRAINT "linear_work_observations_fences_valid" CHECK ("linear_work_observations"."confirmed_grant_revision" >= 1 and "linear_work_observations"."scope_version" >= 1 and "linear_work_observations"."version" >= 1),
	CONSTRAINT "linear_work_observations_projection_valid" CHECK (coalesce(jsonb_typeof("linear_work_observations"."projection") = 'object' and octet_length("linear_work_observations"."projection"::text) <= 65536 and "linear_work_observations"."projection" - array['identity', 'title', 'identifier', 'workspace', 'teams', 'project', 'parentId', 'parentIdentifier', 'providerState', 'relationships', 'priority', 'estimate', 'dueDate', 'startDate', 'targetDate', 'externalUrl', 'archivedAt', 'providerUpdatedAt', 'lastConfirmedAt']::text[] = '{}'::jsonb and "linear_work_observations"."projection"->'identity'->>'provider' = 'linear' and "linear_work_observations"."projection"->'identity'->>'providerInstanceId' = "linear_work_observations"."workspace_id"::text and "linear_work_observations"."projection"->'identity'->>'resourceType' = "linear_work_observations"."resource_kind", false)),
	CONSTRAINT "linear_work_observations_retention_valid" CHECK ("linear_work_observations"."retention_expires_at" = "linear_work_observations"."last_confirmed_at" + interval '7 days'),
	CONSTRAINT "linear_work_observations_timestamps_valid" CHECK ("linear_work_observations"."updated_at" >= "linear_work_observations"."created_at")
);
--> statement-breakpoint
ALTER TABLE "linear_connection_scopes" ADD CONSTRAINT "linear_connection_scopes_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_connection_scopes" ADD CONSTRAINT "linear_connection_scopes_connection_subject_fk" FOREIGN KEY ("owner_id","connection_id","provider_subject_id") REFERENCES "public"."integration_connections"("owner_id","id","provider_subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_source_metadata" ADD CONSTRAINT "linear_source_metadata_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_source_metadata" ADD CONSTRAINT "linear_source_metadata_resource_provider_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_work_observations" ADD CONSTRAINT "linear_work_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_work_observations" ADD CONSTRAINT "linear_work_observations_connection_workspace_fk" FOREIGN KEY ("owner_id","connection_id","workspace_id") REFERENCES "public"."linear_connection_scopes"("owner_id","connection_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_work_observations" ADD CONSTRAINT "linear_work_observations_resource_workspace_fk" FOREIGN KEY ("owner_id","resource_id","workspace_id","resource_kind") REFERENCES "public"."linear_source_metadata"("owner_id","resource_id","workspace_id","resource_kind") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_work_observations_retention_idx" ON "linear_work_observations" USING btree ("retention_expires_at","owner_id","resource_id");