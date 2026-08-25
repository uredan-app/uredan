import type { Meta, StoryObj } from "@storybook/react-vite";
import { BanIcon, CalendarDaysIcon, CheckIcon, CopyIcon, FolderInputIcon } from "lucide-react";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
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
        <ContextMenuLabel>Labels</ContextMenuLabel>
        <ContextMenuCheckboxItem checked icon={<CheckIcon />}>
          Client follow-up
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem checked="mixed" icon={<CheckIcon />}>
          Partially assigned
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem icon={<CheckIcon />}>Waiting</ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={<FolderInputIcon />}>List</ContextMenuSubTrigger>
          <ContextMenuSubContent aria-label="Choose a List">
            <ContextMenuItem icon={<FolderInputIcon />}>No list</ContextMenuItem>
            <ContextMenuItem icon={<FolderInputIcon />}>Work</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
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
    await expect(copy.getBoundingClientRect().height).toBe(32);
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
    await expect(
      documentBody.getByRole("menuitemcheckbox", { name: "Client follow-up" })
    ).toBeChecked();
    await expect(
      documentBody
        .getByRole("menuitemcheckbox", { name: "Client follow-up" })
        .getBoundingClientRect().height
    ).toBe(32);
    await expect(
      documentBody.getByRole("menuitemcheckbox", { name: "Partially assigned" })
    ).toHaveAttribute("aria-checked", "mixed");
    await expect(documentBody.getByRole("menuitemcheckbox", { name: "Waiting" })).not.toBeChecked();

    const listSubmenu = documentBody.getByRole("menuitem", { name: "List" });
    await expect(listSubmenu.getBoundingClientRect().height).toBe(32);
    listSubmenu.focus();
    fireEvent.keyDown(listSubmenu, { key: "ArrowRight" });
    const listMenu = await documentBody.findByRole("menu", { name: "List" });
    await waitFor(() => expect(listMenu).toBeVisible());
    await waitFor(() => expect(documentBody.getByRole("menuitem", { name: "Work" })).toBeVisible());
    fireEvent.keyDown(documentBody.getByRole("menuitem", { name: "Work" }), {
      key: "ArrowLeft"
    });
    await expect(listSubmenu).toHaveFocus();

    fireEvent.click(copy);
    await expect(copyTask).toHaveBeenCalled();
  }
};

export const DarkHighlightedItem: Story = {
  globals: { colorMode: "dark" },
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click dark task
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Dark task actions">
        <ContextMenuItem icon={<CopyIcon />}>Copy task</ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={<FolderInputIcon />}>Move task</ContextMenuSubTrigger>
          <ContextMenuSubContent aria-label="Move task">
            <ContextMenuItem icon={<CalendarDaysIcon />}>Tomorrow</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const documentBody = within(canvasElement.ownerDocument.body);
    const trigger = within(canvasElement).getByText("Right-click dark task");
    const triggerBounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: triggerBounds.x + triggerBounds.width / 2,
      clientY: triggerBounds.y + triggerBounds.height / 2
    });

    const item = await documentBody.findByRole("menuitem", { name: "Copy task" });
    await userEvent.hover(item);
    await waitFor(() => expect(item).toHaveAttribute("data-highlighted"));
    const popup = item.closest<HTMLElement>('[data-slot="context-menu-content"]')!;
    const highlightedBackground = getComputedStyle(item).backgroundColor;
    await expect(highlightedBackground).not.toBe(getComputedStyle(popup).backgroundColor);

    const submenu = documentBody.getByRole("menuitem", { name: "Move task" });
    await userEvent.hover(submenu);
    await waitFor(() => expect(submenu).toHaveAttribute("data-highlighted"));
    await expect(getComputedStyle(submenu).backgroundColor).toBe(highlightedBackground);
  }
};
