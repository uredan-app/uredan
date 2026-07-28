import { redirect } from "next/navigation";
import { headers } from "next/headers";

import { getReadablePlannerContext, requestedTimezone } from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { getBillingMode, getViewerSession, isMockAuthMode } from "@/lib/runtime";

import { SettingsClient } from "./settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const requestHeaders = new Headers(await headers());
  const session = await getViewerSession(requestHeaders);
  if (!session) redirect("/sign-in?returnTo=/settings");
  const billingMode = getBillingMode();

  if (isMockAuthMode()) {
    return (
      <SettingsClient
        billingMode={billingMode}
        replicaSessionBinding={null}
        timezone={requestedTimezone(requestHeaders) ?? "UTC"}
        user={{
          id: session.user.id,
          name: session.user.name ?? session.user.email,
          email: session.user.email
        }}
        subscription={{
          plan: null,
          status: "trialing",
          periodEnd: null,
          hasBillingAccount: false
        }}
      />
    );
  }

  const context = await getReadablePlannerContext(requestHeaders);
  return (
    <SettingsClient
      billingMode={billingMode}
      replicaSessionBinding={createPlannerSyncScopeToken(
        context.session.user.id,
        context.session.session.id
      )}
      timezone={context.profile.timezone}
      user={{
        id: context.session.user.id,
        name: context.session.user.name ?? context.session.user.email,
        email: context.session.user.email
      }}
      subscription={{
        plan: context.subscription?.plan ?? null,
        status: context.subscription?.providerStatus ?? "none",
        periodEnd: context.subscription?.currentPeriodEnd?.toISOString() ?? null,
        hasBillingAccount: Boolean(context.subscription?.stripeCustomerId)
      }}
    />
  );
}
