import { timingSafeEqual } from "node:crypto";

import { nextReminderWakeup } from "@uredan/db";

import { dueWorkWakeup } from "@/lib/due-work-wakeup";
import { deliverDueReminders } from "@/lib/reminder-delivery";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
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
    const availability = getWebPushAvailability();
    if (!availability.available) {
      return Response.json(
        { error: "Reminder delivery is not configured." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    const now = new Date();
    const wakeup: Awaited<ReturnType<typeof dueWorkWakeup>> =
      availability.deliveryMode === "scheduled"
        ? await dueWorkWakeup("deliver-reminders", now.getTime())
        : { kind: "direct" as const };
    if (wakeup.kind === "idle") {
      annotateRouteTelemetry({ database: "skipped", phase: "idle" });
      return Response.json({ skipped: true });
    }
    annotateRouteTelemetry({ database: "attempted", phase: wakeup.kind });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.reminderDeliveryCron
    });
    const summary = await deliverDueReminders(availability.configuration);
    if (summary.systemErrors === 0 && summary.claimed < 10) {
      await wakeup.checkpoint?.((repairAt) => nextReminderWakeup(repairAt));
    }
    return Response.json(summary, {
      status: summary.systemErrors > 0 ? 502 : 200,
      headers: { "Cache-Control": "no-store" }
    });
  }
);
