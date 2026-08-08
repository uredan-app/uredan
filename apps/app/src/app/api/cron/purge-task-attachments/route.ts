import { timingSafeEqual } from "node:crypto";

import { drainTaskAttachmentCleanup } from "@/lib/task-attachment-storage";
import { routeError } from "@/lib/http";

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

export async function GET(request: Request): Promise<Response> {
  try {
    if (!isAuthorized(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE_HEADERS });
    }
    return Response.json(await drainTaskAttachmentCleanup(DAILY_PURGE_LIMIT), {
      headers: NO_STORE_HEADERS
    });
  } catch (error) {
    const response = routeError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
