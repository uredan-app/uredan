import { createPortalSession } from "@nunc/billing/server";

import { assertSameOrigin, routeError } from "@/lib/http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "@/lib/planner-server";
import { getApplicationUrl, getViewerSession, isMockBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);

    if (isMockBillingMode()) {
      if (!(await getViewerSession(request.headers))) throw new PlannerAuthenticationError();
      return Response.json({ url: `${getApplicationUrl()}/settings?billing=mock` });
    }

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
