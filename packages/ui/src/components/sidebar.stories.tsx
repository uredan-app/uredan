import type { Meta, StoryObj } from "@storybook/react-vite";
import { BellIcon, CircleUserRoundIcon, PaletteIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "./sidebar";

const items = [
  { id: "profile", label: "Profile", icon: CircleUserRoundIcon },
  { id: "planning", label: "Planning", icon: SlidersHorizontalIcon },
  { id: "appearance", label: "Appearance", icon: PaletteIcon },
  { id: "notifications", label: "Notifications", icon: BellIcon }
];

function SettingsSidebar() {
  const [activeId, setActiveId] = useState("profile");

  return (
    <Sidebar aria-label="Settings sections" className="max-w-60">
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Settings</SidebarGroupLabel>
          <SidebarMenu>
            {items.map((item) => {
              const Icon = item.icon;
              const active = item.id === activeId;
              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    render={
                      <a
                        href={`#${item.id}`}
                        aria-current={active ? "location" : undefined}
                        onClick={(event) => {
                          event.preventDefault();
                          setActiveId(item.id);
                        }}
                      />
                    }
                    isActive={active}
                  >
                    <Icon aria-hidden="true" />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

const meta = {
  title: "Primitives/Sidebar",
  component: Sidebar,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Sidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SettingsSections: Story = {
  render: () => <SettingsSidebar />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const profile = canvas.getByRole("link", { name: "Profile" });
    const appearance = canvas.getByRole("link", { name: "Appearance" });

    await expect(profile).toHaveAttribute("aria-current", "location");
    appearance.focus();
    await expect(appearance).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(appearance).toHaveAttribute("aria-current", "location");
    await expect(profile).not.toHaveAttribute("aria-current");
  }
};

export const Narrow: Story = {
  render: () => <SettingsSidebar />,
  parameters: {
    viewport: { defaultViewport: "mobile1" }
  }
};
