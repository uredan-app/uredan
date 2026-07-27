import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { useState } from "react";

import { Button, buttonVariants } from "./button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from "./dialog";

const meta = {
  title: "Primitives/Dialog",
  component: Dialog,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;
const confirmDelete = fn();

function NonDismissiblePendingDialog() {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen} dismissible={false}>
      <DialogTrigger className={buttonVariants()}>Open pending dialog</DialogTrigger>
      <DialogContent closeButtonDisabled>
        <DialogHeader>
          <DialogTitle>Saving task</DialogTitle>
          <DialogDescription>
            Dismissal stays disabled until this operation has finished.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose disabled className={buttonVariants({ variant: "outline" })}>
            Cancel
          </DialogClose>
          <Button type="button" onClick={() => setOpen(false)}>
            Finish save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const Default: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger className={buttonVariants({ variant: "outline" })}>Edit task</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Prepare weekly review</DialogTitle>
          <DialogDescription>
            Update the task details. Changes are saved when you confirm.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md bg-muted p-4 text-sm">Task form preview</div>
        <DialogFooter>
          <DialogClose className={buttonVariants({ variant: "outline" })}>Cancel</DialogClose>
          <Button>Save changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
};

export const WithoutCloseButton: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger className={buttonVariants()}>Open dialog</DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Focused choice</DialogTitle>
          <DialogDescription>This variant provides its own explicit actions.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose className={buttonVariants()}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
};

export const DestructiveConfirmation: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger className={buttonVariants({ variant: "destructive" })}>
        Delete task
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this task?</DialogTitle>
          <DialogDescription>
            “Prepare weekly review” will be removed from your planner.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose className={buttonVariants({ variant: "outline" })}>Keep task</DialogClose>
          <DialogClose
            className={buttonVariants({ variant: "destructive" })}
            onClick={confirmDelete}
          >
            Delete task
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    confirmDelete.mockClear();
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Delete task" });

    await userEvent.click(trigger);
    const body = within(document.body);
    await expect(body.getByRole("dialog")).toHaveAttribute("data-open");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());

    await userEvent.click(trigger);
    await userEvent.click(body.getAllByRole("button", { name: "Delete task" }).at(-1)!);
    await expect(confirmDelete).toHaveBeenCalledTimes(1);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  }
};

export const NonDismissibleWhilePending: Story = {
  render: () => <NonDismissiblePendingDialog />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Open pending dialog" }));

    const body = within(document.body);
    const dialog = body.getByRole("dialog");
    await expect(dialog).toHaveAttribute("data-open");
    await expect(body.getByRole("button", { name: "Close" })).toBeDisabled();
    await expect(body.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await userEvent.keyboard("{Escape}");
    await expect(dialog).toHaveAttribute("data-open");

    const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    await expect(backdrop).not.toBeNull();
    await userEvent.click(backdrop!);
    await expect(dialog).toHaveAttribute("data-open");

    await userEvent.click(body.getByRole("button", { name: "Finish save" }));
    await expect(dialog).not.toHaveAttribute("data-open");
    await expect(canvas.getByRole("button", { name: "Open pending dialog" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  }
};

export const MobileCloseTouchTarget: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => (
    <Dialog>
      <DialogTrigger className={buttonVariants({ variant: "outline" })}>
        Open mobile dialog
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mobile dialog</DialogTitle>
          <DialogDescription>The close control keeps a compact visual treatment.</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Open mobile dialog" }));

    const closeButton = within(document.body).getByRole("button", { name: "Close" });
    await waitFor(() => {
      const bounds = closeButton.getBoundingClientRect();
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.width).toBeGreaterThanOrEqual(44);
    });
  }
};
