import type { Meta, StoryObj } from "@storybook/react-vite";
import { InboxIcon } from "lucide-react";

import { Button } from "./button";
import { EmptyState } from "./empty-state";

const meta = {
  title: "Product/EmptyState",
  component: EmptyState,
  decorators: [
    (Story) => (
      <div className="w-[22rem] rounded-lg border border-border bg-background">
        <Story />
      </div>
    )
  ],
  args: {
    icon: <InboxIcon />,
    title: "Nothing here yet",
    description: "Capture a task now, then decide when it belongs."
  }
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithAction: Story = {
  args: { action: <Button size="sm">Add a task</Button> }
};
export const Compact: Story = { args: { compact: true } };
