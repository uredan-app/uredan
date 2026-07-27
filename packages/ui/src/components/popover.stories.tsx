import type { Meta, StoryObj } from "@storybook/react-vite";

import { buttonVariants } from "./button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from "./popover";

const meta = {
  title: "Primitives/Popover",
  component: Popover,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger className={buttonVariants({ variant: "outline" })}>Move task</PopoverTrigger>
      <PopoverContent align="start">
        <PopoverHeader>
          <PopoverTitle>Choose a day</PopoverTitle>
          <PopoverDescription>Move this task without using drag and drop.</PopoverDescription>
        </PopoverHeader>
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          {["Today", "Tomorrow", "Friday"].map((day) => (
            <span key={day} className="rounded-md bg-muted p-2">
              {day}
            </span>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
};
