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
import { TaskDayPicker } from "./task-day-picker";

const meta = {
  title: "Primitives/Dialog",
  component: Dialog,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;
const confirmDelete = fn();
const taskDetailsClassName =
  "gap-0 overflow-hidden p-0 max-md:left-0 max-md:top-0 max-md:h-[100dvh] max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:pt-[env(safe-area-inset-top)] md:h-[min(46rem,calc(100dvh-3rem))] md:max-h-[calc(100dvh-3rem)] md:max-w-2xl";

function NonDismissiblePendingDialog() {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen} dismissible={false}>
      <DialogTrigger className={buttonVariants()}>Open pending dialog</DialogTrigger>
      <DialogContent closeButtonDisabled>
        <DialogHeader>
          <DialogTitle>Deleting account</DialogTitle>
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
      <DialogTrigger className={buttonVariants({ variant: "outline" })}>
        Reset planner
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset planner layout?</DialogTitle>
          <DialogDescription>
            Your saved task content will stay intact, but layout preferences will return to their
            defaults.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose className={buttonVariants({ variant: "outline" })}>Keep layout</DialogClose>
          <Button>Reset layout</Button>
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

export const TaskDetailsCentered: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent aria-modal="true" showCloseButton={false} className={taskDetailsClassName}>
        <div className="flex h-full min-h-0 flex-col bg-background">
          <DialogHeader className="border-b border-border px-4 py-4">
            <DialogTitle>Task details</DialogTitle>
            <DialogDescription>Prepare weekly review</DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="h-10 rounded-md border border-border" />
            <div className="h-28 rounded-md border border-border" />
          </div>
          <DialogFooter className="border-t border-border px-4 py-3">
            <DialogClose className={buttonVariants({ variant: "outline" })}>Close</DialogClose>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Task details" });
    await expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(672);
    await expect(dialog.getBoundingClientRect().left).toBeGreaterThan(0);
  }
};

export const TaskDetailsFullScreenMobile: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => (
    <Dialog defaultOpen>
      <DialogContent aria-modal="true" showCloseButton={false} className={taskDetailsClassName}>
        <DialogHeader className="border-b border-border p-4">
          <DialogTitle>Task details</DialogTitle>
          <DialogDescription>Prepare weekly review</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-auto border-t border-border p-4">
          <DialogClose className={buttonVariants({ variant: "outline" })}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Task details" });
    await waitFor(() => {
      const bounds = dialog.getBoundingClientRect();
      expect(bounds.left).toBe(0);
      expect(bounds.top).toBe(0);
      expect(bounds.width).toBe(window.innerWidth);
      expect(bounds.height).toBe(window.innerHeight);
    });
  }
};

export const NestedPickerEscape: Story = {
  render: () => (
    <Dialog defaultOpen>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Task details</DialogTitle>
          <DialogDescription>Nested pickers dismiss before task details.</DialogDescription>
        </DialogHeader>
        <TaskDayPicker
          value="2026-08-01"
          options={[{ label: "Tomorrow", value: "2026-08-02" }]}
          onSelect={() => undefined}
        />
        <DialogFooter>
          <DialogClose className={buttonVariants({ variant: "outline" })}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    const body = within(document.body);
    const dialog = body.getByRole("dialog", { name: "Task details" });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Change task date: 2026-08-01" })
    );
    await waitFor(() => expect(body.getByRole("dialog", { name: "Move task" })).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByRole("dialog", { name: "Move task" })).not.toBeInTheDocument()
    );
    await expect(dialog).toBeVisible();
  }
};
