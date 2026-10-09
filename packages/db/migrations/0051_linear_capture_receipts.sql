CREATE TABLE "linear_task_capture_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_digest" text NOT NULL,
	"provider" text DEFAULT 'linear' NOT NULL,
	"resource_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"created" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_task_capture_receipts_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "linear_task_capture_receipts_digest_valid" CHECK ("linear_task_capture_receipts"."request_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "linear_task_capture_receipts_provider_valid" CHECK ("linear_task_capture_receipts"."provider" = 'linear')
);
--> statement-breakpoint
ALTER TABLE "linear_task_capture_receipts" ADD CONSTRAINT "linear_task_capture_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_task_capture_receipts" ADD CONSTRAINT "linear_task_capture_receipts_task_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_task_capture_receipts" ADD CONSTRAINT "linear_task_capture_receipts_owned_link_fk" FOREIGN KEY ("owner_id","link_id") REFERENCES "public"."task_integration_source_links"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_task_capture_receipts" ADD CONSTRAINT "linear_task_capture_receipts_owned_resource_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_task_capture_receipts_owner_task_idx" ON "linear_task_capture_receipts" USING btree ("owner_id","task_id");