import type { Meta, StoryObj } from "@storybook/react-vite";
import { EllipsisIcon } from "lucide-react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskCard } from "./task-card";
import { TaskDayPicker } from "./task-day-picker";
import { TaskDurationPicker, TaskPriorityPicker } from "./task-property-controls";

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
const planTask = fn();
const updateDuration = fn();
const updatePriority = fn();
const updateDue = fn();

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
    dragHandleProps: { onPointerDown: startDrag }
  }
} satisfies Meta<typeof TaskCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvasElement.querySelector("button")).toBe(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    );
    await userEvent.click(canvas.getByRole("button", { name: `Complete: ${task.title}` }));
    await expect(args.onToggle).toHaveBeenCalledWith(task);
    await expect(canvas.getByRole("img", { name: "High priority" })).toBeVisible();
  }
};

export const Completed: Story = {
  args: { task: { ...task, completed: true, priority: "none" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: `Reopen: ${task.title}` })).toBeVisible();
  }
};

export const ReadOnly: Story = {
  args: {
    readOnly: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: `Complete: ${task.title}` })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: `Reorder ${task.title}` })).toBeDisabled();
  }
};

export const Selected: Story = {
  args: { selected: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("article")).toHaveAttribute("data-selected", "true");
    await expect(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    ).toHaveAttribute("aria-pressed", "true");
  }
};

export const Minimal: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    task: {
      id: "task-2",
      title: "Book dentist",
      priority: "none",
      completed: false,
      rolloverCount: 0
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const details = canvas.getByRole("button", { name: "View details for Book dentist" });
    const completion = canvas.getByRole("button", { name: "Complete: Book dentist" });
    const title = canvas.getByText("Book dentist", { exact: true });
    const completionIcon = completion.querySelector("svg")!;
    const cardBounds = card.getBoundingClientRect();
    const detailsBounds = details.getBoundingClientRect();
    const completionBounds = completion.getBoundingClientRect();
    const titleBounds = title.getBoundingClientRect();
    const completionIconBounds = completionIcon.getBoundingClientRect();

    await expect(detailsBounds.height).toBeGreaterThanOrEqual(44);
    await expect(completionBounds.height).toBeGreaterThanOrEqual(44);
    await expect(completionIconBounds.top - titleBounds.bottom).toBeLessThanOrEqual(16);
    await expect(cardBounds.bottom - completionIconBounds.bottom).toBeLessThanOrEqual(16);
  }
};

export const PersonalTaskMetadata: Story = {
  args: {
    task: {
      ...task,
      listName: "Home",
      dueLabel: "Today, 16:30",
      dueState: "today",
      checklistProgress: { completed: 2, total: 5 },
      labels: ["Calls"],
      recurrenceStatus: "active",
      reminderLabel: "Jul 30 · 09:00",
      reminderStatus: "scheduled",
      reminderTimeZone: "Europe/Zagreb"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Home")).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Due today: Today, 16:30" })).toBeVisible();
    await expect(canvas.getByLabelText("2 of 5 checklist items complete")).toBeVisible();
    await expect(canvas.getByText("Calls")).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Repeating task" })).toBeVisible();
    await expect(
      canvas.getByRole("img", {
        name: "Reminder Jul 30 · 09:00 Europe/Zagreb"
      })
    ).toBeVisible();
  }
};

export const PausedRepeating: Story = {
  args: {
    task: {
      ...task,
      recurrenceStatus: "paused"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("img", { name: "Repeating task, paused" })).toBeVisible();
    await expect(canvas.getByText("Paused")).toBeVisible();
  }
};

export const SuspendedReminder: Story = {
  args: {
    task: {
      ...task,
      reminderLabel: "Jul 30 · 09:00",
      reminderStatus: "suspended",
      reminderTimeZone: "Europe/Zagreb"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("img", {
        name: "Reminder Jul 30 · 09:00 Europe/Zagreb. Notifications paused"
      })
    ).toBeVisible();
    await expect(canvas.getByText("Jul 30 · 09:00 · Paused")).toBeVisible();
  }
};

export const Overdue: Story = {
  args: {
    task: {
      ...task,
      dueLabel: "Yesterday",
      dueState: "overdue"
    }
  }
};

export const InlineControls: Story = {
  args: {
    task: { ...task, dueLabel: "Aug 1", dueState: "today" },
    durationControl: (
      <TaskDurationPicker
        value={task.plannedMinutes}
        taskTitle={task.title}
        onSelect={updateDuration}
      />
    ),
    priorityControl: (
      <TaskPriorityPicker value={task.priority} taskTitle={task.title} onSelect={updatePriority} />
    ),
    dueControl: (
      <TaskDayPicker
        value="2026-08-01"
        options={[
          { value: "2026-08-01", label: "Today" },
          { value: null, label: "No due date" }
        ]}
        trigger="icon"
        triggerText="Aug 1"
        triggerLabel={`Due date for ${task.title}: Due today, Saturday, August 1, 2026`}
        title="Due date"
        onSelect={updateDue}
      />
    )
  }
};

export const UnsetControlsRevealOnInteraction: Story = {
  args: {
    task: { ...task, plannedMinutes: null, dueLabel: null },
    durationControl: (
      <TaskDurationPicker value={null} taskTitle={task.title} onSelect={updateDuration} />
    ),
    priorityControl: (
      <TaskPriorityPicker value="none" taskTitle={task.title} onSelect={updatePriority} />
    ),
    dueControl: (
      <TaskDayPicker
        value={null}
        options={[{ value: "2026-08-01", label: "Today" }]}
        trigger="icon"
        triggerLabel={`Due date for ${task.title}: Not set`}
        title="Due date"
        onSelect={updateDue}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const duration = card.querySelector<HTMLElement>(
      '[data-task-card-optional-control="duration"]'
    )!;
    const due = card.querySelector<HTMLElement>('[data-task-card-optional-control="due"]')!;
    await expect(getComputedStyle(duration).opacity).toBe("0");
    await expect(getComputedStyle(due).opacity).toBe("0");
    const durationButton = duration.querySelector<HTMLButtonElement>("button")!;
    durationButton.focus();
    await expect(durationButton).toHaveFocus();
    await waitFor(() => expect(getComputedStyle(duration).opacity).toBe("1"));
    const dueButton = due.querySelector<HTMLButtonElement>("button")!;
    dueButton.focus();
    await expect(dueButton).toHaveFocus();
    await waitFor(() => expect(getComputedStyle(due).opacity).toBe("1"));
  }
};

export const MobilePlanningMenu: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  args: {
    planningControl: (
      <TaskDayPicker
        value={null}
        options={[
          { value: "2026-08-01", label: "Today" },
          { value: null, label: "No planned day" }
        ]}
        trigger="icon"
        triggerIcon={<EllipsisIcon aria-hidden="true" />}
        triggerLabel={`More actions for ${task.title}. Change planned date`}
        title="Plan task"
        onSelect={planTask}
      />
    )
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
    planningControl: undefined,
    dragHandleProps: undefined
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("button", { name: `Complete: ${task.title}` })).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: `View details for ${task.title}` })
    ).toBeDisabled();
    await expect(
      canvas.queryByRole("button", { name: `Change date for ${task.title}` })
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: `Reorder ${task.title}` })
    ).not.toBeInTheDocument();
  }
};
