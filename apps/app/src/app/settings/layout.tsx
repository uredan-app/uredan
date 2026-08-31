import type { ReactNode } from "react";
import { headers } from "next/headers";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import {
  isSettingsMcpOwnerAllowed,
  resolveSettingsMcpConfiguration
} from "@/lib/mcp-settings-server";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";
import { resolveGmailRolloutState } from "@/lib/gmail-integration-config";
import { getViewerSession } from "@/lib/runtime";

import { SettingsLayout } from "./settings-layout";

export default async function SettingsRouteLayout({ children }: { children: ReactNode }) {
  const calendarAccess = resolveCalendarIntegrationRolloutState();
  const gmailAccess = resolveGmailRolloutState();
  const githubAccess = resolveWorkSourceRolloutState();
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
    <SettingsLayout
      hasIntegrationAccess={calendarAccess.enabled || gmailAccess.enabled || githubAccess.enabled}
      hasMcpAccess={hasMcpAccess}
    >
      {children}
    </SettingsLayout>
  );
}
