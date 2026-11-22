import { randomUUID } from "node:crypto";

import { createTaskReminderRepository, type TaskRepositoryDatabase } from "@uredan/db";
import { QueueClient } from "@vercel/queue";
import { after } from "next/server";

import { recordRouteTelemetry } from "./telemetry";

export const SCHEDULED_WORK_TOPIC = "uredan-scheduled-work-v1";
export const RECOVERY_INTERVAL_MINUTES = 10;
export const REMINDER_LOOKAHEAD_MS = (RECOVERY_INTERVAL_MINUTES + 2) * 60_000;

export const scheduledWorkQueue = new QueueClient({ region: "iad1" });

export function eventDrivenSchedulesEnabled(): boolean {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.UREDAN_EVENT_DRIVEN_SCHEDULES_ENABLED === "true"
  );
}

// Call only after CRON_SECRET validation. Missing or invalid metadata falls back
// to the existing behavior, including authorized manual invocations.
export function skipBetweenRecoveryRuns(request: Request): boolean {
  if (!eventDrivenSchedulesEnabled()) return false;
  const scheduledAt = request.headers.get("ce-vssscheduledat");
  if (!scheduledAt) return false;
  const time = new Date(scheduledAt);
  return Number.isFinite(time.getTime()) && time.getUTCMinutes() % RECOVERY_INTERVAL_MINUTES !== 0;
}

export function nextCalendarSyncAt(confirmedAt: Date, healthyIntervalMs: number): Date {
  const latest = confirmedAt.getTime() + healthyIntervalMs;
  if (!eventDrivenSchedulesEnabled()) return new Date(latest);
  // Use the latest recovery slot that leaves room for Vercel's one-minute jitter.
  const recoveryIntervalMs = RECOVERY_INTERVAL_MINUTES * 60_000;
  return new Date(Math.floor((latest - 60_000) / recoveryIntervalMs) * recoveryIntervalMs);
}

export async function enqueueReminderDelivery(dueAt: Date): Promise<void> {
  const now = Date.now();
  const millisecondsUntilDue = dueAt.getTime() - now;
  if (millisecondsUntilDue > REMINDER_LOOKAHEAD_MS) return;
  // A reminder saved after an earlier wakeup for its due instant must get a new
  // wakeup. Future reminders with the same due second can share a global claim.
  const delaySeconds = Math.max(0, Math.ceil(millisecondsUntilDue / 1000));
  await scheduledWorkQueue.send(
    SCHEDULED_WORK_TOPIC,
    { kind: "reminders" },
    {
      delaySeconds,
      retentionSeconds: 3600,
      ...(delaySeconds === 0 ? {} : { idempotencyKey: `reminders:${dueAt.getTime()}` })
    }
  );
}

function reportDispatchFailure(job: "deliver-reminders" | "sync-calendar-integrations"): void {
  recordRouteTelemetry({
    route: "/api/queues/scheduled-work",
    method: "POST",
    requestId: randomUUID(),
    status: 503,
    durationMs: 0,
    detail: { job }
  });
}

export function wakeForReminderAfterCommit(dueAt: Date): void {
  if (!eventDrivenSchedulesEnabled() || dueAt.getTime() - Date.now() > REMINDER_LOOKAHEAD_MS)
    return;
  after(async () => {
    try {
      await enqueueReminderDelivery(dueAt);
    } catch {
      // The recovery sweep reads the committed schedule even if the wakeup failed.
      reportDispatchFailure("deliver-reminders");
    }
  });
}

export function createDispatchingTaskReminderRepository(database?: TaskRepositoryDatabase) {
  return createTaskReminderRepository(database, { onScheduled: wakeForReminderAfterCommit });
}

export function wakeForCalendarAfterResponse(): void {
  if (!eventDrivenSchedulesEnabled()) return;
  after(async () => {
    try {
      await scheduledWorkQueue.send(
        SCHEDULED_WORK_TOPIC,
        { kind: "calendar" },
        {
          retentionSeconds: 900
        }
      );
    } catch {
      reportDispatchFailure("sync-calendar-integrations");
    }
  });
}
