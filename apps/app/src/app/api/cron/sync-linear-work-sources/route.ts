import { timingSafeEqual } from "node:crypto";
import { createTrustedLinearReconciliationPrincipal } from "@uredan/application";
import { createLinearReconciliationService } from "@/lib/linear-reconciliation-service";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { skipBetweenRecoveryRuns } from "@/lib/scheduled-work";

export const maxDuration = 180;
export const GET = withRouteTelemetry(
  { route: "/api/cron/sync-linear-work-sources", job: "sync-linear-work-sources", noStore: true },
  async (request: Request): Promise<Response> => {
    const configured = process.env.CRON_SECRET;
    const supplied = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
    if (!configured || configured.length < 32 || !supplied)
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    const expected = Buffer.from(configured),
      actual = Buffer.from(supplied);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    if (new URL(request.url).searchParams.size)
      return Response.json({ error: "This operation accepts no parameters." }, { status: 400 });
    if (skipBetweenRecoveryRuns(request)) return new Response(null, { status: 204 });
    const result = await createLinearReconciliationService().run(
      createTrustedLinearReconciliationPrincipal(),
      {}
    );
    annotateRouteTelemetry({
      provider: "linear",
      phase: result.configured ? "work_reconciliation" : "not_configured",
      attempted: result.attempted,
      processed: result.confirmed,
      skipped: result.deferred,
      failed: result.failed,
      pendingConnections: result.pendingConnections,
      oldestSyncSeconds: result.oldestSyncSeconds,
      oldestReconciliationSeconds: result.oldestReconciliationSeconds,
      backlogLimited: result.backlogLimited,
      healthy: result.healthy
    });
    return Response.json(result, { status: result.healthy ? 200 : 503 });
  }
);
