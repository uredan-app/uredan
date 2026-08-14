import type { ReactNode } from "react";

import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { resolveSettingsMcpConfiguration } from "@/lib/mcp-settings-server";

import { SettingsLayout } from "./settings-layout";

export default function SettingsRouteLayout({ children }: { children: ReactNode }) {
  const calendarAccess = resolveCalendarIntegrationRolloutState();
  const mcpAccess = resolveSettingsMcpConfiguration();

  return (
    <SettingsLayout hasCalendarAccess={calendarAccess.enabled} hasMcpAccess={mcpAccess.enabled}>
      {children}
    </SettingsLayout>
  );
}
