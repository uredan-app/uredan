import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskReminderControl } from "./task-reminder-control";

const reminder = {
  id: "reminder-1",
  version: 2,
  localDate: "2026-07-30",
  localTime: "09:00",
  timezone: "Europe/Zagreb",
  schedule: { kind: "exact" as const },
  status: "scheduled" as const
};

const meta = {
  title: "Product/TaskReminderControl",
  component: TaskReminderControl,
  args: {
    reminder: null,
    defaultDate: "2026-07-30",
    savedTimeZone: "Europe/Zagreb",
    now: new Date("2026-07-29T08:15:00.000Z"),
    onSet: fn(),
    onRemove: fn(),
    onSnooze: fn(),
    onDismiss: fn(),
    onUndo: fn()
  }
} satisfies Meta<typeof TaskReminderControl>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByLabelText("Reminder date")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "Set reminder" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "exact",
      localDate: "2026-07-30",
      localTime: "09:00"
    });
  }
};

export const Scheduled: Story = {
  args: { reminder, deliveryConfigured: true, deliveryAvailable: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByLabelText("Reminder date")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Edit reminder" }));
    await expect(canvas.getByLabelText("Reminder date")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(canvasElement.ownerDocument.activeElement).toBe(
        canvas.getByRole("button", { name: "Edit reminder" })
      );
    });
  }
};

export const Shortcuts: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "Later today" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "exact",
      localDate: "2026-07-29",
      localTime: "18:00"
    });
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "Tomorrow morning" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "exact",
      localDate: "2026-07-30",
      localTime: "09:00"
    });
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "One week from now" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "exact",
      localDate: "2026-08-05",
      localTime: "10:15"
    });
  }
};

export const RelativeToDue: Story = {
  args: {
    dueDate: "2026-07-30",
    dueTime: "11:00"
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "1 hour before" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "relative_to_due",
      minutesBeforeDue: 60
    });
  }
};

export const RelativeToScheduledTime: Story = {
  args: {
    plannedDate: "2026-07-30",
    plannedStartMinutes: 11 * 60
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await expect(canvas.getByText("Relative to scheduled time")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "1 hour before" }));
    await expect(args.onSet).toHaveBeenCalledWith({
      kind: "relative_to_planned_start",
      minutesBeforeStart: 60
    });
  }
};

export const Suspended: Story = {
  args: { reminder: { ...reminder, status: "suspended" }, readOnly: true }
};

export const Delivered: Story = {
  args: { reminder: { ...reminder, status: "delivered" }, deliveryConfigured: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Edit reminder" }));
    await userEvent.click(canvas.getByRole("button", { name: "Snooze 10 min" }));
    await expect(args.onSnooze).toHaveBeenCalledWith(
      expect.objectContaining({ id: reminder.id }),
      "2026-07-29",
      "10:25"
    );
    await userEvent.click(canvas.getByRole("button", { name: "Dismiss" }));
    await expect(args.onDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: reminder.id }));
  }
};

export const Dismissed: Story = {
  args: {
    reminder: {
      ...reminder,
      status: "cancelled",
      cancellationReason: "reminder_dismissed"
    }
  }
};

export const ExpiredWithoutDelivery: Story = {
  args: {
    reminder: {
      ...reminder,
      status: "cancelled",
      cancellationReason: "expired"
    },
    deliveryConfigured: true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByText(
        "This reminder expired before a subscribed browser push service accepted it. It was not delivered."
      )
    ).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Add reminder" }));
    await expect(
      canvas.getByText(
        "This reminder expired before a subscribed browser push service accepted it. It was not delivered."
      )
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Set reminder" })).toBeVisible();
  }
};

export const Loading: Story = {
  args: { loading: true }
};

export const Error: Story = {
  args: { error: "The reminder could not be saved." }
};

export const RemovedWithUndo: Story = {
  args: { reminder: null, undoAvailable: true }
};

export const ReadOnly: Story = {
  args: { reminder, readOnly: true, deliveryAvailable: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Edit reminder" })).toBeDisabled();
    await expect(canvas.queryByLabelText("Reminder date")).not.toBeInTheDocument();
  }
};

export const Offline: Story = {
  args: { reminder, offline: true }
};

export const Narrow: Story = {
  args: { reminder },
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
