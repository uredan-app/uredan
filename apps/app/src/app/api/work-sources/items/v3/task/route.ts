import { ApplicationError, workItemCreateTaskV3InputSchema } from "@uredan/application";

import { assertSameOrigin, routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetryOwner, withRouteTelemetry } from "@/lib/route-telemetry";
import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";

async function body(request: Request): Promise<unknown> {
  if (
    !request.body ||
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timeout: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error()), 10_000);
  });
  let bytes = 0,
    value = "";
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), expired]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 128 * 1_024) throw new Error();
      value += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } catch {
    throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
  } finally {
    clearTimeout(timeout!);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export const POST = withRouteTelemetry(
  { route: "/api/work-sources/items/v3/task", noStore: true },
  async (request: Request) => {
    try {
      assertSameOrigin(request);
      const runtime = await getBrowserWorkSourceApplication(request.headers);
      annotateRouteTelemetryOwner(runtime.ownerId);
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.calendarMutation,
        ownerId: runtime.ownerId
      });
      if (new URL(request.url).search)
        throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
      const input = workItemCreateTaskV3InputSchema.parse(await body(request));
      const output = await runtime.application.createTaskV3(runtime.principal, input);
      return Response.json(output, { status: output.result === "created" ? 201 : 200 });
    } catch (error) {
      if (!(error instanceof ApplicationError)) return routeError(error, { logUnexpected: false });
      const status = {
        AUTHENTICATION_REQUIRED: 401,
        PERMISSION_DENIED: 403,
        READ_ONLY: 403,
        INVALID_INPUT: 400,
        NOT_FOUND: 404,
        CONFLICT: 409,
        RATE_LIMITED: 429,
        UNAVAILABLE: 503,
        INTERNAL: 500
      }[error.code];
      const message =
        error.code === "CONFLICT"
          ? "Available work changed. Reload and try again."
          : error.code === "INVALID_INPUT"
            ? "The request was not valid."
            : error.code === "AUTHENTICATION_REQUIRED"
              ? "Authentication is required."
              : error.code === "READ_ONLY"
                ? "Task capture is unavailable while the planner is read-only."
                : error.code === "PERMISSION_DENIED"
                  ? "Task and work-source permissions are required."
                  : error.code === "NOT_FOUND"
                    ? "The external work item was not found."
                    : error.code === "RATE_LIMITED"
                      ? "Task capture is temporarily busy. Try again later."
                      : "Task capture is temporarily unavailable.";
      return Response.json(
        { error: message },
        {
          status,
          headers:
            error.code === "RATE_LIMITED" && error.retryAfterSeconds
              ? {
                  "Retry-After": String(
                    Math.max(1, Math.min(900, Math.ceil(error.retryAfterSeconds)))
                  )
                }
              : {}
        }
      );
    }
  }
);
