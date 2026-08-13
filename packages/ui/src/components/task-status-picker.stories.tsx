import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TaskStatusPicker, type TaskStatusOption } from "./task-status-picker";

const statuses = [
  {
    id: "new",
    name: "New",
    colorToken: "blue",
    category: "not_started",
    isDefault: true,
    position: 0
  },
  {
    id: "todo",
    name: "To Do",
    colorToken: "stone",
    category: "not_started",
    isDefault: false,
    position: 1
  },
  {
    id: "doing",
    name: "Doing",
    colorToken: "amber",
    category: "in_progress",
    isDefault: false,
    position: 2
  },
  {
    id: "done",
    name: "Done",
    colorToken: "green",
    category: "complete",
    isDefault: true,
    position: 3
  }
] satisfies TaskStatusOption[];

const meta = {
  title: "Product/TaskStatusPicker",
  component: TaskStatusPicker,
  args: {
    taskTitle: "Prepare weekly review",
    value: statuses[0],
    options: statuses,
    onSelect: fn()
  }
} satisfies Meta<typeof TaskStatusPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Compact: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /Status for Prepare weekly review/ }));
    await userEvent.click(body.getByRole("button", { name: "Doing" }));
    await expect(args.onSelect).toHaveBeenCalledWith(statuses[2]);
  }
};

export const Field: Story = { args: { trigger: "field" } };
export const ReadOnly: Story = { args: { readOnly: true } };
export const Offline: Story = { args: { offline: true } };
