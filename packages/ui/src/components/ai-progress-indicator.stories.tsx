import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { AiProgressIndicator } from "./ai-progress-indicator";

const meta = {
  title: "Product/AiProgressIndicator",
  component: AiProgressIndicator,
  args: { label: "Estimating planned time" },
  parameters: { layout: "centered" }
} satisfies Meta<typeof AiProgressIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");
    await expect(status).toHaveTextContent("Estimating planned time");
    await expect(status).not.toHaveTextContent(/AI/i);
    await expect(status.querySelector(".sr-only")).toBeInTheDocument();
    await expect(status.querySelector("svg")).toHaveClass("animate-spin");
  }
};

export const Decorative: Story = {
  args: { decorative: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("status")).toBeNull();
    await expect(canvasElement.querySelector("[data-ai-progress-indicator]")).toHaveAttribute(
      "aria-hidden",
      "true"
    );
  }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status").querySelector("svg")).toHaveClass(
      "motion-reduce:animate-none"
    );
  }
};
