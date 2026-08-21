import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { AvailableWorkPanel } from "./available-work-panel";

const item = {
  id: "10000000-0000-4000-8000-000000000001",
  provider: "github" as const,
  title: "Add GitHub work sources to Planner and Tasks",
  itemKind: "issue" as const,
  lifecycleState: "open" as const,
  relationship: "assigned" as const,
  repository: { owner: "uredan-app", name: "uredan", number: 344 },
  accountLabels: ["uredan-app"],
  externalUrl: "https://github.com/uredan-app/uredan/issues/344",
  stale: false
};

const meta = {
  title: "Product/AvailableWorkPanel",
  component: AvailableWorkPanel,
  args: {
    items: [item],
    destinations: [
      { id: "today", label: "Today" },
      { id: "braindump", label: "Braindump" }
    ],
    onAdd: fn(),
    onAddTo: fn()
  }
} satisfies Meta<typeof AvailableWorkPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add" }));
    await expect(args.onAdd).toHaveBeenCalledWith(item);
    await userEvent.tab();
    await expect(canvas.getByRole("link", { name: item.title })).toBeVisible();
  }
};

export const Empty: Story = { args: { items: [] } };
export const Loading: Story = { args: { items: [], loading: true } };
export const Error: Story = { args: { items: [], error: "GitHub is unavailable.", onRetry: fn() } };
export const Stale: Story = {
  args: { items: [{ ...item, stale: true }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Last confirmed data/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Add" })).toBeDisabled();
  }
};
export const RailOpen: Story = {
  args: { id: "available-work-rail", onClose: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const close = canvas.getByRole("button", { name: "Close Available work" });
    await userEvent.click(close);
    await expect(args.onClose).toHaveBeenCalledOnce();
  }
};
export const ReadOnlyNarrow: Story = {
  args: { readOnly: true },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Add" })).toBeDisabled();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
