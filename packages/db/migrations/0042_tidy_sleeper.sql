CREATE TABLE "integration_connection_discovery_claims" (
	"connection_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"claim_token" uuid NOT NULL,
	"claim_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_connection_discovery_claims_claim_token_unique" UNIQUE("claim_token"),
	CONSTRAINT "integration_connection_discovery_claims_lease_valid" CHECK ("integration_connection_discovery_claims"."claim_expires_at" > "integration_connection_discovery_claims"."updated_at")
);
--> statement-breakpoint
CREATE TABLE "integration_resource_discovery_omissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"parent_resource_id" uuid NOT NULL,
	"omitted_resource_type" text NOT NULL,
	"confirmed_grant_revision" integer NOT NULL,
	"status_reason" text NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_resource_discovery_omissions_scope_uq" UNIQUE("owner_id","connection_id","provider","parent_resource_id","omitted_resource_type"),
	CONSTRAINT "integration_resource_discovery_omissions_provider_valid" CHECK ("integration_resource_discovery_omissions"."provider" = 'azure_devops'),
	CONSTRAINT "integration_resource_discovery_omissions_type_valid" CHECK ("integration_resource_discovery_omissions"."omitted_resource_type" = 'repository'),
	CONSTRAINT "integration_resource_discovery_omissions_revision_valid" CHECK ("integration_resource_discovery_omissions"."confirmed_grant_revision" >= 1),
	CONSTRAINT "integration_resource_discovery_omissions_reason_valid" CHECK ("integration_resource_discovery_omissions"."status_reason" in ('permission_required', 'provider_unavailable'))
);
--> statement-breakpoint
ALTER TABLE "integration_connection_discovery_claims" ADD CONSTRAINT "integration_connection_discovery_claims_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connection_discovery_claims" ADD CONSTRAINT "integration_connection_discovery_claims_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."integration_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_resource_discovery_omissions" ADD CONSTRAINT "integration_resource_discovery_omissions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_resource_discovery_omissions" ADD CONSTRAINT "integration_resource_discovery_omissions_parent_fk" FOREIGN KEY ("owner_id","connection_id","provider","parent_resource_id") REFERENCES "public"."integration_resource_observations"("owner_id","connection_id","provider","resource_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_connection_discovery_claims_expiry_idx" ON "integration_connection_discovery_claims" USING btree ("claim_expires_at","owner_id","connection_id");--> statement-breakpoint
CREATE INDEX "integration_resource_discovery_omissions_connection_idx" ON "integration_resource_discovery_omissions" USING btree ("owner_id","connection_id","provider","parent_resource_id");