import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger
} from "./context-menu";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from "./dropdown-menu";
import { LabelColorIcon } from "./task-label-picker";
import { TaskStatusContextMenu } from "./task-status-picker";
import {
  TaskActionsContextMenuContent,
  TaskActionsDropdownMenu,
  TaskDueContextMenuSubmenu,
  TaskDueDropdownMenuSubmenu,
  TaskLabelContextMenuSubmenu,
  TaskLabelDropdownMenuSubmenu,
  TaskListContextMenuSubmenu,
  TaskListDropdownMenuSubmenu,
  TaskPlanContextMenuSubmenu,
  TaskPlanDropdownMenuSubmenu,
  TaskPriorityContextMenuSubmenu,
  TaskPriorityDropdownMenuSubmenu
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
    onCopyForAssistant: fn(),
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
const moveMobileTask = fn();

const singleTaskPlanSelect = fn();
const customDatePlanSelect = fn();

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
        <TaskPlanContextMenuSubmenu options={planOptions} onSelect={singleTaskPlanSelect} />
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

    await userEvent.click(await body.findByRole("menuitem", { name: "Copy for assistant" }));
    await waitFor(() => expect(args.onCopyForAssistant).toHaveBeenCalled());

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

export const AssistantHandoffsAvailable: Story = {
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click task
      </ContextMenuTrigger>
      <TaskActionsContextMenuContent {...args}>{null}</TaskActionsContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click task");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    const menu = within(await body.findByRole("menu"));
    await expect(menu.getByRole("menuitem", { name: "Copy for assistant" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Open in Codex" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Copy as Markdown" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const CustomPlannedDate: Story = {
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click task to plan
      </ContextMenuTrigger>
      <TaskActionsContextMenuContent {...args}>
        <TaskPlanContextMenuSubmenu options={planOptions} onSelect={customDatePlanSelect} />
      </TaskActionsContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click task to plan");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    const planTrigger = await body.findByRole("menuitem", { name: "Plan" });
    planTrigger.focus();
    fireEvent.keyDown(planTrigger, { key: "ArrowRight" });
    const planMenu = within(await body.findByRole("menu", { name: "Plan" }));
    await userEvent.click(planMenu.getByRole("menuitem", { name: "Choose a date…" }));

    const datePicker = await body.findByRole("dialog", { name: "Choose a planned date" });
    const calendar = within(datePicker).getByRole("group", { name: "Choose a date" });
    await userEvent.click(
      within(calendar).getByRole("button", {
        name: /Wednesday, August 19/
      })
    );
    await expect(customDatePlanSelect).toHaveBeenCalledWith("2026-08-19");
    await waitFor(() => expect(datePicker).not.toBeInTheDocument());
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
        <TaskStatusContextMenu value={null} options={[]} disabled onSelect={fn()} />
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
    await expect(
      body.queryByRole("menuitem", { name: "Copy for assistant" })
    ).not.toBeInTheDocument();
    await expect(body.queryByRole("menuitem", { name: "Open in Codex" })).not.toBeInTheDocument();
  }
};

/** Grouping needs a connection here: the item says why, in its text and its description. */
export const MultipleTasksGroupNeedsConnection: Story = {
  args: {
    selectionCount: 2,
    group: {
      disabled: true,
      disabledReason: "Connect to the internet to group these tasks.",
      onSelect: fn()
    }
  },
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click selection
      </ContextMenuTrigger>
      <TaskActionsContextMenuContent {...args} />
    </ContextMenu>
  ),
  play: async ({ canvasElement, args }) => {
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
    const group = body.getByRole("menuitem", { name: "Group as checklist" });
    await expect(group).toHaveAttribute("aria-disabled", "true");
    await expect(group).toHaveAccessibleDescription(
      "Connect to the internet to group these tasks."
    );
    await expect(group).toHaveTextContent("Connect to the internet to group these tasks.");
    // A disabled menu item stays focusable, so keyboard users reach the reason too.
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => expect(group).toHaveFocus());
    // It ignores the pointer (`pointer-events: none`) and Enter alike.
    await userEvent.keyboard("{Enter}");
    await expect(args.group.onSelect).not.toHaveBeenCalled();
  }
};

/** Read-only selections stay plainly disabled: the connection is not why. */
export const MultipleTasksGroupUnavailable: Story = {
  args: {
    selectionCount: 2,
    group: { disabled: true, onSelect: fn() }
  },
  render: MultipleTasksGroupNeedsConnection.render,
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
    const group = body.getByRole("menuitem", { name: "Group as checklist" });
    await expect(group).toHaveAttribute("aria-disabled", "true");
    await expect(group).not.toHaveAttribute("aria-describedby");
  }
};

export const MobileSingleTask: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: (args) => (
    <TaskActionsDropdownMenu
      taskTitle={args.taskTitle}
      completed={false}
      mutationDisabled={false}
      duplicate={args.duplicate}
      onCopyForAssistant={args.onCopyForAssistant}
      onOpenInCodex={args.onOpenInCodex}
      onOpenDetails={args.onOpenDetails}
      onToggleCompletion={args.onToggleCompletion}
      onCopy={args.onCopy}
    >
      <TaskListDropdownMenuSubmenu
        options={[{ id: "work", name: "Work", icon: "briefcase", colorToken: "blue" }]}
        onSelect={fn()}
      />
      <TaskLabelDropdownMenuSubmenu>
        <DropdownMenuLabel>Global labels</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked icon={<LabelColorIcon colorToken="violet" />}>
          Deep work
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Work labels</DropdownMenuLabel>
        <DropdownMenuCheckboxItem icon={<LabelColorIcon colorToken="amber" />}>
          Review
        </DropdownMenuCheckboxItem>
      </TaskLabelDropdownMenuSubmenu>
      <TaskPriorityDropdownMenuSubmenu onSelect={fn()} />
      <TaskPlanDropdownMenuSubmenu options={planOptions} onSelect={moveMobileTask} />
      <TaskDueDropdownMenuSubmenu options={dueOptions} onSelect={fn()} />
    </TaskActionsDropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "More actions for Prepare weekly review" });

    await userEvent.click(trigger);
    const rootMenu = await body.findByRole("menu", {
      name: "Actions for Prepare weekly review"
    });
    for (const action of [
      "Open details",
      "Duplicate task",
      "Copy for assistant",
      "Open in Codex",
      "Mark complete",
      "Copy as Markdown",
      "Copy as plain text",
      "List",
      "Label",
      "Priority",
      "Plan",
      "Due date"
    ]) {
      await expect(within(rootMenu).getByRole("menuitem", { name: action })).toBeInTheDocument();
    }
    for (const item of within(rootMenu).getAllByRole("menuitem")) {
      await waitFor(() => expect(item.getBoundingClientRect().height).toBeGreaterThanOrEqual(44));
    }
    await expect(rootMenu).toHaveClass("motion-reduce:transition-none");

    const planTrigger = within(rootMenu).getByRole("menuitem", { name: "Plan" });
    planTrigger.scrollIntoView({ block: "nearest" });
    await userEvent.click(planTrigger);
    const planMenu = within(await body.findByRole("menu", { name: "Set planned date" }));
    await userEvent.click(planMenu.getByRole("menuitem", { name: "Tomorrow" }));
    await expect(moveMobileTask).toHaveBeenCalledWith("2026-08-14");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());

    await userEvent.click(trigger);
    const reopenedMenu = within(
      await body.findByRole("menu", { name: "Actions for Prepare weekly review" })
    );
    const reopenedPlanTrigger = reopenedMenu.getByRole("menuitem", { name: "Plan" });
    reopenedPlanTrigger.scrollIntoView({ block: "nearest" });
    await userEvent.click(reopenedPlanTrigger);
    const reopenedPlanMenu = within(await body.findByRole("menu", { name: "Set planned date" }));
    await userEvent.click(reopenedPlanMenu.getByRole("menuitem", { name: "Choose a date…" }));

    const datePicker = await body.findByRole("dialog", { name: "Choose a planned date" });
    const calendar = within(datePicker).getByRole("group", { name: "Choose a date" });
    await userEvent.click(
      within(calendar).getByRole("button", {
        name: /Wednesday, August 19/
      })
    );
    await expect(moveMobileTask).toHaveBeenLastCalledWith("2026-08-19");
    await waitFor(() => expect(datePicker).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());

    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const MobileAssistantHandoffsAvailable: Story = {
  ...MobileSingleTask,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "More actions for Prepare weekly review"
    });

    await userEvent.click(trigger);
    const menu = within(
      await body.findByRole("menu", { name: "Actions for Prepare weekly review" })
    );
    await expect(menu.getByRole("menuitem", { name: "Copy for assistant" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Open in Codex" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Copy as Markdown" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const MobileReadOnlyTask: Story = {
  ...MobileSingleTask,
  render: (args) => (
    <TaskActionsDropdownMenu
      taskTitle={args.taskTitle}
      completed
      mutationDisabled
      duplicate={{ ...args.duplicate, disabled: true }}
      onCopyForAssistant={args.onCopyForAssistant}
      onOpenInCodex={args.onOpenInCodex}
      onOpenDetails={args.onOpenDetails}
      onToggleCompletion={args.onToggleCompletion}
      onCopy={args.onCopy}
    >
      <TaskListDropdownMenuSubmenu options={[]} disabled onSelect={fn()} />
      <TaskLabelDropdownMenuSubmenu disabled>
        <DropdownMenuLabel>No labels available</DropdownMenuLabel>
      </TaskLabelDropdownMenuSubmenu>
      <TaskPriorityDropdownMenuSubmenu disabled onSelect={fn()} />
      <TaskPlanDropdownMenuSubmenu options={planOptions} disabled onSelect={fn()} />
      <TaskDueDropdownMenuSubmenu options={dueOptions} disabled onSelect={fn()} />
    </TaskActionsDropdownMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "More actions for Prepare weekly review" })
    );
    const menu = within(
      await body.findByRole("menu", { name: "Actions for Prepare weekly review" })
    );
    await expect(menu.getByRole("menuitem", { name: "Open details" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Copy for assistant" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Open in Codex" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Copy as Markdown" })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "Duplicate task" })).toHaveAttribute(
      "data-disabled"
    );
    await expect(menu.getByRole("menuitem", { name: "Reopen" })).toHaveAttribute("data-disabled");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};
