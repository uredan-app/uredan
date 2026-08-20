import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TaskWorkSessions } from "./task-work-sessions";

const sessions = [
  {
    id: "session-1",
    provider: "codex",
    clientName: "Codex",
    role: "worker" as const,
    status: "working" as const,
    referenceUrl: "codex://task/session-1",
    updatedAt: "2026-08-20T10:00:00.000Z"
  },
  {
    id: "session-2",
    provider: "external-review",
    clientName: "Review bot",
    role: "reviewer" as const,
    status: "waiting" as const,
    referenceUrl: null,
    updatedAt: "2026-08-20T10:05:00.000Z"
  }
];

const meta = {
  title: "Product/TaskWorkSessions",
  component: TaskWorkSessions,
  args: { sessions }
} satisfies Meta<typeof TaskWorkSessions>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Compact: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "Open Codex, working, working" })).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Review bot, reviewer, waiting" })).toBeVisible();
  }
};

export const Details: Story = {
  args: { variant: "details", onCancel: fn() },
  play: async ({ canvasElement, args }) => {
    const cancel = within(canvasElement).getByRole("button", {
      name: "Cancel Codex work session"
    });
    await userEvent.click(cancel);
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
  }
};

export const NarrowReadOnly: Story = {
  args: { variant: "details", readOnly: true, onCancel: fn() },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Cancel Codex work session" })
    ).toBeDisabled();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
