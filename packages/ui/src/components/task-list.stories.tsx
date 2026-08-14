import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";

import { TaskCard } from "./task-card";
import { TaskList } from "./task-list";

const tasks = [
  {
    id: "task-list-1",
    title: "Choose the day’s first task",
    plannedMinutes: 20,
    priority: "high" as const,
    completed: false,
    rolloverCount: 0
  },
  {
    id: "task-list-2",
    title: "Reply to the project update",
    plannedMinutes: 10,
    priority: "none" as const,
    completed: false,
    rolloverCount: 0
  }
];

const meta = {
  title: "Product/TaskList",
  component: TaskList,
  decorators: [
    (Story) => (
      <div className="w-80 max-w-full">
        <Story />
      </div>
    )
  ],
  args: {
    children: tasks.map((task) => <TaskCard key={task.id} task={task} readOnly />)
  }
} satisfies Meta<typeof TaskList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const taskList = canvasElement.querySelector<HTMLElement>('[data-slot="task-list"]');
    await expect(taskList).toBeVisible();
    await expect(taskList?.querySelectorAll('[data-slot="task-card"]')).toHaveLength(2);
    await waitFor(() => expect(getComputedStyle(taskList!).rowGap).toBe("4px"));
  }
};

export const Ordered: Story = {
  args: {
    as: "ol",
    "aria-label": "Tasks in order",
    children: tasks.map((task) => (
      <li key={task.id}>
        <TaskCard task={task} readOnly />
      </li>
    ))
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-slot="task-list"]')?.tagName).toBe("OL");
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
