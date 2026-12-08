import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import {
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  TaskAttachmentDraftList,
  type TaskAttachmentDraft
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
    // A file is kept on the device; an image URL is fetched by the server, so it is never
    // queued for later (ADR 0056) and says it needs a connection instead.
    await expect(canvas.getAllByText("Uploads when online")).toHaveLength(1);
    await expect(canvas.getByText("Needs a connection")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Remove garden-plan.pdf" })).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Remove images.example.test" })
    ).toHaveAccessibleDescription("Needs a connection");
  }
};

const walkthrough: TaskAttachmentDraft = {
  id: "walkthrough",
  kind: "file",
  file: new File(["video"], "site-walkthrough.mov", { type: "video/quicktime" }),
  previewUrl: null
};
const brief: TaskAttachmentDraft = {
  id: "brief",
  kind: "file",
  file: new File(["brief"], "brief.pdf", { type: "application/pdf" }),
  previewUrl: null
};

/** A clipped line has more content than room; `toBeVisible()` passes either way. */
async function expectFullyShown(element: HTMLElement) {
  await expect({
    scrollWidth: element.scrollWidth,
    overflows: element.scrollWidth > element.clientWidth
  }).toEqual({
    scrollWidth: element.clientWidth,
    overflows: false
  });
  await expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
}

export const DeviceStorageRefusal: Story = {
  args: {
    savedOnDevice: true,
    errors: { document: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE }
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const reason = canvas.getByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE);
    await expect(reason).toBeVisible();
    await expectFullyShown(reason);
    await expect(canvas.getByText("Needs a connection")).toBeVisible();
    const refused = canvas.getByText("garden-plan.pdf").closest("li");
    await expect(refused).toHaveAttribute("data-invalid", "true");
    // The reason is the Remove button's description, so a screen reader hears why.
    const remove = canvas.getByRole("button", { name: "Remove garden-plan.pdf" });
    await expect(remove).toHaveAccessibleDescription(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE);
    await userEvent.click(remove);
    await expect(removeDraft).toHaveBeenCalledWith("document");
  }
};

/**
 * A 375 px phone gives the composer 343 px; the test viewport (`mobile1`) is narrower still. The
 * full refusal wraps inside the list, because touch has no hover tooltip.
 */
export const DeviceStorageRefusalNarrow: Story = {
  args: {
    drafts: [walkthrough],
    savedOnDevice: true,
    errors: { walkthrough: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE }
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  decorators: [
    (Story) => (
      <div
        style={{ width: 343, maxWidth: "100%" }}
        className="rounded-lg border border-border p-2.5"
      >
        <Story />
      </div>
    )
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(window.innerWidth).toBeLessThanOrEqual(414);
    await expectFullyShown(canvas.getByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));
    await expectFullyShown(canvas.getByText("site-walkthrough.mov").closest("li")!);
  }
};

/** A 288 px planner day column keeps one chip per row, so both secondary texts stay readable. */
export const DeviceStorageRefusalInDayColumn: Story = {
  args: {
    drafts: [walkthrough, brief],
    savedOnDevice: true,
    errors: { walkthrough: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE }
  },
  decorators: [
    (Story) => (
      <div style={{ width: 288 }} className="rounded-lg border border-border">
        <Story />
      </div>
    )
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectFullyShown(canvas.getByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));
    await expectFullyShown(canvas.getByText("Uploads when online"));
  }
};

export const DeviceStorageRefusalDark: Story = {
  ...DeviceStorageRefusalNarrow,
  globals: { colorMode: "dark" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(document.documentElement).toHaveClass("dark");
    // The accessibility check runs on this story too, so chip contrast is checked in dark mode.
    await expect(canvas.getByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE)).toBeVisible();
  }
};

export const SavedOnDeviceDark: Story = {
  args: { savedOnDevice: true },
  globals: { colorMode: "dark" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(document.documentElement).toHaveClass("dark");
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
    await expect(canvas.getByText("Needs a connection")).toBeVisible();
  }
};

function RemovableDrafts({ initial }: { initial: TaskAttachmentDraft[] }) {
  const [drafts, setDrafts] = useState(initial);
  return (
    <div>
      <TaskAttachmentDraftList
        drafts={drafts}
        savedOnDevice
        onRemove={(id) => setDrafts((current) => current.filter((draft) => draft.id !== id))}
        focusAfterLastChip={() =>
          requestAnimationFrame(() => document.getElementById("attach-fallback")?.focus())
        }
      />
      <button id="attach-fallback" type="button">
        Attach files
      </button>
    </div>
  );
}

/** Removing a chip by keyboard moves focus to the next chip, then to the attach button. */
export const KeyboardRemovalKeepsFocus: Story = {
  render: () => <RemovableDrafts initial={[walkthrough, brief]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Remove site-walkthrough.mov" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Remove brief.pdf" })).toHaveFocus()
    );
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Attach files" })).toHaveFocus());
    await expect(canvas.queryByRole("list", { name: "Files to attach" })).not.toBeInTheDocument();
  }
};
