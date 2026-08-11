import { ApplicationError, dateOnlySchema } from "@uredan/application";
import { z } from "zod";

import { getBrowserCalendarApplication } from "@/lib/calendar-application-server";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

const calendarEventsQuerySchema = z
  .object({
    start: dateOnlySchema,
    days: z.coerce.number().int().min(1).max(28)
  })
  .strict();

export function noStore(response: Response): Response {
  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function addUtcDays(startDate: string, days: number): string {
  const [year, month, day] = startDate.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + days));
  return date.toISOString().slice(0, 10);
}

export function parseQuery(request: Request): { startDate: string; endDate: string } {
  const search = new URL(request.url).searchParams;
  const accepted = new Set(["start", "days"]);
  if (
    [...search.keys()].some((key) => !accepted.has(key)) ||
    search.getAll("start").length !== 1 ||
    search.getAll("days").length !== 1
  ) {
    throw new ApplicationError("INVALID_INPUT", "The calendar request was not valid.");
  }
  const parsed = calendarEventsQuerySchema.parse({
    start: search.get("start"),
    days: search.get("days")
  });
  return {
    startDate: parsed.start,
    endDate: addUtcDays(parsed.start, parsed.days - 1)
  };
}

export function calendarRouteError(error: unknown): Response {
  if (!(error instanceof ApplicationError)) return routeError(error, { logUnexpected: false });
  switch (error.code) {
    case "AUTHENTICATION_REQUIRED":
      return Response.json({ error: "Authentication is required." }, { status: 401 });
    case "PERMISSION_DENIED":
    case "READ_ONLY":
      return Response.json({ error: "Calendar access is not permitted." }, { status: 403 });
    case "INVALID_INPUT":
      return Response.json({ error: "The request was not valid." }, { status: 400 });
    case "NOT_FOUND":
      return Response.json({ error: "The requested item was not found." }, { status: 404 });
    case "CONFLICT":
      return Response.json({ error: "The request conflicted with current data." }, { status: 409 });
    case "RATE_LIMITED":
      return Response.json(
        { error: "Too many requests. Try again later." },
        {
          status: 429,
          headers:
            error.retryAfterSeconds === undefined
              ? undefined
              : { "Retry-After": String(error.retryAfterSeconds) }
        }
      );
    case "UNAVAILABLE":
      return Response.json(
        { error: "Calendar events are temporarily unavailable." },
        { status: 503 }
      );
    case "INTERNAL":
      return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    const runtime = await getBrowserCalendarApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: runtime.ownerId
    });
    if (!resolveCalendarIntegrationRolloutState().enabled) {
      return noStore(Response.json({ error: "Not found." }, { status: 404 }));
    }
    const input = parseQuery(request);
    const output = await runtime.application.listEvents(runtime.principal, input);
    return noStore(Response.json(output));
  } catch (error) {
    return noStore(calendarRouteError(error));
  }
}
