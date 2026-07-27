import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarDaysIcon, InboxIcon, Trash2Icon } from "lucide-react";
import { expect, within } from "storybook/test";

import { buttonVariants } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from "./dropdown-menu";

const meta = {
  title: "Primitives/DropdownMenu",
  component: DropdownMenu,
  parameters: { layout: "centered" }
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TaskActions: Story = {
  render: () => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger className={buttonVariants({ variant: "outline" })}>
        Task actions
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Move task</DropdownMenuLabel>
        <DropdownMenuItem>
          <CalendarDaysIcon /> Tomorrow
          <DropdownMenuShortcut>⇧T</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem>
          <InboxIcon /> Braindump
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">
          <Trash2Icon /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement.ownerDocument.body);
    await expect(await menu.findByRole("menuitem", { name: /Tomorrow/ })).toBeVisible();
    await expect(menu.getByText("Move task")).toBeVisible();
  }
};
