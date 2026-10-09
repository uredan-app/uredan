CREATE TABLE "linear_maintenance_owners" (
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"pending_since" timestamp with time zone NOT NULL,
	"last_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claim_token" uuid,
	"claim_expires_at" timestamp with time zone,
	CONSTRAINT "linear_maintenance_owners_claim_valid" CHECK (("linear_maintenance_owners"."claim_token" is null and "linear_maintenance_owners"."claim_expires_at" is null) or ("linear_maintenance_owners"."claim_token" is not null and "linear_maintenance_owners"."claim_expires_at" is not null and "linear_maintenance_owners"."claim_expires_at" > "linear_maintenance_owners"."last_attempt_at" and "linear_maintenance_owners"."claim_expires_at" <= "linear_maintenance_owners"."last_attempt_at" + interval '2 minutes'))
);
--> statement-breakpoint
ALTER TABLE "linear_maintenance_owners" ADD CONSTRAINT "linear_maintenance_owners_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_maintenance_owners_attempt_idx" ON "linear_maintenance_owners" USING btree ("last_attempt_at","owner_id");--> statement-breakpoint
CREATE INDEX "linear_maintenance_owners_pending_idx" ON "linear_maintenance_owners" USING btree ("pending_since","owner_id");