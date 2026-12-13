CREATE TABLE "task_attachment_uploads" (
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"issued_count" integer DEFAULT 1 NOT NULL,
	"first_issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachment_uploads_pk" PRIMARY KEY("owner_id","task_id","attachment_id"),
	CONSTRAINT "task_attachment_uploads_issued_count_valid" CHECK ("task_attachment_uploads"."issued_count" >= 1)
);
--> statement-breakpoint
CREATE INDEX "task_attachment_uploads_last_issued_idx" ON "task_attachment_uploads" USING btree ("last_issued_at");