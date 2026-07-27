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
      <SheetTrigger className={buttonVariants({ variant: "outline" })}>Open details</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Task details</SheetTitle>
          <SheetDescription>Add notes, an estimate, or move the task.</SheetDescription>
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
      <SheetTrigger className={buttonVariants()}>Open Braindump</SheetTrigger>
      <SheetContent side="bottom" className="max-h-[80vh] rounded-t-xl">
        <SheetHeader>
          <SheetTitle>Braindump</SheetTitle>
          <SheetDescription>Unscheduled tasks ready to plan.</SheetDescription>
        </SheetHeader>
        <div className="h-52 rounded-md bg-muted" />
      </SheetContent>
    </Sheet>
  )
};
