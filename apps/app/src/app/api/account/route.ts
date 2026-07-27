import { deleteCurrentAuthUser } from "@nunc/auth/server";
import { cancelSubscriptionImmediately } from "@nunc/billing/server";

import { assertSameOrigin, BillingUnavailableError, routeError } from "@/lib/http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getBillingMode, getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return new Response(null, { status: 204 });
    }

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountDeletion,
      ownerId: session.user.id
    });
    const context = await getReadablePlannerContext(request.headers);
    const renewableSubscription = context.subscription?.stripeSubscriptionId;

    if (renewableSubscription) {
      const billingMode = getBillingMode();
      if (billingMode === "disabled") {
        throw new BillingUnavailableError(
          "Account deletion is temporarily unavailable because the subscription cannot be canceled while billing is offline."
        );
      }
      if (billingMode === "live") {
        await cancelSubscriptionImmediately(renewableSubscription);
      }
    }

    await deleteCurrentAuthUser({ requestHeaders: request.headers });

    return new Response(null, { status: 204 });
  } catch (error) {
    return routeError(error);
  }
}
