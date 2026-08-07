import type { Meta, StoryObj } from "@storybook/react-vite";
import { BanIcon, CalendarDaysIcon, CheckIcon, CopyIcon } from "lucide-react";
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
        <ContextMenuItem icon={<CopyIcon />} onClick={copyTask}>
          Copy as Markdown
          <ContextMenuShortcut keys={["mod", "shift", "C"]} />
        </ContextMenuItem>
        <ContextMenuItem icon={<CheckIcon />}>Mark complete</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuLabel>Plan</ContextMenuLabel>
        <ContextMenuItem icon={<CalendarDaysIcon />}>Tomorrow</ContextMenuItem>
        <ContextMenuItem disabled icon={<BanIcon />}>
          Unavailable destination
        </ContextMenuItem>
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
    const menuItems = documentBody.getAllByRole("menuitem");
    for (const menuItem of menuItems) {
      await expect(
        menuItem.querySelector('[data-slot="context-menu-item-icon"] svg')
      ).not.toBeNull();
    }
    await expect(
      documentBody.getByRole("menuitem", { name: "Unavailable destination" })
    ).toHaveAttribute("data-disabled");

    fireEvent.click(copy);
    await expect(copyTask).toHaveBeenCalled();
  }
};
