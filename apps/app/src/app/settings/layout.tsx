import type { ReactNode } from "react";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { resolveSettingsMcpConfiguration } from "@/lib/mcp-settings-server";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";

import { SettingsLayout } from "./settings-layout";

export default function SettingsRouteLayout({ children }: { children: ReactNode }) {
  const calendarAccess = resolveCalendarIntegrationRolloutState();
  const githubAccess = resolveWorkSourceRolloutState();
  const mcpAccess = resolveSettingsMcpConfiguration();

  return (
    <SettingsLayout
      hasIntegrationAccess={calendarAccess.enabled || githubAccess.enabled}
      hasMcpAccess={mcpAccess.enabled}
    >
      {children}
    </SettingsLayout>
  );
}
