import { timingSafeEqual } from "node:crypto";
import { createTrustedAzureDevOpsWorkSyncPrincipal } from "@uredan/application";
import { createAzureDevOpsWorkSyncService } from "@/lib/azure-devops-work-sync-service";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { skipBetweenRecoveryRuns } from "@/lib/scheduled-work";

export const maxDuration = 180;
export const GET = withRouteTelemetry(
  {
    route: "/api/cron/sync-azure-devops-work-sources",
    job: "sync-azure-devops-work-sources",
    noStore: true
  },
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
    const result = await createAzureDevOpsWorkSyncService().run(
      createTrustedAzureDevOpsWorkSyncPrincipal(),
      {}
    );
    annotateRouteTelemetry({
      provider: "azure_devops",
      phase: result.configured ? "work_sync" : "not_configured",
      attempted: result.attempted,
      processed: result.confirmed + result.partial,
      skipped: result.deferred,
      failed: result.failed,
      healthy: result.healthy
    });
    return Response.json(result, { status: result.healthy ? 200 : 503 });
  }
);
