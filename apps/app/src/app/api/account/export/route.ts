import { ApplicationError, createTrustedBrowserPrincipal } from "@uredan/application";

import {
  accountExportResponse,
  createAccountExportApplicationRuntime,
  enforceAccountExportLimit,
  mockAccountExport
} from "@/lib/account-export-server";
import { applicationRouteError } from "@/lib/application-server";
import { routeError, UnsafeRequestError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import {
  annotateRouteTelemetry,
  annotateRouteTelemetryOwner,
  withRouteTelemetry
} from "@/lib/route-telemetry";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

/**
 * A cross-site navigation would still carry the Lax session cookie, so a
 * browser that reports its fetch site must report this same origin. That keeps
 * other sites from spending the owner's export budget.
 */
function assertSameSiteFetch(request: Request): void {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") throw new UnsafeRequestError();
}

export const GET = withRouteTelemetry(
  { route: "/api/account/export", noStore: true },
  async (request: Request) => {
    try {
      assertSameSiteFetch(request);
      if (new URL(request.url).search) {
        throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
      }
      const session = await getViewerSession(request.headers);
      if (!session) throw new PlannerAuthenticationError();
      if (isMockAuthMode()) return accountExportResponse(mockAccountExport(request));

      annotateRouteTelemetryOwner(session.user.id);
      await enforceAccountExportLimit(request, session.user.id);
      const principal = createTrustedBrowserPrincipal(session.user.id);
      const document = await createAccountExportApplicationRuntime(
        principal,
        request.headers
      ).exportAccountData(principal, {});
      annotateRouteTelemetry({ processed: document.tasks.length });
      return accountExportResponse(document);
    } catch (error) {
      if (error instanceof ApplicationError && error.code === "UNAVAILABLE") {
        return Response.json(
          { error: "The export could not be prepared. Try again." },
          { status: 503 }
        );
      }
      return applicationRouteError(error) ?? routeError(error, { logUnexpected: false });
    }
  }
);
