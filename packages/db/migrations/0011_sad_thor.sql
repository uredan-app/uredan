CREATE TABLE "task_attachment_cleanup" (
	"pathname" text PRIMARY KEY NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachment_cleanup_attempts_valid" CHECK ("task_attachment_cleanup"."attempts" >= 0),
	CONSTRAINT "task_attachment_cleanup_error_valid" CHECK ("task_attachment_cleanup"."last_error_code" is null or char_length("task_attachment_cleanup"."last_error_code") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "task_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"pathname" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachments_filename_valid" CHECK (char_length(btrim("task_attachments"."filename")) between 1 and 240),
	CONSTRAINT "task_attachments_content_type_valid" CHECK (char_length(btrim("task_attachments"."content_type")) between 1 and 200),
	CONSTRAINT "task_attachments_size_valid" CHECK ("task_attachments"."size_bytes" between 1 and 26214400),
	CONSTRAINT "task_attachments_pathname_valid" CHECK (char_length("task_attachments"."pathname") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_attachment_cleanup_created_idx" ON "task_attachment_cleanup" USING btree ("created_at","pathname");--> statement-breakpoint
CREATE UNIQUE INDEX "task_attachments_pathname_uidx" ON "task_attachments" USING btree ("pathname");--> statement-breakpoint
CREATE INDEX "task_attachments_owner_created_idx" ON "task_attachments" USING btree ("owner_id","created_at","id");--> statement-breakpoint
CREATE INDEX "task_attachments_owner_task_created_idx" ON "task_attachments" USING btree ("owner_id","task_id","created_at","id");