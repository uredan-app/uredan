import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { OfflineCaptureStatus } from "./offline-capture-status";

const items = [
  {
    id: "waiting",
    title: "Call the dentist",
    createdAt: "2026-07-29T08:00:00.000Z",
    status: "waiting" as const
  },
  {
    id: "attention",
    title: "Review the launch checklist",
    createdAt: "2026-07-29T08:05:00.000Z",
    status: "needs_attention" as const
  }
];

const meta = {
  title: "Product/OfflineCaptureStatus",
  component: OfflineCaptureStatus,
  parameters: { layout: "centered" },
  args: {
    items,
    online: false,
    onRetry: fn(),
    onCopy: fn(),
    onDelete: fn()
  }
} satisfies Meta<typeof OfflineCaptureStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Offline: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /Offline status/ }));
    await waitFor(() => expect(documentBody.getByText("Device-local captures")).toBeVisible());
    await waitFor(() =>
      expect(documentBody.getByText("Needs attention", { exact: false })).toBeVisible()
    );
  }
};

export const HealthyReconnectIsQuiet: Story = {
  args: {
    online: true,
    items: [{ ...items[0]!, status: "syncing" }]
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", { name: /Sync status/ })
    ).not.toBeInTheDocument();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
