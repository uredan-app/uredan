import { deleteCurrentAuthUser } from "@nunc/auth/server";
import { cancelSubscriptionImmediately } from "@nunc/billing/server";

import { assertSameOrigin, routeError } from "@/lib/http";
import { getReadablePlannerContext } from "@/lib/planner-server";
import { isMockAuthMode, isMockBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return new Response(null, { status: 204 });
    }

    const context = await getReadablePlannerContext(request.headers);
    const renewableSubscription = context.subscription?.stripeSubscriptionId;

    if (renewableSubscription && !isMockBillingMode()) {
      await cancelSubscriptionImmediately(renewableSubscription);
    }

    await deleteCurrentAuthUser({ requestHeaders: request.headers });

    return new Response(null, { status: 204 });
  } catch (error) {
    return routeError(error);
  }
}
