CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider_subject_id" uuid NOT NULL,
	"provider_account_hash" text NOT NULL,
	"provider_account_key_version" text NOT NULL,
	"grant_revision" integer DEFAULT 1 NOT NULL,
	"account_label" text NOT NULL,
	"granted_scopes" text[] NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_nonce" text NOT NULL,
	"secret_auth_tag" text NOT NULL,
	"secret_key_version" text NOT NULL,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"health" text DEFAULT 'healthy' NOT NULL,
	"state" text,
	"status_reason" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"retry_not_before" timestamp with time zone,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_connections_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "integration_connections_owner_id_subject_unique" UNIQUE("owner_id","id","provider_subject_id"),
	CONSTRAINT "integration_connections_provider_subject_unique" UNIQUE("provider_subject_id"),
	CONSTRAINT "integration_connections_account_hash_valid" CHECK ("integration_connections"."provider_account_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "integration_connections_key_versions_valid" CHECK ("integration_connections"."provider_account_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and "integration_connections"."secret_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "integration_connections_grant_revision_valid" CHECK ("integration_connections"."grant_revision" >= 1),
	CONSTRAINT "integration_connections_account_label_valid" CHECK (char_length(btrim("integration_connections"."account_label")) between 1 and 100),
	CONSTRAINT "integration_connections_scopes_valid" CHECK (cardinality("integration_connections"."granted_scopes") between 1 and 50 and array_position("integration_connections"."granted_scopes", null) is null),
	CONSTRAINT "integration_connections_secret_valid" CHECK (char_length("integration_connections"."secret_ciphertext") between 16 and 32768 and "integration_connections"."secret_ciphertext" ~ '^[A-Za-z0-9_-]+$' and "integration_connections"."secret_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "integration_connections"."secret_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$'),
	CONSTRAINT "integration_connections_health_valid" CHECK ("integration_connections"."health" in ('healthy', 'degraded', 'reauthorization_required', 'revoked')),
	CONSTRAINT "integration_connections_state_valid" CHECK ("integration_connections"."state" is null or "integration_connections"."state" in ('connecting', 'syncing', 'stale', 'paused', 'needs_attention', 'permission_required', 'disconnected')),
	CONSTRAINT "integration_connections_status_reason_valid" CHECK ("integration_connections"."status_reason" is null or "integration_connections"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "integration_connections_failure_count_valid" CHECK ("integration_connections"."consecutive_failures" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "integration_oauth_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"state_hash" text NOT NULL,
	"session_id_hash" text NOT NULL,
	"session_id_key_version" text NOT NULL,
	"mode" text NOT NULL,
	"authorization_intent" text NOT NULL,
	"expected_connection_id" uuid,
	"expected_provider_subject_id" uuid,
	"expected_grant_revision" integer,
	"payload_ciphertext" text NOT NULL,
	"payload_nonce" text NOT NULL,
	"payload_auth_tag" text NOT NULL,
	"payload_key_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"outcome" text,
	"resulting_connection_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_oauth_transactions_state_hash_unique" UNIQUE("state_hash"),
	CONSTRAINT "integration_oauth_transactions_provider_valid" CHECK ("integration_oauth_transactions"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "integration_oauth_transactions_state_hash_valid" CHECK ("integration_oauth_transactions"."state_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "integration_oauth_transactions_session_hash_valid" CHECK ("integration_oauth_transactions"."session_id_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "integration_oauth_transactions_session_key_version_valid" CHECK ("integration_oauth_transactions"."session_id_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "integration_oauth_transactions_mode_valid" CHECK ("integration_oauth_transactions"."mode" in ('connect', 'reconnect')),
	CONSTRAINT "integration_oauth_transactions_intent_valid" CHECK ("integration_oauth_transactions"."authorization_intent" in ('connect', 'repair_permissions')),
	CONSTRAINT "integration_oauth_transactions_reconnect_valid" CHECK (("integration_oauth_transactions"."mode" = 'connect' and "integration_oauth_transactions"."expected_connection_id" is null and "integration_oauth_transactions"."expected_provider_subject_id" is null and "integration_oauth_transactions"."expected_grant_revision" is null) or ("integration_oauth_transactions"."mode" = 'reconnect' and "integration_oauth_transactions"."expected_connection_id" is not null and "integration_oauth_transactions"."expected_provider_subject_id" is not null and "integration_oauth_transactions"."expected_grant_revision" >= 1)),
	CONSTRAINT "integration_oauth_transactions_payload_valid" CHECK (char_length("integration_oauth_transactions"."payload_ciphertext") between 16 and 8192 and "integration_oauth_transactions"."payload_ciphertext" ~ '^[A-Za-z0-9_-]+$' and "integration_oauth_transactions"."payload_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "integration_oauth_transactions"."payload_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$' and "integration_oauth_transactions"."payload_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "integration_oauth_transactions_consumed_valid" CHECK ("integration_oauth_transactions"."consumed_at" is null or "integration_oauth_transactions"."consumed_at" >= "integration_oauth_transactions"."created_at"),
	CONSTRAINT "integration_oauth_transactions_result_valid" CHECK (("integration_oauth_transactions"."outcome" is null and "integration_oauth_transactions"."resulting_connection_id" is null) or ("integration_oauth_transactions"."consumed_at" is not null and "integration_oauth_transactions"."outcome" in ('connected', 'already_connected', 'wrong_account', 'cancelled', 'permission_required', 'unsupported_account', 'error') and (("integration_oauth_transactions"."outcome" in ('connected', 'already_connected')) = ("integration_oauth_transactions"."resulting_connection_id" is not null)))),
	CONSTRAINT "integration_oauth_transactions_expiry_valid" CHECK ("integration_oauth_transactions"."expires_at" > "integration_oauth_transactions"."created_at" and "integration_oauth_transactions"."expires_at" <= "integration_oauth_transactions"."created_at" + interval '15 minutes')
);
--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_owner_subject_fk" FOREIGN KEY ("owner_id","provider_subject_id") REFERENCES "public"."integration_provider_subjects"("owner_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_oauth_transactions" ADD CONSTRAINT "integration_oauth_transactions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_oauth_transactions" ADD CONSTRAINT "integration_oauth_transactions_expected_connection_subject_fk" FOREIGN KEY ("owner_id","expected_connection_id","expected_provider_subject_id") REFERENCES "public"."integration_connections"("owner_id","id","provider_subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_oauth_transactions" ADD CONSTRAINT "integration_oauth_transactions_resulting_connection_fk" FOREIGN KEY ("owner_id","resulting_connection_id") REFERENCES "public"."integration_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_connections_owner_health_idx" ON "integration_connections" USING btree ("owner_id","health","connected_at","id");--> statement-breakpoint
CREATE INDEX "integration_connections_secret_key_rotation_idx" ON "integration_connections" USING btree ("secret_key_version","owner_id","id");--> statement-breakpoint
CREATE INDEX "integration_connections_retry_idx" ON "integration_connections" USING btree ("retry_not_before","health","owner_id","id");--> statement-breakpoint
CREATE INDEX "integration_oauth_transactions_owner_expires_idx" ON "integration_oauth_transactions" USING btree ("owner_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "integration_oauth_transactions_expiry_idx" ON "integration_oauth_transactions" USING btree ("expires_at","id");--> statement-breakpoint
CREATE INDEX "integration_oauth_transactions_payload_key_rotation_idx" ON "integration_oauth_transactions" USING btree ("payload_key_version","expires_at","owner_id","id");