import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { TaskScheduledTimePicker } from "./task-scheduled-time-picker";

const saveTime = fn();

const meta = {
  title: "Product/TaskScheduledTimePicker",
  component: TaskScheduledTimePicker,
  args: {
    value: 1320,
    taskTitle: "Prepare the launch brief",
    onSelect: saveTime
  }
} satisfies Meta<typeof TaskScheduledTimePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    saveTime.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Scheduled time for Prepare the launch brief: 22:00"
    });
    await expect(trigger).toHaveTextContent("22:00");
    await userEvent.click(trigger);
    const input = body.getByLabelText("Time");
    await expect(input).toHaveValue("22:00");
    await userEvent.clear(input);
    await userEvent.type(input, "09:35");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(saveTime).toHaveBeenCalledWith(575);
  }
};

export const Clear: Story = {
  play: async ({ canvasElement, args }) => {
    saveTime.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: /Scheduled time/ }));
    await userEvent.click(body.getByRole("button", { name: "Clear" }));
    await expect(args.onSelect).toHaveBeenCalledWith(null);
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
    const trigger = canvas.getByRole("button", { name: /Scheduled time/ });
    await userEvent.click(trigger);
    const input = body.getByLabelText("Time");
    await userEvent.clear(input);
    await userEvent.type(input, "10:15");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      await expect(body.getByRole("alert")).toHaveTextContent(
        "Scheduled time could not be changed. Try again."
      );
    });
    await expect(trigger).toHaveTextContent("22:00");
  }
};

export const Passed: Story = {
  args: { state: "past" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("button", { name: /Scheduled time/ })).toHaveClass(
      "text-warning-foreground"
    );
  }
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: /Scheduled time/ })
    ).toBeDisabled();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
