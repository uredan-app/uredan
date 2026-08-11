CREATE TABLE "calendar_event_planner_states" (
	"owner_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"disposition" text NOT NULL,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_planner_states_pk" PRIMARY KEY("owner_id","event_id"),
	CONSTRAINT "calendar_event_planner_states_disposition_valid" CHECK (("calendar_event_planner_states"."disposition" = 'dismissed' and "calendar_event_planner_states"."task_id" is null) or ("calendar_event_planner_states"."disposition" = 'task_created' and "calendar_event_planner_states"."task_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "calendar_event_observations" ADD COLUMN "availability" text;--> statement-breakpoint
ALTER TABLE "calendar_event_planner_states" ADD CONSTRAINT "calendar_event_planner_states_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_planner_states" ADD CONSTRAINT "calendar_event_planner_states_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_planner_states" ADD CONSTRAINT "calendar_event_planner_states_owner_event_fk" FOREIGN KEY ("owner_id","event_id") REFERENCES "public"."calendar_events"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_event_planner_states_owner_disposition_idx" ON "calendar_event_planner_states" USING btree ("owner_id","disposition","event_id");