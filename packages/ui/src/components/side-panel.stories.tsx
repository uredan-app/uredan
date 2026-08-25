import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarClockIcon, InboxIcon, Maximize2Icon } from "lucide-react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { SidePanel } from "./side-panel";

const onClose = fn();
const onExpand = fn();

const meta = {
  title: "Product/SidePanel",
  component: SidePanel,
  decorators: [
    (Story) => (
      <div className="h-[28rem] w-80">
        <Story />
      </div>
    )
  ],
  args: {
    ariaLabel: "Braindump",
    side: "left",
    heading: "Braindump",
    icon: <InboxIcon />,
    closeLabel: "Collapse Braindump",
    onClose,
    children: <div className="p-4 text-sm">Panel content</div>
  }
} satisfies Meta<typeof SidePanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Left: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByRole("complementary", { name: "Braindump" });
    await expect(panel).toHaveAttribute("data-side", "left");
    await waitFor(() =>
      expect(panel.querySelector("[data-side-panel-feature-icon]")).toBeVisible()
    );
    const collapse = canvas.getByRole("button", { name: "Collapse Braindump" });
    await expect(collapse.querySelector("[data-side-panel-collapse-icon='left']")).toBeVisible();
    await userEvent.click(collapse);
    await expect(args.onClose).toHaveBeenCalled();
  }
};

export const Right: Story = {
  args: {
    ariaLabel: "Timeline for Thursday, August 6, 2026",
    side: "right",
    heading: "Today timeline",
    description: "August 6",
    icon: <CalendarClockIcon />,
    headerAction: (
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Expand Thursday, August 6, 2026 to Plan view"
        onClick={onExpand}
      >
        <Maximize2Icon aria-hidden="true" />
      </Button>
    ),
    closeLabel: "Collapse Timeline"
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByRole("complementary", {
      name: "Timeline for Thursday, August 6, 2026"
    });
    await expect(panel).toHaveAttribute("data-side", "right");
    const expand = canvas.getByRole("button", {
      name: "Expand Thursday, August 6, 2026 to Plan view"
    });
    const collapse = canvas.getByRole("button", { name: "Collapse Timeline" });
    await expect(expand.nextElementSibling).toBe(collapse);
    await waitFor(() =>
      expect(collapse.querySelector("[data-side-panel-collapse-icon='right']")).toBeVisible()
    );
    await userEvent.click(expand);
    await expect(onExpand).toHaveBeenCalled();
  }
};

export const Responsive: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: { surface: "responsive" },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("complementary", { name: "Braindump" })
    ).toHaveClass("bg-transparent", "md:bg-background/80");
  }
};

export const WithTopNavigation: Story = {
  args: {
    topNavigation: (
      <div data-story-top-navigation className="border-b px-3 py-2 text-xs">
        Work sources
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const navigation = canvasElement.querySelector("[data-story-top-navigation]");
    const header = canvasElement.querySelector('[data-slot="side-panel-header"]');
    await expect(navigation?.nextElementSibling).toBe(header);
  }
};

export const HeaderlessWithTopNavigation: Story = {
  args: {
    showHeader: false,
    topNavigation: (
      <div data-story-top-navigation className="px-3 py-2 text-xs">
        Work sources
      </div>
    )
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const navigationRow = canvasElement.querySelector('[data-slot="side-panel-top-navigation"]');
    await expect(navigationRow).toBeInTheDocument();
    await expect(navigationRow).not.toHaveClass("border-b");
    await expect(
      canvasElement.querySelector('[data-slot="side-panel-header"]')
    ).not.toBeInTheDocument();
    const collapse = canvas.getByRole("button", { name: "Collapse Braindump" });
    await expect(collapse).toBeInTheDocument();
    await userEvent.click(collapse);
    await expect(args.onClose).toHaveBeenCalled();
  }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" }
};
