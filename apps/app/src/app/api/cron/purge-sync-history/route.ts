import { timingSafeEqual } from "node:crypto";

import { createTaskSyncRetentionRepository } from "@uredan/db";

import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const configured = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  if (!configured || configured.length < 32 || !supplied) return false;
  const expected = Buffer.from(configured);
  const actual = Buffer.from(supplied);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Hourly sync retention (ADR 0010, 2026-11-08 amendment). Each due owner's
 * change horizon advances from a checkpoint older than the retention window,
 * then one bounded batch of superseded `task_changes` rows and expired
 * `sync_mutation_receipts` is deleted under the owner lock. The response and
 * telemetry carry aggregate counts only.
 */
export const GET = withRouteTelemetry(
  { route: "/api/cron/purge-sync-history", job: "purge-sync-history", noStore: true },
  async (request: Request): Promise<Response> => {
    if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
    if (new URL(request.url).searchParams.size) {
      return Response.json({ error: "This operation accepts no parameters." }, { status: 400 });
    }
    const result = await createTaskSyncRetentionRepository().run();
    annotateRouteTelemetry({
      attempted: result.attempted,
      processed: result.processed,
      failed: result.failed,
      healthy: result.healthy,
      pendingOwners: result.pendingOwners,
      backlogLimited: result.backlogLimited,
      prunedTaskChanges: result.prunedTaskChanges,
      prunedSyncReceipts: result.prunedSyncReceipts
    });
    return Response.json(result, { status: result.healthy ? 200 : 503 });
  }
);
