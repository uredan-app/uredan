CREATE TABLE "daily_planning_sessions" (
	"owner_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"current_step" text DEFAULT 'review' NOT NULL,
	"completed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_planning_sessions_owner_date_pk" PRIMARY KEY("owner_id","local_date"),
	CONSTRAINT "daily_planning_sessions_step_valid" CHECK ("daily_planning_sessions"."current_step" in ('review', 'choose', 'estimate', 'balance', 'order')),
	CONSTRAINT "daily_planning_sessions_version_valid" CHECK ("daily_planning_sessions"."version" >= 1),
	CONSTRAINT "daily_planning_sessions_completion_valid" CHECK ("daily_planning_sessions"."completed_at" is null or "daily_planning_sessions"."completed_at" >= "daily_planning_sessions"."created_at")
);
--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "daily_capacity_minutes" integer;--> statement-breakpoint
ALTER TABLE "daily_planning_sessions" ADD CONSTRAINT "daily_planning_sessions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;
