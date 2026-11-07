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
      name: /^Planned time for Prepare weekly review: 45 minutes/
    });
    await expect(trigger).toHaveAccessibleName(
      "Planned time for Prepare weekly review: 45 minutes, 45m"
    );
    await expect(trigger).toHaveTextContent("45m");
    await userEvent.click(trigger);
    const dialog = body.getByRole("dialog", { name: "Planned time" });
    const duration = within(dialog).getByLabelText("Duration");
    await expect(duration).toHaveValue("45m");
    await expect(within(dialog).queryByText("Duration")).not.toBeInTheDocument();
    await waitFor(async () => {
      await expect(duration).toHaveFocus();
    });
    await waitFor(async () => {
      await expect(within(dialog).getByRole("button", { name: "5m" })).toBeVisible();
    });

    const preset = within(dialog).getByRole("button", { name: "5m" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    await expect(
      duration.compareDocumentPosition(preset) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);
    await expect(
      preset.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);
    await expect(save.querySelector("svg")).toBeInTheDocument();

    const hint = within(dialog).getByRole("button", { name: "Planned time format" });
    await expect(
      within(dialog).getByText("Enter minutes or a compact duration such as 1h30 or 1 30.")
    ).toHaveClass("sr-only");
    await userEvent.hover(hint);
    await waitFor(async () => {
      await expect(
        canvasElement.ownerDocument.querySelector('[data-slot="tooltip-content"]')
      ).toHaveTextContent("Enter minutes or a compact duration such as 1h30 or 1 30.");
    });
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
        name: /^Planned time for Prepare weekly review: 45 minutes/
      })
    );
    const dialog = body.getByRole("dialog", { name: "Planned time" });
    const suggestionButton = within(dialog).getByRole("button", { name: "Suggest time" });
    const header = within(dialog).getByText("Planned time").closest('[data-slot="popover-header"]');
    await expect(header).toBeInTheDocument();
    await expect(header?.parentElement).toContainElement(suggestionButton);
    await userEvent.click(suggestionButton);
    await waitFor(async () => {
      await expect(body.getByLabelText("Duration")).toHaveValue("1h 30m");
    });
    await expect(saveSuggestedDuration).not.toHaveBeenCalled();
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(saveSuggestedDuration).toHaveBeenCalledWith(90);
    await waitFor(async () => {
      await expect(body.queryByRole("dialog", { name: "Planned time" })).not.toBeInTheDocument();
    });
  }
};

const clearDuration = fn();

export const DurationClear: Story = {
  render: () => (
    <TaskDurationPicker
      value={45}
      taskTitle="Prepare weekly review"
      onSuggest={suggestDuration}
      onSelect={clearDuration}
    />
  ),
  play: async ({ canvasElement }) => {
    clearDuration.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", {
        name: /^Planned time for Prepare weekly review: 45 minutes/
      })
    );
    const dialog = body.getByRole("dialog", { name: "Planned time" });
    const clear = within(dialog).getByRole("button", { name: "Clear planned time" });
    const suggestion = within(dialog).getByRole("button", { name: "Suggest time" });
    await expect(clear).not.toHaveTextContent("Clear planned time");
    await expect(
      clear.compareDocumentPosition(suggestion) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);
    await expect(within(dialog).getByLabelText("Duration")).toHaveValue("45m");
    await userEvent.click(clear);
    await expect(clearDuration).toHaveBeenCalledWith(null);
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
      name: /^Planned time for Prepare weekly review: 6 hours 45 minutes/
    });
    await expect(trigger).toHaveTextContent("6h 45m");
    await userEvent.click(trigger);
    const duration = body.getByLabelText("Duration");
    await expect(duration).toHaveValue("6h 45m");
    await userEvent.clear(duration);
    await userEvent.type(duration, "5 30");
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
    await userEvent.click(canvas.getByRole("button", { name: /^Planned time: Not set/ }));
    await userEvent.type(body.getByLabelText("Duration"), "24h 1m");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    const error = body.getByRole("alert");
    await expect(error).toHaveTextContent("Planned time cannot be longer than 24 hours.");
    await expect(body.getByLabelText("Duration")).toHaveAttribute(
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
    const trigger = canvas.getByRole("button", { name: /^Planned time: 45 minutes/ });
    await userEvent.click(trigger);
    const duration = body.getByLabelText("Duration");
    await userEvent.clear(duration);
    await userEvent.type(duration, "5 30");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(body.getByRole("alert")).toHaveTextContent(
      "Planned time could not be changed. Try again."
    );
    await expect(duration).toHaveValue("5 30");
    await expect(trigger).toHaveTextContent("45m");
  }
};

export const UnsetDuration: Story = {
  render: () => (
    <TaskDurationPicker value={null} taskTitle="Prepare weekly review" onSelect={fn()} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: /^Planned time for Prepare weekly review: Not set/
    });
    await expect(trigger).toBeVisible();
    await userEvent.click(trigger);
    const dialog = body.getByRole("dialog", { name: "Planned time" });
    await expect(
      within(dialog).queryByRole("button", { name: "Clear planned time" })
    ).not.toBeInTheDocument();
  }
};

const savePendingDuration = fn();

export const DurationPendingEstimate: Story = {
  render: () => (
    <TaskDurationPicker
      value={null}
      taskTitle="Prepare weekly review"
      pending
      onSelect={savePendingDuration}
    />
  ),
  play: async ({ canvasElement }) => {
    savePendingDuration.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: /^Planned time for Prepare weekly review: Estimating/
    });
    await expect(trigger).toHaveAttribute("aria-busy", "true");
    await expect(trigger).toBeEnabled();
    await expect(trigger.querySelector("[data-ai-progress-indicator]")).toBeVisible();
    await expect(trigger).not.toHaveTextContent(/AI/i);

    await userEvent.click(trigger);
    const dialog = body.getByRole("dialog", { name: "Planned time" });
    await waitFor(async () => {
      await expect(
        within(dialog).getByText("Estimating a planned time. Choosing one now keeps your value.")
      ).toBeVisible();
    });
    await expect(within(dialog).getByLabelText("Duration")).toBeEnabled();
    await userEvent.click(within(dialog).getByRole("button", { name: "30m" }));
    await expect(savePendingDuration).toHaveBeenCalledWith(30);
  }
};

export const DurationPendingReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" },
  render: () => (
    <TaskDurationPicker value={null} taskTitle="Prepare weekly review" pending onSelect={fn()} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: /^Planned time for Prepare weekly review: Estimating/
    });
    await expect(trigger.querySelector("svg")).toHaveClass("motion-reduce:animate-none");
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
      name: /^Planned time for Prepare weekly review: 6 hours 45 minutes/
    });
    await expect(durationTrigger).toHaveTextContent("6 hours 45 minutes");
    await userEvent.click(durationTrigger);
    const body = within(canvasElement.ownerDocument.body);
    const suggestionButton = body.getByRole("button", { name: "Suggest time" });
    await expect(suggestionButton).not.toHaveTextContent("Suggest time");
    await expect(suggestionButton).not.toHaveClass("border");
    await userEvent.click(suggestionButton);
    await waitFor(async () => {
      await expect(body.getByLabelText("Duration")).toHaveValue("1h 30m");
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
