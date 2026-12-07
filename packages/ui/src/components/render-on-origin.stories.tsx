import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { RenderOnOrigin } from "./render-on-origin";

const meta = {
  title: "Primitives/RenderOnOrigin",
  component: RenderOnOrigin,
  args: { origin: "https://unrelated.example", children: "Configured origin" }
} satisfies Meta<typeof RenderOnOrigin>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Matches: Story = {
  render: (args) => <RenderOnOrigin {...args} origin={window.location.origin} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Configured origin")).toBeVisible();
  }
};

export const DifferentOrigin: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByText("Configured origin")).not.toBeInTheDocument();
  }
};
