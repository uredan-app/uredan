import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { PricingCard } from "./pricing-card";

const features = [
  "Daily planner and Braindump",
  "Automatic task rollover",
  "Use on desktop and mobile"
];

const annualPlan = {
  key: "annual_eur" as const,
  name: "Annual",
  price: "€407.49",
  interval: "/year",
  description: "The best value when you plan for the long run.",
  weeklyEquivalent: "€7.99/week",
  billingNote: "billed annually",
  badge: "Best value",
  features
};

const meta = {
  title: "Product/PricingCard",
  component: PricingCard,
  decorators: [
    (Story) => (
      <div className="w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: {
    plan: annualPlan,
    onSelect: fn()
  }
} satisfies Meta<typeof PricingCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Annual: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Choose plan" }));
    await expect(args.onSelect).toHaveBeenCalledWith("annual_eur");
  }
};

export const Weekly: Story = {
  args: {
    plan: {
      key: "weekly_eur",
      name: "Weekly",
      price: "€9.99",
      interval: "/week",
      description: "Simple weekly billing with the same full access.",
      billingNote: "billed weekly",
      features
    }
  }
};

export const Selected: Story = { args: { selected: true } };
export const Loading: Story = { args: { loading: true } };
export const Disabled: Story = { args: { disabled: true } };
