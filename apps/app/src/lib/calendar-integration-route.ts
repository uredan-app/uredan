import { z } from "zod";

import { routeError } from "./http";
import {
  CalendarIntegrationServiceError,
  type CalendarOAuthOutcome
} from "./calendar-integration-service";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { getApplicationUrl, getViewerSession } from "./runtime";

export function noStoreCalendarResponse(response: Response): Response {
  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function calendarSession(requestHeaders: Headers): Promise<{
  ownerId: string;
  sessionId: string;
}> {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();
  return { ownerId: session.user.id, sessionId: session.session.id };
}

export async function calendarWritableSession(requestHeaders: Headers): Promise<{
  ownerId: string;
  sessionId: string;
  canWrite: boolean;
}> {
  const session = await calendarSession(requestHeaders);
  const context = await getReadablePlannerContext(requestHeaders);
  return { ...session, canWrite: context.entitlement.canWrite };
}

export function calendarRouteError(error: unknown): Response {
  if (error instanceof CalendarIntegrationServiceError) {
    const status = {
      conflict: 409,
      invalid_request: 400,
      not_found: 404,
      nothing_to_retry: 409,
      read_only: 403,
      selection_limit: 409,
      unavailable: 503
    }[error.code];
    const message =
      error.code === "not_found"
        ? "The calendar account was not found."
        : error.code === "nothing_to_retry"
          ? "This account has no enabled calendars to sync."
          : error.code === "read_only"
            ? "Calendar changes are unavailable while the planner is read-only."
            : error.code === "selection_limit"
              ? "You can enable up to 100 calendars."
              : error.code === "conflict"
                ? "The calendar integration changed. Reload and try again."
                : error.code === "invalid_request"
                  ? "The request was not valid."
                  : "Calendar integrations are temporarily unavailable.";
    return noStoreCalendarResponse(Response.json({ error: message }, { status }));
  }
  return noStoreCalendarResponse(routeError(error, { logUnexpected: false }));
}

export function calendarOutcomeRedirect(outcome: CalendarOAuthOutcome): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("calendarOutcome", outcome.kind);
  if (outcome.accountId && z.uuid().safeParse(outcome.accountId).success) {
    url.searchParams.set("account", outcome.accountId);
  }
  return noStoreCalendarResponse(
    new Response(null, { status: 303, headers: { Location: url.toString() } })
  );
}

async function boundedRequestText(request: Request, maximumBytes = 4_096): Promise<string> {
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maximumBytes)
  ) {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
  }
  if (!request.body) {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    total += result.value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
    }
    chunks.push(result.value);
  }
  if (total === 0) {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
  }
}

function requestMediaType(request: Request): string {
  return request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

export async function calendarAuthorizationForm(request: Request): Promise<{
  returnTo: "/settings/integrations";
}> {
  if (requestMediaType(request) !== "application/x-www-form-urlencoded") {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid form.");
  }
  const form = new URLSearchParams(await boundedRequestText(request));
  if ([...form.keys()].some((key) => key !== "returnTo") || form.getAll("returnTo").length !== 1) {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid form.");
  }
  const returnTo = form.get("returnTo");
  if (returnTo !== "/settings/integrations") {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid form.");
  }
  return { returnTo };
}

export async function calendarJsonBody(request: Request): Promise<unknown> {
  if (requestMediaType(request) !== "application/json") {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid JSON body.");
  }
  try {
    return JSON.parse(await boundedRequestText(request));
  } catch (error) {
    if (error instanceof CalendarIntegrationServiceError) throw error;
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid JSON body.");
  }
}

export function assertBodylessCalendarNotification(request: Request): void {
  const declaredLength = request.headers.get("content-length");
  if (request.body !== null || (declaredLength !== null && declaredLength !== "0")) {
    throw new CalendarIntegrationServiceError("invalid_request", "Notifications are bodyless.");
  }
}

export function assertBodylessCalendarAction(request: Request): void {
  const declaredLength = request.headers.get("content-length");
  if (
    request.body !== null ||
    (declaredLength !== null && declaredLength !== "0") ||
    request.headers.has("content-type")
  ) {
    throw new CalendarIntegrationServiceError("invalid_request", "Invalid request body.");
  }
}
