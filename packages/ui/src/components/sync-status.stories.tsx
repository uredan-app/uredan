import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { SyncStatus, type SyncStatusActivity } from "./sync-status";

const activity: SyncStatusActivity = {
  id: "tasks",
  label: "Tasks",
  startedAt: new Date(Date.now() - 2_000).toISOString(),
  finishedAt: null,
  status: "syncing",
  counts: [
    { label: "Changes acknowledged", value: 25 },
    { label: "Task updates received", value: 100 }
  ]
};

const meta = {
  title: "Product/SyncStatus",
  component: SyncStatus,
  args: { activities: [activity], timeZone: "Europe/Zagreb" },
  parameters: { layout: "centered" }
} satisfies Meta<typeof SyncStatus>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Syncing: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Sync details, syncing" }));
    const panel = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(panel.getByText("Sync activity")).toBeVisible());
    await expect(panel.getByText("25")).toBeVisible();
    const elapsed = panel.getByText(/\d+s$/, { selector: "dd" });
    const initial = elapsed.textContent;
    await waitFor(() => expect(elapsed.textContent).not.toBe(initial), { timeout: 2_500 });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Sync details, syncing" })).toHaveFocus()
    );
  }
};

function CompletingExample() {
  const [complete, setComplete] = useState(false);
  return (
    <div className="flex gap-2">
      <SyncStatus
        timeZone="Europe/Zagreb"
        activities={[
          {
            ...activity,
            status: complete ? "succeeded" : "syncing",
            finishedAt: complete ? new Date().toISOString() : null
          }
        ]}
      />
      <Button onClick={() => setComplete(true)}>Finish sync</Button>
    </div>
  );
}

export const CompletionRetention: Story = {
  render: () => <CompletingExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Sync details, syncing" });
    trigger.focus();
    // Real keyboard focus survives a network completion; native pointer hover is covered in e2e.
    canvas.getByRole("button", { name: "Finish sync" }).click();
    await new Promise((resolve) => setTimeout(resolve, 1_400));
    await waitFor(() => expect(getComputedStyle(trigger).opacity).toBe("1"));
    await userEvent.click(trigger);
    await userEvent.unhover(trigger);
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).getByText("Completed")).toBeVisible()
    );
    await waitFor(() => expect(getComputedStyle(trigger).opacity).toBe("1"));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await waitFor(() => expect(getComputedStyle(trigger).opacity).toBe("1"));
    await userEvent.tab();
    await waitFor(() => expect(canvas.getByRole("button", { name: "Finish sync" })).toHaveFocus());
    // Storybook's synthetic pointer events do not move the real browser pointer.
    // Playwright verifies native hover release and the resulting exit transition.
  }
};

export const Completed: Story = {
  args: {
    activities: [{ ...activity, status: "succeeded", finishedAt: new Date().toISOString() }]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Sync details" });
    await userEvent.hover(trigger);
    await userEvent.click(trigger);
    const panel = within(canvasElement.ownerDocument.body);
    const duration = panel.getByText(/\d+s$/, { selector: "dd" });
    const initial = duration.textContent;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await expect(duration.textContent).toBe(initial);
    await userEvent.keyboard("{Escape}");
  }
};

export const FailureAndOffline: Story = {
  args: {
    offline: true,
    pendingCount: 3,
    activities: [{ ...activity, status: "failed", finishedAt: new Date().toISOString() }]
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Sync details" }));
    const panel = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(panel.getByText("Couldn’t sync")).toBeVisible());
    await expect(panel.getByText(/3 changes waiting for a connection/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
  }
};
export const Empty: Story = { args: { activities: [] } };
export const QueueRecovery: Story = {
  args: { activities: [], pendingCount: 2, needsAttention: true, onReview: fn() },
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole("button", { name: "Sync details" });
    await waitFor(() => expect(getComputedStyle(trigger).opacity).toBe("1"));
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const panel = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(panel.getByText(/2 changes waiting to sync/)).toBeVisible());
    await userEvent.click(panel.getByRole("button", { name: "Review queued changes" }));
    await expect(args.onReview).toHaveBeenCalledOnce();
    await waitFor(() => expect(panel.queryByText("Sync activity")).not.toBeInTheDocument());
  }
};
export const Narrow: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };
export const Dark: Story = { globals: { colorMode: "dark" } };
export const ReducedMotion: Story = { parameters: { reducedMotion: true } };
