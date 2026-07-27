import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TaskCard } from "./task-card";

const task = {
  id: "task-1",
  title: "Prepare weekly review",
  notes: "Bring Q3 metrics and draft agenda",
  plannedMinutes: 45,
  priority: "high" as const,
  completed: false,
  rolloverCount: 2
};

const meta = {
  title: "Product/TaskCard",
  component: TaskCard,
  decorators: [
    (Story) => (
      <div className="w-[22rem]">
        <Story />
      </div>
    )
  ],
  args: {
    task,
    onToggle: fn(),
    onEdit: fn(),
    onMove: fn()
  }
} satisfies Meta<typeof TaskCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("checkbox"));
    await expect(args.onToggle).toHaveBeenCalledWith(task);
  }
};

export const Completed: Story = {
  args: { task: { ...task, completed: true, priority: "none" } }
};

export const ReadOnly: Story = {
  args: { readOnly: true }
};

export const Minimal: Story = {
  args: {
    task: {
      id: "task-2",
      title: "Book dentist",
      priority: "none",
      completed: false,
      rolloverCount: 0
    }
  }
};
