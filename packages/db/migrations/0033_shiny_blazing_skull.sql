CREATE TABLE "task_label_custom_icons" (
	"owner_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"content_base64" text NOT NULL,
	"byte_size" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_label_custom_icons_owner_label_pk" PRIMARY KEY("owner_id","label_id"),
	CONSTRAINT "task_label_custom_icons_content_type_valid" CHECK ("task_label_custom_icons"."content_type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "task_label_custom_icons_byte_size_valid" CHECK ("task_label_custom_icons"."byte_size" between 1 and 131072)
);
--> statement-breakpoint
ALTER TABLE "task_label_custom_icons" ADD CONSTRAINT "task_label_custom_icons_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_label_custom_icons" ADD CONSTRAINT "task_label_custom_icons_owner_label_fk" FOREIGN KEY ("owner_id","label_id") REFERENCES "public"."task_labels"("owner_id","id") ON DELETE cascade ON UPDATE no action;