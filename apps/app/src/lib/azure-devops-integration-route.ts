import { z } from "zod";

import { BoundedRequestBodyError, boundedRequestText } from "./bounded-request-body";
import {
  AzureDevOpsIntegrationServiceError,
  type AzureDevOpsAccountsState,
  type AzureDevOpsAuthorizationOutcome
} from "./azure-devops-integration-service";
import { routeError } from "./http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { annotateRouteTelemetry, annotateRouteTelemetryOwner } from "./route-telemetry";
import { getApplicationUrl, getViewerSession } from "./runtime";

export function noStoreAzureDevOpsResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function azureDevOpsSession(headers: Headers): Promise<{
  ownerId: string;
  sessionId: string;
  canWrite: boolean;
}> {
  const session = await getViewerSession(headers);
  if (!session) throw new PlannerAuthenticationError();
  annotateRouteTelemetryOwner(session.user.id);
  annotateRouteTelemetry({ provider: "azure_devops" });
  const context = await getReadablePlannerContext(headers);
  return {
    ownerId: session.user.id,
    sessionId: session.session.id,
    canWrite: context.entitlement.canWrite
  };
}

export function azureDevOpsRouteError(error: unknown): Response {
  if (error instanceof AzureDevOpsIntegrationServiceError) {
    const status = {
      conflict: 409,
      invalid_request: 400,
      not_found: 404,
      rate_limited: 429,
      read_only: 403,
      unavailable: 503
    }[error.code];
    const message =
      error.code === "not_found"
        ? "The Azure DevOps account or resource was not found."
        : error.code === "rate_limited"
          ? "Azure DevOps asked Uredan to wait before retrying."
          : error.code === "read_only"
            ? "Azure DevOps changes are unavailable while the planner is read-only."
            : error.code === "conflict"
              ? "The Azure DevOps integration changed. Reload and try again."
              : error.code === "invalid_request"
                ? "The request was not valid."
                : "Azure DevOps integration is temporarily unavailable.";
    const retryAfter = error.retryAt
      ? Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1_000))
      : null;
    return noStoreAzureDevOpsResponse(
      Response.json(
        { error: message },
        {
          status,
          ...(retryAfter ? { headers: { "Retry-After": String(retryAfter) } } : {})
        }
      )
    );
  }
  return noStoreAzureDevOpsResponse(routeError(error, { logUnexpected: false }));
}

export function azureDevOpsOutcomeRedirect(outcome: AzureDevOpsAuthorizationOutcome): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("azureDevOpsOutcome", outcome.kind);
  if (outcome.accountId && z.uuid().safeParse(outcome.accountId).success) {
    url.searchParams.set("azureDevOpsAccount", outcome.accountId);
  }
  return noStoreAzureDevOpsResponse(
    new Response(null, { status: 303, headers: { Location: url.toString() } })
  );
}

export async function azureDevOpsJsonBody(request: Request): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new AzureDevOpsIntegrationServiceError("invalid_request", "Invalid JSON body.");
  }
  try {
    return JSON.parse(await boundedRequestText(request)) as unknown;
  } catch (error) {
    if (!(error instanceof BoundedRequestBodyError || error instanceof SyntaxError)) throw error;
    throw new AzureDevOpsIntegrationServiceError("invalid_request", "Invalid JSON body.");
  }
}

export type { AzureDevOpsAccountsState };
