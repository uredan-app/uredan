CREATE TABLE "task_work_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"oauth_client_id" text,
	"provider" text NOT NULL,
	"client_name" text NOT NULL,
	"role" text NOT NULL,
	"status" text NOT NULL,
	"reference_id" text,
	"reference_url" text,
	"version" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "task_work_sessions_provider_valid" CHECK ("task_work_sessions"."provider" ~ '^[a-z][a-z0-9-]{0,49}$'),
	CONSTRAINT "task_work_sessions_client_name_valid" CHECK (char_length(btrim("task_work_sessions"."client_name")) between 1 and 80),
	CONSTRAINT "task_work_sessions_oauth_client_valid" CHECK ("task_work_sessions"."oauth_client_id" is null or char_length("task_work_sessions"."oauth_client_id") between 1 and 512),
	CONSTRAINT "task_work_sessions_role_valid" CHECK ("task_work_sessions"."role" in ('worker', 'reviewer', 'verifier')),
	CONSTRAINT "task_work_sessions_status_valid" CHECK ("task_work_sessions"."status" in ('working', 'waiting', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "task_work_sessions_reference_id_valid" CHECK ("task_work_sessions"."reference_id" is null or char_length(btrim("task_work_sessions"."reference_id")) between 1 and 500),
	CONSTRAINT "task_work_sessions_reference_url_valid" CHECK ("task_work_sessions"."reference_url" is null or (char_length("task_work_sessions"."reference_url") <= 2048 and ("task_work_sessions"."reference_url" like 'https://%' or "task_work_sessions"."reference_url" like 'codex:%'))),
	CONSTRAINT "task_work_sessions_version_valid" CHECK ("task_work_sessions"."version" >= 1),
	CONSTRAINT "task_work_sessions_finished_state_valid" CHECK (("task_work_sessions"."status" in ('completed', 'failed', 'cancelled')) = ("task_work_sessions"."finished_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "task_work_sessions" ADD CONSTRAINT "task_work_sessions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_work_sessions" ADD CONSTRAINT "task_work_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_work_sessions_owner_task_status_idx" ON "task_work_sessions" USING btree ("owner_id","task_id","status","started_at");--> statement-breakpoint
CREATE INDEX "task_work_sessions_owner_client_idx" ON "task_work_sessions" USING btree ("owner_id","oauth_client_id");