import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarClockIcon, InboxIcon } from "lucide-react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { SidePanel } from "./side-panel";

const onClose = fn();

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
    description: "2 tasks · plan them when ready",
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
    closeLabel: "Collapse Timeline"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByRole("complementary", {
      name: "Timeline for Thursday, August 6, 2026"
    });
    await expect(panel).toHaveAttribute("data-side", "right");
    await waitFor(() =>
      expect(
        canvas
          .getByRole("button", { name: "Collapse Timeline" })
          .querySelector("[data-side-panel-collapse-icon='right']")
      ).toBeVisible()
    );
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

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" }
};
