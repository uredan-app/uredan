import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import { connection } from "next/server";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import {
  isSettingsMcpOwnerAllowed,
  resolveSettingsMcpConfiguration
} from "@/lib/mcp-settings-server";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";
import { resolveGmailRolloutState } from "@/lib/gmail-integration-config";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { resolveLinearRolloutState } from "@/lib/linear-integration-config";
import { createLinearIntegrationService } from "@/lib/linear-integration-service";
import { resolveSlackRolloutState } from "@/lib/slack-integration-config";

import { SettingsLayout } from "./settings-layout";
import SettingsLoading from "./loading";

export default function SettingsRouteLayout({ children }: { children: ReactNode }) {
  const hasIntegrationAccess =
    resolveCalendarIntegrationRolloutState().enabled ||
    resolveGmailRolloutState().enabled ||
    resolveWorkSourceRolloutState().enabled ||
    resolveLinearRolloutState().enabled ||
    resolveSlackRolloutState().enabled;
  return (
    <Suspense
      fallback={
        <SettingsLayout hasIntegrationAccess={hasIntegrationAccess} hasMcpAccess={false}>
          <SettingsLoading />
        </SettingsLayout>
      }
    >
      <SettingsRouteLayoutContent>{children}</SettingsRouteLayoutContent>
    </Suspense>
  );
}

async function SettingsRouteLayoutContent({ children }: { children: ReactNode }) {
  await connection();
  const calendarAccess = resolveCalendarIntegrationRolloutState();
  const gmailAccess = resolveGmailRolloutState();
  const githubAccess = resolveWorkSourceRolloutState();
  const linearAccess = resolveLinearRolloutState();
  const slackAccess = resolveSlackRolloutState();
  let hasIntegrationAccess =
    calendarAccess.enabled ||
    gmailAccess.enabled ||
    githubAccess.enabled ||
    linearAccess.enabled ||
    slackAccess.enabled;
  if (!hasIntegrationAccess && !isMockAuthMode()) {
    try {
      const session = await getViewerSession(await headers());
      hasIntegrationAccess = Boolean(
        session &&
        (await createLinearIntegrationService().accounts(session.user.id, true)).accounts.length
      );
    } catch {
      hasIntegrationAccess = false;
    }
  }
  const mcpAccess = resolveSettingsMcpConfiguration();
  let hasMcpAccess = mcpAccess.enabled;
  if (mcpAccess.available && mcpAccess.config.rolloutOwnerIds !== null) {
    try {
      const session = await getViewerSession(await headers());
      hasMcpAccess = Boolean(
        session && isSettingsMcpOwnerAllowed(mcpAccess.config, session.user.id)
      );
    } catch {
      hasMcpAccess = false;
    }
  }

  return (
    <SettingsLayout hasIntegrationAccess={hasIntegrationAccess} hasMcpAccess={hasMcpAccess}>
      {children}
    </SettingsLayout>
  );
}
