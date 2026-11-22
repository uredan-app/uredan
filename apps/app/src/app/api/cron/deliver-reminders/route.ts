import { timingSafeEqual } from "node:crypto";

import {
  deliverDueReminders,
  recoverUpcomingReminderDelivery,
  REMINDER_DELIVERY_BATCH_SIZE
} from "@/lib/reminder-delivery";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import {
  eventDrivenSchedulesEnabled,
  skipBetweenRecoveryRuns,
  wakeForReminderAfterCommit
} from "@/lib/scheduled-work";
import { getWebPushAvailability } from "@/lib/web-push-config";

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!configured || !supplied) return false;
  const left = Buffer.from(configured);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

export const GET = withRouteTelemetry(
  { route: "/api/cron/deliver-reminders", job: "deliver-reminders", noStore: true },
  async (request: Request): Promise<Response> => {
    if (!authorized(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    }
    if (skipBetweenRecoveryRuns(request)) return new Response(null, { status: 204 });
    const availability = getWebPushAvailability();
    if (!availability.available) {
      return Response.json(
        { error: "Reminder delivery is not configured." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.reminderDeliveryCron
    });
    const summary = await deliverDueReminders(availability.configuration);
    if (eventDrivenSchedulesEnabled()) {
      if (summary.claimed === REMINDER_DELIVERY_BATCH_SIZE) wakeForReminderAfterCommit(new Date());
      await recoverUpcomingReminderDelivery();
    }
    return Response.json(summary, {
      status: summary.systemErrors > 0 ? 502 : 200,
      headers: { "Cache-Control": "no-store" }
    });
  }
);
