ALTER TABLE "task_attachment_cleanup" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "task_attachment_cleanup" ADD COLUMN "ready_at" timestamp with time zone;