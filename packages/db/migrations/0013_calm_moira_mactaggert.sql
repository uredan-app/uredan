CREATE INDEX IF NOT EXISTS "task_reminders_due_schedule_idx" ON "task_reminders" USING btree ("status","resolved_at","id");
