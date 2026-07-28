CREATE TABLE "sync_mutation_receipts" (
	"owner_id" uuid NOT NULL,
	"mutation_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"client_sequence" bigint NOT NULL,
	"task_id" uuid NOT NULL,
	"mutation_kind" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"conflict_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"applied_revision" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_mutation_receipts_owner_mutation_pk" PRIMARY KEY("owner_id","mutation_id"),
	CONSTRAINT "sync_mutation_receipts_client_sequence_valid" CHECK ("sync_mutation_receipts"."client_sequence" >= 0),
	CONSTRAINT "sync_mutation_receipts_mutation_kind_valid" CHECK ("sync_mutation_receipts"."mutation_kind" in ('create', 'patch', 'set-completion', 'place', 'delete')),
	CONSTRAINT "sync_mutation_receipts_request_hash_valid" CHECK (char_length("sync_mutation_receipts"."request_hash") = 64),
	CONSTRAINT "sync_mutation_receipts_status_valid" CHECK ("sync_mutation_receipts"."status" in ('applied', 'conflict', 'rejected')),
	CONSTRAINT "sync_mutation_receipts_conflict_fields_valid" CHECK (cardinality("sync_mutation_receipts"."conflict_fields") <= 10),
	CONSTRAINT "sync_mutation_receipts_applied_revision_valid" CHECK ("sync_mutation_receipts"."applied_revision" is null or "sync_mutation_receipts"."applied_revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "task_changes" (
	"owner_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"task_id" uuid NOT NULL,
	"change_kind" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_changes_owner_revision_pk" PRIMARY KEY("owner_id","revision","task_id"),
	CONSTRAINT "task_changes_revision_valid" CHECK ("task_changes"."revision" > 0),
	CONSTRAINT "task_changes_kind_valid" CHECK ("task_changes"."change_kind" in ('upsert', 'delete'))
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "position_key" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "revision" bigint;--> statement-breakpoint
ALTER TABLE "sync_mutation_receipts" ADD CONSTRAINT "sync_mutation_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_changes" ADD CONSTRAINT "task_changes_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_mutation_receipts_owner_client_sequence_idx" ON "sync_mutation_receipts" USING btree ("owner_id","client_id","client_sequence");--> statement-breakpoint
CREATE INDEX "task_changes_owner_task_revision_idx" ON "task_changes" USING btree ("owner_id","task_id","revision");