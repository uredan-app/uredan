import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskRecurrenceControl, TaskRecurrencePopover } from "./task-recurrence-control";

const recurrence = {
  id: "series-1",
  version: 3,
  status: "active" as const,
  anchorKind: "planned_date" as const,
  rule: {
    kind: "weekly" as const,
    interval: 1,
    weekdays: [1, 3, 5],
    endsOn: null,
    occurrenceCount: null
  },
  summary: "Every week",
  currentOccurrenceId: "task-1"
};

const meta = {
  title: "Product/TaskRecurrenceControl",
  component: TaskRecurrenceControl,
  args: {
    recurrence: null,
    onSave: fn(),
    onSkip: fn(),
    onPause: fn(),
    onResume: fn(),
    onStop: fn(),
    onUpdateDefaults: fn(),
    onUndo: fn()
  }
} satisfies Meta<typeof TaskRecurrenceControl>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const screen = within(canvasElement.ownerDocument.body);
    await expect(
      canvas.queryByRole("combobox", { name: "Repeat pattern" })
    ).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Add repeat" }));
    const repeatPattern = canvas.getByRole("combobox", { name: "Repeat pattern" });
    await expect(repeatPattern).toBeVisible();
    await expect(repeatPattern).toHaveTextContent("Daily");
    await expect(canvas.getByRole("combobox", { name: "Repeat from" })).toHaveTextContent(
      "Planned date"
    );
    await expect(canvas.getByPlaceholderText("No limit")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Change repeat end date: No end date" })
    ).toBeVisible();
    await userEvent.click(repeatPattern);
    await waitFor(async () => {
      await expect(repeatPattern).toHaveAttribute("aria-expanded", "true");
    });
    await userEvent.click(await screen.findByRole("option", { name: "Selected weekdays" }));
    const monday = canvas.getByRole("button", { name: "Mon" });
    const tuesday = canvas.getByRole("button", { name: "Tue" });
    const wednesday = canvas.getByRole("button", { name: "Wed" });
    const thursday = canvas.getByRole("button", { name: "Thu" });
    const friday = canvas.getByRole("button", { name: "Fri" });
    const saturday = canvas.getByRole("button", { name: "Sat" });
    const sunday = canvas.getByRole("button", { name: "Sun" });
    await expect(monday).toHaveAttribute("aria-pressed", "true");
    await expect(tuesday).toHaveAttribute("aria-pressed", "true");
    await expect(wednesday).toHaveAttribute("aria-pressed", "true");
    await expect(thursday).toHaveAttribute("aria-pressed", "true");
    await expect(friday).toHaveAttribute("aria-pressed", "true");
    await expect(saturday).toHaveAttribute("aria-pressed", "false");
    await expect(sunday).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(monday);
    await userEvent.click(wednesday);
    await userEvent.click(friday);
    await userEvent.tab();
    await expect(canvasElement.ownerDocument.activeElement).toBe(saturday);
    await userEvent.keyboard(" ");
    await expect(monday).toHaveAttribute("aria-pressed", "false");
    await expect(wednesday).toHaveAttribute("aria-pressed", "false");
    await expect(friday).toHaveAttribute("aria-pressed", "false");
    await expect(saturday).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(canvas.getByRole("button", { name: "Add repeat" }));
    await expect(args.onSave).toHaveBeenCalledWith("planned_date", {
      kind: "weekly",
      interval: 1,
      weekdays: [2, 4, 6],
      endsOn: null,
      occurrenceCount: null
    });
  }
};

export const Active: Story = {
  args: { recurrence },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Every week · One task at a time")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Edit repeat" }));
    await expect(
      canvas.getAllByText(
        "Only the current task appears in Planner. The next task is created after this one is completed, skipped, or moved to Trash."
      )
    ).toHaveLength(1);
    await expect(canvas.getByRole("button", { name: "Pause" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(canvasElement.ownerDocument.activeElement).toBe(
        canvas.getByRole("button", { name: "Edit repeat" })
      );
    });
    await expect(canvas.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  }
};

