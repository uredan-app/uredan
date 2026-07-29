import { createPortalSession } from "@uredan/billing/server";

import { assertSameOrigin, BillingUnavailableError, routeError } from "@/lib/http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getApplicationUrl, getBillingMode, getViewerSession } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const billingMode = getBillingMode();

    if (billingMode === "mock") {
      if (!(await getViewerSession(request.headers))) throw new PlannerAuthenticationError();
      return Response.json({ url: `${getApplicationUrl()}/settings?billing=mock` });
    }
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.billingPortal,
      ownerId: session.user.id
    });
    if (billingMode === "disabled") throw new BillingUnavailableError();

    const context = await getReadablePlannerContext(request.headers);
    const stripeCustomerId = context.subscription?.stripeCustomerId;
    if (!stripeCustomerId) {
      return Response.json({ error: "No billing account was found." }, { status: 404 });
    }

    const portal = await createPortalSession({
      stripeCustomerId,
      returnUrl: `${getApplicationUrl()}/settings`
    });
    return Response.json({ url: portal.url });
  } catch (error) {
    return routeError(error);
  }
}
