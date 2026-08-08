import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TaskAttachmentDraftList } from "./task-attachment-drafts";

const removeDraft = fn();

const meta = {
  title: "Product/TaskAttachmentDraftList",
  component: TaskAttachmentDraftList,
  args: {
    drafts: [
      {
        id: "image-url",
        kind: "image_url",
        url: "https://images.example.test/garden.jpg"
      },
      {
        id: "document",
        kind: "file",
        file: new File(["plan"], "garden-plan.pdf", { type: "application/pdf" }),
        previewUrl: null
      }
    ],
    onRemove: removeDraft
  },
  decorators: [
    (Story) => (
      <div className="w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border">
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof TaskAttachmentDraftList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const StagedImageAndFile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("images.example.test")).toBeVisible();
    await expect(canvas.getByText("garden-plan.pdf")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Remove garden-plan.pdf" }));
    await expect(removeDraft).toHaveBeenCalledWith("document");
  }
};

export const Disabled: Story = {
  args: { disabled: true },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Remove garden-plan.pdf" })).toBeDisabled();
  }
};
