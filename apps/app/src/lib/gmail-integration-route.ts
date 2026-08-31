import { z } from "zod";

import {
  GmailIntegrationServiceError,
  type GmailAuthorizationOutcome
} from "./gmail-integration-service";
import { routeError } from "./http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { annotateRouteTelemetry, annotateRouteTelemetryOwner } from "./route-telemetry";
import { getApplicationUrl, getViewerSession } from "./runtime";

export function noStoreGmailResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function gmailSession(headers: Headers): Promise<{
  ownerId: string;
  sessionId: string;
  canWrite: boolean;
}> {
  const session = await getViewerSession(headers);
  if (!session) throw new PlannerAuthenticationError();
  annotateRouteTelemetryOwner(session.user.id);
  annotateRouteTelemetry({ provider: "gmail" });
  const context = await getReadablePlannerContext(headers);
  return {
    ownerId: session.user.id,
    sessionId: session.session.id,
    canWrite: context.entitlement.canWrite
  };
}

export function gmailRouteError(error: unknown): Response {
  if (error instanceof GmailIntegrationServiceError) {
    const status = {
      conflict: 409,
      invalid_request: 400,
      not_found: 404,
      permission_required: 403,
      rate_limited: 429,
      read_only: 403,
      unavailable: 503
    }[error.code];
    const message =
      error.code === "not_found"
        ? "The Gmail account was not found."
        : error.code === "permission_required"
          ? "This Gmail account needs the requested permission."
          : error.code === "read_only"
            ? "Gmail changes are unavailable while the planner is read-only."
            : error.code === "conflict"
              ? "The Gmail integration changed. Reload and try again."
              : error.code === "invalid_request"
                ? "The request was not valid."
                : error.code === "rate_limited"
                  ? "Gmail asked Uredan to wait before retrying."
                  : "Gmail integration is temporarily unavailable.";
    return noStoreGmailResponse(Response.json({ error: message }, { status }));
  }
  return noStoreGmailResponse(routeError(error, { logUnexpected: false }));
}

export function gmailOutcomeRedirect(outcome: GmailAuthorizationOutcome): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("gmailOutcome", outcome.kind);
  if (outcome.accountId && z.uuid().safeParse(outcome.accountId).success) {
    url.searchParams.set("gmailAccount", outcome.accountId);
  }
  return noStoreGmailResponse(
    new Response(null, { status: 303, headers: { Location: url.toString() } })
  );
}
