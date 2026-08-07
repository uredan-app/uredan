import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { Button } from "./button";
import { type TaskCompletionOrigin } from "./task-card";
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
  const [origin, setOrigin] = useState<TaskCompletionOrigin>();
  return (
    <div className="grid min-h-80 place-items-center bg-background text-foreground">
      <Button
        type="button"
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          setOrigin({
            x: bounds.left + bounds.width / 2,
            y: bounds.top + bounds.height / 2
          });
          setBurst((current) => current + 1);
        }}
      >
        Complete task
      </Button>
      <TaskCompletionCelebration burst={burst} enabled={enabled} origin={origin} />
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
    await expect(
      canvasElement.ownerDocument.querySelector('[data-slot="task-completion-celebration"] canvas')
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

export const NarrowViewport: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => <CelebrationDemo />
};
