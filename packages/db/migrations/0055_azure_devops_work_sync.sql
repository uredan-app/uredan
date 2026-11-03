CREATE TABLE "azure_devops_work_sync_states" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"grant_revision" integer NOT NULL,
	"next_sync_at" timestamp with time zone NOT NULL,
	"last_attempt_at" timestamp with time zone NOT NULL,
	"last_completed_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"failed_scopes" integer DEFAULT 0 NOT NULL,
	"outcome" text NOT NULL,
	"status_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "azure_devops_work_sync_states_pk" PRIMARY KEY("owner_id","connection_id"),
	CONSTRAINT "azure_devops_work_sync_states_counts_valid" CHECK ("azure_devops_work_sync_states"."grant_revision" >= 1 and "azure_devops_work_sync_states"."consecutive_failures" between 0 and 1000 and "azure_devops_work_sync_states"."failed_scopes" between 0 and 1000),
	CONSTRAINT "azure_devops_work_sync_states_outcome_valid" CHECK ("azure_devops_work_sync_states"."outcome" in ('confirmed', 'partial', 'deferred', 'failed') and ("azure_devops_work_sync_states"."status_reason" is null or "azure_devops_work_sync_states"."status_reason" ~ '^[a-z][a-z0-9_]{0,63}$')),
	CONSTRAINT "azure_devops_work_sync_states_times_valid" CHECK ("azure_devops_work_sync_states"."last_attempt_at" <= "azure_devops_work_sync_states"."updated_at" and ("azure_devops_work_sync_states"."last_completed_at" is null or "azure_devops_work_sync_states"."last_completed_at" <= "azure_devops_work_sync_states"."updated_at") and "azure_devops_work_sync_states"."next_sync_at" <= "azure_devops_work_sync_states"."updated_at" + interval '1 day')
);
--> statement-breakpoint
ALTER TABLE "azure_devops_work_sync_states" ADD CONSTRAINT "azure_devops_work_sync_states_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."integration_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "azure_devops_work_sync_states_due_idx" ON "azure_devops_work_sync_states" USING btree ("next_sync_at","owner_id","connection_id");