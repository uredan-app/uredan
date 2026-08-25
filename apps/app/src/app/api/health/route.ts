import { checkDatabaseHealth } from "@uredan/db";

import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";

const noStoreHeaders = {
  "Cache-Control": "no-store"
};

export const GET = withRouteTelemetry({ route: "/api/health" }, async () => {
  try {
    await checkDatabaseHealth();
    annotateRouteTelemetry({ database: "ok", healthy: true });
    return Response.json({ status: "ok" }, { headers: noStoreHeaders });
  } catch {
    annotateRouteTelemetry({ database: "unavailable", healthy: false });
    return Response.json(
      { status: "unavailable" },
      {
        headers: noStoreHeaders,
        status: 503
      }
    );
  }
});
