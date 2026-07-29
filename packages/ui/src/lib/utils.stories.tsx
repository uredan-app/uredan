import type { Meta, StoryObj } from "@storybook/react-vite";

import { cn } from "./utils";

function ClassNameMergeExample({
  muted = false,
  className
}: {
  muted?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-border bg-background px-4 py-3 text-sm",
        muted && "bg-muted text-muted-foreground",
        className
      )}
    >
      Merged token classes
    </div>
  );
}

const meta = {
  title: "Utilities/ClassNameMerge",
  component: ClassNameMergeExample,
  parameters: { layout: "centered" }
} satisfies Meta<typeof ClassNameMergeExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Conditional: Story = { args: { muted: true } };
export const ConsumerOverride: Story = {
  args: { className: "border-border-strong px-8" }
};
