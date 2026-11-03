import { createTrustedBrowserPrincipal } from "@uredan/application";
import { normalizeAppearancePreferences } from "@uredan/brand";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { createApplicationServerRuntime } from "@/lib/application-server";
import { getReadableAdvancedBrowserTaskApplication } from "@/lib/advanced-task-system-server";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { getCalendarAccountsState } from "@/lib/calendar-integration-service";
import { createGithubWorkSourceService } from "@/lib/github-work-source-service";
import { resolveGmailRolloutState } from "@/lib/gmail-integration-config";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { resolveSlackRolloutState } from "@/lib/slack-integration-config";
import { createSlackIntegrationService } from "@/lib/slack-integration-service";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";
import {
  listSettingsMcpConnections,
  isSettingsMcpOwnerAllowed,
  resolveSettingsMcpConfiguration
} from "@/lib/mcp-settings-server";
import {
  getReadablePlannerContext,
  loadPlanner,
  requestedAppearance,
  requestedTimezone
} from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { serializePlannerQuickLinksForBrowser } from "@/lib/planner-quick-links-application";
import { getBillingMode, getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { listCustomIconUrl } from "@/lib/task-list-custom-icon";
import { getSettingsLinearAccess } from "@/lib/linear-settings-server";
import { getReadableBrowserTaskApplication } from "@/lib/task-server";

import SettingsLoading from "./loading";
import { SettingsClient } from "./settings-client";
import { settingsSectionPath, type SettingsSectionId } from "./settings-sections";

const mockStatusSettings = {
  catalog: {
    id: "10000000-0000-4000-8000-000000000001",
    listId: null,
    inherited: false,
    enabled: false,
    assignByDefault: false,
    version: 1,
    privateVersion: 1,
    statuses: [
      {
        id: "10000000-0000-4000-8000-000000000011",
        name: "New",
        colorToken: "blue" as const,
        category: "not_started" as const,
        isDefault: true,
        position: 0
      },
      {
        id: "10000000-0000-4000-8000-000000000012",
        name: "To Do",
        colorToken: "stone" as const,
        category: "not_started" as const,
        isDefault: false,
        position: 1
      },
      {
        id: "10000000-0000-4000-8000-000000000013",
        name: "Doing",
        colorToken: "amber" as const,
        category: "in_progress" as const,
        isDefault: false,
        position: 2
      },
      {
        id: "10000000-0000-4000-8000-000000000014",
        name: "Done",
        colorToken: "green" as const,
        category: "complete" as const,
        isDefault: true,
        position: 3
      }
    ]
  },
  lists: [
    {
      id: "20000000-0000-4000-8000-000000000001",
      name: "Work",
      icon: "briefcase" as const,
      colorToken: "blue" as const
    }
  ],
  readOnly: false,
  mock: true
};

async function settingsMcpAccess(input: {
  loadConnections: boolean;
  mockAuth: boolean;
  ownerId: string;
  readOnly: boolean;
  resumeMcp: boolean;
}) {
  const state = resolveSettingsMcpConfiguration();
  if (!state.enabled) return undefined;

  const config = state.available ? state.config : null;
  if (config && !isSettingsMcpOwnerAllowed(config, input.ownerId)) return undefined;
  let available = config !== null && (!input.mockAuth || config.authMode === "mock");
  let initialConnections: Awaited<ReturnType<typeof listSettingsMcpConnections>> = [];
  if (config && available && input.loadConnections && !input.mockAuth && !input.resumeMcp) {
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

async function settingsCalendarAccess(ownerId: string, readOnly: boolean, loadAccounts: boolean) {
  const rollout = resolveCalendarIntegrationRolloutState(process.env, ownerId);
  if (rollout.enabled && !loadAccounts) {
    return {
      enabled: true,
      available: rollout.available,
      readOnly,
      initialAccounts: []
    };
  }
  try {
    const state = await getCalendarAccountsState(ownerId, readOnly);
    return state.enabled
      ? {
          enabled: true,
          available: state.available,
          readOnly: state.readOnly,
          initialAccounts: state.accounts
        }
      : undefined;
  } catch {
    return rollout.enabled
      ? {
          enabled: true,
          available: rollout.available,
          readOnly,
          initialAccounts: []
        }
      : undefined;
  }
}

async function settingsGithubAccess(ownerId: string, readOnly: boolean, loadAccounts: boolean) {
  const rollout = resolveWorkSourceRolloutState(process.env, ownerId);
  if (rollout.enabled && !loadAccounts) {
    return {
      enabled: true,
      available: rollout.available,
      readOnly,
      installationUrl: null,
      accounts: []
    };
  }
  try {
    const state = await createGithubWorkSourceService().accounts(ownerId, readOnly);
    return state.enabled ? state : undefined;
  } catch {
    return rollout.enabled
      ? {
          enabled: true,
          available: rollout.available,
          readOnly,
          installationUrl: null,
          accounts: []
        }
      : undefined;
  }
}

async function settingsGmailAccess(ownerId: string, readOnly: boolean, loadAccounts: boolean) {
  const rollout = resolveGmailRolloutState(process.env, ownerId);
  if (rollout.enabled && !loadAccounts) {
    return {
      enabled: true,
      available: rollout.available,
      readOnly,
      captureEnabled: rollout.captureAvailable,
      draftRolloutEnabled: rollout.draftAvailable,
      accounts: []
    };
  }
  try {
    const state = await createGmailIntegrationService().accounts(ownerId, readOnly);
    return state.enabled ? state : undefined;
  } catch {
    return rollout.enabled
      ? {
          enabled: true,
          available: rollout.available,
          readOnly,
          captureEnabled: rollout.captureAvailable,
          draftRolloutEnabled: rollout.draftAvailable,
          accounts: []
        }
      : undefined;
  }
}

async function settingsSlackAccess(ownerId: string, readOnly: boolean, loadAccounts: boolean) {
  const rollout = resolveSlackRolloutState(process.env, ownerId);
  if (!rollout.enabled) return undefined;
  const empty = { enabled: true, available: rollout.available, readOnly, workspaces: [] };
  if (!loadAccounts) return empty;
  try {
    const state = await createSlackIntegrationService().accounts(ownerId, readOnly);
    return state.enabled ? state : undefined;
  } catch {
    return empty;
  }
}

type SettingsSearchParams = Promise<{ resumeMcp?: string | string[] }>;

type SettingsRoutePageProps = {
  activeSection: SettingsSectionId;
  searchParams: SettingsSearchParams;
};

export function SettingsRoutePage(props: SettingsRoutePageProps) {
  return (
    <Suspense fallback={<SettingsLoading />}>
      <SettingsPageContent {...props} />
    </Suspense>
  );
}

async function SettingsPageContent({ activeSection, searchParams }: SettingsRoutePageProps) {
  const rawResumeMcp = (await searchParams).resumeMcp;
  const resumeMcp = (Array.isArray(rawResumeMcp) ? rawResumeMcp[0] : rawResumeMcp) === "1";
  await connection();
  const requestHeaders = new Headers(await headers());
  const session = await getViewerSession(requestHeaders);
  const returnTo = `${settingsSectionPath(activeSection)}${resumeMcp ? "?resumeMcp=1" : ""}`;
  if (!session) redirect(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
  const billingMode = getBillingMode();

  if (isMockAuthMode()) {
    const timezone = requestedTimezone(requestHeaders) ?? "UTC";
    const appearance = requestedAppearance(requestHeaders);
    const [
      mcpAccess,
      planner,
      calendarAccess,
      gmailAccess,
      githubAccess,
      linearAccess,
      slackAccess
    ] = await Promise.all([
      settingsMcpAccess({
        loadConnections: activeSection === "ai-access",
        mockAuth: true,
        ownerId: session.user.id,
        readOnly: false,
        resumeMcp
      }),
      loadPlanner(requestHeaders),
      settingsCalendarAccess(session.user.id, false, activeSection === "integrations"),
      settingsGmailAccess(session.user.id, false, activeSection === "integrations"),
      settingsGithubAccess(session.user.id, false, activeSection === "integrations"),
      getSettingsLinearAccess(session.user.id, false, activeSection === "integrations", true),
      settingsSlackAccess(session.user.id, false, activeSection === "integrations")
    ]);
    if (activeSection === "ai-access" && !mcpAccess) redirect(settingsSectionPath("profile"));
    if (
      activeSection === "integrations" &&
      !calendarAccess &&
      !gmailAccess &&
      !githubAccess &&
      !linearAccess &&
      !slackAccess
    ) {
      redirect(settingsSectionPath("profile"));
    }
    return (
      <SettingsClient
        key={`${activeSection}:${appearance.colorMode}:${appearance.visualTheme}:${timezone}`}
        activeSection={activeSection}
        appearance={appearance}
        billingMode={billingMode}
        calendarAccess={calendarAccess}
        gmailAccess={gmailAccess}
        githubAccess={githubAccess}
        linearAccess={linearAccess}
        slackAccess={slackAccess}
        mcpAccess={mcpAccess}
        replicaSessionBinding={null}
        resumeMcp={resumeMcp}
        timezone={timezone}
        workingHours={{ startMinutes: 540, endMinutes: 1020 }}
        planningIncrementMinutes={5}
        dailyCapacityMinutes={360}
        automaticDurationEnabled
        initialPlannerQuickLinks={null}
        statusSettings={activeSection === "statuses" ? mockStatusSettings : null}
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
  const statusApplication =
    activeSection === "statuses"
      ? await getReadableAdvancedBrowserTaskApplication(requestHeaders)
      : null;
  const [
    preferencesResult,
    workingHoursResult,
    planningIncrementResult,
    dailyCapacityResult,
    automaticDurationResult,
    plannerQuickLinksResult,
    mcpAccess,
    calendarAccess,
    gmailAccess,
    githubAccess,
    linearAccess,
    slackAccess,
    statusSettingsResult
  ] = await Promise.all([
    applicationRuntime.application.getPreferences(createTrustedBrowserPrincipal(session.user.id)),
    taskApplication.application.getWorkingHours(taskApplication.principal, {}),
    taskApplication.application.getPlanningIncrement(taskApplication.principal, {}),
    taskApplication.application.getDailyCapacity(taskApplication.principal, {}),
    taskApplication.application.getAutomaticDuration(taskApplication.principal, {}),
    taskApplication.application
      .getPlannerQuickLinks(taskApplication.principal, {})
      .then(serializePlannerQuickLinksForBrowser),
    settingsMcpAccess({
      loadConnections: activeSection === "ai-access",
      mockAuth: false,
      ownerId: session.user.id,
      readOnly: !context.entitlement.canWrite,
      resumeMcp
    }),
    settingsCalendarAccess(
      session.user.id,
      !context.entitlement.canWrite,
      activeSection === "integrations"
    ),
    settingsGmailAccess(
      session.user.id,
      !context.entitlement.canWrite,
      activeSection === "integrations"
    ),
    settingsGithubAccess(
      session.user.id,
      !context.entitlement.canWrite,
      activeSection === "integrations"
    ),
    getSettingsLinearAccess(
      session.user.id,
      !context.entitlement.canWrite,
      activeSection === "integrations",
      false
    ),
    settingsSlackAccess(
      session.user.id,
      !context.entitlement.canWrite,
      activeSection === "integrations"
    ),
    statusApplication
      ? Promise.all([
          statusApplication.application.listStatusesV3(statusApplication.principal, {
            listId: null
          }),
          taskApplication.application.listListsV4(taskApplication.principal, { archived: false })
        ])
      : Promise.resolve(null)
  ]);
  if (activeSection === "ai-access" && !mcpAccess) redirect(settingsSectionPath("profile"));
  if (
    activeSection === "integrations" &&
    !calendarAccess &&
    !gmailAccess &&
    !githubAccess &&
    !linearAccess &&
    !slackAccess
  ) {
    redirect(settingsSectionPath("profile"));
  }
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
      key={`${activeSection}:${appearance.colorMode}:${appearance.visualTheme}:${preferences.timezone}`}
      activeSection={activeSection}
      appearance={appearance}
      billingMode={billingMode}
      calendarAccess={calendarAccess}
      gmailAccess={gmailAccess}
      githubAccess={githubAccess}
      linearAccess={linearAccess}
      slackAccess={slackAccess}
      mcpAccess={mcpAccess}
      replicaSessionBinding={replicaSessionBinding}
      resumeMcp={resumeMcp}
      timezone={preferences.timezone}
      workingHours={workingHoursResult.workingHours}
      planningIncrementMinutes={planningIncrementResult.planningIncrementMinutes}
      dailyCapacityMinutes={dailyCapacityResult.dailyCapacityMinutes}
      automaticDurationEnabled={automaticDurationResult.automaticDurationEnabled}
      initialPlannerQuickLinks={plannerQuickLinksResult}
      statusSettings={
        statusSettingsResult
          ? {
              catalog: statusSettingsResult[0].catalog,
              lists: statusSettingsResult[1].lists.map((list) => {
                const serialized = taskApplication.serializeList(list);
                return {
                  id: serialized.id,
                  name: serialized.name,
                  icon: serialized.icon,
                  colorToken: serialized.colorToken,
                  customIconUrl: serialized.hasCustomIcon
                    ? listCustomIconUrl(serialized.id, serialized.version)
                    : null
                };
              }),
              readOnly: !context.entitlement.canWrite
            }
          : null
      }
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
