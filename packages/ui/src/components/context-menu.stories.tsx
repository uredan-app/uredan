import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarDaysIcon, CheckIcon, CopyIcon } from "lucide-react";
import { expect, fireEvent, fn, waitFor, within } from "storybook/test";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from "./context-menu";

const copyTask = fn();

const meta = {
  title: "Primitives/ContextMenu",
  component: ContextMenu,
  parameters: { layout: "centered" }
} satisfies Meta<typeof ContextMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TaskActions: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click task
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Task actions">
        <ContextMenuLabel>Task actions</ContextMenuLabel>
        <ContextMenuItem onClick={copyTask}>
          <CopyIcon /> Copy as Markdown
          <ContextMenuShortcut>⌘⇧C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem>
          <CheckIcon /> Mark complete
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuLabel>Plan</ContextMenuLabel>
        <ContextMenuItem>
          <CalendarDaysIcon /> Tomorrow
        </ContextMenuItem>
        <ContextMenuItem disabled>Unavailable destination</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click task");
    const triggerBounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: triggerBounds.x + triggerBounds.width / 2,
      clientY: triggerBounds.y + triggerBounds.height / 2
    });

    const copy = await documentBody.findByRole("menuitem", { name: /Copy as Markdown/ });
    await waitFor(() => expect(copy).toBeVisible());
    await expect(documentBody.getByText("Task actions")).toBeVisible();
    await expect(documentBody.getByRole("menu")).toHaveClass("motion-reduce:transition-none");
    await expect(
      documentBody.getByRole("menuitem", { name: "Unavailable destination" })
    ).toHaveAttribute("data-disabled");

    fireEvent.click(copy);
    await expect(copyTask).toHaveBeenCalled();
  }
};
