import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";

import { GmailIcon } from "./gmail-icon";

const meta = {
  title: "Identity/GmailIcon",
  component: GmailIcon,
  parameters: { layout: "centered" },
  args: { className: "size-9" }
} satisfies Meta<typeof GmailIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProviderMark: Story = {
  play: async ({ canvasElement }) => {
    const image = canvasElement.querySelector("svg");
    await expect(image).not.toBeNull();
    await expect(image).toHaveAttribute("viewBox", "0 0 120 96");
    await expect(image).toHaveAttribute("aria-hidden", "true");
  }
};
