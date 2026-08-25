import type { Meta, StoryObj } from "@storybook/react-vite";
import { InboxIcon } from "lucide-react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { BraindumpPanel } from "./braindump-panel";
import { Button } from "./button";
import { DayTaskSortMenu } from "./day-task-sort-menu";
import { GitHubIcon } from "./github-icon";
import { WorkSourceTabs } from "./work-source-tabs";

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
const loadCompletedTasks = fn();
const sourceNavigation = (
  <WorkSourceTabs
    value="braindump"
    tabs={[
      {
        id: "braindump",
        label: "Braindump",
        icon: <InboxIcon />,
        panelId: "storybook-braindump-content"
      },
      {
        id: "github",
        label: "GitHub",
        icon: <GitHubIcon />,
        panelId: "storybook-github-content"
      }
    ]}
    onValueChange={fn()}
  />
);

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
    id: "storybook-braindump",
    tasks,
    destinationId: "braindump",
    sourceNavigation,
    onAddTask: fn(),
    onClose: fn(),
    headerAction: <DayTaskSortMenu dateLabel="Braindump" iconOnly onSort={fn()} />
  }
} satisfies Meta<typeof BraindumpPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("complementary", { name: "Braindump" })).toHaveClass(
      "bg-transparent",
      "md:bg-background/80",
      "md:backdrop-blur-xl"
    );
    await expect(canvasElement.querySelector('[data-slot="side-panel-content"]')).toHaveClass(
      "scroll-fade"
    );
    await expect(
      canvasElement.querySelector('[data-slot="side-panel-header"]')
    ).not.toBeInTheDocument();
    const sourceHeader = canvasElement.querySelector<HTMLElement>(
      '[data-slot="side-panel-top-navigation"]'
    )!;
    await expect(sourceHeader).toBeInTheDocument();
    await expect(sourceHeader).not.toHaveClass("border-b");
    await expect(sourceHeader.getBoundingClientRect().height).toBe(44);
    await expect(canvas.getByRole("tab", { name: "Braindump" })).toBeInTheDocument();
    await expect(canvas.queryByRole("heading", { name: "Braindump" })).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Sort tasks for Braindump" })
    ).not.toHaveTextContent("Sort");
    const sort = canvas.getByRole("button", { name: "Sort tasks for Braindump" });
    const collapse = canvas.getByRole("button", { name: "Collapse Braindump" });
    await expect(
      sort.compareDocumentPosition(collapse) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await expect(canvas.queryByText("2 tasks · plan them when ready")).not.toBeInTheDocument();
    await expect(canvas.getByRole("region", { name: "Completed Braindump tasks" })).not.toHaveClass(
      "border-t"
    );
    const input = canvas.getByRole("textbox", { name: "Add task to Braindump" });
    await userEvent.type(input, "Buy oat milk");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Braindump" }));
    await expect(args.onAddTask).toHaveBeenCalledWith(
      "Buy oat milk",
      {
        openDetails: false,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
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
export const CompletedCollapsed: Story = {
  args: {
    completedTasks: [
      {
        ...tasks[0]!,
        id: "completed-1",
        title: "Sent the invoice",
        completed: true
      }
    ],
    completedStatus: "loaded"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Completed, 1" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await expect(canvas.queryByText("Sent the invoice")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Completed, 1" }));
    await waitFor(() => expect(canvas.getByText("Sent the invoice")).toBeVisible());
  }
};
export const CompletedDeferred: Story = {
  args: {
    completedStatus: "idle",
    onLoadCompleted: loadCompletedTasks
  },
  play: async ({ canvasElement }) => {
    const completed = within(canvasElement).getByRole("button", { name: "Completed" });
    await userEvent.click(completed);
    await expect(loadCompletedTasks).toHaveBeenCalled();
  }
};
export const CompletedLoading: Story = {
  args: { completedStatus: "loading" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Completed" }));
    await waitFor(() => expect(canvas.getByText("Loading completed thoughts…")).toBeVisible());
  }
};
export const CompletedError: Story = {
  args: { completedStatus: "error", onLoadCompleted: loadCompletedTasks },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Completed" }));
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(loadCompletedTasks).toHaveBeenCalled();
  }
};
export const Collapse: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Collapse Braindump" })
    );
    await expect(args.onClose).toHaveBeenCalled();
  }
};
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
