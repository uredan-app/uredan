import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { Button } from "./button";
import { TaskCompletionCelebration } from "./task-completion-celebration";

const meta = {
  title: "Product/TaskCompletionCelebration",
  component: TaskCompletionCelebration,
  parameters: { layout: "fullscreen" },
  args: { burst: 0 }
} satisfies Meta<typeof TaskCompletionCelebration>;

export default meta;
type Story = StoryObj<typeof meta>;

function CelebrationDemo({ enabled = true }: { enabled?: boolean }) {
  const [burst, setBurst] = useState(0);
  return (
    <div className="grid min-h-80 place-items-center bg-background text-foreground">
      <Button type="button" onClick={() => setBurst((current) => current + 1)}>
        Complete task
      </Button>
      <TaskCompletionCelebration burst={burst} enabled={enabled} />
    </div>
  );
}

export const Default: Story = {
  render: () => <CelebrationDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Complete task" }));
    await expect(
      canvasElement.ownerDocument.querySelector('[data-slot="task-completion-celebration"]')
    ).toBeInTheDocument();
  }
};

export const Disabled: Story = {
  render: () => <CelebrationDemo enabled={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Complete task" }));
    await expect(
      canvasElement.ownerDocument.querySelector('[data-slot="task-completion-celebration"]')
    ).not.toBeInTheDocument();
  }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" },
  render: () => <CelebrationDemo />
};
