import {
  ApplicationError,
  taskIntegrationSourceDetachV2InputSchema,
  taskIntegrationSourcesListInputSchema
} from "@uredan/application";

import { assertSameOrigin, routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetryOwner, withRouteTelemetry } from "@/lib/route-telemetry";
import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";

const route = "/api/task-system/tasks/[taskId]/external-source/v2";
type Context = { params: Promise<{ taskId: string }> };

async function body(request: Request): Promise<unknown> {
  if (
    !request.body ||
    request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json"
  )
    throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timeout: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error()), 10_000);
  });
  let bytes = 0;
  let value = "";
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), expired]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 8_192) throw new Error();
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
function errorResponse(error: unknown) {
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
    error.code === "NOT_FOUND"
      ? "The task or source was not found."
      : error.code === "CONFLICT"
        ? "The source link changed. Reload and try again."
        : error.code === "READ_ONLY" || error.code === "PERMISSION_DENIED"
          ? "This source cannot be changed while the planner is read-only."
          : error.code === "AUTHENTICATION_REQUIRED"
            ? "Authentication is required."
            : error.code === "INVALID_INPUT"
              ? "The request was not valid."
              : "Task sources are temporarily unavailable.";
  return Response.json({ error: message }, { status });
}

export const GET = withRouteTelemetry(
  { route, noStore: true },
  async (request: Request, context: Context) => {
    try {
      const runtime = await getBrowserWorkSourceApplication(request.headers);
      annotateRouteTelemetryOwner(runtime.ownerId);
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.calendarRead,
        ownerId: runtime.ownerId
      });
      if (new URL(request.url).search)
        throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
      const input = taskIntegrationSourcesListInputSchema.parse({
        taskId: (await context.params).taskId
      });
      return Response.json(await runtime.application.listTaskSourcesV2(runtime.principal, input));
    } catch (error) {
      return errorResponse(error);
    }
  }
);

export const DELETE = withRouteTelemetry(
  { route, noStore: true },
  async (request: Request, context: Context) => {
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
      const payload = taskIntegrationSourceDetachV2InputSchema
        .omit({ taskId: true })
        .parse(await body(request));
      const input = taskIntegrationSourceDetachV2InputSchema.parse({
        ...payload,
        taskId: (await context.params).taskId
      });
      return Response.json(await runtime.application.detachTaskSourceV2(runtime.principal, input));
    } catch (error) {
      return errorResponse(error);
    }
  }
);
