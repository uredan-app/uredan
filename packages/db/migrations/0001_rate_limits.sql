CREATE TABLE "rate_limits" (
  "scope" text NOT NULL,
  "key_hash" text NOT NULL,
  "window_started_at" timestamp with time zone NOT NULL,
  "request_count" integer DEFAULT 1 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "rate_limits_scope_key_hash_pk" PRIMARY KEY ("scope", "key_hash"),
  CONSTRAINT "rate_limits_scope_not_blank"
    CHECK (char_length(btrim("scope")) BETWEEN 1 AND 100),
  CONSTRAINT "rate_limits_key_hash_valid" CHECK (char_length("key_hash") = 64),
  CONSTRAINT "rate_limits_request_count_valid" CHECK ("request_count" >= 1),
  CONSTRAINT "rate_limits_window_valid" CHECK ("expires_at" > "window_started_at")
);
--> statement-breakpoint
CREATE INDEX "rate_limits_expires_at_idx"
  ON "rate_limits" USING btree ("expires_at");
