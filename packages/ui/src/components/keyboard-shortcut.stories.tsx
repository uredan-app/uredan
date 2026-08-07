import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { KeyboardShortcut } from "./keyboard-shortcut";

const meta = {
  title: "Primitives/KeyboardShortcut",
  component: KeyboardShortcut,
  args: { keys: ["mod", "C"] },
  parameters: { layout: "centered" }
} satisfies Meta<typeof KeyboardShortcut>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DetectedPlatform: Story = {
  render: (args) => (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4">
      <span>Copy as Markdown</span>
      <KeyboardShortcut {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Copy as Markdown")).toBeVisible();
    await expect(canvas.getByText(/Ctrl|⌘/)).toBeVisible();
  }
};

export const Chord: Story = {
  args: { keys: ["shift", "D"] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("⇧")).toBeVisible();
    await expect(canvas.getByText("D")).toBeVisible();
  }
};
