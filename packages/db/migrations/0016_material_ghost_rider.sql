CREATE TABLE "calendar_account_deletion_fences" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"claim_token" uuid NOT NULL,
	"claim_expires_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_account_deletion_fences_lease_valid" CHECK ("calendar_account_deletion_fences"."claim_expires_at" > "calendar_account_deletion_fences"."updated_at")
);
--> statement-breakpoint
CREATE TABLE "calendar_connection_calendars" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_calendar_id" text NOT NULL,
	"external_calendar_hash" text NOT NULL,
	"label" text NOT NULL,
	"timezone" text NOT NULL,
	"access_role" text NOT NULL,
	"primary" boolean DEFAULT false NOT NULL,
	"selected" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'healthy' NOT NULL,
	"status_reason" text,
	"sync_token" text,
	"query_fingerprint" text,
	"active_cohort_id" uuid,
	"pending_cohort_id" uuid,
	"sync_claim_token" uuid,
	"sync_claim_expires_at" timestamp with time zone,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"next_sync_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_connection_calendars_pk" PRIMARY KEY("owner_id","connection_id","external_calendar_hash"),
	CONSTRAINT "calendar_connection_calendars_external_id_valid" CHECK (char_length("calendar_connection_calendars"."external_calendar_id") between 1 and 2048),
	CONSTRAINT "calendar_connection_calendars_external_hash_valid" CHECK ("calendar_connection_calendars"."external_calendar_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_connection_calendars_label_valid" CHECK (char_length(btrim("calendar_connection_calendars"."label")) between 1 and 500),
	CONSTRAINT "calendar_connection_calendars_timezone_valid" CHECK (char_length(btrim("calendar_connection_calendars"."timezone")) between 1 and 100),
	CONSTRAINT "calendar_connection_calendars_access_role_valid" CHECK ("calendar_connection_calendars"."access_role" in ('freeBusyReader', 'reader', 'writer', 'owner')),
	CONSTRAINT "calendar_connection_calendars_selection_valid" CHECK (not "calendar_connection_calendars"."selected" or "calendar_connection_calendars"."access_role" <> 'freeBusyReader'),
	CONSTRAINT "calendar_connection_calendars_status_valid" CHECK ("calendar_connection_calendars"."status" in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')),
	CONSTRAINT "calendar_connection_calendars_status_reason_valid" CHECK ("calendar_connection_calendars"."status_reason" is null or "calendar_connection_calendars"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
	CONSTRAINT "calendar_connection_calendars_query_fingerprint_valid" CHECK ("calendar_connection_calendars"."query_fingerprint" is null or "calendar_connection_calendars"."query_fingerprint" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_connection_calendars_cohorts_distinct" CHECK ("calendar_connection_calendars"."active_cohort_id" is null or "calendar_connection_calendars"."pending_cohort_id" is null or "calendar_connection_calendars"."active_cohort_id" <> "calendar_connection_calendars"."pending_cohort_id"),
	CONSTRAINT "calendar_connection_calendars_retry_count_valid" CHECK ("calendar_connection_calendars"."retry_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_subject_hash" text NOT NULL,
	"provider_subject_key_version" text NOT NULL,
	"account_label" text NOT NULL,
	"granted_scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_nonce" text NOT NULL,
	"secret_auth_tag" text NOT NULL,
	"secret_key_version" text NOT NULL,
	"status" text DEFAULT 'healthy' NOT NULL,
	"status_reason" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_confirmed_at" timestamp with time zone,
	"last_discovered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_connections_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "calendar_connections_provider_subject_unique" UNIQUE("provider","provider_subject_hash"),
	CONSTRAINT "calendar_connections_provider_valid" CHECK ("calendar_connections"."provider" = 'google'),
	CONSTRAINT "calendar_connections_subject_hash_valid" CHECK ("calendar_connections"."provider_subject_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_connections_subject_key_version_valid" CHECK ("calendar_connections"."provider_subject_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "calendar_connections_account_label_valid" CHECK (char_length(btrim("calendar_connections"."account_label")) between 1 and 320),
	CONSTRAINT "calendar_connections_scopes_valid" CHECK (cardinality("calendar_connections"."granted_scopes") between 1 and 16),
	CONSTRAINT "calendar_connections_secret_ciphertext_valid" CHECK (char_length("calendar_connections"."secret_ciphertext") between 16 and 32768),
	CONSTRAINT "calendar_connections_secret_nonce_valid" CHECK ("calendar_connections"."secret_nonce" ~ '^[A-Za-z0-9_-]{16,128}$'),
	CONSTRAINT "calendar_connections_secret_auth_tag_valid" CHECK ("calendar_connections"."secret_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$'),
	CONSTRAINT "calendar_connections_secret_key_version_valid" CHECK ("calendar_connections"."secret_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "calendar_connections_status_valid" CHECK ("calendar_connections"."status" in ('healthy', 'syncing', 'stale', 'needs_reconnect', 'unavailable')),
	CONSTRAINT "calendar_connections_status_reason_valid" CHECK ("calendar_connections"."status_reason" is null or "calendar_connections"."status_reason" ~ '^[a-z0-9][a-z0-9._-]{0,79}$')
);
--> statement-breakpoint
CREATE TABLE "calendar_event_observations" (
	"owner_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_calendar_hash" text NOT NULL,
	"cohort_id" uuid NOT NULL,
	"title" text NOT NULL,
	"visibility" text NOT NULL,
	"interval_kind" text,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"start_date" date,
	"end_date_exclusive" date,
	"source_timezone" text,
	"external_url" text,
	"status" text NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"provider_etag" text,
	"provider_updated_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone NOT NULL,
	"tombstone_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_observations_pk" PRIMARY KEY("owner_id","event_id","connection_id","cohort_id"),
	CONSTRAINT "calendar_event_observations_title_valid" CHECK (char_length(btrim("calendar_event_observations"."title")) between 1 and 500),
	CONSTRAINT "calendar_event_observations_visibility_valid" CHECK ("calendar_event_observations"."visibility" in ('details', 'busy') and ("calendar_event_observations"."visibility" <> 'busy' or "calendar_event_observations"."title" = 'Busy')),
	CONSTRAINT "calendar_event_observations_interval_valid" CHECK (("calendar_event_observations"."status" = 'cancelled' and "calendar_event_observations"."interval_kind" is null and "calendar_event_observations"."starts_at" is null and "calendar_event_observations"."ends_at" is null and "calendar_event_observations"."start_date" is null and "calendar_event_observations"."end_date_exclusive" is null) or ("calendar_event_observations"."interval_kind" = 'timed' and "calendar_event_observations"."starts_at" is not null and "calendar_event_observations"."ends_at" > "calendar_event_observations"."starts_at" and "calendar_event_observations"."start_date" is null and "calendar_event_observations"."end_date_exclusive" is null) or ("calendar_event_observations"."interval_kind" = 'all_day' and "calendar_event_observations"."starts_at" is null and "calendar_event_observations"."ends_at" is null and "calendar_event_observations"."start_date" is not null and "calendar_event_observations"."end_date_exclusive" > "calendar_event_observations"."start_date")),
	CONSTRAINT "calendar_event_observations_status_valid" CHECK ("calendar_event_observations"."status" in ('confirmed', 'cancelled')),
	CONSTRAINT "calendar_event_observations_tombstone_valid" CHECK (("calendar_event_observations"."status" = 'cancelled') = ("calendar_event_observations"."tombstone_expires_at" is not null)),
	CONSTRAINT "calendar_event_observations_timezone_valid" CHECK ("calendar_event_observations"."source_timezone" is null or char_length(btrim("calendar_event_observations"."source_timezone")) between 1 and 100),
	CONSTRAINT "calendar_event_observations_external_url_valid" CHECK ("calendar_event_observations"."external_url" is null or char_length("calendar_event_observations"."external_url") between 1 and 4096)
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_calendar_id" text NOT NULL,
	"external_calendar_hash" text NOT NULL,
	"external_event_id" text NOT NULL,
	"external_event_hash" text NOT NULL,
	"instance_key" text NOT NULL,
	"instance_hash" text NOT NULL,
	"recurrence_series_id" text,
	"original_start" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_events_owner_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "calendar_events_external_identity_unique" UNIQUE("owner_id","provider","external_calendar_hash","external_event_hash","instance_hash"),
	CONSTRAINT "calendar_events_provider_valid" CHECK ("calendar_events"."provider" = 'google'),
	CONSTRAINT "calendar_events_external_calendar_id_valid" CHECK (char_length("calendar_events"."external_calendar_id") between 1 and 2048),
	CONSTRAINT "calendar_events_external_event_id_valid" CHECK (char_length("calendar_events"."external_event_id") between 1 and 2048),
	CONSTRAINT "calendar_events_instance_key_valid" CHECK (char_length("calendar_events"."instance_key") between 1 and 1024),
	CONSTRAINT "calendar_events_hashes_valid" CHECK ("calendar_events"."external_calendar_hash" ~ '^[a-f0-9]{64}$' and "calendar_events"."external_event_hash" ~ '^[a-f0-9]{64}$' and "calendar_events"."instance_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "calendar_oauth_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"state_hash" text NOT NULL,
	"session_id_hash" text NOT NULL,
	"session_id_key_version" text NOT NULL,
	"mode" text NOT NULL,
	"expected_connection_id" uuid,
	"expected_subject_hash" text,
	"expected_subject_key_version" text,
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
	CONSTRAINT "calendar_oauth_transactions_state_hash_unique" UNIQUE("state_hash"),
	CONSTRAINT "calendar_oauth_transactions_provider_valid" CHECK ("calendar_oauth_transactions"."provider" = 'google'),
	CONSTRAINT "calendar_oauth_transactions_state_hash_valid" CHECK ("calendar_oauth_transactions"."state_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_oauth_transactions_session_hash_valid" CHECK ("calendar_oauth_transactions"."session_id_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_oauth_transactions_session_key_version_valid" CHECK ("calendar_oauth_transactions"."session_id_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "calendar_oauth_transactions_mode_valid" CHECK ("calendar_oauth_transactions"."mode" in ('connect', 'reconnect')),
	CONSTRAINT "calendar_oauth_transactions_reconnect_valid" CHECK (("calendar_oauth_transactions"."mode" = 'connect' and "calendar_oauth_transactions"."expected_connection_id" is null and "calendar_oauth_transactions"."expected_subject_hash" is null and "calendar_oauth_transactions"."expected_subject_key_version" is null) or ("calendar_oauth_transactions"."mode" = 'reconnect' and "calendar_oauth_transactions"."expected_connection_id" is not null and "calendar_oauth_transactions"."expected_subject_hash" is not null and "calendar_oauth_transactions"."expected_subject_key_version" is not null)),
	CONSTRAINT "calendar_oauth_transactions_expected_subject_valid" CHECK (("calendar_oauth_transactions"."expected_subject_hash" is null and "calendar_oauth_transactions"."expected_subject_key_version" is null) or ("calendar_oauth_transactions"."expected_subject_hash" ~ '^[a-f0-9]{64}$' and "calendar_oauth_transactions"."expected_subject_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$')),
	CONSTRAINT "calendar_oauth_transactions_payload_valid" CHECK (char_length("calendar_oauth_transactions"."payload_ciphertext") between 16 and 8192 and "calendar_oauth_transactions"."payload_nonce" ~ '^[A-Za-z0-9_-]{16,128}$' and "calendar_oauth_transactions"."payload_auth_tag" ~ '^[A-Za-z0-9_-]{16,128}$' and "calendar_oauth_transactions"."payload_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "calendar_oauth_transactions_consumed_valid" CHECK ("calendar_oauth_transactions"."consumed_at" is null or "calendar_oauth_transactions"."consumed_at" >= "calendar_oauth_transactions"."created_at"),
	CONSTRAINT "calendar_oauth_transactions_result_valid" CHECK (("calendar_oauth_transactions"."outcome" is null and "calendar_oauth_transactions"."resulting_connection_id" is null) or ("calendar_oauth_transactions"."consumed_at" is not null and "calendar_oauth_transactions"."outcome" in ('connected', 'already_connected', 'wrong_account', 'cancelled', 'error') and (("calendar_oauth_transactions"."outcome" in ('connected', 'already_connected')) = ("calendar_oauth_transactions"."resulting_connection_id" is not null)))),
	CONSTRAINT "calendar_oauth_transactions_expiry_valid" CHECK ("calendar_oauth_transactions"."expires_at" > "calendar_oauth_transactions"."created_at")
);
--> statement-breakpoint
CREATE TABLE "calendar_projection_states" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"projection_generation" bigint DEFAULT 0 NOT NULL,
	"projection_epoch" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_projection_states_generation_valid" CHECK ("calendar_projection_states"."projection_generation" >= 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_provider_subject_quarantines" (
	"provider" text NOT NULL,
	"provider_subject_hash" text NOT NULL,
	"provider_subject_key_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_provider_subject_quarantines_pk" PRIMARY KEY("provider","provider_subject_hash"),
	CONSTRAINT "calendar_provider_subject_quarantines_provider_valid" CHECK ("calendar_provider_subject_quarantines"."provider" = 'google'),
	CONSTRAINT "calendar_provider_subject_quarantines_subject_hash_valid" CHECK ("calendar_provider_subject_quarantines"."provider_subject_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_provider_subject_quarantines_subject_key_version_valid" CHECK ("calendar_provider_subject_quarantines"."provider_subject_key_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
	CONSTRAINT "calendar_provider_subject_quarantines_expiry_valid" CHECK ("calendar_provider_subject_quarantines"."expires_at" > "calendar_provider_subject_quarantines"."created_at")
);
--> statement-breakpoint
CREATE TABLE "calendar_watch_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_calendar_hash" text NOT NULL,
	"provider_channel_id" text NOT NULL,
	"provider_resource_id" text NOT NULL,
	"provider_resource_uri" text NOT NULL,
	"channel_token_hash" text NOT NULL,
	"state" text NOT NULL,
	"renewal_claim_token" uuid,
	"renewal_claim_expires_at" timestamp with time zone,
	"renewal_retry_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_watch_channels_provider_channel_unique" UNIQUE("provider_channel_id"),
	CONSTRAINT "calendar_watch_channels_provider_channel_valid" CHECK (char_length("calendar_watch_channels"."provider_channel_id") between 16 and 256),
	CONSTRAINT "calendar_watch_channels_resource_id_valid" CHECK (char_length("calendar_watch_channels"."provider_resource_id") between 1 and 1024),
	CONSTRAINT "calendar_watch_channels_resource_uri_valid" CHECK (char_length("calendar_watch_channels"."provider_resource_uri") between 1 and 4096),
	CONSTRAINT "calendar_watch_channels_token_hash_valid" CHECK ("calendar_watch_channels"."channel_token_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "calendar_watch_channels_state_valid" CHECK ("calendar_watch_channels"."state" in ('active', 'renewing', 'stopping')),
	CONSTRAINT "calendar_watch_channels_renewal_claim_valid" CHECK (("calendar_watch_channels"."state" = 'renewing') = ("calendar_watch_channels"."renewal_claim_token" is not null and "calendar_watch_channels"."renewal_claim_expires_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "calendar_account_deletion_fences" ADD CONSTRAINT "calendar_account_deletion_fences_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_connection_calendars" ADD CONSTRAINT "calendar_connection_calendars_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_connection_calendars" ADD CONSTRAINT "calendar_connection_calendars_owner_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."calendar_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_observations" ADD CONSTRAINT "calendar_event_observations_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_observations" ADD CONSTRAINT "calendar_event_observations_owner_event_fk" FOREIGN KEY ("owner_id","event_id") REFERENCES "public"."calendar_events"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_observations" ADD CONSTRAINT "calendar_event_observations_owner_calendar_fk" FOREIGN KEY ("owner_id","connection_id","external_calendar_hash") REFERENCES "public"."calendar_connection_calendars"("owner_id","connection_id","external_calendar_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_oauth_transactions" ADD CONSTRAINT "calendar_oauth_transactions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_oauth_transactions" ADD CONSTRAINT "calendar_oauth_transactions_expected_connection_fk" FOREIGN KEY ("owner_id","expected_connection_id") REFERENCES "public"."calendar_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_oauth_transactions" ADD CONSTRAINT "calendar_oauth_transactions_resulting_connection_fk" FOREIGN KEY ("owner_id","resulting_connection_id") REFERENCES "public"."calendar_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_projection_states" ADD CONSTRAINT "calendar_projection_states_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_watch_channels" ADD CONSTRAINT "calendar_watch_channels_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_watch_channels" ADD CONSTRAINT "calendar_watch_channels_owner_calendar_fk" FOREIGN KEY ("owner_id","connection_id","external_calendar_hash") REFERENCES "public"."calendar_connection_calendars"("owner_id","connection_id","external_calendar_hash") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_connection_calendars_owner_selected_idx" ON "calendar_connection_calendars" USING btree ("owner_id","selected","connection_id","external_calendar_hash");--> statement-breakpoint
CREATE INDEX "calendar_connection_calendars_sync_due_idx" ON "calendar_connection_calendars" USING btree ("selected","next_sync_at","sync_claim_expires_at","owner_id","connection_id");--> statement-breakpoint
CREATE INDEX "calendar_connection_calendars_retention_idx" ON "calendar_connection_calendars" USING btree ("last_confirmed_at","owner_id","connection_id","external_calendar_hash") WHERE "calendar_connection_calendars"."active_cohort_id" is not null;--> statement-breakpoint
CREATE INDEX "calendar_connections_owner_provider_idx" ON "calendar_connections" USING btree ("owner_id","provider","connected_at","id");--> statement-breakpoint
CREATE INDEX "calendar_connections_discovery_idx" ON "calendar_connections" USING btree ("last_discovered_at","connected_at","id");--> statement-breakpoint
CREATE INDEX "calendar_connections_subject_key_version_idx" ON "calendar_connections" USING btree ("provider_subject_key_version","owner_id","id");--> statement-breakpoint
CREATE INDEX "calendar_connections_secret_key_rotation_idx" ON "calendar_connections" USING btree ("secret_key_version","owner_id","id");--> statement-breakpoint
CREATE INDEX "calendar_event_observations_owner_window_idx" ON "calendar_event_observations" USING btree ("owner_id","status","starts_at","start_date","event_id");--> statement-breakpoint
CREATE INDEX "calendar_event_observations_cohort_idx" ON "calendar_event_observations" USING btree ("owner_id","connection_id","external_calendar_hash","cohort_id");--> statement-breakpoint
CREATE INDEX "calendar_event_observations_retention_idx" ON "calendar_event_observations" USING btree ("last_confirmed_at","owner_id","event_id","connection_id","cohort_id");--> statement-breakpoint
CREATE INDEX "calendar_event_observations_tombstone_expiry_idx" ON "calendar_event_observations" USING btree ("tombstone_expires_at","owner_id","event_id","connection_id","cohort_id");--> statement-breakpoint
CREATE INDEX "calendar_event_observations_replaced_cohort_idx" ON "calendar_event_observations" USING btree ("updated_at","owner_id","event_id","connection_id","cohort_id");--> statement-breakpoint
CREATE INDEX "calendar_events_owner_calendar_idx" ON "calendar_events" USING btree ("owner_id","provider","external_calendar_hash","id");--> statement-breakpoint
CREATE INDEX "calendar_oauth_transactions_owner_expires_idx" ON "calendar_oauth_transactions" USING btree ("owner_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "calendar_oauth_transactions_expiry_idx" ON "calendar_oauth_transactions" USING btree ("expires_at","id");--> statement-breakpoint
CREATE INDEX "calendar_oauth_transactions_payload_key_rotation_idx" ON "calendar_oauth_transactions" USING btree ("payload_key_version","expires_at","owner_id","id");--> statement-breakpoint
CREATE INDEX "calendar_provider_subject_quarantines_expiry_idx" ON "calendar_provider_subject_quarantines" USING btree ("expires_at","provider","provider_subject_hash","provider_subject_key_version");--> statement-breakpoint
CREATE INDEX "calendar_watch_channels_renewal_idx" ON "calendar_watch_channels" USING btree ("state","expires_at","renewal_retry_at","renewal_claim_expires_at","owner_id","connection_id");--> statement-breakpoint
CREATE INDEX "calendar_watch_channels_expiry_idx" ON "calendar_watch_channels" USING btree ("expires_at","state","renewal_claim_expires_at","id");