import { billingPlanKeySchema, createCheckoutSession } from "@nunc/billing/server";

import { assertSameOrigin, routeError } from "@/lib/http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "@/lib/planner-server";
import { getApplicationUrl, getViewerSession, isMockBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const { plan } = (await request.json()) as { plan?: unknown };
    const planKey = billingPlanKeySchema.parse(plan);
    const applicationUrl = getApplicationUrl();

    if (isMockBillingMode()) {
      if (!(await getViewerSession(request.headers))) throw new PlannerAuthenticationError();
      return Response.json({
        url: `${applicationUrl}/planner?checkout=mock&plan=${planKey}`
      });
    }

    const context = await getReadablePlannerContext(request.headers);
    const checkout = await createCheckoutSession({
      ownerId: context.session.user.id,
      email: context.session.user.email,
      stripeCustomerId: context.subscription?.stripeCustomerId ?? undefined,
      plan: planKey,
      successUrl: `${applicationUrl}/planner?checkout=success`,
      cancelUrl: `${applicationUrl}/planner?checkout=canceled`
    });

    if (!checkout.url) {
      throw new Error("Stripe did not return a Checkout URL.");
    }

    return Response.json({ url: checkout.url });
  } catch (error) {
    return routeError(error);
  }
}
