CREATE TABLE "linear_credential_refresh_claims" (
	"owner_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"grant_revision" integer NOT NULL,
	"credential_digest" text NOT NULL,
	"claim_token" uuid NOT NULL,
	"claim_expires_at" timestamp with time zone NOT NULL,
	"first_dispatched_at" timestamp with time zone NOT NULL,
	"replay_expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "linear_credential_refresh_claims_pk" PRIMARY KEY("owner_id","connection_id"),
	CONSTRAINT "linear_credential_refresh_claims_fence_valid" CHECK ("linear_credential_refresh_claims"."grant_revision" >= 1 and "linear_credential_refresh_claims"."credential_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "linear_credential_refresh_claims_timing_valid" CHECK ("linear_credential_refresh_claims"."claim_expires_at" <= "linear_credential_refresh_claims"."replay_expires_at" and "linear_credential_refresh_claims"."replay_expires_at" = "linear_credential_refresh_claims"."first_dispatched_at" + interval '25 minutes' and "linear_credential_refresh_claims"."updated_at" >= "linear_credential_refresh_claims"."first_dispatched_at")
);
--> statement-breakpoint
ALTER TABLE "linear_credential_refresh_claims" ADD CONSTRAINT "linear_credential_refresh_claims_connection_fk" FOREIGN KEY ("owner_id","connection_id") REFERENCES "public"."integration_connections"("owner_id","id") ON DELETE cascade ON UPDATE no action;