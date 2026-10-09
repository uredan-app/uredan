CREATE TABLE "linear_connection_sync_states" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"grant_revision" integer NOT NULL,
	"scope_version" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"watermark" timestamp with time zone,
	"complete_reconciled_at" timestamp with time zone,
	"linked_cursor" uuid,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_connection_sync_states_pk" PRIMARY KEY("owner_id","connection_id"),
	CONSTRAINT "linear_connection_sync_states_revisions_valid" CHECK ("linear_connection_sync_states"."grant_revision" >= 1 and "linear_connection_sync_states"."scope_version" >= 1 and "linear_connection_sync_states"."version" >= 1),
	CONSTRAINT "linear_connection_sync_states_times_valid" CHECK (("linear_connection_sync_states"."watermark" is null or "linear_connection_sync_states"."watermark" <= "linear_connection_sync_states"."updated_at") and ("linear_connection_sync_states"."complete_reconciled_at" is null or "linear_connection_sync_states"."complete_reconciled_at" <= "linear_connection_sync_states"."updated_at") and "linear_connection_sync_states"."last_attempt_at" <= "linear_connection_sync_states"."updated_at" and "linear_connection_sync_states"."next_sync_at" <= "linear_connection_sync_states"."updated_at" + interval '15 minutes')
);
--> statement-breakpoint
ALTER TABLE "linear_connection_sync_states" ADD CONSTRAINT "linear_connection_sync_states_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."integration_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_connection_sync_states_due_idx" ON "linear_connection_sync_states" USING btree ("next_sync_at","last_attempt_at","owner_id","connection_id");