import { timingSafeEqual } from "node:crypto";

import { createSlackIntegrationRepository } from "@uredan/db";

import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";

export const maxDuration = 60;

const PURGE_LIMIT = 100;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function isAuthorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!configured || !supplied) return false;
  const configuredBytes = Buffer.from(configured);
  const suppliedBytes = Buffer.from(supplied);
  return (
    configuredBytes.length === suppliedBytes.length &&
    timingSafeEqual(configuredBytes, suppliedBytes)
  );
}

export const GET = withRouteTelemetry(
  {
    route: "/api/cron/purge-slack-oauth-transactions",
    job: "purge-slack-oauth-transactions",
    noStore: true
  },
  async (request: Request): Promise<Response> => {
    if (!isAuthorized(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const purged = await createSlackIntegrationRepository().purgeExpiredOAuthTransactions(
      new Date(),
      PURGE_LIMIT
    );
    annotateRouteTelemetry({ provider: "slack", expiredOAuthTransactions: purged });
    return Response.json({ purged }, { headers: NO_STORE_HEADERS });
  }
);
