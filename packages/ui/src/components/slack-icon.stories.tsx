import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";

import { SlackIcon } from "./slack-icon";

const meta = {
  title: "Identity/SlackIcon",
  component: SlackIcon,
  parameters: { layout: "centered" },
  args: { className: "size-9" }
} satisfies Meta<typeof SlackIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProviderMark: Story = {
  play: async ({ canvasElement }) => {
    const image = canvasElement.querySelector("svg");
    await expect(image).not.toBeNull();
    await expect(image).toHaveAttribute("viewBox", "0 0 127 127");
    await expect(image).toHaveAttribute("aria-hidden", "true");
  }
};

export const BesideProviderName: Story = {
  render: (args) => (
    <h2 className="flex items-center gap-2 text-base font-semibold">
      <SlackIcon {...args} className="size-5" />
      Slack
    </h2>
  ),
  play: async ({ canvasElement }) => {
    const heading = canvasElement.querySelector("h2");
    await expect(heading).toHaveTextContent("Slack");
    await expect(heading?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  }
};
