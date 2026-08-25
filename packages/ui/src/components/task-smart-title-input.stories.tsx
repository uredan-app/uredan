import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { useState } from "react";

import {
  TaskSmartTitleInput,
  type TaskSmartDirectiveSelection,
  type TaskSmartTitleInputProps
} from "./task-smart-title-input";

function ControlledSmartInput(
  props: TaskSmartTitleInputProps & { onApplied: (selection: TaskSmartDirectiveSelection) => void }
) {
  const { onApplied, ...inputProps } = props;
  const [value, setValue] = useState(props.value);
  return (
    <TaskSmartTitleInput
      {...inputProps}
      value={value}
      onValueChange={setValue}
      onDirectiveApply={(selection, title) => {
        setValue(title);
        onApplied(selection);
      }}
    />
  );
}

const applied = fn();
const meta = {
  title: "Product/TaskSmartTitleInput",
  component: TaskSmartTitleInput,
  render: (args) => <ControlledSmartInput {...args} onApplied={applied} />,
  decorators: [
    (Story) => (
      <div className="w-[min(30rem,calc(100vw-1rem))] p-2">
        <Story />
      </div>
    )
  ],
  args: {
    value: "",
    onValueChange: () => undefined,
    onDirectiveApply: applied,
    placeholder: "Add a task",
    listOptions: [{ id: "planning", name: "Planning", icon: "briefcase" }],
    labelOptions: [
      { id: "focus", name: "Deep focus", version: 1, colorToken: "blue" },
      { id: "review", name: "Review", version: 1, colorToken: "teal", listId: "planning" }
    ],
    selectedListId: "planning",
    rows: 1
  }
} satisfies Meta<typeof TaskSmartTitleInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const KeyboardSelection: Story = {
  play: async ({ canvasElement }) => {
    applied.mockClear();
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox");
    await userEvent.type(input, "Prepare review !h");
    await expect(canvas.getByRole("listbox", { name: "Task property suggestions" })).toBeVisible();
    await expect(canvas.getByRole("option", { name: "High, Priority" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(
      canvas.getByRole("option", { name: "High, Priority" }).getBoundingClientRect().height
    ).toBe(32);
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("Prepare review ");
    await expect(applied).toHaveBeenCalledWith({
      kind: "priority",
      priority: "high",
      name: "High"
    });
  }
};

export const UnmatchedTextIsPreserved: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox");
    await userEvent.type(input, "Explain !help output");
    await expect(canvas.queryByRole("listbox")).not.toBeInTheDocument();
    await expect(input).toHaveValue("Explain !help output");
  }
};

export const NarrowTouchTarget: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox");
    await userEvent.type(input, "Discuss @dee");
    const option = canvas.getByRole("option", { name: "Deep focus, Label" });
    await expect(option.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
};
