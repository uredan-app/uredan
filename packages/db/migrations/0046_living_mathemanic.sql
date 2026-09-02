CREATE TABLE "integration_source_mutation_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"operation" text NOT NULL,
	"request_hash" text NOT NULL,
	"task_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_source_mutation_receipts_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "integration_source_mutation_receipts_operation_valid" CHECK ("integration_source_mutation_receipts"."operation" = 'detach'),
	CONSTRAINT "integration_source_mutation_receipts_request_hash_valid" CHECK ("integration_source_mutation_receipts"."request_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "integration_source_mutation_receipts" ADD CONSTRAINT "integration_source_mutation_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_source_mutation_receipts_created_idx" ON "integration_source_mutation_receipts" USING btree ("created_at","owner_id");