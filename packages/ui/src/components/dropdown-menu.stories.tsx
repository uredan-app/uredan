import type { Meta, StoryObj } from "@storybook/react-vite";
import { CalendarDaysIcon, InboxIcon, TagIcon, Trash2Icon } from "lucide-react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { buttonVariants } from "./button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
        <DropdownMenuSub>
          <DropdownMenuSubTrigger icon={<TagIcon />}>Labels</DropdownMenuSubTrigger>
          <DropdownMenuSubContent aria-label="Labels">
            <DropdownMenuCheckboxItem checked icon={<TagIcon />}>
              Deep work
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked="mixed" icon={<TagIcon />}>
              Waiting
            </DropdownMenuCheckboxItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<Trash2Icon />} variant="destructive">
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement.ownerDocument.body);
    await expect(await menu.findByRole("menuitem", { name: /Tomorrow/ })).toBeVisible();
    await expect(menu.getByText("Move task")).toBeVisible();
    await userEvent.click(menu.getByRole("menuitem", { name: "Labels" }));
    const labels = within(await menu.findByRole("menu", { name: "Labels" }));
    await expect(labels.getByRole("menuitemcheckbox", { name: "Deep work" })).toBeChecked();
    await expect(labels.getByRole("menuitemcheckbox", { name: "Waiting" })).toHaveAttribute(
      "aria-checked",
      "mixed"
    );
    await userEvent.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(menu.queryByRole("menu")).not.toBeInTheDocument());
  }
};
