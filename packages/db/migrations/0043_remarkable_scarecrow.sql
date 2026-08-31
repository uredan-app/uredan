CREATE TABLE "external_draft_commands" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"connection_grant_revision" integer NOT NULL,
	"task_id" uuid NOT NULL,
	"task_version" integer NOT NULL,
	"preview_revision" integer NOT NULL,
	"preview_digest" text NOT NULL,
	"content_digest" text NOT NULL,
	"request_digest" text NOT NULL,
	"state" text DEFAULT 'retryable_before_dispatch' NOT NULL,
	"command_ciphertext" text NOT NULL,
	"command_nonce" text NOT NULL,
	"command_auth_tag" text NOT NULL,
	"command_key_version" text NOT NULL,
	"payload_expires_at" timestamp with time zone NOT NULL,
	"dispatch_started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_draft_commands_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "external_draft_commands_provider_valid" CHECK ("external_draft_commands"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "external_draft_commands_versions_valid" CHECK ("external_draft_commands"."connection_grant_revision" >= 1 and "external_draft_commands"."task_version" >= 0 and "external_draft_commands"."preview_revision" >= 1),
	CONSTRAINT "external_draft_commands_digests_valid" CHECK ("external_draft_commands"."preview_digest" ~ '^[a-f0-9]{64}$' and "external_draft_commands"."content_digest" ~ '^[a-f0-9]{64}$' and "external_draft_commands"."request_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "external_draft_commands_state_valid" CHECK ("external_draft_commands"."state" in ('retryable_before_dispatch', 'dispatching', 'creation_uncertain', 'provider_acknowledged')),
	CONSTRAINT "external_draft_commands_dispatch_valid" CHECK (("external_draft_commands"."state" = 'retryable_before_dispatch' and "external_draft_commands"."dispatch_started_at" is null) or ("external_draft_commands"."state" in ('dispatching', 'creation_uncertain', 'provider_acknowledged') and "external_draft_commands"."dispatch_started_at" is not null)),
	CONSTRAINT "external_draft_commands_envelope_valid" CHECK (char_length("external_draft_commands"."command_ciphertext") between 16 and 1398102 and "external_draft_commands"."command_ciphertext" ~ '^[A-Za-z0-9_-]+$' and "external_draft_commands"."command_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "external_draft_commands"."command_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$' and "external_draft_commands"."command_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "external_draft_commands_timestamps_valid" CHECK ("external_draft_commands"."payload_expires_at" > "external_draft_commands"."created_at" and "external_draft_commands"."updated_at" >= "external_draft_commands"."created_at" and ("external_draft_commands"."dispatch_started_at" is null or "external_draft_commands"."dispatch_started_at" >= "external_draft_commands"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "external_draft_receipts" (
	"owner_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"connection_grant_revision" integer NOT NULL,
	"task_id" uuid NOT NULL,
	"task_version" integer NOT NULL,
	"preview_revision" integer NOT NULL,
	"preview_digest" text NOT NULL,
	"content_digest" text NOT NULL,
	"request_digest" text NOT NULL,
	"status" text NOT NULL,
	"provider_draft_id" text,
	"provider_draft_url" text,
	"recorded_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_draft_receipts_pk" PRIMARY KEY("owner_id","idempotency_key"),
	CONSTRAINT "external_draft_receipts_provider_valid" CHECK ("external_draft_receipts"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "external_draft_receipts_versions_valid" CHECK ("external_draft_receipts"."connection_grant_revision" >= 1 and "external_draft_receipts"."task_version" >= 0 and "external_draft_receipts"."preview_revision" >= 1),
	CONSTRAINT "external_draft_receipts_digests_valid" CHECK ("external_draft_receipts"."preview_digest" ~ '^[a-f0-9]{64}$' and "external_draft_receipts"."content_digest" ~ '^[a-f0-9]{64}$' and "external_draft_receipts"."request_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "external_draft_receipts_result_valid" CHECK (("external_draft_receipts"."status" = 'creation_uncertain' and "external_draft_receipts"."provider_draft_id" is null and "external_draft_receipts"."provider_draft_url" is null) or ("external_draft_receipts"."status" = 'provider_acknowledged' and "external_draft_receipts"."provider_draft_id" is not null and char_length(btrim("external_draft_receipts"."provider_draft_id")) between 1 and 512 and ("external_draft_receipts"."provider_draft_url" is null or (char_length("external_draft_receipts"."provider_draft_url") between 1 and 2048 and "external_draft_receipts"."provider_draft_url" like 'https://%')))),
	CONSTRAINT "external_draft_receipts_timestamps_valid" CHECK ("external_draft_receipts"."recorded_at" >= "external_draft_receipts"."created_at")
);
--> statement-breakpoint
ALTER TABLE "external_draft_commands" ADD CONSTRAINT "external_draft_commands_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_draft_commands" ADD CONSTRAINT "external_draft_commands_connection_subject_fk" FOREIGN KEY ("owner_id","connection_id","provider_subject_id") REFERENCES "public"."integration_connections"("owner_id","id","provider_subject_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_draft_receipts" ADD CONSTRAINT "external_draft_receipts_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_draft_commands_owner_task_idx" ON "external_draft_commands" USING btree ("owner_id","task_id","created_at","idempotency_key");--> statement-breakpoint
CREATE INDEX "external_draft_commands_payload_expiry_idx" ON "external_draft_commands" USING btree ("payload_expires_at","state","owner_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "external_draft_receipts_owner_task_idx" ON "external_draft_receipts" USING btree ("owner_id","task_id","recorded_at","idempotency_key");
