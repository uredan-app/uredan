CREATE TABLE "owner_entity_changes" (
	"owner_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"change_kind" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owner_entity_changes_owner_revision_pk" PRIMARY KEY("owner_id","revision","entity_kind","entity_id"),
	CONSTRAINT "owner_entity_changes_revision_valid" CHECK ("owner_entity_changes"."revision" > 0),
	CONSTRAINT "owner_entity_changes_kind_valid" CHECK ("owner_entity_changes"."change_kind" in ('upsert', 'delete'))
);
--> statement-breakpoint
ALTER TABLE "sync_mutation_receipts" ADD COLUMN "entity_kind" text;--> statement-breakpoint
ALTER TABLE "owner_entity_changes" ADD CONSTRAINT "owner_entity_changes_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "owner_entity_changes_owner_entity_revision_idx" ON "owner_entity_changes" USING btree ("owner_id","entity_kind","entity_id","revision");