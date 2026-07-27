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
const startDrag = fn();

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
    onMove: fn(),
    dragHandleProps: { onPointerDown: startDrag }
  }
} satisfies Meta<typeof TaskCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("checkbox"));
    await expect(args.onToggle).toHaveBeenCalledWith(task);
    await userEvent.click(canvas.getByRole("button", { name: `Move ${task.title}` }));
    await expect(args.onMove).toHaveBeenCalledWith(task);
  }
};

export const Completed: Story = {
  args: { task: { ...task, completed: true, priority: "none" } }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("checkbox")).toHaveAttribute("aria-disabled", "true");
    await expect(canvas.getByRole("button", { name: `Move ${task.title}` })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: `Reorder ${task.title}` })).toBeDisabled();
  }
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

export const NarrowLongTitle: Story = {
  decorators: [
    (Story) => (
      <div className="w-[18rem]">
        <Story />
      </div>
    )
  ],
  args: {
    task: {
      ...task,
      title: "Prepare the unusually detailed weekly review with every open question and decision",
      notes: "This verifies truncation without page-level overflow."
    }
  }
};

export const WithoutHandlers: Story = {
  args: {
    onToggle: undefined,
    onEdit: undefined,
    onMove: undefined,
    dragHandleProps: undefined
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("checkbox")).toHaveAttribute("aria-disabled", "true");
    await expect(canvas.getByRole("button", { name: /Prepare weekly review/ })).toBeDisabled();
    await expect(
      canvas.queryByRole("button", { name: `Move ${task.title}` })
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: `Reorder ${task.title}` })
    ).not.toBeInTheDocument();
  }
};
