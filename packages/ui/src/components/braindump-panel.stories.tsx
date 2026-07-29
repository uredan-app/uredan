import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { BraindumpPanel } from "./braindump-panel";
import { Button } from "./button";

const tasks = [
  {
    id: "1",
    title: "Book dentist",
    priority: "none" as const,
    completed: false,
    rolloverCount: 0
  },
  {
    id: "2",
    title: "Research standing desk",
    notes: "Compare the compact models",
    plannedMinutes: 20,
    priority: "low" as const,
    completed: false,
    rolloverCount: 0
  }
];
const loadMoreTasks = fn();

const meta = {
  title: "Product/BraindumpPanel",
  component: BraindumpPanel,
  decorators: [
    (Story) => (
      <div className="h-[34rem] w-80">
        <Story />
      </div>
    )
  ],
  args: {
    tasks,
    destinationId: "braindump",
    onAddTask: fn(),
    onClose: fn()
  }
} satisfies Meta<typeof BraindumpPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Braindump" });
    await userEvent.type(input, "Buy oat milk");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Braindump" }));
    await expect(args.onAddTask).toHaveBeenCalledWith("Buy oat milk", {
      openDetails: false
    });
    await waitFor(() => expect(input).toHaveValue(""));
    await waitFor(() => expect(input).toHaveFocus());
    await waitFor(() =>
      expect(canvas.queryByRole("button", { name: "Add task to Braindump" })).toBeNull()
    );
    await expect(
      canvasElement.querySelector('[data-task-composer="braindump"]')
    ).toBeInTheDocument();
  }
};

export const Empty: Story = { args: { tasks: [] } };
export const ReadOnly: Story = { args: { readOnly: true } };
export const Incremental: Story = {
  args: {
    footer: (
      <Button type="button" variant="outline" className="w-full" onClick={loadMoreTasks}>
        Load more tasks
      </Button>
    )
  },
  play: async ({ canvasElement }) => {
    const loadMore = within(canvasElement).getByRole("button", { name: "Load more tasks" });
    await userEvent.click(loadMore);
    await expect(loadMoreTasks).toHaveBeenCalled();
    await expect(loadMore).toHaveFocus();
  }
};
