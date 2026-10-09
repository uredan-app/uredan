CREATE TABLE "linear_issue_publications" (
	"owner_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"task_version" integer NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"viewer_id" uuid NOT NULL,
	"workspace_url_key" text NOT NULL,
	"grant_revision" integer NOT NULL,
	"scope_version" integer NOT NULL,
	"team_id" uuid NOT NULL,
	"project_id" uuid,
	"policy_digest" text NOT NULL,
	"catalog_digest" text NOT NULL,
	"review_digest" text NOT NULL,
	"content_digest" text NOT NULL,
	"request_digest" text NOT NULL,
	"conformance_digest" text NOT NULL,
	"review_expires_at" timestamp with time zone NOT NULL,
	"recovery_issue_id" uuid,
	"state" text NOT NULL,
	"dispatch_token" uuid NOT NULL,
	"dispatch_expires_at" timestamp with time zone NOT NULL,
	"issue_id" uuid,
	"issue_identifier" text,
	"issue_url" text,
	"acknowledged_at" timestamp with time zone,
	"linked_source_id" uuid,
	"linked_at" timestamp with time zone,
	"non_creation_reason" text,
	"non_creation_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_issue_publications_pk" PRIMARY KEY("owner_id","operation_id"),
	CONSTRAINT "linear_issue_publications_versions_valid" CHECK ("linear_issue_publications"."task_version" >= 0 and "linear_issue_publications"."grant_revision" >= 1 and "linear_issue_publications"."scope_version" >= 1),
	CONSTRAINT "linear_issue_publications_url_key_valid" CHECK ("linear_issue_publications"."workspace_url_key" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,99}$'),
	CONSTRAINT "linear_issue_publications_digests_valid" CHECK ("linear_issue_publications"."policy_digest" ~ '^[a-f0-9]{64}$' and "linear_issue_publications"."catalog_digest" ~ '^[a-f0-9]{64}$' and "linear_issue_publications"."review_digest" ~ '^[a-f0-9]{64}$' and "linear_issue_publications"."content_digest" ~ '^[a-f0-9]{64}$' and "linear_issue_publications"."request_digest" ~ '^[a-f0-9]{64}$' and "linear_issue_publications"."conformance_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "linear_issue_publications_state_valid" CHECK ("linear_issue_publications"."state" in ('dispatching', 'creation_uncertain', 'provider_acknowledged', 'linked', 'not_created')),
	CONSTRAINT "linear_issue_publications_result_valid" CHECK (coalesce(
      ("linear_issue_publications"."state" in ('dispatching','creation_uncertain','not_created') and "linear_issue_publications"."issue_id" is null and "linear_issue_publications"."issue_identifier" is null and "linear_issue_publications"."issue_url" is null and "linear_issue_publications"."acknowledged_at" is null)
      or ("linear_issue_publications"."state" in ('provider_acknowledged','linked') and "linear_issue_publications"."issue_id" is not null and "linear_issue_publications"."issue_identifier" ~ '^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$' and char_length("linear_issue_publications"."issue_identifier") <= 100 and char_length("linear_issue_publications"."issue_url") between 1 and 2048 and "linear_issue_publications"."issue_url" ~ ('^https://linear[.]app/' || "linear_issue_publications"."workspace_url_key" || '/issue/' || "linear_issue_publications"."issue_identifier" || '(/[A-Za-z0-9][A-Za-z0-9-]{0,249})?$') and "linear_issue_publications"."acknowledged_at" >= "linear_issue_publications"."created_at" and ("linear_issue_publications"."recovery_issue_id" is null or "linear_issue_publications"."recovery_issue_id" = "linear_issue_publications"."issue_id")),false)),
	CONSTRAINT "linear_issue_publications_link_valid" CHECK (("linear_issue_publications"."state" = 'linked' and "linear_issue_publications"."linked_source_id" is not null and "linear_issue_publications"."linked_at" is not null and "linear_issue_publications"."linked_at" >= "linear_issue_publications"."acknowledged_at") or ("linear_issue_publications"."state" <> 'linked' and "linear_issue_publications"."linked_source_id" is null and "linear_issue_publications"."linked_at" is null)),
	CONSTRAINT "linear_issue_publications_noncreation_valid" CHECK (coalesce(("linear_issue_publications"."state" = 'not_created' and "linear_issue_publications"."non_creation_reason" in ('request_not_sent','provider_rejection_confirmed') and "linear_issue_publications"."non_creation_at" >= "linear_issue_publications"."created_at") or ("linear_issue_publications"."state" <> 'not_created' and "linear_issue_publications"."non_creation_reason" is null and "linear_issue_publications"."non_creation_at" is null),false)),
	CONSTRAINT "linear_issue_publications_timing_valid" CHECK ("linear_issue_publications"."updated_at" >= coalesce("linear_issue_publications"."linked_at", "linear_issue_publications"."acknowledged_at", "linear_issue_publications"."non_creation_at", "linear_issue_publications"."created_at") and "linear_issue_publications"."review_expires_at" > "linear_issue_publications"."created_at" and "linear_issue_publications"."review_expires_at" <= "linear_issue_publications"."created_at" + interval '10 minutes' and "linear_issue_publications"."dispatch_expires_at" = "linear_issue_publications"."created_at" + interval '2 minutes')
);
--> statement-breakpoint
ALTER TABLE "linear_issue_publications" ADD CONSTRAINT "linear_issue_publications_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_issue_publications" ADD CONSTRAINT "linear_issue_publications_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "linear_issue_publications_pending_task_uq" ON "linear_issue_publications" USING btree ("owner_id","task_id") WHERE "linear_issue_publications"."state" in ('dispatching','creation_uncertain','provider_acknowledged');--> statement-breakpoint
CREATE UNIQUE INDEX "linear_issue_publications_exact_issue_uq" ON "linear_issue_publications" USING btree ("owner_id","workspace_id",coalesce("issue_id", "recovery_issue_id")) WHERE coalesce("linear_issue_publications"."issue_id", "linear_issue_publications"."recovery_issue_id") is not null;--> statement-breakpoint
CREATE INDEX "linear_issue_publications_owner_task_idx" ON "linear_issue_publications" USING btree ("owner_id","task_id","created_at","operation_id");