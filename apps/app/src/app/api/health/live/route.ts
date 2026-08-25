import { withRouteTelemetry } from "@/lib/route-telemetry";

/**
 * Dependency-free liveness. It must never read a database, an auth provider,
 * a secret, or a feature flag, so a healthy process can always prove that it
 * is running while a dependency is degraded.
 */
export const GET = withRouteTelemetry({ route: "/api/health/live", quietSuccess: true }, async () =>
  Response.json(
    { status: "ok" },
    {
      headers: { "Cache-Control": "no-store" }
    }
  )
);
