CREATE TABLE "task_status_catalogs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"list_id" uuid,
	"inherited" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_status_catalogs_owner_id_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_status_catalogs_version_valid" CHECK ("task_status_catalogs"."version" >= 1),
	CONSTRAINT "task_status_catalogs_global_not_inherited" CHECK ("task_status_catalogs"."list_id" is not null or "task_status_catalogs"."inherited" = false)
);
--> statement-breakpoint
CREATE TABLE "task_status_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"catalog_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"color_token" text NOT NULL,
	"category" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_status_definitions_owner_id_id_unique" UNIQUE("owner_id","id"),
	CONSTRAINT "task_status_definitions_catalog_name_unique" UNIQUE("catalog_id","normalized_name"),
	CONSTRAINT "task_status_definitions_catalog_position_unique" UNIQUE("catalog_id","position"),
	CONSTRAINT "task_status_definitions_name_not_blank" CHECK (char_length(btrim("task_status_definitions"."name")) between 1 and 100),
	CONSTRAINT "task_status_definitions_color_valid" CHECK ("task_status_definitions"."color_token" in ('stone', 'blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet')),
	CONSTRAINT "task_status_definitions_category_valid" CHECK ("task_status_definitions"."category" in ('not_started', 'in_progress', 'complete')),
	CONSTRAINT "task_status_definitions_position_valid" CHECK ("task_status_definitions"."position" between 0 and 19)
);
--> statement-breakpoint
CREATE TABLE "task_status_selections" (
	"owner_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"catalog_id" uuid NOT NULL,
	"status_id" uuid NOT NULL,
	"last_non_complete_status_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_status_selections_owner_task_catalog_pk" PRIMARY KEY("owner_id","task_id","catalog_id")
);
--> statement-breakpoint
ALTER TABLE "task_status_catalogs" ADD CONSTRAINT "task_status_catalogs_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_status_catalogs" ADD CONSTRAINT "task_status_catalogs_owner_list_fk" FOREIGN KEY ("owner_id","list_id") REFERENCES "public"."task_lists"("owner_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_status_definitions" ADD CONSTRAINT "task_status_definitions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_status_definitions" ADD CONSTRAINT "task_status_definitions_owner_catalog_fk" FOREIGN KEY ("owner_id","catalog_id") REFERENCES "public"."task_status_catalogs"("owner_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_status_selections" ADD CONSTRAINT "task_status_selections_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_status_selections" ADD CONSTRAINT "task_status_selections_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_status_selections" ADD CONSTRAINT "task_status_selections_owner_catalog_fk" FOREIGN KEY ("owner_id","catalog_id") REFERENCES "public"."task_status_catalogs"("owner_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_status_selections" ADD CONSTRAINT "task_status_selections_owner_status_fk" FOREIGN KEY ("owner_id","status_id") REFERENCES "public"."task_status_definitions"("owner_id","id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_status_selections" ADD CONSTRAINT "task_status_selections_owner_last_non_complete_status_fk" FOREIGN KEY ("owner_id","last_non_complete_status_id") REFERENCES "public"."task_status_definitions"("owner_id","id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "task_status_catalogs_owner_global_unique" ON "task_status_catalogs" USING btree ("owner_id") WHERE "task_status_catalogs"."list_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "task_status_catalogs_owner_list_unique" ON "task_status_catalogs" USING btree ("owner_id","list_id") WHERE "task_status_catalogs"."list_id" is not null;--> statement-breakpoint
CREATE INDEX "task_status_selections_owner_status_idx" ON "task_status_selections" USING btree ("owner_id","status_id");