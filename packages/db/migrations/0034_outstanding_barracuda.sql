CREATE TABLE "integration_provider_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_instance" text NOT NULL,
	"provider_subject_hash" text NOT NULL,
	"provider_subject_key_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_provider_subjects_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_provider_subjects_identity_unique" UNIQUE("provider","provider_instance","provider_subject_hash"),
	CONSTRAINT "integration_provider_subjects_provider_valid" CHECK ("integration_provider_subjects"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "integration_provider_subjects_instance_valid" CHECK (char_length(btrim("integration_provider_subjects"."provider_instance")) between 1 and 512),
	CONSTRAINT "integration_provider_subjects_subject_hash_valid" CHECK ("integration_provider_subjects"."provider_subject_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "integration_provider_subjects_key_version_valid" CHECK ("integration_provider_subjects"."provider_subject_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$')
);
--> statement-breakpoint
ALTER TABLE "external_work_items" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "external_work_items" ADD COLUMN "resource_type" text;--> statement-breakpoint
ALTER TABLE "external_work_items" ADD COLUMN "provider_resource_id" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "resource_type" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "provider_resource_id" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "relationship_mode" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "direction_policy_version" text;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "detached_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_external_work_links" ADD COLUMN "detached_reason" text;--> statement-breakpoint
ALTER TABLE "work_source_connections" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "work_source_connections" ADD COLUMN "provider_subject_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_provider_subjects" ADD CONSTRAINT "integration_provider_subjects_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_provider_subjects_owner_provider_idx" ON "integration_provider_subjects" USING btree ("owner_id","provider","provider_instance","created_at","id");