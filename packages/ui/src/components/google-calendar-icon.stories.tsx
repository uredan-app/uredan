import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { GoogleCalendarIcon } from "./google-calendar-icon";

const meta = {
  title: "Product/GoogleCalendarIcon",
  component: GoogleCalendarIcon,
  args: { className: "size-9" }
} satisfies Meta<typeof GoogleCalendarIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ProviderMark: Story = {
  play: async ({ canvasElement }) => {
    const image = within(canvasElement).getByRole("presentation", { hidden: true });
    await expect(image).toHaveAttribute("src", "/providers/google-calendar.svg");
    await expect(image).toHaveAttribute("aria-hidden", "true");
  }
};
