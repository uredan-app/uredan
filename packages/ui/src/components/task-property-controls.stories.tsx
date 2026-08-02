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
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Priority for Prepare weekly review: Medium priority"
      })
    );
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
    const indicator = canvasElement.querySelector<HTMLElement>('[data-task-priority="none"]')!;
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveClass("border-2", "border-current", "bg-background");
    await expect(trigger).toHaveClass("hover:text-accent-foreground");
    const idleColor = getComputedStyle(trigger).color;
    await expect(getComputedStyle(indicator).borderTopColor).toBe(idleColor);
    await userEvent.hover(trigger);
    await waitFor(() => {
      expect(getComputedStyle(indicator).borderTopColor).toBe(getComputedStyle(trigger).color);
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
    await expect(body.getByLabelText("Custom minutes")).toHaveValue(45);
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
        value={45}
        trigger="field"
        taskTitle="Prepare weekly review"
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
    await expect(
      canvas.getByRole("button", {
        name: "Planned time for Prepare weekly review: 45 minutes"
      })
    ).toHaveTextContent("45 minutes");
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
