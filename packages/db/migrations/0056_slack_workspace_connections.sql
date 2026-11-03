CREATE TABLE "slack_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"installation_hash" text NOT NULL,
	"installation_key_version" text NOT NULL,
	"is_enterprise_install" boolean NOT NULL,
	"workspace_label" text NOT NULL,
	"granted_scopes" text[] NOT NULL,
	"grant_revision" integer DEFAULT 1 NOT NULL,
	"secret_ciphertext" text,
	"secret_nonce" text,
	"secret_auth_tag" text,
	"secret_key_version" text,
	"access_token_expires_at" timestamp with time zone,
	"health" text DEFAULT 'healthy' NOT NULL,
	"state" text,
	"status_reason" text,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_confirmed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_installations_installation_hash_unique" UNIQUE("installation_hash"),
	CONSTRAINT "slack_installations_installation_hash_valid" CHECK ("slack_installations"."installation_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "slack_installations_key_versions_valid" CHECK ("slack_installations"."installation_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' and ("slack_installations"."secret_key_version" is null or "slack_installations"."secret_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$')),
	CONSTRAINT "slack_installations_workspace_label_valid" CHECK (char_length(btrim("slack_installations"."workspace_label")) between 1 and 100),
	CONSTRAINT "slack_installations_scopes_valid" CHECK (cardinality("slack_installations"."granted_scopes") between 0 and 4 and array_position("slack_installations"."granted_scopes", null) is null and "slack_installations"."granted_scopes" <@ array['commands', 'app_mentions:read', 'chat:write', 'lists:write']::text[]),
	CONSTRAINT "slack_installations_grant_revision_valid" CHECK ("slack_installations"."grant_revision" >= 1),
	CONSTRAINT "slack_installations_secret_valid" CHECK (("slack_installations"."secret_ciphertext" is null and "slack_installations"."secret_nonce" is null and "slack_installations"."secret_auth_tag" is null and "slack_installations"."secret_key_version" is null) or (char_length("slack_installations"."secret_ciphertext") between 16 and 32768 and "slack_installations"."secret_ciphertext" ~ '^[A-Za-z0-9_-]+$' and "slack_installations"."secret_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "slack_installations"."secret_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$' and "slack_installations"."secret_key_version" is not null)),
	CONSTRAINT "slack_installations_health_valid" CHECK ("slack_installations"."health" in ('healthy', 'degraded', 'reauthorization_required', 'revoked')),
	CONSTRAINT "slack_installations_state_valid" CHECK ("slack_installations"."state" is null or "slack_installations"."state" in ('connecting', 'permission_required', 'stale', 'disconnected')),
	CONSTRAINT "slack_installations_status_reason_valid" CHECK ("slack_installations"."status_reason" is null or "slack_installations"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "slack_installations_revocation_valid" CHECK (("slack_installations"."health" = 'revoked') = ("slack_installations"."revoked_at" is not null) and ("slack_installations"."revoked_at" is null or "slack_installations"."secret_ciphertext" is null))
);
--> statement-breakpoint
CREATE TABLE "slack_oauth_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"state_hash" text NOT NULL,
	"session_id_hash" text NOT NULL,
	"session_id_key_version" text NOT NULL,
	"expected_binding_id" uuid,
	"payload_ciphertext" text NOT NULL,
	"payload_nonce" text NOT NULL,
	"payload_auth_tag" text NOT NULL,
	"payload_key_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_oauth_transactions_state_hash_unique" UNIQUE("state_hash"),
	CONSTRAINT "slack_oauth_transactions_purpose_valid" CHECK (("slack_oauth_transactions"."purpose" in ('install', 'link') and "slack_oauth_transactions"."expected_binding_id" is null) or ("slack_oauth_transactions"."purpose" = 'reconnect' and "slack_oauth_transactions"."expected_binding_id" is not null)),
	CONSTRAINT "slack_oauth_transactions_hashes_valid" CHECK ("slack_oauth_transactions"."state_hash" ~ '^[a-f0-9]{64}$' and "slack_oauth_transactions"."session_id_hash" ~ '^[a-f0-9]{64}$' and "slack_oauth_transactions"."session_id_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "slack_oauth_transactions_payload_valid" CHECK (char_length("slack_oauth_transactions"."payload_ciphertext") between 16 and 8192 and "slack_oauth_transactions"."payload_ciphertext" ~ '^[A-Za-z0-9_-]+$' and "slack_oauth_transactions"."payload_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "slack_oauth_transactions"."payload_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$' and "slack_oauth_transactions"."payload_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "slack_oauth_transactions_expiry_valid" CHECK ("slack_oauth_transactions"."expires_at" > "slack_oauth_transactions"."created_at" and "slack_oauth_transactions"."expires_at" <= "slack_oauth_transactions"."created_at" + interval '15 minutes' and ("slack_oauth_transactions"."consumed_at" is null or "slack_oauth_transactions"."consumed_at" >= "slack_oauth_transactions"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "slack_user_bindings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"installation_id" uuid NOT NULL,
	"slack_user_hash" text NOT NULL,
	"slack_user_key_version" text NOT NULL,
	"health" text DEFAULT 'healthy' NOT NULL,
	"status_reason" text,
	"last_action" text NOT NULL,
	"last_action_at" timestamp with time zone DEFAULT now() NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_user_bindings_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "slack_user_bindings_user_hash_valid" CHECK ("slack_user_bindings"."slack_user_hash" ~ '^[a-f0-9]{64}$' and "slack_user_bindings"."slack_user_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "slack_user_bindings_health_valid" CHECK ("slack_user_bindings"."health" in ('healthy', 'degraded', 'reauthorization_required', 'revoked')),
	CONSTRAINT "slack_user_bindings_status_reason_valid" CHECK ("slack_user_bindings"."status_reason" is null or "slack_user_bindings"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "slack_user_bindings_last_action_valid" CHECK ("slack_user_bindings"."last_action" in ('linked', 'reconnected')),
	CONSTRAINT "slack_user_bindings_revocation_valid" CHECK (("slack_user_bindings"."health" = 'revoked') = ("slack_user_bindings"."revoked_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "slack_oauth_transactions" ADD CONSTRAINT "slack_oauth_transactions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_oauth_transactions" ADD CONSTRAINT "slack_oauth_transactions_expected_binding_fk" FOREIGN KEY ("owner_id","expected_binding_id") REFERENCES "public"."slack_user_bindings"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_user_bindings" ADD CONSTRAINT "slack_user_bindings_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slack_user_bindings" ADD CONSTRAINT "slack_user_bindings_installation_id_slack_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."slack_installations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slack_installations_secret_key_rotation_idx" ON "slack_installations" USING btree ("secret_key_version","id");--> statement-breakpoint
CREATE INDEX "slack_oauth_transactions_owner_expires_idx" ON "slack_oauth_transactions" USING btree ("owner_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "slack_oauth_transactions_expiry_idx" ON "slack_oauth_transactions" USING btree ("expires_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_user_bindings_active_user_unique" ON "slack_user_bindings" USING btree ("installation_id","slack_user_hash") WHERE "slack_user_bindings"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "slack_user_bindings_owner_idx" ON "slack_user_bindings" USING btree ("owner_id","linked_at","id");--> statement-breakpoint
CREATE INDEX "slack_user_bindings_installation_idx" ON "slack_user_bindings" USING btree ("installation_id","revoked_at");