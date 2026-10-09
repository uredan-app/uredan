import { z } from "zod";

import {
  LinearIntegrationServiceError,
  type LinearAuthorizationOutcome
} from "./linear-integration-service";
import { routeError } from "./http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { annotateRouteTelemetry, annotateRouteTelemetryOwner } from "./route-telemetry";
import { getApplicationUrl, getViewerSession } from "./runtime";

export function noStoreLinearResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    headers
  });
}

export async function linearSession(headers: Headers) {
  const session = await getViewerSession(headers);
  if (!session) throw new PlannerAuthenticationError();
  annotateRouteTelemetryOwner(session.user.id);
  annotateRouteTelemetry({ provider: "linear" });
  const context = await getReadablePlannerContext(headers);
  return {
    ownerId: session.user.id,
    sessionId: session.session.id,
    canWrite: context.entitlement.canWrite
  };
}

export function linearRouteError(error: unknown): Response {
  if (error instanceof LinearIntegrationServiceError) {
    const status = {
      conflict: 409,
      invalid_request: 400,
      not_found: 404,
      permission_required: 403,
      rate_limited: 429,
      read_only: 403,
      unavailable: 503
    }[error.code];
    const message = {
      conflict: "The Linear connection changed. Reload and try again.",
      invalid_request: "The request was not valid.",
      not_found: "The Linear account was not found.",
      permission_required: "This Linear account needs the requested permission.",
      rate_limited: "This Linear account needs a short wait before retrying.",
      read_only: "Linear account changes are unavailable while the planner is read-only.",
      unavailable: "Linear integration is temporarily unavailable."
    }[error.code];
    annotateRouteTelemetry({ provider: "linear", phase: "route_failure", reason: error.code });
    return noStoreLinearResponse(Response.json({ error: message }, { status }));
  }
  return noStoreLinearResponse(routeError(error, { logUnexpected: false }));
}

export function linearOutcomeRedirect(outcome: LinearAuthorizationOutcome): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("linearOutcome", outcome.kind);
  if (outcome.accountId && z.uuid().safeParse(outcome.accountId).success)
    url.searchParams.set("linearAccount", outcome.accountId);
  return noStoreLinearResponse(
    new Response(null, { status: 303, headers: { Location: url.toString() } })
  );
}

const callbackKeys = new Set(["state", "code", "error", "error_description"]);
export function linearCallbackQuery(request: Request) {
  const url = new URL(request.url);
  if (
    url.origin !== new URL(getApplicationUrl()).origin ||
    url.pathname !== "/api/integrations/linear/callback"
  )
    return null;
  const search = url.searchParams;
  if (
    [...search.keys()].some((key) => !callbackKeys.has(key) || search.getAll(key).length !== 1) ||
    !/^[A-Za-z0-9_-]{43}$/.test(search.get("state") ?? "") ||
    Boolean(search.get("code")) === Boolean(search.get("error")) ||
    [...search.values()].some((value) => value.length > 4_096)
  )
    return null;
  return { state: search.get("state")!, code: search.get("code"), error: search.get("error") };
}
