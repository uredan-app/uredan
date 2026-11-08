CREATE TABLE "sync_client_receipt_horizons" (
	"owner_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"pruned_through_sequence" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_client_receipt_horizons_owner_client_pk" PRIMARY KEY("owner_id","client_id"),
	CONSTRAINT "sync_client_receipt_horizons_sequence_valid" CHECK ("sync_client_receipt_horizons"."pruned_through_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_sync_retention" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"change_horizon_revision" bigint DEFAULT 0 NOT NULL,
	"checkpoint_revision" bigint,
	"checkpoint_at" timestamp with time zone,
	"next_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changes_pruned_at" timestamp with time zone,
	"receipts_pruned_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_sync_retention_horizon_valid" CHECK ("task_sync_retention"."change_horizon_revision" >= 0),
	CONSTRAINT "task_sync_retention_checkpoint_valid" CHECK (("task_sync_retention"."checkpoint_revision" is null) = ("task_sync_retention"."checkpoint_at" is null) and ("task_sync_retention"."checkpoint_revision" is null or "task_sync_retention"."checkpoint_revision" >= 0))
);
--> statement-breakpoint
ALTER TABLE "sync_client_receipt_horizons" ADD CONSTRAINT "sync_client_receipt_horizons_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_retention" ADD CONSTRAINT "task_sync_retention_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_sync_retention_next_run_idx" ON "task_sync_retention" USING btree ("next_run_at","owner_id");