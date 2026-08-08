import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { AiSuggestionButton } from "./ai-suggestion-button";

const meta = {
  title: "Product/AiSuggestionButton",
  component: AiSuggestionButton,
  args: {
    label: "Suggest time",
    loadingLabel: "Suggesting time...",
    onClick: fn()
  },
  parameters: { layout: "centered" }
} satisfies Meta<typeof AiSuggestionButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Suggest time" });
    await expect(button).not.toHaveTextContent("Suggest time");
    await expect(button).not.toHaveClass("border");
    await userEvent.click(button);
    await expect(args.onClick).toHaveBeenCalledOnce();
  }
};

export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Suggesting time..." });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("aria-busy", "true");
  }
};
