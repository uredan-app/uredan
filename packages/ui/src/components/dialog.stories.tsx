import type { Meta, StoryObj } from "@storybook/react-vite";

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
