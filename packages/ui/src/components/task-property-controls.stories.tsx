import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskDurationPicker, TaskPriorityPicker } from "./task-property-controls";

const meta = {
  title: "Product/TaskPropertyControls",
  component: TaskPriorityPicker,
  decorators: [
    (Story) => (
      <div className="flex min-h-64 w-[20rem] items-start justify-center p-8">
        <Story />
      </div>
    )
  ],
  args: {
    value: "medium",
    taskTitle: "Prepare weekly review",
    onSelect: fn()
  }
} satisfies Meta<typeof TaskPriorityPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Priority: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Priority for Prepare weekly review: Medium priority"
    });
    const indicator = trigger.querySelector<SVGElement>('[data-task-priority="medium"]')!;
    await expect(indicator).toHaveClass("lucide-flag-triangle-right", "text-warning");
    await userEvent.click(trigger);
    await userEvent.click(body.getByRole("button", { name: "High priority" }));
    await expect(args.onSelect).toHaveBeenCalledWith("high");
    await waitFor(async () => {
      await expect(body.queryByRole("dialog", { name: "Priority" })).not.toBeInTheDocument();
    });
  }
};

export const NoPriority: Story = {
  args: { value: "none" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: "Priority for Prepare weekly review: No priority"
    });
    await expect(trigger).toBeVisible();
    const indicator = canvasElement.querySelector<SVGElement>('[data-task-priority="none"]')!;
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveClass("lucide-flag-triangle-right", "text-current");
    await expect(trigger).toHaveClass("hover:text-accent-foreground");
    const idleColor = getComputedStyle(trigger).color;
    await expect(getComputedStyle(indicator).color).toBe(idleColor);
    await userEvent.hover(trigger);
    await waitFor(() => {
      expect(getComputedStyle(indicator).color).toBe(getComputedStyle(trigger).color);
    });
  }
};

export const Duration: Story = {
  render: () => <TaskDurationPicker value={45} taskTitle="Prepare weekly review" onSelect={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Planned time for Prepare weekly review: 45 minutes"
    });
    await expect(trigger).toHaveTextContent("45m");
    await userEvent.click(trigger);
    await expect(body.getByLabelText("Hours")).toHaveValue(0);
    await expect(body.getByLabelText("Minutes")).toHaveValue(45);
  }
};

const suggestDuration = fn(async () => 90);
const saveSuggestedDuration = fn();

export const DurationSuggestion: Story = {
  render: () => (
    <TaskDurationPicker
      value={45}
      taskTitle="Prepare weekly review"
      onSuggest={suggestDuration}
      onSelect={saveSuggestedDuration}
    />
  ),
  play: async ({ canvasElement }) => {
    suggestDuration.mockClear();
    saveSuggestedDuration.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Planned time for Prepare weekly review: 45 minutes"
      })
    );
    await userEvent.click(body.getByRole("button", { name: "Suggest time" }));
    await waitFor(async () => {
      await expect(body.getByLabelText("Hours")).toHaveValue(1);
      await expect(body.getByLabelText("Minutes")).toHaveValue(30);
    });
    await expect(saveSuggestedDuration).not.toHaveBeenCalled();
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(saveSuggestedDuration).toHaveBeenCalledWith(90);
    await waitFor(async () => {
      await expect(body.queryByRole("dialog", { name: "Planned time" })).not.toBeInTheDocument();
    });
  }
};

const updateLongDuration = fn();

export const LongDuration: Story = {
  render: () => (
    <TaskDurationPicker
      value={405}
      taskTitle="Prepare weekly review"
      onSelect={updateLongDuration}
    />
  ),
  play: async ({ canvasElement }) => {
    updateLongDuration.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Planned time for Prepare weekly review: 6 hours 45 minutes"
    });
    await expect(trigger).toHaveTextContent("6h 45m");
    await userEvent.click(trigger);
    const hours = body.getByLabelText("Hours");
    const minutes = body.getByLabelText("Minutes");
    await expect(hours).toHaveValue(6);
    await expect(minutes).toHaveValue(45);
    await userEvent.clear(hours);
    await userEvent.type(hours, "5");
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "30");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(updateLongDuration).toHaveBeenCalledWith(330);
    await waitFor(async () => {
      await expect(body.queryByRole("dialog", { name: "Planned time" })).not.toBeInTheDocument();
    });
  }
};

