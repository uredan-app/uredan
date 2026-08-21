"use client";

import { AUTHENTICATED_PRODUCT_IDENTITY_ID } from "@/components/authenticated-product-shell";
import { useThemeRuntime } from "@/components/theme-runtime";
import {
  DismissibleAlphaBanner,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "@uredan/ui";
import {
  BellIcon,
  BlocksIcon,
  CircleUserRoundIcon,
  Clock3Icon,
  CreditCardIcon,
  PaletteIcon,
  ShieldCheckIcon,
  UserRoundCogIcon,
  WorkflowIcon
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import {
  isSettingsSectionId,
  settingsSectionLabels,
  settingsSectionPath,
  type SettingsSectionId
} from "./settings-sections";

const settingsSectionDefinitions = [
  { id: "profile", label: settingsSectionLabels.profile, icon: CircleUserRoundIcon },
  { id: "planning", label: settingsSectionLabels.planning, icon: Clock3Icon },
  { id: "statuses", label: settingsSectionLabels.statuses, icon: WorkflowIcon },
  { id: "appearance", label: settingsSectionLabels.appearance, icon: PaletteIcon },
  { id: "notifications", label: settingsSectionLabels.notifications, icon: BellIcon },
  {
    id: "integrations",
    label: settingsSectionLabels.integrations,
    icon: BlocksIcon,
    requiresIntegration: true
  },
  { id: "subscription", label: settingsSectionLabels.subscription, icon: CreditCardIcon },
  {
    id: "ai-access",
    label: settingsSectionLabels["ai-access"],
    icon: ShieldCheckIcon,
    requiresMcp: true
  },
  { id: "account", label: settingsSectionLabels.account, icon: UserRoundCogIcon }
] as const;

function sectionFromPathname(pathname: string): SettingsSectionId {
  const section = pathname.startsWith("/settings/")
    ? pathname.slice("/settings/".length).split("/")[0]
    : "profile";
  return isSettingsSectionId(section) ? section : "profile";
}

export function SettingsLayout({
  children,
  hasIntegrationAccess,
  hasMcpAccess
}: {
  children: ReactNode;
  hasIntegrationAccess: boolean;
  hasMcpAccess: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const activeSection = sectionFromPathname(pathname);
  const { appearance, phase } = useThemeRuntime();
  const visibleSettingsSections = settingsSectionDefinitions.filter(
    (section) =>
      (!("requiresMcp" in section) || !section.requiresMcp || hasMcpAccess) &&
      (!("requiresIntegration" in section) || !section.requiresIntegration || hasIntegrationAccess)
  );

  useEffect(() => setReady(true), []);

  return (
    <main
      className="uredan-app-canvas min-h-[calc(100dvh-3rem-env(safe-area-inset-top))]"
      data-settings-layout
      data-settings-ready={ready}
      data-settings-section={activeSection}
      data-uredan-theme-scope
      data-color-mode={appearance.colorMode}
      data-visual-theme={appearance.visualTheme}
      data-logo-phase={phase}
    >
      <DismissibleAlphaBanner
        className="border-t-0"
        focusTargetId={AUTHENTICATED_PRODUCT_IDENTITY_ID}
      />

      <div className="mx-auto w-full max-w-6xl pb-[var(--uredan-mobile-navigation-clearance)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-8 sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] md:pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <header data-settings-header>
          <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Manage your profile, planning preferences, appearance, integrations, plan, and Uredan
            account.
          </p>
        </header>

        <div className="mt-6 lg:hidden">
          <Select
            value={activeSection}
            onValueChange={(value) => {
              if (value) router.push(settingsSectionPath(value as SettingsSectionId));
            }}
          >
            <SelectTrigger className="w-full" aria-label="Settings section">
              <SelectValue>{settingsSectionLabels[activeSection]}</SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {visibleSettingsSections.map((section) => (
                <SelectItem key={section.id} value={section.id}>
                  {section.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="mt-6 grid min-w-0 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <Sidebar
            aria-label="Settings sections"
            className="hidden self-start lg:sticky lg:top-24 lg:block"
          >
            <SidebarContent>
              <SidebarGroup>
                <SidebarMenu>
                  {visibleSettingsSections.map((section) => {
                    const Icon = section.icon;
                    const active = section.id === activeSection;
                    return (
                      <SidebarMenuItem key={section.id}>
                        <SidebarMenuButton
                          render={
                            <Link
                              href={settingsSectionPath(section.id)}
                              aria-current={active ? "page" : undefined}
                            />
                          }
                          isActive={active}
                        >
                          <Icon aria-hidden="true" />
                          <span>{section.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroup>
            </SidebarContent>
          </Sidebar>

          <div className="min-w-0 space-y-6">{children}</div>
        </div>
      </div>
    </main>
  );
}
