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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
    const tomorrow = await menu.findByRole("menuitem", { name: /Tomorrow/ });
    await expect(tomorrow).toBeVisible();
    await expect(tomorrow.getBoundingClientRect().height).toBe(32);
    await expect(menu.getByText("Move task")).toBeVisible();
    const labelsTrigger = menu.getByRole("menuitem", { name: "Labels" });
    await expect(labelsTrigger.getBoundingClientRect().height).toBe(32);
    await userEvent.click(labelsTrigger);
    const labels = within(await menu.findByRole("menu", { name: "Labels" }));
    const deepWork = labels.getByRole("menuitemcheckbox", { name: "Deep work" });
    await expect(deepWork).toBeChecked();
    await waitFor(() => expect(deepWork.getBoundingClientRect().height).toBe(32));
    await expect(labels.getByRole("menuitemcheckbox", { name: "Waiting" })).toHaveAttribute(
      "aria-checked",
      "mixed"
    );
    await userEvent.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(menu.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const RadioFilter: Story = {
  render: () => (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
        Filters
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Filter work">
        <DropdownMenuLabel>Relationship</DropdownMenuLabel>
        <DropdownMenuRadioGroup defaultValue="all">
          <DropdownMenuRadioItem value="all" closeOnClick icon={<InboxIcon />}>
            All relationships
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="assigned" closeOnClick icon={<TagIcon />}>
            Assigned
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const documentBody = within(canvasElement.ownerDocument.body);
    const all = await documentBody.findByRole("menuitemradio", { name: "All relationships" });
    await expect(all).toBeChecked();
    await expect(all.getBoundingClientRect().height).toBe(32);
    await userEvent.click(documentBody.getByRole("menuitemradio", { name: "Assigned" }));
    await waitFor(() =>
      expect(documentBody.queryByRole("menu", { name: "Filter work" })).not.toBeInTheDocument()
    );
    await expect(within(canvasElement).getByRole("button", { name: "Filters" })).toHaveFocus();
  }
};
