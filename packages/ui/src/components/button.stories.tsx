import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArrowRightIcon, PlusIcon } from "lucide-react";
import { expect, within } from "storybook/test";

import { Button } from "./button";

const meta = {
  title: "Primitives/Button",
  component: Button,
  args: { children: "Plan my day" },
  parameters: { layout: "centered" }
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Secondary: Story = { args: { variant: "secondary" } };
export const Outline: Story = { args: { variant: "outline" } };
export const ReducedMotion: Story = {
  args: { variant: "outline" },
  parameters: { reducedMotion: "reduce" }
};
export const Ghost: Story = { args: { variant: "ghost" } };
export const Disabled: Story = { args: { disabled: true } };
export const WithIcon: Story = {
  args: {
    children: (
      <>
        Continue <ArrowRightIcon />
      </>
    )
  }
};
export const IconOnly: Story = {
  args: { children: <PlusIcon />, size: "icon", "aria-label": "Add task" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("button", { name: "Add task" })).toHaveAttribute(
      "title",
      "Add task"
    );
  }
};

export const MobileIconTouchTarget: Story = {
  args: { children: <PlusIcon />, size: "icon-sm", "aria-label": "Add task" },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Add task" });
    const bounds = button.getBoundingClientRect();

    await expect(bounds.height).toBeGreaterThanOrEqual(44);
    await expect(bounds.width).toBeGreaterThanOrEqual(44);
  }
};

export const CompactDesktopIcon: Story = {
  args: { children: <PlusIcon />, size: "icon-sm", "aria-label": "Add task" },
  globals: { viewport: { value: "desktop", isRotated: false } },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Add task" });
    const bounds = button.getBoundingClientRect();

    await expect(bounds.height).toBeLessThan(44);
    await expect(bounds.width).toBeLessThan(44);
  }
};
