import type { Meta, StoryObj } from "@storybook/react-vite";
import { GripVerticalIcon } from "lucide-react";

import { buttonVariants } from "./button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

const meta = {
  title: "Primitives/Tooltip",
  component: Tooltip,
  parameters: { layout: "centered" }
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <TooltipProvider delay={0}>
      <Tooltip>
        <TooltipTrigger
          aria-label="Reorder task"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
        >
          <GripVerticalIcon />
        </TooltipTrigger>
        <TooltipContent>Drag to reorder</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
};
