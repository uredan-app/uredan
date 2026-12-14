import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskReminderControl, type TaskReminderControlProps } from "./task-reminder-control";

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

// The summary view: the reminder has not been read yet, so only its projected fields show.

const offlineReason = "Connect to the internet to create or change a reminder.";
const preview = {
  localDate: "2026-07-30",
  localTime: "09:00",
  timezone: "Europe/Zagreb",
  status: "scheduled" as const
};

export const SummaryOffline: Story = {
  args: { preview, offline: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("2026-07-30 at 09:00 (Europe/Zagreb)")).toBeVisible();
    const edit = canvas.getByRole("button", { name: "Edit reminder" });
    await expect(edit).toHaveAttribute("aria-disabled", "true");
    await expect(edit).toHaveAccessibleDescription(offlineReason);
    await expect(canvas.getByText(offlineReason)).toBeVisible();
    await userEvent.tab();
    await expect(edit).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.queryByLabelText("Reminder date")).not.toBeInTheDocument();
    await expect(args.onSet).not.toHaveBeenCalled();
  }
};

export const SummarySuspended: Story = {
  args: { preview: { ...preview, status: "suspended" }, offline: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("2026-07-30 at 09:00 (Europe/Zagreb) · Suspended")).toBeVisible();
  }
};

export const SummaryNoReminder: Story = {
  args: { preview: null, offline: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Delivered and dismissed reminders are not projected, so this does not claim there is none.
    await expect(canvas.getByText("No upcoming reminder")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Add reminder" })).toHaveAccessibleDescription(
      offlineReason
    );
  }
};

type ReadExampleProps = TaskReminderControlProps & { failed?: boolean };

/** Stands in for task details: the read is pending or failed until "Finish the read". */
function ReadExample({ failed = false, ...args }: ReadExampleProps) {
  const [read, setRead] = useState<"pending" | "failed" | "done">(failed ? "failed" : "pending");
  return (
    <div className="space-y-3">
      <TaskReminderControl
        {...args}
        reminder={read === "done" ? reminder : null}
        preview={read === "done" ? undefined : preview}
        loading={read === "pending"}
        error={read === "failed" ? "The reminder details could not be loaded." : null}
        onRetry={() => {
          args.onRetry?.();
          setRead("pending");
        }}
      />
      <button type="button" data-finish-read onClick={() => setRead("done")}>
        Finish the read
      </button>
    </div>
  );
}

export const SummaryWhileReading: Story = {
  args: { onRetry: fn() },
  render: (args) => <ReadExample {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("2026-07-30 at 09:00 (Europe/Zagreb)")).toBeVisible();
    await expect(canvasElement.querySelector("section")).toHaveAttribute("aria-busy", "true");
    const edit = canvas.getByRole("button", { name: "Edit reminder" });
    await expect(edit).toHaveAttribute("aria-disabled", "true");
    edit.focus();
    // A click event alone, so focus stays where a keyboard user left it.
    fireEvent.click(canvasElement.querySelector("[data-finish-read]")!);
    await waitFor(() => expect(edit).not.toHaveAttribute("aria-disabled"));
    await expect(canvas.getByRole("button", { name: "Edit reminder" })).toBe(edit);
    await expect(edit).toHaveFocus();
    await expect(canvasElement.querySelector("section")).not.toHaveAttribute("aria-busy");
  }
};

export const SummaryFailedReadTryAgain: Story = {
  args: { onRetry: fn() },
  render: (args) => <ReadExample {...args} failed />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const edit = canvas.getByRole("button", { name: "Edit reminder" });
    await expect(edit).toHaveAttribute("aria-disabled", "true");
    await expect(edit).toHaveAccessibleDescription("The reminder details could not be loaded.");
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(edit).toHaveFocus());
    await expect(canvas.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    fireEvent.click(canvasElement.querySelector("[data-finish-read]")!);
    await waitFor(() => expect(edit).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(edit);
    await expect(canvas.getByLabelText("Reminder date")).toBeVisible();
  }
};

export const SummaryNarrow: Story = {
  args: { preview, offline: true },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(offlineReason)).toBeVisible();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
