import type { Meta, StoryObj } from "@storybook/react-vite";

import { buttonVariants } from "./button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger
} from "./sheet";

const meta = {
  title: "Primitives/Sheet",
  component: Sheet,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Sheet>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Right: Story = {
  render: () => (
    <Sheet>
      <SheetTrigger className={buttonVariants({ variant: "outline" })}>
        Keyboard shortcuts
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Keyboard shortcuts</SheetTitle>
          <SheetDescription>Review commands without interrupting your plan.</SheetDescription>
        </SheetHeader>
        <div className="h-64 rounded-md bg-muted" />
      </SheetContent>
    </Sheet>
  )
};

export const BottomMobile: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <Sheet>
      <SheetTrigger className={buttonVariants()}>Filter tasks</SheetTrigger>
      <SheetContent side="bottom" className="max-h-[80vh] rounded-t-xl">
        <SheetHeader>
          <SheetTitle>Filter tasks</SheetTitle>
          <SheetDescription>Narrow the visible plan without changing task data.</SheetDescription>
        </SheetHeader>
        <div className="h-52 rounded-md bg-muted" />
      </SheetContent>
    </Sheet>
  )
};
