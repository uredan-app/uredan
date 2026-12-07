import { timingSafeEqual } from "node:crypto";

import { nextCalendarWakeup } from "@uredan/db";

import { dueWorkWakeup, signalDueWork } from "@/lib/due-work-wakeup";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import { calendarRouteError, noStoreCalendarResponse } from "@/lib/calendar-integration-route";
import {
  DISCOVERY_INTERVAL_MILLISECONDS,
  WATCH_RENEWAL_MILLISECONDS
} from "@/lib/calendar-integration-service/shared";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export const maxDuration = 60;

type KeyRetirementScope = "all" | "credential" | "identity";

const DUE_BACKLOG_ALERT_SECONDS = 15 * 60;
const FRESHNESS_ALERT_SECONDS = 30 * 60;
const INITIAL_SYNC_ALERT_SECONDS = 30 * 60;
const RETENTION_BACKLOG_ALERT_SECONDS = 5 * 60;

type CalendarCronResults = {
  discovery: { failed: number };
  sync: { failed: number; watchSetup: { failed: number } };
  watches: { failed: number };
  maintenance: {
    retention: {
      oldestStaleSourceAgeSeconds: number | null;
    };
  };
  operational: {
    oldestDueAgeSeconds: number | null;
    oldestUnconfirmedAgeSeconds: number | null;
    p95FreshnessAgeSeconds: number | null;
    openCircuits: number;
    storageLimitedSources: number;
  };
};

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

function calendarCronAlertReasons(results: CalendarCronResults): string[] {
  const reasons: string[] = [];
  if (results.discovery.failed > 0) reasons.push("discovery_failures");
  if (results.sync.failed > 0) reasons.push("sync_failures");
  if (results.sync.watchSetup.failed > 0) reasons.push("watch_setup_failures");
  if (results.watches.failed > 0) reasons.push("watch_renewal_failures");
  if ((results.operational.oldestDueAgeSeconds ?? 0) > DUE_BACKLOG_ALERT_SECONDS) {
    reasons.push("due_backlog");
  }
  if ((results.operational.p95FreshnessAgeSeconds ?? 0) > FRESHNESS_ALERT_SECONDS) {
    reasons.push("freshness_slo");
  }
  if ((results.operational.oldestUnconfirmedAgeSeconds ?? 0) > INITIAL_SYNC_ALERT_SECONDS) {
    reasons.push("initial_sync_backlog");
  }
  if (results.operational.openCircuits > 0) reasons.push("open_circuits");
  if (results.operational.storageLimitedSources > 0) reasons.push("storage_limit");
  if (
    (results.maintenance.retention.oldestStaleSourceAgeSeconds ?? 0) >
    RETENTION_BACKLOG_ALERT_SECONDS
  ) {
    reasons.push("retention_backlog");
  }
  return reasons;
}

type Maintenance = Awaited<
  ReturnType<ReturnType<typeof createCalendarIntegrationService>["maintenance"]>
>;

function maintenanceNeedsAnotherPass(maintenance: Maintenance): boolean {
  return (
    maintenance.retention.hasMore ||
    (maintenance.keyRotation.configured && maintenance.keyRotation.rotation.attempted > 0)
  );
}

function maintenanceIsEmpty(maintenance: Maintenance): boolean {
  const {
    observations,
    watchChannels,
    oauthTransactions,
    providerSubjectQuarantines,
    staleSources,
    orphanEvents
  } = maintenance.retention;
  return (
    observations === 0 &&
    watchChannels === 0 &&
    oauthTransactions === 0 &&
    providerSubjectQuarantines === 0 &&
    staleSources === 0 &&
    orphanEvents === 0 &&
    !maintenanceNeedsAnotherPass(maintenance)
  );
}

async function handleRequest(request: Request): Promise<Response> {
  try {
    if (!authorized(request)) {
      return noStoreCalendarResponse(Response.json({ error: "Unauthorized." }, { status: 401 }));
    }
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
    const wakeup: Awaited<ReturnType<typeof dueWorkWakeup>> = retirementScope
      ? { kind: "direct" as const }
      : await dueWorkWakeup("sync-calendar-integrations");
    if (wakeup.kind === "idle") {
      annotateRouteTelemetry({ database: "skipped", phase: "idle" });
      return noStoreCalendarResponse(Response.json({ skipped: true }));
    }
    annotateRouteTelemetry({ database: "attempted", phase: wakeup.kind });
    await enforceRateLimit({ request, policy: rateLimitPolicies.calendarSyncCron });
    const service = createCalendarIntegrationService();
    if (retirementScope) {
      const maintenance = await service.keyRetirement();
      if (maintenance.retention.staleSources > 0) {
        await signalDueWork("sync-calendar-integrations", new Date());
      }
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
      if (!maintenanceNeedsAnotherPass(maintenance)) await wakeup.checkpoint?.(async () => null);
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
    const operational = await service.operationalHealth();
    const results = { discovery, sync, watches, maintenance, operational };
    const reasons = calendarCronAlertReasons(results);
    const health = { healthy: reasons.length === 0, reasons };
    const attempted = discovery.claimed + sync.claimed + watches.due;
    annotateRouteTelemetry({
      attempted,
      idleBatch: attempted === 0 && maintenanceIsEmpty(maintenance),
      calendarP95FreshnessSeconds: operational.p95FreshnessAgeSeconds ?? undefined
    });
    if (
      health.healthy &&
      discovery.claimed < 4 &&
      sync.claimed < 8 &&
      watches.due < 2 &&
      !maintenanceNeedsAnotherPass(maintenance)
    ) {
      await wakeup.checkpoint?.(() =>
        nextCalendarWakeup(DISCOVERY_INTERVAL_MILLISECONDS, WATCH_RENEWAL_MILLISECONDS)
      );
    }
    const log = {
      event: "calendar_integration_cron_health",
      ...health,
      discovery,
      sync,
      watches,
      retention: maintenance.retention,
      operational
    };
    if (health.healthy) console.info("calendar_integration_cron_health", log);
    else console.error("calendar_integration_cron_health", log);
    return noStoreCalendarResponse(
      Response.json({ ...results, health }, { status: health.healthy ? 200 : 503 })
    );
  } catch (error) {
    return calendarRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  {
    route: "/api/cron/sync-calendar-integrations",
    job: "sync-calendar-integrations",
    noStore: true
  },
  handleRequest
);
