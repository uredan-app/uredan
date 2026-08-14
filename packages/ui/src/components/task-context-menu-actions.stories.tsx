import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger
} from "./context-menu";
import { LabelColorIcon } from "./task-label-picker";
import {
  TaskActionsContextMenuContent,
  TaskDueContextMenuSubmenu,
  TaskLabelContextMenuSubmenu,
  TaskListContextMenuSubmenu,
  TaskPlanContextMenuSubmenu,
  TaskPriorityContextMenuSubmenu
} from "./task-context-menu-actions";

const meta = {
  title: "Product/TaskContextMenuActions",
  component: TaskActionsContextMenuContent,
  args: {
    taskTitle: "Prepare weekly review",
    selectionCount: 1,
    allCompleted: false,
    mutationDisabled: false,
    duplicate: { onSelect: fn() },
    group: { onSelect: fn() },
    onOpenInCodex: fn(),
    onOpenDetails: fn(),
    onToggleCompletion: fn(),
    onCopy: fn(),
    children: null
  }
} satisfies Meta<typeof TaskActionsContextMenuContent>;

export default meta;
type Story = StoryObj<typeof meta>;

const planOptions = [
  { value: null, label: "Remove from plan" },
  { value: "2026-08-14", label: "Tomorrow" },
  { value: "backlog:2026-08-17", label: "Next week’s backlog" }
];

const dueOptions = [
  { value: null, label: "No due date" },
  { value: "2026-08-14", label: "Tomorrow" }
];

export const SingleTask: Story = {
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click task
      </ContextMenuTrigger>
      <TaskActionsContextMenuContent {...args}>
        <TaskListContextMenuSubmenu
          options={[{ id: "work", name: "Work", icon: "briefcase", colorToken: "blue" }]}
          onSelect={fn()}
        />
        <TaskLabelContextMenuSubmenu>
          <ContextMenuLabel>Global labels</ContextMenuLabel>
          <ContextMenuCheckboxItem checked="mixed" icon={<LabelColorIcon colorToken="violet" />}>
            Deep work
          </ContextMenuCheckboxItem>
          <ContextMenuSeparator />
          <ContextMenuLabel>Work labels</ContextMenuLabel>
          <ContextMenuCheckboxItem checked icon={<LabelColorIcon colorToken="amber" />}>
            Review
          </ContextMenuCheckboxItem>
        </TaskLabelContextMenuSubmenu>
        <TaskPriorityContextMenuSubmenu onSelect={fn()} />
        <TaskPlanContextMenuSubmenu options={planOptions} onSelect={fn()} />
        <TaskDueContextMenuSubmenu options={dueOptions} onSelect={fn()} />
      </TaskActionsContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click task");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    await userEvent.click(await body.findByRole("menuitem", { name: "Open in Codex" }));
    await waitFor(() => expect(args.onOpenInCodex).toHaveBeenCalled());

    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    await userEvent.click(await body.findByRole("menuitem", { name: "Duplicate task" }));
    await waitFor(() => expect(args.duplicate.onSelect).toHaveBeenCalled());

    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });
    const labelTrigger = await body.findByRole("menuitem", { name: "Label" });
    labelTrigger.focus();
    fireEvent.keyDown(labelTrigger, { key: "ArrowRight" });
    const labelMenu = within(await body.findByRole("menu", { name: "Label" }));
    await waitFor(() => expect(labelMenu.getByText("Global labels")).toBeVisible());
    await expect(labelMenu.getByRole("menuitemcheckbox", { name: "Deep work" })).toHaveAttribute(
      "aria-checked",
      "mixed"
    );
    await expect(labelMenu.getByRole("menuitemcheckbox", { name: "Review" })).toBeChecked();
    await userEvent.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const MultipleReadOnlyTasks: Story = {
  args: {
    selectionCount: 3,
    allCompleted: true,
    mutationDisabled: true,
    group: { disabled: true, onSelect: fn() }
  },
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click selection
      </ContextMenuTrigger>
      <TaskActionsContextMenuContent {...args}>
        <TaskListContextMenuSubmenu options={[]} disabled onSelect={fn()} />
        <TaskLabelContextMenuSubmenu disabled>
          <ContextMenuLabel>No labels available</ContextMenuLabel>
        </TaskLabelContextMenuSubmenu>
        <TaskPriorityContextMenuSubmenu disabled onSelect={fn()} />
        <TaskPlanContextMenuSubmenu options={planOptions} disabled onSelect={fn()} />
        <TaskDueContextMenuSubmenu options={dueOptions} disabled onSelect={fn()} />
      </TaskActionsContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click selection");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    const menu = await body.findByRole("menu");
    await waitFor(() => expect(menu).toBeVisible());
    await expect(body.queryByRole("menuitem", { name: "Open in Codex" })).not.toBeInTheDocument();
  }
};
