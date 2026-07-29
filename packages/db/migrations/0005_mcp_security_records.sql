CREATE TABLE "mcp_audit_events" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"client_id_hash" text NOT NULL,
	"tool" text NOT NULL,
	"category" text NOT NULL,
	"outcome" text DEFAULT 'started' NOT NULL,
	"reason" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	CONSTRAINT "mcp_audit_events_client_hash_valid" CHECK ("mcp_audit_events"."client_id_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "mcp_audit_events_tool_valid" CHECK ("mcp_audit_events"."tool" ~ '^[a-z][a-z0-9_.-]{0,99}$'),
	CONSTRAINT "mcp_audit_events_category_valid" CHECK ("mcp_audit_events"."category" in ('read', 'write', 'delete')),
	CONSTRAINT "mcp_audit_events_outcome_valid" CHECK ("mcp_audit_events"."outcome" in ('started', 'succeeded', 'denied', 'failed')),
	CONSTRAINT "mcp_audit_events_reason_valid" CHECK ("mcp_audit_events"."reason" is null or "mcp_audit_events"."reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "mcp_audit_events_terminal_valid" CHECK ((
        "mcp_audit_events"."outcome" = 'started'
        and "mcp_audit_events"."reason" is null
        and "mcp_audit_events"."finished_at" is null
        and "mcp_audit_events"."duration_ms" is null
      ) or (
        "mcp_audit_events"."outcome" = 'succeeded'
        and "mcp_audit_events"."reason" is null
        and "mcp_audit_events"."finished_at" is not null
        and "mcp_audit_events"."duration_ms" is not null
      ) or (
        "mcp_audit_events"."outcome" in ('denied', 'failed')
        and "mcp_audit_events"."reason" is not null
        and "mcp_audit_events"."finished_at" is not null
        and "mcp_audit_events"."duration_ms" is not null
      )),
	CONSTRAINT "mcp_audit_events_duration_valid" CHECK ("mcp_audit_events"."duration_ms" is null or "mcp_audit_events"."duration_ms" >= 0),
	CONSTRAINT "mcp_audit_events_finished_at_valid" CHECK ("mcp_audit_events"."finished_at" is null or "mcp_audit_events"."finished_at" >= "mcp_audit_events"."started_at")
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"token_subject_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id_hash" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_grants_subject_hash_valid" CHECK ("mcp_oauth_grants"."token_subject_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "mcp_oauth_grants_client_id_valid" CHECK (char_length(btrim("mcp_oauth_grants"."client_id")) between 1 and 512),
	CONSTRAINT "mcp_oauth_grants_session_hash_valid" CHECK ("mcp_oauth_grants"."session_id_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "mcp_oauth_grants_scopes_valid" CHECK (cardinality("mcp_oauth_grants"."scopes") <= 32),
	CONSTRAINT "mcp_oauth_grants_last_used_valid" CHECK ("mcp_oauth_grants"."last_used_at" >= "mcp_oauth_grants"."connected_at"),
	CONSTRAINT "mcp_oauth_grants_revoked_at_valid" CHECK ("mcp_oauth_grants"."revoked_at" is null or "mcp_oauth_grants"."revoked_at" >= "mcp_oauth_grants"."connected_at")
);
--> statement-breakpoint
ALTER TABLE "mcp_audit_events" ADD CONSTRAINT "mcp_audit_events_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_grants" ADD CONSTRAINT "mcp_oauth_grants_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_audit_events_owner_started_idx" ON "mcp_audit_events" USING btree ("owner_id","started_at");--> statement-breakpoint
CREATE INDEX "mcp_audit_events_outcome_started_idx" ON "mcp_audit_events" USING btree ("outcome","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_grants_owner_session_idx" ON "mcp_oauth_grants" USING btree ("owner_id","session_id_hash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_grants_owner_revoked_connected_idx" ON "mcp_oauth_grants" USING btree ("owner_id","revoked_at","connected_at");