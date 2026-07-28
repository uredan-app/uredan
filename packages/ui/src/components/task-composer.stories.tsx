import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { TaskComposer } from "./task-composer";

const meta = {
  title: "Product/TaskComposer",
  component: TaskComposer,
  decorators: [
    (Story) => (
      <div className="w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border p-2.5">
        <Story />
      </div>
    )
  ],
  args: {
    destinationId: "2026-07-28",
    destinationLabel: "Tuesday",
    onSubmit: fn()
  }
} satisfies Meta<typeof TaskComposer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Call Ana{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledWith("Call Ana", {
      openDetails: false
    });
    await expect(input).toHaveValue("");
    await expect(input).toHaveFocus();
  }
};

export const OpenDetailsShortcut: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Draft proposal");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect(args.onSubmit).toHaveBeenCalledWith("Draft proposal", {
      openDetails: true
    });
  }
};

export const EscapeClearsAndBlurs: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Never mind{Escape}");

    await expect(input).toHaveValue("");
    await expect(input).not.toHaveFocus();
  }
};

export const RejectedSubmit: Story = {
  args: {
    onSubmit: fn(() => Promise.reject(new Error("Offline")))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Keep this title{Enter}");

    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Task could not be added. Try again."
    );
    await expect(input).toHaveValue("Keep this title");
    await expect(input).toHaveFocus();
  }
};

export const PendingSubmit: Story = {
  args: {
    onSubmit: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "A task being saved{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledWith("A task being saved", {
      openDetails: false
    });
    await expect(input).toHaveValue("A task being saved");
    await expect(input).toHaveAttribute("readonly");
    await expect(input.closest("form")).toHaveAttribute("aria-busy", "true");
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeDisabled();
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Add task to Tuesday" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeDisabled();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};
