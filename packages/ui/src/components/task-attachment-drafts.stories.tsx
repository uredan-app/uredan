import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import {
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  TaskAttachmentDraftList
} from "./task-attachment-drafts";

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

export const SavedOnDeviceOffline: Story = {
  args: { savedOnDevice: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Each staged file says, in text, that it uploads when online.
    await expect(canvas.getAllByText("Uploads when online")).toHaveLength(2);
    await expect(canvas.getByRole("button", { name: "Remove garden-plan.pdf" })).toBeEnabled();
  }
};

export const DeviceStorageRefusal: Story = {
  args: {
    savedOnDevice: true,
    errors: { document: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE }
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE)).toBeVisible();
    await expect(canvas.getAllByText("Uploads when online")).toHaveLength(1);
    const refused = canvas.getByText("garden-plan.pdf").closest("li");
    await expect(refused).toHaveAttribute("data-invalid", "true");
    await userEvent.click(canvas.getByRole("button", { name: "Remove garden-plan.pdf" }));
    await expect(removeDraft).toHaveBeenCalledWith("document");
  }
};
