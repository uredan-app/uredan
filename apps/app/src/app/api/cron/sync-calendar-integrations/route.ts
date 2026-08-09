import { timingSafeEqual } from "node:crypto";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import { calendarRouteError, noStoreCalendarResponse } from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export const maxDuration = 60;

type KeyRetirementScope = "all" | "credential" | "identity";

function authorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!configured || !supplied) return false;
  const left = Buffer.from(configured);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

function retirementReady(value: unknown, scope: KeyRetirementScope): boolean {
  if (!value || typeof value !== "object") return false;
  const keyRotation = value as Record<string, unknown>;
  if (keyRotation.configured !== true) return false;
  if (scope === "all") return keyRotation.ready === true;
  const domain = keyRotation[scope];
  return Boolean(
    domain && typeof domain === "object" && (domain as { ready?: unknown }).ready === true
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (!authorized(request)) {
      return noStoreCalendarResponse(Response.json({ error: "Unauthorized." }, { status: 401 }));
    }
    await enforceRateLimit({ request, policy: rateLimitPolicies.calendarSyncCron });
    const retirementValues = new URL(request.url).searchParams.getAll("key-retirement");
    const retirementScope = retirementValues[0] as KeyRetirementScope | undefined;
    if (
      retirementValues.length > 1 ||
      (retirementScope && !["all", "credential", "identity"].includes(retirementScope))
    ) {
      return noStoreCalendarResponse(
        Response.json({ error: "Invalid key retirement check." }, { status: 400 })
      );
    }
    const service = createCalendarIntegrationService();
    if (retirementScope) {
      const maintenance = await service.keyRetirement();
      const keyRotation = maintenance.keyRotation;
      const ready = retirementReady(keyRotation, retirementScope);
      return noStoreCalendarResponse(
        Response.json(
          { keyRetirement: { scope: retirementScope, ready }, maintenance },
          { status: ready ? 200 : 409 }
        )
      );
    }
    const maintenancePromise = service.maintenance();
    const rollout = resolveCalendarIntegrationRolloutState();
    if (!rollout.available) {
      const maintenance = await maintenancePromise;
      return noStoreCalendarResponse(Response.json({ sync: { skipped: true }, maintenance }));
    }
    // Atomic discovery claims, two just-in-time sync waves, and renewal run
    // concurrently. Their four-second provider deadlines and page caps keep
    // the longest bounded path below maxDuration without preclaiming idle work.
    const [discovery, sync, watches, maintenance] = await Promise.all([
      service.rediscoverConnections(4),
      service.syncDue(8),
      service.renewWatches(2),
      maintenancePromise
    ]);
    return noStoreCalendarResponse(Response.json({ discovery, sync, watches, maintenance }));
  } catch (error) {
    return calendarRouteError(error);
  }
}
