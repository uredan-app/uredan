import { timingSafeEqual } from "node:crypto";

import { routeError } from "@/lib/http";
import { deliverDueReminders } from "@/lib/reminder-delivery";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getWebPushAvailability } from "@/lib/web-push-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!configured || !supplied) return false;
  const left = Buffer.from(configured);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: Request): Promise<Response> {
  try {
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
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.reminderDeliveryCron
    });
    const summary = await deliverDueReminders(availability.configuration);
    return Response.json(summary, {
      status: summary.systemErrors > 0 ? 502 : 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return routeError(error);
  }
}