const invalidDurationUpdate = fn();

export const InvalidDuration: Story = {
  render: () => <TaskDurationPicker value={null} onSelect={invalidDurationUpdate} />,
  play: async ({ canvasElement }) => {
    invalidDurationUpdate.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Planned time: Not set" }));
    await userEvent.type(body.getByLabelText("Hours"), "24");
    await userEvent.type(body.getByLabelText("Minutes"), "1");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    const error = body.getByRole("alert");
    await expect(error).toHaveTextContent("Planned time cannot be longer than 24 hours.");
    await expect(body.getByLabelText("Hours")).toHaveAttribute(
      "aria-describedby",
      error.getAttribute("id")
    );
    await expect(invalidDurationUpdate).not.toHaveBeenCalled();
  }
};

const rejectedDurationUpdate = fn(async () => {
  throw new Error("save failed");
});

export const DurationSaveError: Story = {
  render: () => <TaskDurationPicker value={45} onSelect={rejectedDurationUpdate} />,
  play: async ({ canvasElement }) => {
    rejectedDurationUpdate.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Planned time: 45 minutes" });
    await userEvent.click(trigger);
    const hours = body.getByLabelText("Hours");
    const minutes = body.getByLabelText("Minutes");
    await userEvent.clear(hours);
    await userEvent.type(hours, "5");
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "30");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(body.getByRole("alert")).toHaveTextContent(
      "Planned time could not be changed. Try again."
    );
    await expect(hours).toHaveValue(5);
    await expect(minutes).toHaveValue(30);
    await expect(trigger).toHaveTextContent("45m");
  }
};

export const UnsetDuration: Story = {
  render: () => (
    <TaskDurationPicker value={null} taskTitle="Prepare weekly review" onSelect={fn()} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Planned time for Prepare weekly review: Not set"
      })
    ).toBeVisible();
  }
};

export const FieldTriggers: Story = {
  render: () => (
    <div className="grid w-full gap-3">
      <TaskPriorityPicker
        value="high"
        trigger="field"
        taskTitle="Prepare weekly review"
        onSelect={fn()}
      />
      <TaskDurationPicker
        value={405}
        trigger="field"
        taskTitle="Prepare weekly review"
        onSuggest={suggestDuration}
        onSelect={fn()}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Priority for Prepare weekly review: High priority"
      })
    ).toHaveTextContent("High priority");
    const durationTrigger = canvas.getByRole("button", {
      name: "Planned time for Prepare weekly review: 6 hours 45 minutes"
    });
    await expect(durationTrigger).toHaveTextContent("6 hours 45 minutes");
    await userEvent.click(durationTrigger);
    const body = within(canvasElement.ownerDocument.body);
    const suggestionButton = body.getByRole("button", { name: "Suggest time" });
    await expect(suggestionButton).not.toHaveTextContent("Suggest time");
    await expect(suggestionButton).not.toHaveClass("border");
    await userEvent.click(suggestionButton);
    await waitFor(async () => {
      await expect(body.getByLabelText("Hours")).toHaveValue(1);
      await expect(body.getByLabelText("Minutes")).toHaveValue(30);
    });
  }
};

export const SaveError: Story = {
  args: {
    onSelect: fn(async () => {
      throw new Error("save failed");
    })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Priority for Prepare weekly review: Medium priority"
      })
    );
    await userEvent.click(body.getByRole("button", { name: "High priority" }));
    await waitFor(async () => {
      await expect(body.getByText("Priority could not be changed. Try again.")).toBeVisible();
    });
  }
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Priority for Prepare weekly review: Medium priority"
      })
    ).toBeDisabled();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
