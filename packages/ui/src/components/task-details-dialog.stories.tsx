import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { Button } from "./button";
import { TaskDetailsDialog } from "./task-details-dialog";

const meta = {
  title: "Product/TaskDetailsDialog",
  component: TaskDetailsDialog,
  args: {
    open: true,
    taskTitle: "Prepare weekly review",
    onClose: fn(),
    children: (
      <aside data-task-inspector className="flex h-full flex-col bg-background">
        <header className="flex items-center justify-between border-b border-border p-4">
          <h2>Task details</h2>
          <Button data-task-inspector-close type="button" variant="ghost">
            Close
          </Button>
        </header>
        <div className="p-4">Editable task fields</div>
      </aside>
    )
  }
} satisfies Meta<typeof TaskDetailsDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.getByRole("dialog", { name: "Task details for Prepare weekly review" })
    ).toBeVisible();
    await expect(body.getByRole("heading", { name: "Task details" })).toBeVisible();
  }
};

export const NarrowViewport: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement, args }) => {
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalled();
  }
};
