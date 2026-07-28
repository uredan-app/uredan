import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { DayColumn } from "./day-column";

const tasks = [
  {
    id: "1",
    title: "Prepare weekly review",
    notes: "Bring the metrics",
    plannedMinutes: 45,
    priority: "high" as const,
    completed: false,
    rolloverCount: 1
  },
  {
    id: "2",
    title: "Reply to Maya",
    plannedMinutes: 15,
    priority: "none" as const,
    completed: true,
    rolloverCount: 0
  }
];

const meta = {
  title: "Product/DayColumn",
  component: DayColumn,
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    )
  ],
  args: {
    dateLabel: "Today",
    dateAccessibleLabel: "Monday, July 27, 2026",
    destinationId: "2026-07-27",
    tasks,
    isToday: true,
    onAddTask: fn()
  }
} satisfies Meta<typeof DayColumn>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Today: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" }),
      "Call Ana"
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
    );
    await expect(args.onAddTask).toHaveBeenCalledWith("Call Ana", {
      openDetails: false
    });
    await expect(
      canvasElement.querySelector('[data-task-composer="2026-07-27"]')
    ).toBeInTheDocument();
  }
};

export const Empty: Story = { args: { tasks: [] } };
export const WeeklyBacklog: Story = {
  args: {
    dateLabel: "Backlog",
    dateAccessibleLabel: "Weekly backlog for July 27, 2026",
    destinationId: "backlog:2026-07-27",
    tasks: [],
    isToday: false,
    emptyTitle: "Nothing waiting this week",
    emptyDescription: "Keep flexible work here until it belongs on a day."
  }
};
export const ReadOnly: Story = { args: { readOnly: true } };
export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
