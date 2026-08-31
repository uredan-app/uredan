import { timingSafeEqual } from "node:crypto";

import { createExternalDraftRepository } from "@uredan/db";

import { withRouteTelemetry } from "@/lib/route-telemetry";

export const maxDuration = 60;

const PURGE_BATCH_LIMIT = 100;
const PURGE_ROW_LIMIT = 5_000;
const PURGE_TIME_LIMIT_MILLISECONDS = 45_000;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

type PurgeStopReason = "drained" | "row_limit" | "time_limit";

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
    route: "/api/cron/purge-external-draft-commands",
    job: "purge-external-draft-commands",
    noStore: true
  },
  async (request: Request): Promise<Response> => {
    if (!isAuthorized(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const repository = createExternalDraftRepository();
    const startedAt = Date.now();
    const eligibleBefore = new Date(startedAt);
    let purged = 0;
    let settledUncertain = 0;
    let batches = 0;
    let stopReason: PurgeStopReason = "drained";

    while (purged < PURGE_ROW_LIMIT) {
      if (Date.now() - startedAt >= PURGE_TIME_LIMIT_MILLISECONDS) {
        stopReason = "time_limit";
        break;
      }

      const remaining = PURGE_ROW_LIMIT - purged;
      const batchLimit = Math.min(PURGE_BATCH_LIMIT, remaining);
      const batch = await repository.purgeExpiredCommandsGlobally({
        now: eligibleBefore,
        limit: batchLimit
      });
      batches += 1;
      purged += batch.purged;
      settledUncertain += batch.settledUncertain;

      if (batch.purged < batchLimit) break;
      if (purged >= PURGE_ROW_LIMIT) stopReason = "row_limit";
    }

    return Response.json(
      { purged, settledUncertain, batches, stopReason },
      { headers: NO_STORE_HEADERS }
    );
  }
);