export const CardPopover: Story = {
  args: { recurrence },
  render: (args) => (
    <TaskRecurrencePopover taskTitle="Prepare weekly review" status="active">
      <TaskRecurrenceControl
        {...args}
        recurrence={recurrence}
        initiallyEditing
        escapeClosesEditor={false}
      />
    </TaskRecurrencePopover>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const screen = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Repeat for Prepare weekly review: Repeating task"
    });

    await expect(trigger.querySelector("svg")?.getBoundingClientRect().width).toBe(16);
    await userEvent.click(trigger);
    await waitFor(async () => {
      await expect(screen.getByRole("combobox", { name: "Repeat pattern" })).toBeVisible();
      await expect(screen.getByRole("button", { name: "Save repeat" })).toBeVisible();
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toBe(trigger));
    await expect(
      screen.queryByRole("dialog", { name: "Repeat settings for Prepare weekly review" })
    ).not.toBeInTheDocument();
  }
};

export const FutureDefaultsScope: Story = {
  args: { recurrence },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Edit repeat" }));
    await userEvent.click(canvas.getByRole("radio", { name: "Future tasks" }));
    await userEvent.click(canvas.getByRole("button", { name: "Use this task for future tasks" }));
    await expect(args.onUpdateDefaults).toHaveBeenCalledWith(recurrence, "future");
  }
};

export const AllScopePreservesHistory: Story = {
  args: { recurrence },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Edit repeat" }));
    await userEvent.click(canvas.getByRole("radio", { name: "All tasks" }));
    await expect(
      canvas.getByText(
        "This updates the current task and the defaults for future tasks. Completed history stays unchanged."
      )
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Use this task for all tasks" }));
    await expect(args.onUpdateDefaults).toHaveBeenCalledWith(recurrence, "all");
  }
};

export const EndBoundaries: Story = {
  args: {
    recurrence: {
      ...recurrence,
      rule: { ...recurrence.rule, endsOn: "2026-08-31", occurrenceCount: 12 }
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const screen = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Edit repeat" }));
    await expect(canvas.getByPlaceholderText("No limit")).toHaveValue(12);
    await userEvent.click(
      canvas.getByRole("button", { name: "Change repeat end date: Aug 31, 2026" })
    );
    await userEvent.click(screen.getByRole("button", { name: "No end date" }));
    await expect(
      canvas.getByRole("button", { name: "Change repeat end date: No end date" })
    ).toBeVisible();
    await waitFor(async () => {
      await expect(
        screen.queryByRole("dialog", { name: "Repeat end date" })
      ).not.toBeInTheDocument();
    });
  }
};

export const UndoStopped: Story = {
  args: {
    recurrence: { ...recurrence, status: "stopped", currentOccurrenceId: null },
    undoLabel: "Stopped repeating."
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Stopped repeating.");
    await userEvent.click(canvas.getByRole("button", { name: "Undo" }));
    await expect(args.onUndo).toHaveBeenCalled();
  }
};

export const Paused: Story = {
  args: { recurrence: { ...recurrence, status: "paused" } }
};

export const Loading: Story = {
  args: { loading: true }
};

export const Error: Story = {
  args: { error: "The repeat schedule could not be saved." }
};

export const ReadOnly: Story = {
  args: { recurrence, readOnly: true }
};

export const Offline: Story = {
  args: { recurrence, offline: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Edit repeat" })).toBeDisabled();
    await expect(canvas.getByText("Every week · One task at a time")).toBeVisible();
  }
};

export const Narrow: Story = {
  args: { recurrence },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Edit repeat" }));
    await expect(canvas.getByRole("combobox", { name: "Repeat pattern" })).toHaveTextContent(
      "Selected weekdays"
    );
    await expect(
      canvas.getByRole("button", { name: "Change repeat end date: No end date" })
    ).toBeVisible();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
