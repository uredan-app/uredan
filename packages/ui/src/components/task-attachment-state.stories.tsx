import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { TaskAttachmentState } from "./task-attachment-state";

const meta = {
  title: "Product/TaskAttachmentState",
  component: TaskAttachmentState,
  args: { state: "waiting" },
  decorators: [
    (Story) => (
      <div className="flex w-[min(18rem,calc(100vw-2rem))] items-center gap-2 rounded-lg border border-border p-2">
        <span className="min-w-0 flex-1 truncate text-xs">garden-plan.pdf</span>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof TaskAttachmentState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WaitingOnDevice: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The state is text, not colour alone.
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
  }
};

export const Uploading: Story = {
  args: { state: "uploading" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Uploading")).toBeVisible();
    const icon = canvasElement.querySelector('[data-state="uploading"] svg');
    await expect(icon?.getAttribute("class")).toContain("motion-reduce:animate-none");
  }
};

export const UploadingReducedMotion: Story = {
  args: { state: "uploading" },
  parameters: { reducedMotion: "reduce" },
  play: async ({ canvasElement }) => {
    const icon = canvasElement.querySelector('[data-state="uploading"] svg');
    await expect(icon?.getAttribute("class")).toContain("motion-reduce:animate-none");
  }
};

export const NeedsAttention: Story = {
  args: { state: "needs-attention" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Needs review")).toBeVisible();
  }
};

export const NarrowWaiting: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
  }
};
