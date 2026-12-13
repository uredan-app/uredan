import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "./context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "./dropdown-menu";
import {
  TaskStatusContextMenu,
  TaskStatusDropdownMenu,
  TaskStatusPicker,
  type TaskStatusOption
} from "./task-status-picker";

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
    const doing = body.getByRole("button", { name: "Doing" });
    await waitFor(() => expect(doing.getBoundingClientRect().height).toBe(32));
    await userEvent.click(doing);
    await expect(args.onSelect).toHaveBeenCalledWith(statuses[2]);
  }
};

export const Field: Story = { args: { trigger: "field" } };
export const Unassigned: Story = {
  args: { value: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Status for Prepare weekly review: Add status"
    });
    await expect(canvas.getByText("Add status")).not.toBeVisible();
    await userEvent.click(trigger);
    await waitFor(() => expect(body.getByRole("button", { name: "Doing" })).toBeVisible());
  }
};
export const UnassignedField: Story = {
  args: { value: null, trigger: "field" },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Status for Prepare weekly review: Add status"
      })
    ).toHaveTextContent("Add status");
  }
};
export const FailureReopens: Story = {
  args: {
    value: null,
    onSelect: fn(async () => {
      throw new Error("No connection");
    })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: /Add status/ });
    await userEvent.click(trigger);
    await userEvent.click(body.getByRole("button", { name: "Doing" }));
    await waitFor(() =>
      expect(body.getByText("Status could not be changed. Try again.")).toBeVisible()
    );
  }
};
export const ReadOnly: Story = { args: { readOnly: true } };
/**
 * Offline, the trigger stays available and is described by the reason. It opens to the
 * workflow, its choices disabled, with the same note.
 */
export const Offline: Story = {
  args: { offline: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: /Status for Prepare weekly review/ });
    await expect(trigger).toBeEnabled();
    await expect(trigger).toHaveAccessibleDescription("Connect to the internet to change status.");
    await userEvent.click(trigger);
    const doing = body.getByRole("button", { name: "Doing" });
    await waitFor(() => expect(doing).toBeVisible());
    await expect(doing).toBeDisabled();
    // Opening it announces the reason: the note is the popover's description.
    await expect(
      body.getByRole("dialog", { name: "Choose status for Prepare weekly review" })
    ).toHaveAccessibleDescription("Connect to the internet to change status.");
    await expect(
      body.getByText("Connect to the internet to change status.", { selector: "p" })
    ).toBeVisible();
    await userEvent.click(doing);
    await expect(args.onSelect).not.toHaveBeenCalled();
  }
};
export const OfflineField: Story = {
  args: { offline: true, trigger: "field" },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: /Status for Prepare weekly review/
    });
    await expect(trigger).toHaveAccessibleDescription("Connect to the internet to change status.");
  }
};
/** Read-only wins over offline: the trigger is disabled and gives no connection reason. */
export const ReadOnlyOffline: Story = {
  args: { readOnly: true, offline: true },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: /Status for Prepare weekly review/
    });
    await expect(trigger).toBeDisabled();
    await expect(trigger).not.toHaveAttribute("aria-describedby");
  }
};

export const NarrowTouchTargets: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /Status for Prepare weekly review/ }));
    const doing = body.getByRole("button", { name: "Doing" });
    await waitFor(() => expect(doing.getBoundingClientRect().height).toBeGreaterThanOrEqual(44));
  }
};

export const ContextMenuProperty: Story = {
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click task with status
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Task actions">
        <TaskStatusContextMenu value={args.value} options={args.options} onSelect={args.onSelect} />
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click task with status");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    const statusTrigger = await body.findByRole("menuitem", { name: "Status" });
    statusTrigger.focus();
    fireEvent.keyDown(statusTrigger, { key: "ArrowRight" });
    const statusMenuElement = await body.findByRole("menu", { name: "Status" });
    const statusMenu = within(statusMenuElement);
    await waitFor(() => expect(statusMenuElement).toBeVisible());
    await expect(statusMenu.getByText("Not started")).toBeVisible();
    await expect(statusMenu.getByText("In progress")).toBeVisible();
    await expect(statusMenu.getByText("Complete")).toBeVisible();
    await expect(
      statusMenu.getByRole("menuitem", { name: "New" }).querySelector("[data-task-status-current]")
    ).not.toBeNull();
    await expect(statusMenu.getByRole("menuitem", { name: "New" })).toHaveAttribute(
      "aria-current",
      "true"
    );

    await userEvent.click(statusMenu.getByRole("menuitem", { name: "Doing" }));
    await expect(args.onSelect).toHaveBeenCalledWith(statuses[2]);
    await waitFor(() =>
      expect(body.queryByRole("menu", { name: "Status" })).not.toBeInTheDocument()
    );
  }
};

export const ContextMenuPropertyDisabled: Story = {
  render: (args) => (
    <ContextMenu>
      <ContextMenuTrigger className="w-72 rounded-lg border border-border bg-card p-4 shadow-sm">
        Right-click read-only task
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Read-only task actions">
        <TaskStatusContextMenu
          value={args.value}
          options={args.options}
          onSelect={args.onSelect}
          disabled
        />
      </ContextMenuContent>
    </ContextMenu>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("Right-click read-only task");
    const bounds = trigger.getBoundingClientRect();
    fireEvent.contextMenu(trigger, {
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2
    });

    await expect(await body.findByRole("menuitem", { name: "Status" })).toHaveAttribute(
      "data-disabled"
    );
    fireEvent.keyDown(canvasElement.ownerDocument.activeElement ?? trigger, { key: "Escape" });
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};

export const MobileDropdownProperty: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: (args) => (
    <DropdownMenu>
      <DropdownMenuTrigger className="min-h-11 rounded-md px-3">Task actions</DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Mobile task actions">
        <TaskStatusDropdownMenu
          value={args.value}
          options={args.options}
          onSelect={args.onSelect}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Task actions" }));
    await userEvent.click(await body.findByRole("menuitem", { name: "Status" }));
    const statusMenu = within(await body.findByRole("menu", { name: "Status" }));
    const doing = statusMenu.getByRole("menuitem", { name: "Doing" });
    await waitFor(() => expect(doing.getBoundingClientRect().height).toBeGreaterThanOrEqual(44));
    await userEvent.click(doing);
    await expect(args.onSelect).toHaveBeenCalledWith(statuses[2]);
    await waitFor(() => expect(body.queryByRole("menu")).not.toBeInTheDocument());
  }
};
