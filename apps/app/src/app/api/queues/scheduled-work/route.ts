import { z } from "zod";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import { deliverDueReminders, REMINDER_DELIVERY_BATCH_SIZE } from "@/lib/reminder-delivery";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import {
  enqueueReminderDelivery,
  eventDrivenSchedulesEnabled,
  SCHEDULED_WORK_TOPIC,
  scheduledWorkQueue
} from "@/lib/scheduled-work";
import { getWebPushAvailability } from "@/lib/web-push-config";

export const maxDuration = 60;

const wakeupSchema = z.strictObject({ kind: z.enum(["calendar", "reminders"]) });

const consume = scheduledWorkQueue.handleCallback(
  async (message, metadata) => {
    if (!eventDrivenSchedulesEnabled() || metadata.topicName !== SCHEDULED_WORK_TOPIC) return;
    const parsed = wakeupSchema.safeParse(message);
    if (!parsed.success) return;

    if (parsed.data.kind === "calendar") {
      if (!resolveCalendarIntegrationRolloutState().available) return;
      const summary = await createCalendarIntegrationService().syncDue(8);
      annotateRouteTelemetry({
        provider: "google",
        attempted: summary.claimed,
        failed: summary.failed
      });
      // A full batch may have left more available work. Each invocation keeps the
      // existing per-owner fairness, provider deadlines and lease bound.
      if (summary.claimed === 8) {
        await scheduledWorkQueue.send(
          SCHEDULED_WORK_TOPIC,
          { kind: "calendar" },
          { retentionSeconds: 900 }
        );
      }
      return;
    }

    const availability = getWebPushAvailability();
    if (!availability.available || availability.deliveryMode !== "scheduled") return;
    const summary = await deliverDueReminders(availability.configuration);
    annotateRouteTelemetry({
      attempted: summary.claimed,
      processed: summary.delivered,
      failed: summary.systemErrors
    });
    if (summary.claimed === REMINDER_DELIVERY_BATCH_SIZE) await enqueueReminderDelivery(new Date());
  },
  {
    retry: (_error, metadata) => (metadata.deliveryCount >= 5 ? { acknowledge: true } : undefined)
  }
);

export const POST = withRouteTelemetry(
  { route: "/api/queues/scheduled-work", job: "scheduled-work", noStore: true },
  consume
);
