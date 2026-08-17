CREATE TABLE "task_recurrence_exceptions" (
	"owner_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"exception_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_recurrence_exceptions_owner_series_date_pk" PRIMARY KEY("owner_id","series_id","exception_date")
);
--> statement-breakpoint
ALTER TABLE "task_recurrence_exceptions" ADD CONSTRAINT "task_recurrence_exceptions_owner_id_profiles_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_recurrence_exceptions" ADD CONSTRAINT "task_recurrence_exceptions_owner_series_fk" FOREIGN KEY ("owner_id","series_id") REFERENCES "public"."task_recurrence_series"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_recurrence_exceptions_owner_date_idx" ON "task_recurrence_exceptions" USING btree ("owner_id","exception_date","series_id");