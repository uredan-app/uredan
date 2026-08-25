import { resolveReadiness } from "@/lib/health-readiness";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";

export const GET = withRouteTelemetry({ route: "/api/health/ready" }, async () => {
  const readiness = await resolveReadiness();
  annotateRouteTelemetry({
    database: readiness.checks.database,
    auth: readiness.checks.auth,
    healthy: readiness.status === "ok"
  });

  return Response.json(readiness, {
    headers: { "Cache-Control": "no-store" },
    status: readiness.status === "ok" ? 200 : 503
  });
});
