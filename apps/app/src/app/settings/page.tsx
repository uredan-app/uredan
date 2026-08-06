import { createTrustedBrowserPrincipal } from "@uredan/application";
import { normalizeAppearancePreferences } from "@uredan/brand";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { createApplicationServerRuntime } from "@/lib/application-server";
import {
  listSettingsMcpConnections,
  resolveSettingsMcpConfiguration
} from "@/lib/mcp-settings-server";
import {
  getReadablePlannerContext,
  loadPlanner,
  requestedAppearance,
  requestedTimezone
} from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { getReadableBrowserTaskApplication } from "@/lib/task-application-server";
import { getBillingMode, getViewerSession, isMockAuthMode } from "@/lib/runtime";

import SettingsLoading from "./loading";
import { SettingsClient } from "./settings-client";

async function settingsMcpAccess(input: {
  mockAuth: boolean;
  ownerId: string;
  readOnly: boolean;
  resumeMcp: boolean;
}) {
  const state = resolveSettingsMcpConfiguration();
  if (!state.enabled) return undefined;

  const config = state.available ? state.config : null;
  let available = config !== null && (!input.mockAuth || config.authMode === "mock");
  let initialConnections: Awaited<ReturnType<typeof listSettingsMcpConnections>> = [];
  if (config && available && !input.mockAuth && !input.resumeMcp) {
    try {
      initialConnections = await listSettingsMcpConnections(input.ownerId, config);
    } catch {
      available = false;
    }
  }

  return {
    enabled: true,
    available,
    readOnly: input.readOnly,
    endpoint: state.endpoint,
    initialConnections,
    managementEndpoint: "/api/mcp/grants"
  };
}

type SettingsPageProps = {
  searchParams: Promise<{ resumeMcp?: string | string[] }>;
};

export default function SettingsPage(props: SettingsPageProps) {
  return (
    <Suspense fallback={<SettingsLoading />}>
      <SettingsPageContent {...props} />
    </Suspense>
  );
}

async function SettingsPageContent({ searchParams }: SettingsPageProps) {
  const rawResumeMcp = (await searchParams).resumeMcp;
  const resumeMcp = (Array.isArray(rawResumeMcp) ? rawResumeMcp[0] : rawResumeMcp) === "1";
  await connection();
  const requestHeaders = new Headers(await headers());
  const session = await getViewerSession(requestHeaders);
  if (!session) redirect("/sign-in?returnTo=/settings");
  const billingMode = getBillingMode();

  if (isMockAuthMode()) {
    const timezone = requestedTimezone(requestHeaders) ?? "UTC";
    const appearance = requestedAppearance(requestHeaders);
    const [mcpAccess, planner] = await Promise.all([
      settingsMcpAccess({
        mockAuth: true,
        ownerId: session.user.id,
        readOnly: false,
        resumeMcp
      }),
      loadPlanner(requestHeaders)
    ]);
    return (
      <SettingsClient
        key={`${appearance.colorMode}:${appearance.visualTheme}:${timezone}`}
        appearance={appearance}
        billingMode={billingMode}
        mcpAccess={mcpAccess}
        replicaSessionBinding={null}
        resumeMcp={resumeMcp}
        timezone={timezone}
        workingHours={{ startMinutes: 540, endMinutes: 1020 }}
        planningIncrementMinutes={5}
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
        quickAdd={{
          offlineReplicaOwnerId: null,
          offlineReplicaSessionBinding: null,
          canWrite: planner.entitlement.canWrite,
          mode: planner.mode,
          today: planner.today
        }}
      />
    );
  }

  const context = await getReadablePlannerContext(requestHeaders);
  const applicationRuntime = createApplicationServerRuntime(requestHeaders);
  const taskApplication = await getReadableBrowserTaskApplication(requestHeaders);
  const [preferencesResult, workingHoursResult, planningIncrementResult, mcpAccess] =
    await Promise.all([
      applicationRuntime.application.getPreferences(createTrustedBrowserPrincipal(session.user.id)),
      taskApplication.application.getWorkingHours(taskApplication.principal, {}),
      taskApplication.application.getPlanningIncrement(taskApplication.principal, {}),
      settingsMcpAccess({
        mockAuth: false,
        ownerId: session.user.id,
        readOnly: !context.entitlement.canWrite,
        resumeMcp
      })
    ]);
  const preferences = preferencesResult.preferences;
  const appearance = normalizeAppearancePreferences({
    colorMode: preferences.colorMode,
    visualTheme: preferences.visualTheme
  });
  const replicaSessionBinding = createPlannerSyncScopeToken(
    context.session.user.id,
    context.session.session.id
  );
  return (
    <SettingsClient
      key={`${appearance.colorMode}:${appearance.visualTheme}:${preferences.timezone}`}
      appearance={appearance}
      billingMode={billingMode}
      mcpAccess={mcpAccess}
      replicaSessionBinding={replicaSessionBinding}
      resumeMcp={resumeMcp}
      timezone={preferences.timezone}
      workingHours={workingHoursResult.workingHours}
      planningIncrementMinutes={planningIncrementResult.planningIncrementMinutes}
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
      quickAdd={{
        offlineReplicaOwnerId: context.session.user.id,
        offlineReplicaSessionBinding: replicaSessionBinding,
        canWrite: context.entitlement.canWrite,
        mode: "live",
        today: context.today
      }}
    />
  );
}
