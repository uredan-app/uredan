import { timingSafeEqual } from "node:crypto";

import { withRouteTelemetry } from "@/lib/route-telemetry";
import { drainTaskAttachmentCleanup } from "@/lib/task-attachment-storage";

export const maxDuration = 60;

const DAILY_PURGE_LIMIT = 100;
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
    return Response.json(await drainTaskAttachmentCleanup(DAILY_PURGE_LIMIT), {
      headers: NO_STORE_HEADERS
    });
  }
);
