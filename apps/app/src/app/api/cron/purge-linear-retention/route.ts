import { timingSafeEqual } from "node:crypto";

import { createTrustedLinearRetentionPrincipal } from "@uredan/application";

import { dueWorkWakeup, signalDueWork } from "@/lib/due-work-wakeup";
import { createLinearRetentionService } from "@/lib/linear-retention-service";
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

export const GET = withRouteTelemetry(
  { route: "/api/cron/purge-linear-retention", job: "purge-linear-retention", noStore: true },
  async (request: Request): Promise<Response> => {
    if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
    if (new URL(request.url).searchParams.size) {
      return Response.json({ error: "This operation accepts no parameters." }, { status: 400 });
    }
    const wakeup = await dueWorkWakeup("purge-linear-retention");
    if (wakeup.kind === "idle") {
      annotateRouteTelemetry({ database: "skipped", phase: "idle" });
      return Response.json({ skipped: true });
    }
    annotateRouteTelemetry({ database: "attempted", phase: wakeup.kind });
    const result = await createLinearRetentionService().run(
      createTrustedLinearRetentionPrincipal(),
      {}
    );
    annotateRouteTelemetry({
      provider: "linear",
      attempted: result.claimed,
      processed: result.processed,
      skipped: result.skipped,
      failed: result.failed,
      healthy: result.healthy,
      expiredOAuthTransactions: result.expiredOAuthTransactions,
      expiredObservations: result.expiredObservations,
      expiredUnlinkedMetadata: result.expiredUnlinkedMetadata,
      pendingOwners: result.pendingOwners,
      backlogLimited: result.backlogLimited,
      oldestPendingSeconds: result.oldestPendingSeconds
    });
    // A nonempty batch can leave undiscovered owners behind the discovery
    // limit, even if it drained every visible queue entry.
    if (result.healthy && result.claimed === 0 && result.pendingOwners === 0) {
      await wakeup.checkpoint?.(async () => null);
    } else {
      // Keep the next tick eligible even if an overlapping sweep saw an
      // empty queue and checkpointed. Only the database decides what to purge.
      await signalDueWork("purge-linear-retention", new Date());
    }
    return Response.json(result, { status: result.healthy ? 200 : 503 });
  }
);
