import { timingSafeEqual } from "node:crypto";

import { dueWorkWakeup } from "@/lib/due-work-wakeup";
import { createGithubWorkSourceService } from "@/lib/github-work-source-service";
import { noStoreGithubResponse } from "@/lib/github-integration-route";
import { routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!configured || !supplied) return false;
  const expected = Buffer.from(configured);
  const actual = Buffer.from(supplied);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function handleRequest(request: Request): Promise<Response> {
  try {
    if (!authorized(request)) {
      return noStoreGithubResponse(Response.json({ error: "Unauthorized." }, { status: 401 }));
    }
    const now = Date.now();
    const wakeup = await dueWorkWakeup("sync-github-work-sources", now);
    if (wakeup.kind === "idle") {
      annotateRouteTelemetry({ database: "skipped", phase: "idle" });
      return noStoreGithubResponse(Response.json({ skipped: true }));
    }
    annotateRouteTelemetry({ database: "attempted", phase: wakeup.kind });
    await enforceRateLimit({ request, policy: rateLimitPolicies.workSourceSyncCron });
    const service = createGithubWorkSourceService();
    const maintenance = await service.maintenance();
    const rollout = resolveWorkSourceRolloutState();
    if (!rollout.available) {
      if (maintenance.expiredUnlinkedItems === 0) await wakeup.checkpoint?.(async () => null);
      return noStoreGithubResponse(
        Response.json({ reconciliation: { skipped: true }, maintenance })
      );
    }
    const reconciliation = await service.reconcileDue(8);
    const healthy = reconciliation.failed === 0;
    annotateRouteTelemetry({ attempted: reconciliation.claimed, failed: reconciliation.failed });
    if (reconciliation.claimed === 0 && maintenance.expiredUnlinkedItems === 0) {
      // Preserve the five-minute cadence if any account can become eligible
      // before repair, including retries and abandoned in-flight claims.
      await wakeup.checkpoint?.(async (repairAt) =>
        (await service.hasScheduledRefreshDueBy(repairAt)) ? new Date(now) : null
      );
    }
    const log = {
      event: "github_work_source_cron_health",
      healthy,
      reconciliation,
      maintenance
    };
    if (healthy) console.info("github_work_source_cron_health", log);
    else console.error("github_work_source_cron_health", log);
    return noStoreGithubResponse(
      Response.json(
        { reconciliation, maintenance, health: { healthy } },
        { status: healthy ? 200 : 503 }
      )
    );
  } catch (error) {
    return noStoreGithubResponse(routeError(error, { logUnexpected: false }));
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/cron/sync-github-work-sources", job: "sync-github-work-sources", noStore: true },
  handleRequest
);
