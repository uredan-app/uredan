import { ApplicationError, workSourceAvailableListV4InputSchema } from "@uredan/application";

import { routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetryOwner, withRouteTelemetry } from "@/lib/route-telemetry";
import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";

const keys = new Set([
  "provider",
  "query",
  "facetQuery",
  "connectionId",
  "sourceOrganization",
  "sourceContainer",
  "itemKind",
  "lifecycleState",
  "relationship",
  "updatedAfter",
  "pageSize",
  "cursor",
  "workspaceId",
  "teamId",
  "projectId",
  "unprojectedOnly",
  "state",
  "includeArchived",
  "subIssues",
  "organizationId",
  "repositoryId",
  "workItemType"
]);
export const GET = withRouteTelemetry(
  { route: "/api/work-sources/available/v4", noStore: true },
  async (request: Request) => {
    try {
      const runtime = await getBrowserWorkSourceApplication(request.headers);
      annotateRouteTelemetryOwner(runtime.ownerId);
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.calendarRead,
        ownerId: runtime.ownerId
      });
      const search = new URL(request.url).searchParams;
      if ([...search.keys()].some((key) => !keys.has(key) || search.getAll(key).length !== 1))
        throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
      const raw: Record<string, unknown> = Object.fromEntries(search);
      if (search.has("pageSize")) raw.pageSize = Number(search.get("pageSize"));
      for (const key of ["unprojectedOnly", "includeArchived"]) {
        if (!search.has(key)) continue;
        const value = search.get(key);
        if (value !== "true" && value !== "false")
          throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
        raw[key] = value === "true";
      }
      const input = workSourceAvailableListV4InputSchema.parse(raw);
      return Response.json(await runtime.application.listAvailableV4(runtime.principal, input));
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
              : error.code === "PERMISSION_DENIED"
                ? "Work-source permission is required."
                : "External work is temporarily unavailable.";
      return Response.json({ error: message }, { status });
    }
  }
);
