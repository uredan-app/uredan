ALTER TABLE "profiles" ADD COLUMN "working_hours_start_minutes" integer;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "working_hours_end_minutes" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "planned_start_minutes" integer;