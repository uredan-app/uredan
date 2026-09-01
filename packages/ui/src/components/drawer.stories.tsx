import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { Button, buttonVariants } from "./button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger
} from "./drawer";

const meta = {
  title: "Primitives/Drawer",
  component: Drawer,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Drawer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const BottomMobile: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => (
    <Drawer showSwipeHandle>
      <DrawerTrigger className={buttonVariants()}>Open views</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Views</DrawerTitle>
          <DrawerDescription>Filter tasks without changing task data.</DrawerDescription>
        </DrawerHeader>
        <div className="grid gap-2 p-4">
          <Button variant="secondary">Today</Button>
          <Button variant="outline">Important</Button>
        </div>
        <DrawerFooter>
          <DrawerClose className={buttonVariants({ variant: "outline" })}>Done</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Open views" });
    await userEvent.click(trigger);

    const body = within(document.body);
    await expect(body.getByRole("dialog", { name: "Views" })).toHaveAttribute("data-open");
    await expect(document.querySelector('[data-slot="drawer-swipe-handle"]')).not.toBeNull();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};
