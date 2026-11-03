CREATE TABLE "azure_devops_task_capture_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_digest" text NOT NULL,
	"provider" text DEFAULT 'azure_devops' NOT NULL,
	"resource_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"created" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "azure_devops_task_capture_receipts_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "azure_devops_task_capture_receipts_digest_valid" CHECK ("azure_devops_task_capture_receipts"."request_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "azure_devops_task_capture_receipts_provider_valid" CHECK ("azure_devops_task_capture_receipts"."provider" = 'azure_devops')
);
--> statement-breakpoint
CREATE TABLE "azure_devops_task_source_snapshots" (
	"owner_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"provider" text DEFAULT 'azure_devops' NOT NULL,
	"item_kind" text NOT NULL,
	"source_number" integer NOT NULL,
	"title" text NOT NULL,
	"type_label" text NOT NULL,
	"state_label" text NOT NULL,
	"organization_label" text NOT NULL,
	"project_label" text NOT NULL,
	"repository_label" text,
	"external_url" text NOT NULL,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "azure_devops_task_source_snapshots_pk" PRIMARY KEY("owner_id","resource_id"),
	CONSTRAINT "azure_devops_task_source_snapshots_shape_valid" CHECK ("azure_devops_task_source_snapshots"."provider" = 'azure_devops' and "azure_devops_task_source_snapshots"."item_kind" in ('work_item', 'pull_request') and "azure_devops_task_source_snapshots"."source_number" > 0 and (("azure_devops_task_source_snapshots"."item_kind" = 'work_item' and "azure_devops_task_source_snapshots"."repository_label" is null) or ("azure_devops_task_source_snapshots"."item_kind" = 'pull_request' and "azure_devops_task_source_snapshots"."repository_label" is not null))),
	CONSTRAINT "azure_devops_task_source_snapshots_text_valid" CHECK (char_length("azure_devops_task_source_snapshots"."title") between 1 and 500 and char_length("azure_devops_task_source_snapshots"."type_label") between 1 and 128 and char_length("azure_devops_task_source_snapshots"."state_label") between 1 and 128 and char_length("azure_devops_task_source_snapshots"."organization_label") between 1 and 220 and char_length("azure_devops_task_source_snapshots"."project_label") between 1 and 220 and ("azure_devops_task_source_snapshots"."repository_label" is null or char_length("azure_devops_task_source_snapshots"."repository_label") between 1 and 220) and char_length("azure_devops_task_source_snapshots"."external_url") between 1 and 2048 and "azure_devops_task_source_snapshots"."external_url" ~ '^https://')
);
--> statement-breakpoint
ALTER TABLE "azure_devops_task_capture_receipts" ADD CONSTRAINT "azure_devops_task_capture_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "azure_devops_task_capture_receipts" ADD CONSTRAINT "azure_devops_task_capture_receipts_task_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "azure_devops_task_capture_receipts" ADD CONSTRAINT "azure_devops_task_capture_receipts_owned_link_fk" FOREIGN KEY ("owner_id","link_id") REFERENCES "public"."task_integration_source_links"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "azure_devops_task_capture_receipts" ADD CONSTRAINT "azure_devops_task_capture_receipts_owned_resource_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "azure_devops_task_source_snapshots" ADD CONSTRAINT "azure_devops_task_source_snapshots_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "azure_devops_task_source_snapshots" ADD CONSTRAINT "azure_devops_task_source_snapshots_resource_fk" FOREIGN KEY ("owner_id","resource_id","provider") REFERENCES "public"."integration_source_resources"("owner_id","id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "azure_devops_task_capture_receipts_owner_task_idx" ON "azure_devops_task_capture_receipts" USING btree ("owner_id","task_id");