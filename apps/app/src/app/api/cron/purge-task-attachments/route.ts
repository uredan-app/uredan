import { timingSafeEqual } from "node:crypto";

import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import {
  drainTaskAttachmentCleanup,
  sweepRetriedTaskAttachmentUploads
} from "@/lib/task-attachment-storage";

export const maxDuration = 60;

const DAILY_PURGE_LIMIT = 100;
/** Prefixes listed per run: only retried uploads and deleted accounts need a listing. */
const DAILY_UPLOAD_SWEEP_LIMIT = 50;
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
  { route: "/api/cron/purge-task-attachments", job: "purge-task-attachments", noStore: true },
  async (request: Request): Promise<Response> => {
    if (!isAuthorized(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE_HEADERS });
    }
    const cleanup = await drainTaskAttachmentCleanup(DAILY_PURGE_LIMIT);
    // ADR 0056, "Retry": the objects of retried uploads that no attachment records.
    const retriedUploads = await sweepRetriedTaskAttachmentUploads(DAILY_UPLOAD_SWEEP_LIMIT);
    // Aggregate counts only, so the daily record shows each run's work (docs/observability.md).
    annotateRouteTelemetry({
      deletedObjects: cleanup.deleted,
      failedObjects: cleanup.failed,
      backlogLimited: cleanup.hasMore,
      settledUploads: retriedUploads.settled,
      sweptUploads: retriedUploads.swept,
      deletedUploadObjects: retriedUploads.deleted,
      unmatchedUploads: retriedUploads.unmatched,
      changedUploads: retriedUploads.changed,
      failedUploads: retriedUploads.failed,
      uploadBacklogLimited: retriedUploads.hasMore
    });
    return Response.json({ ...cleanup, retriedUploads }, { headers: NO_STORE_HEADERS });
  }
);
