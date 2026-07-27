import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TrialBanner } from "./trial-banner";

const meta = {
  title: "Product/TrialBanner",
  component: TrialBanner,
  decorators: [
    (Story) => (
      <div className="w-[42rem] max-w-[95vw]">
        <Story />
      </div>
    )
  ],
  args: {
    status: "trialing",
    trialEndsAt: "2026-07-29T16:00:00.000Z",
    now: "2026-07-27T14:00:00.000Z",
    onUpgrade: fn()
  }
} satisfies Meta<typeof TrialBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Trialing: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Choose a plan" }));
    await expect(args.onUpgrade).toHaveBeenCalledOnce();
  }
};
export const Active: Story = { args: { status: "active" } };
export const PastDue: Story = { args: { status: "past_due" } };
export const Expired: Story = { args: { status: "expired" } };
export const ReadOnly: Story = { args: { status: "read_only" } };
export const Compact: Story = { args: { compact: true } };
